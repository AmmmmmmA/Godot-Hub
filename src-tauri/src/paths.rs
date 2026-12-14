//! 所有落盘位置。目录布局与 Electron 版保持一致，老用户升级后数据不用迁移。

use once_cell::sync::Lazy;
use std::env;
use std::path::PathBuf;
use std::sync::RwLock;

fn env_path(key: &str, fallback: &str) -> PathBuf {
    match env::var(key) {
        Ok(value) if !value.trim().is_empty() => PathBuf::from(value),
        _ => PathBuf::from(fallback),
    }
}

pub fn roaming() -> PathBuf {
    env_path("APPDATA", "C:\\Users\\Public\\AppData\\Roaming")
}

pub fn local() -> PathBuf {
    env_path("LOCALAPPDATA", "C:\\Users\\Public\\AppData\\Local")
}

pub fn app_data_dir() -> PathBuf {
    roaming().join("GodotHub")
}

pub fn local_data_dir() -> PathBuf {
    local().join("GodotHub")
}

pub fn engines_dir() -> PathBuf {
    local_data_dir().join("engines")
}

pub fn default_components_dir() -> PathBuf {
    local_data_dir().join("components")
}

/// 组件库位置可在设置页改盘；用全局可写值让所有调用点读到最新值
static COMPONENTS: Lazy<RwLock<PathBuf>> = Lazy::new(|| RwLock::new(default_components_dir()));

pub fn set_components_root(root: &str) -> PathBuf {
    let trimmed = root.trim();
    let next = if trimmed.is_empty() {
        default_components_dir()
    } else {
        PathBuf::from(trimmed)
    };
    if let Ok(mut guard) = COMPONENTS.write() {
        *guard = next.clone();
    }
    next
}

pub fn components_dir() -> PathBuf {
    COMPONENTS
        .read()
        .map(|v| v.clone())
        .unwrap_or_else(|_| default_components_dir())
}

pub fn cache_dir() -> PathBuf {
    app_data_dir().join("store")
}

pub fn downloads_dir() -> PathBuf {
    cache_dir().join("downloads")
}

pub fn godot_config_dir() -> PathBuf {
    roaming().join("Godot")
}

pub fn export_templates_dir() -> PathBuf {
    godot_config_dir().join("export_templates")
}

pub fn home_dir() -> PathBuf {
    env_path("USERPROFILE", "C:\\Users\\Public")
}