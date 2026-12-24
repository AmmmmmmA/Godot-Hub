//! 所有落盘位置。Windows 布局与 Electron 版保持一致，老用户升级后数据不用迁移；
//! macOS 按系统惯例落在 ~/Library/Application Support 下。

use once_cell::sync::Lazy;
use std::env;
use std::fs;
use std::path::PathBuf;
use std::sync::RwLock;

fn env_path(key: &str, fallback: &str) -> PathBuf {
    match env::var(key) {
        Ok(value) if !value.trim().is_empty() => PathBuf::from(value),
        _ => PathBuf::from(fallback),
    }
}

#[cfg(windows)]
pub fn home_dir() -> PathBuf {
    env_path("USERPROFILE", "C:\\Users\\Public")
}

#[cfg(not(windows))]
pub fn home_dir() -> PathBuf {
    env_path("HOME", "/tmp")
}

/// Windows 的 Roaming 目录；macOS 为 ~/Library/Application Support
#[cfg(windows)]
pub fn roaming() -> PathBuf {
    env_path("APPDATA", "C:\\Users\\Public\\AppData\\Roaming")
}

#[cfg(target_os = "macos")]
pub fn roaming() -> PathBuf {
    home_dir().join("Library").join("Application Support")
}

#[cfg(all(not(windows), not(target_os = "macos")))]
pub fn roaming() -> PathBuf {
    match env::var("XDG_CONFIG_HOME") {
        Ok(value) if !value.trim().is_empty() => PathBuf::from(value),
        _ => home_dir().join(".config"),
    }
}

/// Windows 的 Local 目录；macOS 没有 Roaming/Local 之分，与 roaming 相同
#[cfg(windows)]
pub fn local() -> PathBuf {
    env_path("LOCALAPPDATA", "C:\\Users\\Public\\AppData\\Local")
}

#[cfg(not(windows))]
pub fn local() -> PathBuf {
    roaming()
}

pub fn default_app_data_dir() -> PathBuf {
    roaming().join("GodotHub")
}

pub fn local_data_dir() -> PathBuf {
    local().join("GodotHub")
}

pub fn default_engines_dir() -> PathBuf {
    local_data_dir().join("engines")
}

/// 配置与索引目录：默认 %APPDATA%\GodotHub，可在设置页改到任意目录。
/// 自定义位置记录在默认目录的 `data-root.txt` 里（指针文件），启动时先读它再加载配置。
static DATA_ROOT: Lazy<RwLock<Option<PathBuf>>> = Lazy::new(|| RwLock::new(None));

fn data_root_pointer() -> PathBuf {
    default_app_data_dir().join("data-root.txt")
}

pub fn init_data_root() {
    let Ok(text) = fs::read_to_string(data_root_pointer()) else {
        return;
    };
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return;
    }
    let path = PathBuf::from(trimmed);
    if path.is_absolute() && fs::create_dir_all(&path).is_ok() {
        if let Ok(mut guard) = DATA_ROOT.write() {
            *guard = Some(path);
        }
    }
}

/// 写入 / 清除配置目录指针；root 为空表示恢复默认位置
pub fn set_data_root(root: &str) -> Result<PathBuf, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        let _ = fs::remove_file(data_root_pointer());
        if let Ok(mut guard) = DATA_ROOT.write() {
            *guard = None;
        }
        return Ok(default_app_data_dir());
    }
    let target = PathBuf::from(trimmed);
    if !target.is_absolute() {
        return Err(crate::i18n::t("数据目录必须是绝对路径"));
    }
    fs::create_dir_all(&target).map_err(|error| {
        crate::i18n::t1("该位置不可写：{error}", "error", error)
    })?;
    let probe = target.join(".godothub-write-test");
    fs::write(&probe, "ok").map_err(|error| {
        crate::i18n::t1("该位置不可写：{error}", "error", error)
    })?;
    let _ = fs::remove_file(&probe);

    let pointer = data_root_pointer();
    if let Some(parent) = pointer.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let tmp = pointer.with_extension("txt.tmp");
    fs::write(&tmp, target.to_string_lossy().as_bytes()).map_err(|error| error.to_string())?;
    fs::rename(&tmp, &pointer).map_err(|error| error.to_string())?;
    if let Ok(mut guard) = DATA_ROOT.write() {
        *guard = Some(target.clone());
    }
    Ok(target)
}

pub fn data_root_is_custom() -> bool {
    DATA_ROOT
        .read()
        .map(|guard| guard.is_some())
        .unwrap_or(false)
}

pub fn app_data_dir() -> PathBuf {
    DATA_ROOT
        .read()
        .ok()
        .and_then(|guard| guard.clone())
        .unwrap_or_else(default_app_data_dir)
}

/// 引擎下载安装库：默认 %LOCALAPPDATA%\GodotHub\engines，可在设置页自定义
static ENGINES_ROOT: Lazy<RwLock<Option<PathBuf>>> = Lazy::new(|| RwLock::new(None));

pub fn set_engines_root(root: &str) -> PathBuf {
    let trimmed = root.trim();
    let next = if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    };
    if let Ok(mut guard) = ENGINES_ROOT.write() {
        *guard = next.clone();
    }
    next.unwrap_or_else(default_engines_dir)
}

pub fn engines_dir() -> PathBuf {
    ENGINES_ROOT
        .read()
        .ok()
        .and_then(|guard| guard.clone())
        .unwrap_or_else(default_engines_dir)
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

/// 组件库的统一子目录约定：jdk / gradle / android-sdk。
/// 安装、体检、启动注入都从这里取，别再各自 `components_dir().join("...")`。
pub fn jdk_dir() -> PathBuf {
    components_dir().join("jdk")
}

pub fn gradle_dir() -> PathBuf {
    components_dir().join("gradle")
}

pub fn android_sdk_dir() -> PathBuf {
    components_dir().join("android-sdk")
}

pub fn cache_dir() -> PathBuf {
    app_data_dir().join("store")
}

pub fn downloads_dir() -> PathBuf {
    cache_dir().join("downloads")
}

/// Godot 编辑器自己的配置目录：Windows %APPDATA%\Godot，macOS ~/Library/Application Support/Godot
/// 可在设置页自定义；自定义时通过目录链接（Windows junction / macOS symlink）让 Godot 仍从默认路径访问
pub fn default_godot_config_dir() -> PathBuf {
    roaming().join("Godot")
}

static GODOT_CONFIG_ROOT: Lazy<RwLock<Option<PathBuf>>> = Lazy::new(|| RwLock::new(None));

pub fn set_godot_config_root(root: &str) -> PathBuf {
    let trimmed = root.trim();
    let next = if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    };
    if let Ok(mut guard) = GODOT_CONFIG_ROOT.write() {
        *guard = next.clone();
    }
    next.unwrap_or_else(default_godot_config_dir)
}

pub fn godot_config_dir() -> PathBuf {
    GODOT_CONFIG_ROOT
        .read()
        .ok()
        .and_then(|guard| guard.clone())
        .unwrap_or_else(default_godot_config_dir)
}

pub fn godot_config_is_custom() -> bool {
    GODOT_CONFIG_ROOT
        .read()
        .map(|guard| guard.is_some())
        .unwrap_or(false)
}

pub fn export_templates_dir() -> PathBuf {
    godot_config_dir().join("export_templates")
}