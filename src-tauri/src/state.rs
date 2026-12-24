//! 应用级共享状态：配置库、任务队列、启动器、体检缓存、托盘。

use crate::db::Db;
use crate::jobs::JobCenter;
use crate::launch::Launcher;
use crate::model::{ChangedPayload, EnvReport};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::tray::TrayIcon;
use tauri::{AppHandle, Emitter};

pub struct Ctx {
    pub app: AppHandle,
    pub db: Mutex<Db>,
    pub jobs: Arc<JobCenter>,
    pub launcher: Arc<Launcher>,
    /// 体检要全盘找 Android SDK，缓存 30 秒；force 绕过
    pub env_cache: Mutex<Option<(Instant, EnvReport)>>,
    /// 当前项目扫描的取消开关
    pub scan_cancel: Mutex<Option<Arc<AtomicBool>>>,
    pub tray: Mutex<Option<TrayIcon>>,
}

impl Ctx {
    pub fn new(app: AppHandle) -> Arc<Self> {
        crate::paths::init_data_root();
        let db = Db::load();
        crate::paths::set_components_root(&db.settings().components_root);
        crate::paths::set_engines_root(&db.settings().engines_root);
        crate::paths::set_godot_config_root(&db.settings().godot_config_root);
        crate::i18n::set_locale(&db.settings().language);

        let jobs = JobCenter::new(app.clone());
        let launcher = Launcher::new(app.clone());

        Arc::new(Self {
            app,
            db: Mutex::new(db),
            jobs,
            launcher,
            env_cache: Mutex::new(None),
            scan_cancel: Mutex::new(None),
            tray: Mutex::new(None),
        })
    }

    pub fn snapshot(&self) -> ChangedPayload {
        let db = match self.db.lock() {
            Ok(db) => db,
            Err(_) => return ChangedPayload::default(),
        };
        ChangedPayload {
            engines: db.engines(),
            projects: db.projects(),
        }
    }

    pub fn invalidate_env_cache(&self) {
        if let Ok(mut cache) = self.env_cache.lock() {
            *cache = None;
        }
    }

    /// 引擎/项目一变就广播一次，并刷新托盘的「最近项目」
    pub fn notify_change(&self) {
        self.invalidate_env_cache();
        let _ = self.app.emit("evt:changed", self.snapshot());
        crate::tray::refresh(self);
    }
}