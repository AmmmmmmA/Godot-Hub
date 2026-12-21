//! 清单 / 下载队列 / 组件移除 / 组件库位置迁移。

use super::lock_err;
use crate::catalog;
use crate::i18n::{t, t_params};
use crate::model::{CatalogItem, Job};
use crate::paths::{
    android_sdk_dir, components_dir, downloads_dir, gradle_dir, jdk_dir, set_components_root,
};
use crate::state::Ctx;
use crate::sys::{copy_dir, dir_size, same_dir};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Emitter, State};

#[derive(Deserialize, Default)]
pub struct CatalogQuery {
    pub force: Option<bool>,
    pub kind: Option<String>,
}

#[tauri::command]
pub async fn catalog_query(payload: Option<CatalogQuery>) -> Result<Vec<CatalogItem>, String> {
    let payload = payload.unwrap_or_default();
    let force = payload.force.unwrap_or(false);
    if payload.kind.as_deref() == Some("engine") {
        return catalog::fetch_godot(force).await;
    }
    let items = catalog::fetch_all(force).await?;
    Ok(match payload.kind {
        Some(kind) => items.into_iter().filter(|item| item.kind == kind).collect(),
        None => items,
    })
}

#[tauri::command]
pub fn install_start(state: State<'_, Arc<Ctx>>, item: CatalogItem) -> Result<Job, String> {
    if !item.url.starts_with("https://") {
        return Err(t("非法的下载地址"));
    }
    let ctx = Arc::clone(&state);
    let job = ctx.jobs.create(&item.id, &item.label);

    let runner = {
        let ctx_for_task = Arc::clone(&ctx);
        let item_for_task = item.clone();
        Arc::new(move |job_id: String| {
            let ctx = Arc::clone(&ctx_for_task);
            let item = item_for_task.clone();
            Box::pin(async move {
                crate::install::run_item(ctx, item, job_id).await;
            }) as futures_util::future::BoxFuture<'static, ()>
        })
    };

    ctx.jobs.enqueue(&job.id, runner);
    Ok(job)
}

#[tauri::command]
pub fn job_cancel(state: State<'_, Arc<Ctx>>, job_id: String) -> Result<bool, String> {
    let ctx = Arc::clone(&state);
    ctx.jobs.cancel(&job_id);
    // 取消后清掉这个任务的残包，避免半截 zip 一直占磁盘
    if let Ok(entries) = std::fs::read_dir(downloads_dir()) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(&job_id) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    Ok(true)
}

#[tauri::command]
pub fn job_pause(state: State<'_, Arc<Ctx>>, job_id: String) -> Result<bool, String> {
    let ctx = Arc::clone(&state);
    ctx.jobs.pause(&job_id);
    Ok(true)
}

#[tauri::command]
pub fn job_resume(state: State<'_, Arc<Ctx>>, job_id: String) -> Result<bool, String> {
    let ctx = Arc::clone(&state);
    ctx.jobs.resume(&job_id);
    Ok(true)
}

#[tauri::command]
pub fn jobs_list(state: State<'_, Arc<Ctx>>) -> Result<Vec<Job>, String> {
    Ok(state.jobs.list())
}

#[tauri::command]
pub fn jobs_clear(state: State<'_, Arc<Ctx>>) -> Result<Vec<Job>, String> {
    state.jobs.clear_finished();
    Ok(state.jobs.list())
}

#[derive(Deserialize)]
pub struct ComponentRemovePayload {
    pub kind: String,
    pub version: Option<String>,
}

#[tauri::command]
pub async fn component_remove(
    state: State<'_, Arc<Ctx>>,
    payload: ComponentRemovePayload,
) -> Result<bool, String> {
    let ctx = Arc::clone(&state);
    let version = payload.version.unwrap_or_default();
    let target = match payload.kind.as_str() {
        "android" => android_sdk_dir(),
        "jdk" | "gradle" => {
            if version.is_empty() {
                return Err(t("缺少组件版本"));
            }
            if version.contains('\\') || version.contains('/') {
                return Err(t("非法的版本号"));
            }
            if payload.kind == "jdk" {
                jdk_dir().join(&version)
            } else {
                gradle_dir().join(&version)
            }
        }
        _ => return Err(t("未知组件类型")),
    };
    if !target.exists() {
        return Ok(false);
    }
    // 组件目录动辄几百 MB，删目录放到阻塞线程里做，避免卡住 IPC
    tokio::task::spawn_blocking(move || std::fs::remove_dir_all(&target))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    let _ = ctx.app.emit("evt:changed", ctx.snapshot());
    Ok(true)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentsRootPayload {
    pub root: String,
    pub move_existing: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentsRootResult {
    pub from: String,
    pub to: String,
    pub moved_bytes: u64,
}

/// 校验组件库位置：绝对路径 + 可创建 + 可写探针
pub(super) fn normalize_components_root(root: &str) -> Result<PathBuf, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err(t("请选择组件库位置"));
    }
    let target = PathBuf::from(trimmed);
    if !target.is_absolute() {
        return Err(t("组件库位置必须是绝对路径"));
    }
    std::fs::create_dir_all(&target)
        .map_err(|error| t_params("该位置不可写：{error}", &[("error", error.to_string())]))?;
    let probe = target.join(".godothub-write-test");
    std::fs::write(&probe, "ok")
        .map_err(|error| t_params("该位置不可写：{error}", &[("error", error.to_string())]))?;
    let _ = std::fs::remove_file(&probe);
    Ok(target)
}

#[tauri::command]
pub async fn components_root_change(
    state: State<'_, Arc<Ctx>>,
    payload: ComponentsRootPayload,
) -> Result<ComponentsRootResult, String> {
    let ctx = Arc::clone(&state);
    let from = components_dir();
    let to = normalize_components_root(&payload.root)?;
    if same_dir(&from.to_string_lossy(), &to.to_string_lossy()) {
        return Ok(ComponentsRootResult {
            from: from.to_string_lossy().to_string(),
            to: to.to_string_lossy().to_string(),
            moved_bytes: 0,
        });
    }

    let mut moved_bytes = 0u64;
    if payload.move_existing.unwrap_or(false) && from.exists() {
        let to_for_task = to.clone();
        let from_for_task = from.clone();
        moved_bytes = tokio::task::spawn_blocking(move || -> Result<u64, String> {
            let mut total = 0u64;
            let entries = std::fs::read_dir(&from_for_task).map_err(|e| e.to_string())?;
            for entry in entries.flatten() {
                let source = entry.path();
                let target = to_for_task.join(entry.file_name());
                copy_dir(&source, &target).map_err(|error| {
                    t_params(
                        "迁移 {name} 失败：{error}",
                        &[
                            ("name", entry.file_name().to_string_lossy().to_string()),
                            ("error", error.to_string()),
                        ],
                    )
                })?;
                total += dir_size(&target);
            }
            let _ = std::fs::remove_dir_all(&from_for_task);
            Ok(total)
        })
        .await
        .map_err(|e| e.to_string())??;
    }

    set_components_root(&to.to_string_lossy());
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        let patch = serde_json::json!({ "componentsRoot": to.to_string_lossy() });
        db.update_settings(&patch);
        db.flush();
    }
    ctx.notify_change();

    Ok(ComponentsRootResult {
        from: from.to_string_lossy().to_string(),
        to: to.to_string_lossy().to_string(),
        moved_bytes,
    })
}