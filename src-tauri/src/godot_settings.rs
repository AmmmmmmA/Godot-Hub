//! 读写 Godot 的编辑器设置（editor_settings-<major.minor>.tres）里的 Android SDK / JDK 路径。

use crate::i18n::t;
use crate::model::GodotSettingFile;
use crate::paths::godot_config_dir;
use once_cell::sync::Lazy;
use regex::Regex;
use std::fs;
use std::path::PathBuf;

const KEY_SDK: &str = "export/android/android_sdk_path";
const KEY_JDK: &str = "export/android/java_sdk_path";

static SETTINGS_NAME: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^editor_settings-(\d+\.\d+)\.tres$").unwrap());

fn unquote(raw: &str) -> String {
    let value = raw.trim();
    if !value.starts_with('"') {
        return value.to_string();
    }
    value
        .trim_start_matches('"')
        .trim_end_matches('"')
        .replace("\\\\", "\\")
        .replace("\\\"", "\"")
}

fn read_key(text: &str, key: &str) -> Option<String> {
    let pattern = format!(r"(?m)^[ \t]*{}[ \t]*=[ \t]*([^\r\n]*)$", regex::escape(key));
    let re = Regex::new(&pattern).ok()?;
    let value = unquote(&re.captures(text)?[1]);
    if value.is_empty() {
        None
    } else {
        Some(value)
    }
}

/// 写进去用正斜杠：Godot 内部本来就按 / 处理路径，省掉反斜杠转义的坑
fn to_tres(path: &str) -> String {
    path.replace('\\', "/")
}

fn set_key(text: &str, key: &str, value: &str) -> String {
    let line = format!("{} = \"{}\"", key, to_tres(value));
    let pattern = format!(r"(?m)^[ \t]*{}[ \t]*=[^\r\n]*$", regex::escape(key));
    if let Ok(re) = Regex::new(&pattern) {
        if re.is_match(text) {
            return re.replace(text, line.as_str()).to_string();
        }
    }
    if let Ok(re) = Regex::new(r"(?m)^\[resource\][ \t]*$") {
        if re.is_match(text) {
            return re
                .replace(text, format!("$0\n{}", line).as_str())
                .to_string();
        }
    }
    format!("{}\n\n[resource]\n{}\n", text.trim_end(), line)
}

pub fn list_godot_settings() -> Vec<GodotSettingFile> {
    let dir = godot_config_dir();
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };

    let mut files: Vec<GodotSettingFile> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let Some(caps) = SETTINGS_NAME.captures(&name) else {
            continue;
        };
        let path = dir.join(&name);
        let text = fs::read_to_string(&path).unwrap_or_default();
        let android = read_key(&text, KEY_SDK);
        let java = read_key(&text, KEY_JDK);

        files.push(GodotSettingFile {
            version: caps[1].to_string(),
            file: path.to_string_lossy().to_string(),
            android_sdk_exists: android.as_ref().map(|p| PathBuf::from(p).exists()),
            java_sdk_exists: java.as_ref().map(|p| PathBuf::from(p).exists()),
            android_sdk_path: android,
            java_sdk_path: java,
        });
    }

    files.sort_by(|a, b| {
        let pa: Vec<i32> = a.version.split('.').map(|n| n.parse().unwrap_or(0)).collect();
        let pb: Vec<i32> = b.version.split('.').map(|n| n.parse().unwrap_or(0)).collect();
        pa.cmp(&pb)
    });
    files
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    pub version: String,
    pub file: String,
    pub created: bool,
    pub written: Vec<String>,
}

/// 把 Android SDK / JDK 路径写进每个引擎次版本对应的设置文件，只增改这两个键
pub fn write_android_paths(
    versions: &[String],
    android_sdk_path: Option<&str>,
    java_sdk_path: Option<&str>,
) -> Result<Vec<WriteResult>, String> {
    if android_sdk_path.is_none() && java_sdk_path.is_none() {
        return Err(t("没有可写入的路径"));
    }
    if versions.is_empty() {
        return Err(t("还没有登记任何引擎版本，无法确定要写哪份设置"));
    }

    let dir = godot_config_dir();
    let _ = fs::create_dir_all(&dir);

    let version_re = Regex::new(r"^\d+\.\d+$").unwrap();
    let mut results = Vec::new();

    for version in versions {
        if !version_re.is_match(version) {
            continue;
        }
        let file = dir.join(format!("editor_settings-{}.tres", version));
        let created = !file.exists();
        let mut text = if created {
            "[gd_resource type=\"EditorSettings\" format=3]\n".to_string()
        } else {
            fs::read_to_string(&file).unwrap_or_default()
        };

        let mut written = Vec::new();
        if let Some(path) = android_sdk_path {
            text = set_key(&text, KEY_SDK, path);
            written.push(KEY_SDK.to_string());
        }
        if let Some(path) = java_sdk_path {
            text = set_key(&text, KEY_JDK, path);
            written.push(KEY_JDK.to_string());
        }

        fs::write(&file, text).map_err(|e| e.to_string())?;
        results.push(WriteResult {
            version: version.clone(),
            file: file.to_string_lossy().to_string(),
            created,
            written,
        });
    }

    Ok(results)
}