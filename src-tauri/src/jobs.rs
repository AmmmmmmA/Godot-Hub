//! 任务队列：并发上限、排队、暂停/恢复、取消。

use crate::i18n::t;
use crate::model::Job;
use futures_util::future::BoxFuture;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

pub type JobRunner = Arc<dyn Fn(String) -> BoxFuture<'static, ()> + Send + Sync>;

const CONCURRENCY: usize = 2;

#[derive(Default)]
struct Inner {
    jobs: Vec<Job>,
    runners: HashMap<String, JobRunner>,
    cancel: HashMap<String, Arc<AtomicBool>>,
    queue: Vec<String>,
    running: HashSet<String>,
    paused: HashSet<String>,
}

pub struct JobCenter {
    app: AppHandle,
    inner: Mutex<Inner>,
}

impl JobCenter {
    pub fn new(app: AppHandle) -> Arc<Self> {
        Arc::new(Self {
            app,
            inner: Mutex::new(Inner::default()),
        })
    }

    fn emit(&self, job: &Job) {
        let _ = self.app.emit("evt:job", job);
    }

    pub fn create(&self, item_id: &str, title: &str) -> Job {
        let job = Job {
            id: Uuid::new_v4().to_string(),
            item_id: item_id.to_string(),
            title: title.to_string(),
            state: "queued".into(),
            received_bytes: 0,
            total_bytes: 0,
            speed_bps: 0.0,
            message: None,
            error: None,
        };
        if let Ok(mut inner) = self.inner.lock() {
            inner.jobs.push(job.clone());
        }
        self.emit(&job);
        job
    }

    pub fn enqueue(self: &Arc<Self>, id: &str, runner: JobRunner) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.runners.insert(id.to_string(), runner);
            if let Some(job) = inner.jobs.iter_mut().find(|j| j.id == id) {
                job.state = "queued".into();
                job.error = None;
            }
            if !inner.queue.iter().any(|item| item == id) {
                inner.queue.push(id.to_string());
            }
        }
        self.patch(id, |_| {});
        self.pump();
    }

    fn pump(self: &Arc<Self>) {
        loop {
            let next = {
                let mut inner = match self.inner.lock() {
                    Ok(inner) => inner,
                    Err(_) => return,
                };
                if inner.running.len() >= CONCURRENCY {
                    None
                } else {
                    let mut picked = None;
                    let mut index = 0;
                    while index < inner.queue.len() {
                        let candidate = inner.queue[index].clone();
                        if inner.paused.contains(&candidate) {
                            index += 1;
                            continue;
                        }
                        inner.queue.remove(index);
                        inner.running.insert(candidate.clone());
                        picked = Some(candidate);
                        break;
                    }
                    picked
                }
            };

            let Some(id) = next else { break };

            let this = Arc::clone(self);
            // 用 Tauri 自己的运行时句柄：pump 会被同步命令（主线程）调用，
            // 直接 tokio::spawn 会因「no reactor running」把进程打崩
            tauri::async_runtime::spawn(async move {
                let runner = this
                    .inner
                    .lock()
                    .ok()
                    .and_then(|inner| inner.runners.get(&id).cloned());
                if let Some(runner) = runner {
                    runner(id.clone()).await;
                }
                if let Ok(mut inner) = this.inner.lock() {
                    inner.running.remove(&id);
                }
                this.pump();
            });
        }
    }

    pub fn patch<F: FnOnce(&mut Job)>(&self, id: &str, apply: F) {
        let snapshot = {
            let mut inner = match self.inner.lock() {
                Ok(inner) => inner,
                Err(_) => return,
            };
            match inner.jobs.iter_mut().find(|job| job.id == id) {
                Some(job) => {
                    apply(job);
                    Some(job.clone())
                }
                None => None,
            }
        };
        if let Some(job) = snapshot {
            self.emit(&job);
        }
    }

    pub fn list(&self) -> Vec<Job> {
        self.inner
            .lock()
            .map(|inner| inner.jobs.clone())
            .unwrap_or_default()
    }

    pub fn cancel_flag(&self, id: &str) -> Arc<AtomicBool> {
        let mut inner = match self.inner.lock() {
            Ok(inner) => inner,
            Err(_) => return Arc::new(AtomicBool::new(false)),
        };
        inner
            .cancel
            .entry(id.to_string())
            .or_insert_with(|| Arc::new(AtomicBool::new(false)))
            .clone()
    }

    pub fn is_paused(&self, id: &str) -> bool {
        self.inner
            .lock()
            .map(|inner| inner.paused.contains(id))
            .unwrap_or(false)
    }

    pub fn pause(self: &Arc<Self>, id: &str) {
        {
            let mut inner = match self.inner.lock() {
                Ok(inner) => inner,
                Err(_) => return,
            };
            let terminal = inner
                .jobs
                .iter()
                .find(|job| job.id == id)
                .map(|job| job.state == "done" || job.state == "failed")
                .unwrap_or(true);
            if terminal {
                return;
            }
            inner.paused.insert(id.to_string());
            if let Some(flag) = inner.cancel.get(id) {
                flag.store(true, Ordering::Relaxed);
            }
            inner.cancel.remove(id);
            inner.running.remove(id);
            if let Some(job) = inner.jobs.iter_mut().find(|job| job.id == id) {
                job.state = "paused".into();
                job.speed_bps = 0.0;
                job.message = Some(t("已暂停"));
            }
        }
        self.patch(id, |_| {});
        self.pump();
    }

    pub fn resume(self: &Arc<Self>, id: &str) {
        let runner = self
            .inner
            .lock()
            .ok()
            .and_then(|inner| inner.runners.get(id).cloned());
        let Some(runner) = runner else {
            self.patch(id, |job| {
                job.state = "failed".into();
                job.error = Some(t("任务已失效，请重新安装"));
            });
            return;
        };
        if let Ok(mut inner) = self.inner.lock() {
            inner.paused.remove(id);
            inner.cancel.remove(id);
        }
        self.enqueue(id, runner);
    }

    pub fn cancel(self: &Arc<Self>, id: &str) {
        {
            let mut inner = match self.inner.lock() {
                Ok(inner) => inner,
                Err(_) => return,
            };
            let state = inner
                .jobs
                .iter()
                .find(|job| job.id == id)
                .map(|job| job.state.clone());
            let Some(state) = state else { return };
            if state == "done" {
                return;
            }
            // 解压/校验阶段强行中断会留下半成品，直接不允许取消
            if state == "installing" || state == "verifying" {
                return;
            }
            if let Some(flag) = inner.cancel.get(id) {
                flag.store(true, Ordering::Relaxed);
            }
            inner.cancel.remove(id);
            inner.paused.remove(id);
            inner.queue.retain(|item| item != id);
            inner.running.remove(id);
            if let Some(job) = inner.jobs.iter_mut().find(|job| job.id == id) {
                job.state = "failed".into();
                job.error = Some(t("已取消"));
                job.speed_bps = 0.0;
            }
        }
        self.patch(id, |_| {});
        self.pump();
    }

    pub fn clear_finished(&self) {
        if let Ok(mut inner) = self.inner.lock() {
            let finished: Vec<String> = inner
                .jobs
                .iter()
                .filter(|job| job.state == "done" || job.state == "failed")
                .map(|job| job.id.clone())
                .collect();
            inner.jobs.retain(|job| !finished.contains(&job.id));
            for id in finished {
                inner.cancel.remove(&id);
                inner.runners.remove(&id);
            }
        }
    }
}