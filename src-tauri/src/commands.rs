//! 全部 IPC 命令。命名对应 Electron 版的 `IPC.*` 通道，参数是 camelCase。

use crate::catalog;
use crate::engines::{locate_engines, register_engine_at};
use crate::envcheck::check_env_sync;
use crate::godot_settings;
use crate::i18n::{t, t_params};
use crate::install;
use crate::model::{
    CatalogItem, CreateProjectInput, Engine, EnvReport, GitInfo, GodotSettingFile, Job, LogLine,
    Project, Session, Settings,
};
use crate::parsers::{pick_engine_for_project, split_args};
use crate::paths::{components_dir, downloads_dir, engines_dir, set_components_root};
use crate::projects::{create_project, read_project_at, refresh_project, scan_roots};
use crate::state::Ctx;
use crate::sys::{copy_dir, dir_size, is_inside_dir, now_ms, run_ok, same_dir};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

fn lock_err() -> String {
    "配置库不可用".to_string()
}

// ── 引擎 ────────────────────────────────────────────────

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
    let picked = app
        .dialog()
        .file()
        .set_title(t("选择 Godot 可执行文件"))
        .add_filter(t("Godot 可执行文件"), &["exe"])
        .blocking_pick_file();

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
        let install_root = Path::new(&engine.exe_path)
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        if !is_inside_dir(&install_root, &engines_dir()) {
            return Err(t("该引擎不在 Godot Hub 安装库内，只能从列表移除"));
        }
        let target = PathBuf::from(&install_root);
        tokio::task::spawn_blocking(move || trash::delete(&target))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| {
                t_params("删除引擎目录失败：{error}", &[("error", e.to_string())])
            })?;
    }

    ctx.db
        .lock()
        .map_err(|_| lock_err())?
        .remove_engine(&payload.id);
    ctx.notify_change();
    Ok(true)
}

#[tauri::command]
pub fn engine_set_default(state: State<'_, Arc<Ctx>>, id: String) -> Result<Vec<Engine>, String> {
    let ctx = Arc::clone(&state);
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        db.set_default_engine(&id);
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
        let _ = tauri_plugin_opener::reveal_item_in_dir(&engine.exe_path);
    }
    Ok(())
}

// ── 项目 ────────────────────────────────────────────────

#[tauri::command]
pub fn projects_list(state: State<'_, Arc<Ctx>>) -> Result<Vec<Project>, String> {
    let mut projects = state.db.lock().map_err(|_| lock_err())?.projects();
    for project in projects.iter_mut() {
        project.missing = !Path::new(&project.path).join("project.godot").exists();
    }
    Ok(projects)
}

#[tauri::command]
pub fn project_add(state: State<'_, Arc<Ctx>>, path: String) -> Result<Project, String> {
    let ctx = Arc::clone(&state);
    let mut target = PathBuf::from(&path);
    if !target.exists() {
        return Err(t("路径不存在"));
    }
    if target.is_file() {
        target = target.parent().map(|p| p.to_path_buf()).unwrap_or(target);
    }

    let engines = ctx.db.lock().map_err(|_| lock_err())?.engines();
    let project = read_project_at(&target, &engines)
        .ok_or_else(|| t("该目录不是 Godot 项目（缺少 project.godot）"))?;

    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        if let Some(existing) = db.data.projects.iter_mut().find(|p| p.id == project.id) {
            existing.missing = false;
            let existing = existing.clone();
            db.flush();
            return Ok(existing);
        }
        db.upsert_project(project.clone());
    }
    ctx.notify_change();
    Ok(project)
}

#[tauri::command]
pub fn project_create(
    state: State<'_, Arc<Ctx>>,
    input: CreateProjectInput,
) -> Result<Project, String> {
    let ctx = Arc::clone(&state);
    let engines = ctx.db.lock().map_err(|_| lock_err())?.engines();
    let project = create_project(&input, &engines)?;

    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        if let Some(existing) = db.data.projects.iter().find(|p| p.id == project.id) {
            let mut merged = project.clone();
            merged.tags = existing.tags.clone();
            merged.favorite = existing.favorite;
            merged.args = existing.args.clone();
            db.upsert_project(merged);
        } else {
            db.upsert_project(project.clone());
        }
    }
    ctx.notify_change();
    Ok(project)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub added: usize,
    pub projects: Vec<Project>,
}

#[tauri::command]
pub async fn project_scan(
    state: State<'_, Arc<Ctx>>,
    root: Option<String>,
) -> Result<ScanResult, String> {
    let ctx = Arc::clone(&state);
    let settings = ctx.db.lock().map_err(|_| lock_err())?.settings();
    let roots = match root {
        Some(value) => vec![value],
        None => settings.project_roots.clone(),
    };
    if roots.is_empty() {
        return Err(t("请先在设置里添加项目根目录"));
    }

    // 同一时间只保留一个扫描；重新扫描会自动中止上一次
    let cancel = {
        let mut slot = ctx.scan_cancel.lock().map_err(|_| lock_err())?;
        if let Some(previous) = slot.take() {
            previous.store(true, std::sync::atomic::Ordering::Relaxed);
        }
        let flag = Arc::new(AtomicBool::new(false));
        *slot = Some(Arc::clone(&flag));
        flag
    };

    let depth = settings.scan_depth;
    let engines = ctx.db.lock().map_err(|_| lock_err())?.engines();
    let flag = Arc::clone(&cancel);
    let found = tokio::task::spawn_blocking(move || scan_roots(&roots, depth, &engines, &flag))
        .await
        .map_err(|e| e.to_string())??;

    let mut added = 0usize;
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        for project in found {
            match db.data.projects.iter().find(|p| p.id == project.id).cloned() {
                Some(existing) => {
                    let mut merged = project;
                    merged.tags = existing.tags;
                    merged.favorite = existing.favorite;
                    // 启动参数只存在 Hub 里，重扫一遍不该把它冲掉
                    merged.args = existing.args;
                    if existing.engine_locked == Some(true) {
                        merged.engine_id = existing.engine_id;
                    }
                    merged.engine_locked = Some(existing.engine_locked.unwrap_or(false));
                    merged.open_count = existing.open_count;
                    merged.last_opened_at = existing.last_opened_at;
                    merged.added_at = existing.added_at;
                    db.upsert_project(merged);
                }
                None => {
                    db.upsert_project(project);
                    added += 1;
                }
            }
        }
    }

    {
        let mut slot = ctx.scan_cancel.lock().map_err(|_| lock_err())?;
        if let Some(current) = slot.as_ref() {
            if Arc::ptr_eq(current, &cancel) {
                *slot = None;
            }
        }
    }

    ctx.notify_change();
    let projects = ctx.db.lock().map_err(|_| lock_err())?.projects();
    Ok(ScanResult { added, projects })
}

#[tauri::command]
pub fn project_scan_cancel(state: State<'_, Arc<Ctx>>) -> Result<bool, String> {
    let slot = state.scan_cancel.lock().map_err(|_| lock_err())?;
    if let Some(flag) = slot.as_ref() {
        flag.store(true, std::sync::atomic::Ordering::Relaxed);
    }
    Ok(true)
}

#[derive(Deserialize)]
pub struct ProjectUpdatePayload {
    pub id: String,
    pub patch: Value,
}

#[tauri::command]
pub fn project_update(
    state: State<'_, Arc<Ctx>>,
    payload: ProjectUpdatePayload,
) -> Result<Option<Project>, String> {
    let ctx = Arc::clone(&state);
    let mut db = ctx.db.lock().map_err(|_| lock_err())?;
    let engines = db.engines();

    let Some(current) = db.data.projects.iter().find(|p| p.id == payload.id).cloned() else {
        return Ok(None);
    };

    let mut value = serde_json::to_value(&current).map_err(|e| e.to_string())?;
    if let (Some(base), Some(patch)) = (value.as_object_mut(), payload.patch.as_object()) {
        for (key, item) in patch {
            base.insert(key.clone(), item.clone());
        }
    }
    let mut next: Project = serde_json::from_value(value).map_err(|e| e.to_string())?;

    // 引擎绑定：显式传 engineId 视为手动指定；传 null/空回到按项目声明自动匹配
    if payload.patch.get("engineId").is_some() {
        let locked = next.engine_id.as_deref().map(|v| !v.is_empty()).unwrap_or(false);
        if locked {
            next.engine_locked = Some(true);
        } else {
            next.engine_locked = Some(false);
            next.engine_id = pick_engine_for_project(
                &engines,
                next.detected.version.as_deref(),
                next.detected.dotnet,
            )
            .map(|engine| engine.id);
        }
    }

    if let Some(slot) = db.data.projects.iter_mut().find(|p| p.id == next.id) {
        *slot = next.clone();
    }
    db.flush();
    drop(db);
    ctx.notify_change();
    Ok(Some(next))
}

#[tauri::command]
pub fn project_remove(state: State<'_, Arc<Ctx>>, id: String) -> Result<bool, String> {
    let ctx = Arc::clone(&state);
    let exists = ctx
        .db
        .lock()
        .map_err(|_| lock_err())?
        .projects()
        .iter()
        .any(|p| p.id == id);
    if !exists {
        return Ok(false);
    }
    if ctx.launcher.is_project_running(&id).is_some() {
        return Err(t("项目正在运行，请先关闭编辑器或终止进程"));
    }
    // 只取消登记：磁盘上的项目文件保持不动
    ctx.db.lock().map_err(|_| lock_err())?.remove_project(&id);
    ctx.notify_change();
    Ok(true)
}

#[tauri::command]
pub async fn project_delete(state: State<'_, Arc<Ctx>>, id: String) -> Result<bool, String> {
    let ctx = Arc::clone(&state);
    let project = ctx
        .db
        .lock()
        .map_err(|_| lock_err())?
        .projects()
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| t("项目已不在列表中"))?;

    if ctx.launcher.is_project_running(&id).is_some() {
        return Err(t("项目正在运行，请先关闭编辑器或终止进程"));
    }

    let target = PathBuf::from(&project.path);
    let is_absolute = target.is_absolute();
    let is_drive_root = target.parent().is_none();
    if !is_absolute || is_drive_root {
        return Err(t("拒绝删除磁盘根目录"));
    }
    if !target.join("project.godot").exists() {
        // 目录已经丢了，等于删无可删，直接把登记清掉
        ctx.db.lock().map_err(|_| lock_err())?.remove_project(&id);
        ctx.notify_change();
        return Ok(true);
    }

    // 走回收站：误删可以还原，不做不可逆的 rm -rf
    let target_for_task = target.clone();
    tokio::task::spawn_blocking(move || trash::delete(&target_for_task))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| {
            t_params(
                "删除失败（文件可能被编辑器占用）：{error}",
                &[("error", e.to_string())],
            )
        })?;

    ctx.db.lock().map_err(|_| lock_err())?.remove_project(&id);
    ctx.notify_change();
    Ok(true)
}

#[tauri::command]
pub fn project_refresh(state: State<'_, Arc<Ctx>>) -> Result<Vec<Project>, String> {
    let ctx = Arc::clone(&state);
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        let engines = db.engines();
        let updated: Vec<Project> = db
            .data
            .projects
            .iter()
            .map(|project| refresh_project(project, &engines))
            .collect();
        db.data.projects = updated;
        db.flush();
    }
    ctx.notify_change();
    let projects = ctx.db.lock().map_err(|_| lock_err())?.projects();
    Ok(projects)
}

#[tauri::command]
pub fn project_reveal(state: State<'_, Arc<Ctx>>, id: String) -> Result<(), String> {
    let project = state
        .db
        .lock()
        .map_err(|_| lock_err())?
        .projects()
        .into_iter()
        .find(|p| p.id == id);
    if let Some(project) = project {
        let _ = tauri_plugin_opener::open_path(project.path, None::<&str>);
    }
    Ok(())
}

#[tauri::command]
pub async fn project_git(state: State<'_, Arc<Ctx>>, id: String) -> Result<Option<GitInfo>, String> {
    let project = state
        .db
        .lock()
        .map_err(|_| lock_err())?
        .projects()
        .into_iter()
        .find(|p| p.id == id);
    let Some(project) = project else { return Ok(None) };

    let branch = tokio::task::spawn_blocking({
        let path = project.path.clone();
        move || run_ok("git", &["-C", &path, "rev-parse", "--abbrev-ref", "HEAD"], 6_000)
    })
    .await
    .map_err(|e| e.to_string())?;
    if branch.code.unwrap_or(1) != 0 {
        return Ok(None);
    }

    let status = tokio::task::spawn_blocking({
        let path = project.path.clone();
        move || run_ok("git", &["-C", &path, "status", "--porcelain"], 8_000)
    })
    .await
    .map_err(|e| e.to_string())?;
    let remote = tokio::task::spawn_blocking({
        let path = project.path.clone();
        move || run_ok("git", &["-C", &path, "remote", "get-url", "origin"], 6_000)
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(Some(GitInfo {
        branch: Some(branch.stdout.trim().to_string()),
        dirty: Some(!status.stdout.trim().is_empty()),
        remote: if remote.code.unwrap_or(1) == 0 {
            Some(remote.stdout.trim().to_string())
        } else {
            None
        },
    }))
}

// ── 清单 / 下载 / 安装 ───────────────────────────────────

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
                install::run_item(ctx, item, job_id).await;
            })
                as futures_util::future::BoxFuture<'static, ()>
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
pub fn component_remove(
    state: State<'_, Arc<Ctx>>,
    payload: ComponentRemovePayload,
) -> Result<bool, String> {
    let version = payload.version.unwrap_or_default();
    if !["jdk", "gradle", "android"].contains(&payload.kind.as_str()) {
        return Err(t("未知组件类型"));
    }
    if payload.kind != "android" && version.is_empty() {
        return Err(t("缺少组件版本"));
    }
    if version.contains('\\') || version.contains('/') {
        return Err(t("非法的版本号"));
    }
    let target = if payload.kind == "android" {
        components_dir().join("android-sdk")
    } else {
        components_dir().join(&payload.kind).join(&version)
    };
    if !target.exists() {
        return Ok(false);
    }
    std::fs::remove_dir_all(&target).map_err(|e| e.to_string())?;
    let _ = state.app.emit("evt:changed", state.snapshot());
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
fn normalize_components_root(root: &str) -> Result<PathBuf, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err(t("请选择组件库位置"));
    }
    let target = PathBuf::from(trimmed);
    if !target.is_absolute() {
        return Err(t("组件库位置必须是绝对路径"));
    }
    std::fs::create_dir_all(&target).map_err(|error| {
        t_params("该位置不可写：{error}", &[("error", error.to_string())])
    })?;
    let probe = target.join(".godothub-write-test");
    std::fs::write(&probe, "ok").map_err(|error| {
        t_params("该位置不可写：{error}", &[("error", error.to_string())])
    })?;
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
    if same_dir(
        &from.to_string_lossy(),
        &to.to_string_lossy(),
    ) {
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
    }
    ctx.notify_change();

    Ok(ComponentsRootResult {
        from: from.to_string_lossy().to_string(),
        to: to.to_string_lossy().to_string(),
        moved_bytes,
    })
}

// ── 启动 ────────────────────────────────────────────────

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

// ── 环境 ────────────────────────────────────────────────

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

// ── 设置 / 对话框 ───────────────────────────────────────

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
        db.update_settings(&next)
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

/// 供托盘与前端共用：把窗口叫到前台
pub fn focus_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}