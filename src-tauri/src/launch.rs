//! 引擎进程的启动、日志采集、终止。

use crate::i18n::{t, t1};
use crate::model::{Engine, LogLine, Project, Session};
use crate::paths::{android_sdk_dir, gradle_dir, jdk_dir};
use crate::sys::{now_ms, read_dir};
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

const MAX_LINES: usize = 5000;

pub struct Launcher {
    app: AppHandle,
    sessions: Mutex<HashMap<String, Session>>,
    children: Mutex<HashMap<String, u32>>,
    logs: Mutex<HashMap<String, VecDeque<LogLine>>>,
}

fn hide_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

fn build_args(project_path: &str, mode: &str, extra: &[String]) -> Vec<String> {
    let mut args = vec!["--path".to_string(), project_path.to_string()];
    match mode {
        "editor" => {
            args.push("-e".into());
            args.extend(extra.iter().cloned());
        }
        "debug" => {
            args.push("--debug".into());
            args.extend(extra.iter().cloned());
        }
        _ => args.extend(extra.iter().cloned()),
    }
    args
}

fn first_subdir(dir: PathBuf) -> Option<PathBuf> {
    read_dir(&dir)
        .into_iter()
        .find(|name| !name.starts_with('.'))
        .map(|name| dir.join(name))
}

fn apply_component_env(cmd: &mut Command) {
    let mut path_prefix: Vec<PathBuf> = Vec::new();

    let jdk = std::env::var("GODOTHUB_JDK")
        .ok()
        .map(PathBuf::from)
        .or_else(|| first_subdir(jdk_dir()));
    if let Some(jdk) = jdk {
        cmd.env("JAVA_HOME", &jdk);
        path_prefix.push(jdk.join("bin"));
    }

    let android = std::env::var("GODOTHUB_ANDROID_SDK")
        .ok()
        .map(PathBuf::from)
        .or_else(|| first_subdir(android_sdk_dir()));
    if let Some(android) = android {
        cmd.env("ANDROID_HOME", &android);
        cmd.env("ANDROID_SDK_ROOT", &android);
        path_prefix.push(android.join("platform-tools"));
    }

    if let Some(gradle) = first_subdir(gradle_dir()) {
        path_prefix.push(gradle.join("bin"));
    }

    if !path_prefix.is_empty() {
        let current = std::env::var("PATH").unwrap_or_default();
        // join_paths 按平台选分隔符：Windows 用 ;，macOS 用 :
        let mut parts: Vec<PathBuf> = path_prefix;
        parts.extend(std::env::split_paths(&current));
        if let Ok(joined) = std::env::join_paths(parts) {
            cmd.env("PATH", joined);
        }
    }
}

impl Launcher {
    pub fn new(app: AppHandle) -> Arc<Self> {
        Arc::new(Self {
            app,
            sessions: Mutex::new(HashMap::new()),
            children: Mutex::new(HashMap::new()),
            logs: Mutex::new(HashMap::new()),
        })
    }

    pub fn list(&self) -> Vec<Session> {
        self.sessions
            .lock()
            .map(|map| map.values().cloned().collect())
            .unwrap_or_default()
    }

    pub fn logs_for(&self, session_id: &str) -> Vec<LogLine> {
        self.logs
            .lock()
            .ok()
            .and_then(|map| {
                map.get(session_id)
                    .map(|lines| lines.iter().cloned().collect())
            })
            .unwrap_or_default()
    }

    pub fn is_project_running(&self, project_id: &str) -> Option<Session> {
        self.list()
            .into_iter()
            .find(|session| session.project_id == project_id && session.running)
    }

    pub fn start(
        self: &Arc<Self>,
        project: &Project,
        engine: &Engine,
        mode: &str,
        extra: Vec<String>,
    ) -> Result<Session, String> {
        if let Some(running) = self.is_project_running(&project.id) {
            return Err(t1("项目已在运行中（pid {pid}）", "pid", running.pid));
        }

        let exe = engine
            .console_path
            .clone()
            .unwrap_or_else(|| engine.exe_path.clone());
        let args = build_args(&project.path, mode, &extra);

        let mut cmd = Command::new(&exe);
        cmd.args(&args)
            .current_dir(&project.path)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        hide_window(&mut cmd);
        apply_component_env(&mut cmd);

        let mut child = cmd.spawn().map_err(|error| {
            t1(
                "引擎无法启动：{error}。请检查引擎文件是否完整",
                "error",
                error,
            )
        })?;
        let pid = child.id();

        let session = Session {
            id: Uuid::new_v4().to_string(),
            project_id: project.id.clone(),
            engine_id: engine.id.clone(),
            mode: mode.to_string(),
            pid,
            started_at: now_ms(),
            running: true,
            exit_code: None,
        };

        if let Ok(mut map) = self.sessions.lock() {
            map.insert(session.id.clone(), session.clone());
        }
        if let Ok(mut map) = self.children.lock() {
            map.insert(session.id.clone(), pid);
        }
        if let Ok(mut map) = self.logs.lock() {
            map.insert(session.id.clone(), VecDeque::new());
        }

        let printable: Vec<String> = args
            .iter()
            .map(|a| {
                if a.contains(' ') {
                    format!("\"{}\"", a)
                } else {
                    a.clone()
                }
            })
            .collect();
        self.push(&session.id, "system", &format!("$ {} {}", exe, printable.join(" ")));

        if let Some(stdout) = child.stdout.take() {
            let me = Arc::clone(self);
            let id = session.id.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                    if line.trim().is_empty() {
                        continue;
                    }
                    me.push(&id, "stdout", &line);
                }
            });
        }
        if let Some(stderr) = child.stderr.take() {
            let me = Arc::clone(self);
            let id = session.id.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    if line.trim().is_empty() {
                        continue;
                    }
                    me.push(&id, "stderr", &line);
                }
            });
        }

        {
            let me = Arc::clone(self);
            let id = session.id.clone();
            std::thread::spawn(move || {
                let status = child.wait();
                let code = status.ok().and_then(|s| s.code());
                me.finish(&id, code);
            });
        }

        Ok(session)
    }

    fn finish(&self, session_id: &str, code: Option<i32>) {
        let current = {
            let mut map = match self.sessions.lock() {
                Ok(map) => map,
                Err(_) => return,
            };
            match map.get_mut(session_id) {
                Some(session) => {
                    if !session.running {
                        return;
                    }
                    session.running = false;
                    session.exit_code = Some(code.unwrap_or(-1));
                    session.clone()
                }
                None => return,
            }
        };

        if let Ok(mut map) = self.children.lock() {
            map.remove(session_id);
        }

        let label = match code {
            Some(value) => value.to_string(),
            None => t("启动失败"),
        };
        self.push(
            session_id,
            "system",
            &t1("进程退出，退出码 {code}", "code", label),
        );
        let _ = self.app.emit("evt:sessionExit", &current);
    }

    fn push(&self, session_id: &str, stream: &str, text: &str) {
        let line = LogLine {
            session_id: session_id.to_string(),
            stream: stream.to_string(),
            text: text.to_string(),
            at: now_ms(),
        };
        // 先广播再入缓冲：emit 只需借用，省掉一次整行克隆
        let _ = self.app.emit("evt:log", &line);
        if let Ok(mut map) = self.logs.lock() {
            // 环形缓冲：满了一行就弹一行，O(1)，不再整段 drain 搬移
            let buffer = map.entry(session_id.to_string()).or_default();
            if buffer.len() >= MAX_LINES {
                buffer.pop_front();
            }
            buffer.push_back(line);
        }
    }

    pub fn stop(&self, session_id: &str) {
        let pid = self
            .children
            .lock()
            .ok()
            .and_then(|map| map.get(session_id).copied());
        let Some(pid) = pid else { return };

        #[cfg(windows)]
        {
            let mut cmd = Command::new("taskkill");
            cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
            hide_window(&mut cmd);
            let _ = cmd.spawn();
        }
        #[cfg(not(windows))]
        {
            // 先结束子进程（Godot 编辑器会派生预览子进程），再结束主进程
            let _ = Command::new("pkill")
                .args(["-TERM", "-P", &pid.to_string()])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn();
            let _ = Command::new("kill")
                .args(["-TERM", &pid.to_string()])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn();
        }

        self.push(session_id, "system", &t("已请求终止进程树"));
    }

    pub fn stop_all(&self) {
        let ids: Vec<String> = self
            .children
            .lock()
            .map(|map| map.keys().cloned().collect())
            .unwrap_or_default();
        for id in ids {
            self.stop(&id);
        }
    }
}