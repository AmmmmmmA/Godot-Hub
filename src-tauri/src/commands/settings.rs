//! 设置读写、系统文件/文件夹选择与路径打开。

use super::install::normalize_components_root;
use super::lock_err;
use crate::i18n::t;
use crate::model::Settings;
use crate::paths::set_components_root;
use crate::state::Ctx;
use serde_json::Value;
use std::sync::Arc;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub fn settings_get(state: State<'_, Arc<Ctx>>) -> Result<Settings, String> {
    Ok(state.db.lock().map_err(|_| lock_err())?.settings())
}

#[tauri::command]
pub fn settings_set(state: State<'_, Arc<Ctx>>, patch: Value) -> Result<Settings, String> {
    let ctx = Arc::clone(&state);
    let mut next = patch.clone();

    if let Some(root) = patch.get("componentsRoot").and_then(|v| v.as_str()) {
        let applied = normalize_components_root(root)?;
        set_components_root(&applied.to_string_lossy());
        if let Some(object) = next.as_object_mut() {
            object.insert(
                "componentsRoot".into(),
                Value::String(applied.to_string_lossy().to_string()),
            );
        }
    }

    let settings = {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        let settings = db.update_settings(&next);
        db.flush();
        settings
    };

    // 语言切了要让后端自己的提示、托盘菜单也换过来
    if patch.get("language").is_some() {
        crate::i18n::set_locale(&settings.language);
    }
    ctx.notify_change();
    Ok(settings)
}

#[tauri::command]
pub fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title(t("选择文件夹"))
        .blocking_pick_folder();
    Ok(picked
        .and_then(|path| path.into_path().ok())
        .map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn pick_file(app: AppHandle) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title(t("选择 project.godot"))
        .add_filter(t("Godot 项目文件"), &["godot"])
        .blocking_pick_file();
    Ok(picked
        .and_then(|path| path.into_path().ok())
        .map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn open_path(path: String) -> Result<bool, String> {
    tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| e.to_string())?;
    Ok(true)
}