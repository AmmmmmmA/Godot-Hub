//! 启动引擎进程、停止、会话与日志读取。

use super::lock_err;
use crate::i18n::t;
use crate::model::{LogLine, Session};
use crate::parsers::{pick_engine_for_project, split_args};
use crate::state::Ctx;
use crate::sys::now_ms;
use serde::Deserialize;
use std::path::Path;
use std::sync::Arc;
use tauri::State;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchPayload {
    pub project_id: String,
    pub engine_id: Option<String>,
    pub mode: String,
}

#[tauri::command]
pub fn launch_start(
    state: State<'_, Arc<Ctx>>,
    payload: LaunchPayload,
) -> Result<Session, String> {
    let ctx = Arc::clone(&state);
    let mut db = ctx.db.lock().map_err(|_| lock_err())?;
    let engines = db.engines();
    let project = db
        .data
        .projects
        .iter()
        .find(|p| p.id == payload.project_id)
        .cloned()
        .ok_or_else(|| t("项目不存在"))?;

    if !Path::new(&project.path).join("project.godot").exists() {
        return Err(t("项目目录已丢失"));
    }

    // 手动指定优先；自动匹配的项目每次启动都按 project.godot 重新选
    let mut engine = payload
        .engine_id
        .as_ref()
        .and_then(|id| engines.iter().find(|item| &item.id == id).cloned());
    if engine.is_none() && project.engine_locked == Some(true) {
        if let Some(id) = &project.engine_id {
            engine = engines.iter().find(|item| &item.id == id).cloned();
        }
    }
    if engine.is_none() {
        engine = pick_engine_for_project(
            &engines,
            project.detected.version.as_deref(),
            project.detected.dotnet,
        );
    }
    if engine.is_none() {
        if let Some(id) = &project.engine_id {
            engine = engines.iter().find(|item| &item.id == id).cloned();
        }
    }

    let engine = engine.ok_or_else(|| t("没有可用引擎，请先在「引擎」页安装或添加"))?;
    if !Path::new(&engine.exe_path).exists() {
        return Err(t("引擎文件缺失，请重新安装"));
    }

    // 项目自带的启动参数每次追加在最后，编辑器 / 调试 / 运行三种模式都生效
    let extra = split_args(project.args.as_deref().unwrap_or(""));
    let session = ctx
        .launcher
        .start(&project, &engine, &payload.mode, extra)?;

    if let Some(slot) = db.data.projects.iter_mut().find(|p| p.id == project.id) {
        slot.last_opened_at = Some(now_ms());
        slot.open_count += 1;
        slot.engine_id = Some(engine.id.clone());
    }
    db.flush();
    Ok(session)
}

#[tauri::command]
pub fn launch_stop(state: State<'_, Arc<Ctx>>, session_id: String) -> Result<bool, String> {
    state.launcher.stop(&session_id);
    Ok(true)
}

#[tauri::command]
pub fn sessions_list(state: State<'_, Arc<Ctx>>) -> Result<Vec<Session>, String> {
    Ok(state.launcher.list())
}

#[tauri::command]
pub fn launch_logs(state: State<'_, Arc<Ctx>>, session_id: String) -> Result<Vec<LogLine>, String> {
    Ok(state.launcher.logs_for(&session_id))
}