//! 环境体检与 Godot 编辑器 Android 设置写入。

use super::lock_err;
use crate::catalog;
use crate::envcheck::check_env_sync;
use crate::godot_settings;
use crate::model::{CatalogItem, EnvReport, GodotSettingFile};
use crate::state::Ctx;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::Instant;
use tauri::State;

#[tauri::command]
pub async fn env_check(state: State<'_, Arc<Ctx>>, force: Option<bool>) -> Result<EnvReport, String> {
    let ctx = Arc::clone(&state);
    if force != Some(true) {
        if let Ok(cache) = ctx.env_cache.lock() {
            if let Some((at, value)) = cache.as_ref() {
                if at.elapsed().as_secs() < 30 {
                    return Ok(value.clone());
                }
            }
        }
    }

    let report = tokio::task::spawn_blocking(check_env_sync)
        .await
        .map_err(|e| e.to_string())?;
    if let Ok(mut cache) = ctx.env_cache.lock() {
        *cache = Some((Instant::now(), report.clone()));
    }
    Ok(report)
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WriteAndroidPayload {
    pub android_sdk_path: Option<String>,
    pub java_sdk_path: Option<String>,
    pub versions: Option<Vec<String>>,
}

#[derive(Serialize)]
pub struct WriteAndroidResult {
    pub results: Vec<godot_settings::WriteResult>,
    pub files: Vec<GodotSettingFile>,
}

#[tauri::command]
pub fn env_write_android(
    state: State<'_, Arc<Ctx>>,
    payload: Option<WriteAndroidPayload>,
) -> Result<WriteAndroidResult, String> {
    let payload = payload.unwrap_or_default();
    let ctx = Arc::clone(&state);
    let versions = match payload.versions {
        Some(list) if !list.is_empty() => list,
        _ => {
            let mut unique: Vec<String> = Vec::new();
            for engine in ctx.db.lock().map_err(|_| lock_err())?.engines() {
                let minor = engine
                    .version
                    .split('.')
                    .take(2)
                    .collect::<Vec<&str>>()
                    .join(".");
                if !unique.contains(&minor) {
                    unique.push(minor);
                }
            }
            unique
        }
    };

    let results = godot_settings::write_android_paths(
        &versions,
        payload.android_sdk_path.as_deref(),
        payload.java_sdk_path.as_deref(),
    )?;
    ctx.invalidate_env_cache();

    Ok(WriteAndroidResult {
        results,
        files: godot_settings::list_godot_settings(),
    })
}

#[tauri::command]
pub async fn android_packages() -> Result<Vec<CatalogItem>, String> {
    catalog::fetch_android_all(false).await
}