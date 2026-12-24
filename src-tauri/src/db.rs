//! godothub.json 的读写：整包 JSON、原子替换，结构沿用 Electron 版。

use crate::model::{Engine, Project, Settings, StoreData};
use crate::paths::app_data_dir;
use std::fs;
use std::path::PathBuf;

pub struct Db {
    file: PathBuf,
    pub data: StoreData,
    /// 配置文件里没写过 language：首次启动，界面语言交给系统语言决定
    pub first_run: bool,
}

impl Db {
    pub fn load() -> Self {
        let dir = app_data_dir();
        let _ = fs::create_dir_all(&dir);
        let file = dir.join("godothub.json");

        let mut db = Self {
            file,
            data: StoreData::default(),
            first_run: true,
        };

        if let Ok(text) = fs::read_to_string(&db.file) {
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
                db.first_run = value
                    .get("settings")
                    .and_then(|s| s.get("language"))
                    .is_none();

                let engines = value
                    .get("engines")
                    .and_then(|v| serde_json::from_value::<Vec<Engine>>(v.clone()).ok())
                    .unwrap_or_default();
                let mut projects = value
                    .get("projects")
                    .and_then(|v| serde_json::from_value::<Vec<Project>>(v.clone()).ok())
                    .unwrap_or_default();
                let migrated = crate::projects::migrate_legacy_icons(value.get("projects"), &mut projects);
                let settings = value
                    .get("settings")
                    .and_then(|v| serde_json::from_value::<Settings>(v.clone()).ok())
                    .unwrap_or_default();

                db.data = StoreData {
                    schema_version: 1,
                    engines,
                    projects,
                    settings,
                };
                // 迁移完立刻写回一次：把旧配置里内嵌的图标 base64 清掉
                if migrated {
                    db.flush();
                }
            }
        }

        db
    }

    pub fn engines(&self) -> Vec<Engine> {
        self.data.engines.clone()
    }

    /// 数据目录切换后，把配置文件的读写位置改到新目录
    pub fn relocate(&mut self, file: PathBuf) {
        self.file = file;
    }

    pub fn projects(&self) -> Vec<Project> {
        self.data.projects.clone()
    }

    pub fn settings(&self) -> Settings {
        self.data.settings.clone()
    }

    /// 原子写：先写 .tmp 再改名，避免写到一半断电把配置写坏。
/// 写操作只改内存，由调用方在命令结尾显式调用一次本方法（批量改完统一写盘，避免 O(n²) 写放大）；
/// 用紧凑 JSON，比 pretty 更小也更快。
    pub fn flush(&self) {
        let tmp = self.file.with_extension("json.tmp");
        let text = serde_json::to_string(&self.data).unwrap_or_else(|_| "{}".into());
        if fs::write(&tmp, text).is_ok() {
            let _ = fs::rename(&tmp, &self.file);
        }
    }

    pub fn upsert_engine(&mut self, engine: Engine) {
        match self.data.engines.iter_mut().find(|e| e.id == engine.id) {
            Some(existing) => {
                let keep_default = existing.is_default;
                *existing = engine;
                if existing.is_default.is_none() {
                    existing.is_default = keep_default;
                }
            }
            None => self.data.engines.push(engine),
        }
        if self
            .data
            .engines
            .iter()
            .any(|e| e.is_default == Some(true))
        {
            let target = self
                .data
                .engines
                .iter()
                .find(|e| e.is_default == Some(true))
                .map(|e| e.id.clone());
            if let Some(id) = target {
                for e in self.data.engines.iter_mut() {
                    e.is_default = Some(e.id == id);
                }
            }
        }
    }

    pub fn remove_engine(&mut self, id: &str) {
        self.data.engines.retain(|e| e.id != id);
    }

    pub fn set_default_engine(&mut self, id: &str) {
        for e in self.data.engines.iter_mut() {
            e.is_default = Some(e.id == id);
        }
    }

    pub fn upsert_project(&mut self, project: Project) {
        match self.data.projects.iter_mut().find(|p| p.id == project.id) {
            Some(existing) => *existing = project,
            None => self.data.projects.push(project),
        }
    }

    pub fn remove_project(&mut self, id: &str) {
        self.data.projects.retain(|p| p.id != id);
        crate::projects::remove_icon(id);
    }

    /// 部分字段更新：只覆盖 patch 里出现的键，语义等同 Object.assign
    pub fn update_settings(&mut self, patch: &serde_json::Value) -> Settings {
        let mut current = serde_json::to_value(&self.data.settings).unwrap_or_default();
        if let (Some(base), Some(patch)) = (current.as_object_mut(), patch.as_object()) {
            for (key, value) in patch {
                base.insert(key.clone(), value.clone());
            }
        }
        if let Ok(next) = serde_json::from_value::<Settings>(current) {
            self.data.settings = next;
        }
        self.data.settings.clone()
    }
}