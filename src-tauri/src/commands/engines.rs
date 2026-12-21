//! 引擎相关命令：列表、扫描、登记、移除、设默认、定位文件。

use super::lock_err;
use crate::engines::{bundle_root, locate_engines, register_engine_at};
use crate::i18n::{t, t_params};
use crate::model::Engine;
use crate::paths::engines_dir;
use crate::state::Ctx;
use crate::sys::{is_inside_dir, same_dir};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub fn engines_list(state: State<'_, Arc<Ctx>>) -> Result<Vec<Engine>, String> {
    Ok(state.db.lock().map_err(|_| lock_err())?.engines())
}

#[tauri::command]
pub async fn engine_scan(state: State<'_, Arc<Ctx>>) -> Result<Vec<Engine>, String> {
    let ctx = Arc::clone(&state);
    let extra = ctx
        .db
        .lock()
        .map_err(|_| lock_err())?
        .settings()
        .extra_engine_roots;

    let found = tokio::task::spawn_blocking(move || locate_engines(&extra))
        .await
        .map_err(|e| e.to_string())?;

    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        let was_empty = db.data.engines.is_empty();
        for engine in found {
            match db.data.engines.iter_mut().find(|e| e.id == engine.id) {
                Some(existing) => {
                    let keep_default = existing.is_default;
                    *existing = engine;
                    existing.is_default = keep_default;
                }
                None => {
                    let mut engine = engine;
                    if db.data.engines.is_empty() && was_empty {
                        engine.is_default = Some(true);
                    }
                    db.data.engines.push(engine);
                }
            }
        }
        for engine in db.data.engines.iter_mut() {
            engine.is_missing = Some(!Path::new(&engine.exe_path).exists());
        }
        db.flush();
    }

    ctx.notify_change();
    let engines = ctx.db.lock().map_err(|_| lock_err())?.engines();
    Ok(engines)
}

#[tauri::command]
pub fn engine_add(app: AppHandle, state: State<'_, Arc<Ctx>>) -> Result<Option<Engine>, String> {
    let dialog = app
        .dialog()
        .file()
        .set_title(t("选择 Godot 可执行文件"));
    // Windows 选 exe；macOS 选 .app 包（包内 Contents/MacOS/Godot 由后端解析）
    #[cfg(windows)]
    let dialog = dialog.add_filter(t("Godot 可执行文件"), &["exe"]);
    #[cfg(target_os = "macos")]
    let dialog = dialog.add_filter(t("Godot 可执行文件"), &["app"]);
    let picked = dialog.blocking_pick_file();

    let Some(picked) = picked else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let text = path.to_string_lossy().to_string();

    let mut engine = register_engine_at(&text);
    let ctx = Arc::clone(&state);
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        if db.engines().is_empty() {
            engine.is_default = Some(true);
        }
        db.upsert_engine(engine.clone());
        db.flush();
    }
    ctx.notify_change();
    Ok(Some(engine))
}

#[derive(Deserialize)]
pub struct EngineRemovePayload {
    pub id: String,
    pub mode: Option<String>,
}

#[tauri::command]
pub async fn engine_remove(
    state: State<'_, Arc<Ctx>>,
    payload: EngineRemovePayload,
) -> Result<bool, String> {
    let ctx = Arc::clone(&state);
    let engine = {
        let db = ctx.db.lock().map_err(|_| lock_err())?;
        db.engines().into_iter().find(|e| e.id == payload.id)
    };
    let Some(engine) = engine else { return Ok(false) };

    if ctx
        .launcher
        .list()
        .iter()
        .any(|session| session.engine_id == engine.id && session.running)
    {
        return Err(t("该引擎正在被运行中的项目使用，请先关闭"));
    }

    if payload.mode.as_deref() == Some("delete") {
        // macOS 的引擎装在 xx/Godot.app 里，要删的是 .app 外层的安装目录
        let exe = Path::new(&engine.exe_path);
        let root_path = bundle_root(exe).unwrap_or_else(|| exe.to_path_buf());
        let install_root = root_path
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        if !is_inside_dir(&install_root, &engines_dir()) {
            return Err(t("该引擎不在 Godot Hub 安装库内，只能从列表移除"));
        }
        let target = PathBuf::from(&install_root);
        // 安装目录本身就是引擎库根时绝不能整库删掉
        if same_dir(&install_root, &engines_dir().to_string_lossy()) {
            return Err(t("该引擎不在 Godot Hub 安装库内，只能从列表移除"));
        }
        tokio::task::spawn_blocking(move || trash::delete(&target))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| t_params("删除引擎目录失败：{error}", &[("error", e.to_string())]))?;
    }

    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        db.remove_engine(&payload.id);
        db.flush();
    }
    ctx.notify_change();
    Ok(true)
}

#[tauri::command]
pub fn engine_set_default(state: State<'_, Arc<Ctx>>, id: String) -> Result<Vec<Engine>, String> {
    let ctx = Arc::clone(&state);
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        db.set_default_engine(&id);
        db.flush();
    }
    ctx.notify_change();
    let engines = ctx.db.lock().map_err(|_| lock_err())?.engines();
    Ok(engines)
}

#[tauri::command]
pub fn engine_reveal(state: State<'_, Arc<Ctx>>, id: String) -> Result<(), String> {
    let engine = state
        .db
        .lock()
        .map_err(|_| lock_err())?
        .engines()
        .into_iter()
        .find(|e| e.id == id);
    if let Some(engine) = engine {
        // macOS 在 Finder 里定位到 Godot.app 包本身，而不是包内的二进制
        let exe = Path::new(&engine.exe_path);
        let target = bundle_root(exe).unwrap_or_else(|| exe.to_path_buf());
        let _ = tauri_plugin_opener::reveal_item_in_dir(target);
    }
    Ok(())
}