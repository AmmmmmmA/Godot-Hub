//! 项目相关命令：列表、添加、新建、扫描、更新、移除、删除、刷新、图标、Git 信息。

use super::lock_err;
use crate::i18n::{t, t_params};
use crate::model::{CreateProjectInput, GitInfo, Project};
use crate::parsers::pick_engine_for_project;
use crate::projects::{
    create_project, load_icon_data_url, project_sizes_parallel, read_project_at,
    refresh_projects_parallel, scan_roots,
};
use crate::state::Ctx;
use crate::sys::run_ok;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn projects_list(state: State<'_, Arc<Ctx>>) -> Result<Vec<Project>, String> {
    let ctx = Arc::clone(&state);
    // 逐个项目 stat project.godot 属于磁盘 I/O，放到阻塞线程，别卡住 IPC / 界面
    tokio::task::spawn_blocking(move || -> Result<Vec<Project>, String> {
        let mut projects = ctx.db.lock().map_err(|_| lock_err())?.projects();
        for project in projects.iter_mut() {
            project.missing = !Path::new(&project.path).join("project.godot").exists();
        }
        Ok(projects)
    })
    .await
    .map_err(|e| e.to_string())?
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
        db.flush();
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
        db.flush();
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

    let engines = ctx.db.lock().map_err(|_| lock_err())?.engines();
    let flag = Arc::clone(&cancel);
    let found = tokio::task::spawn_blocking(move || scan_roots(&roots, &engines, &flag))
        .await
        .map_err(|e| e.to_string())??;

    let mut added = 0usize;
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        // 建 id → 下标索引：扫描大目录时避免每个项目都线性 find 一遍导致 O(n²)
        let mut index: HashMap<String, usize> = db
            .data
            .projects
            .iter()
            .enumerate()
            .map(|(i, p)| (p.id.clone(), i))
            .collect();
        for project in found {
            match index.get(&project.id).copied() {
                Some(i) => {
                    let existing = &db.data.projects[i];
                    let mut merged = project;
                    merged.tags = existing.tags.clone();
                    merged.favorite = existing.favorite;
                    // 启动参数只存在 Hub 里，重扫一遍不该把它冲掉
                    merged.args = existing.args.clone();
                    if existing.engine_locked == Some(true) {
                        merged.engine_id = existing.engine_id.clone();
                    }
                    merged.engine_locked = Some(existing.engine_locked.unwrap_or(false));
                    merged.open_count = existing.open_count;
                    merged.last_opened_at = existing.last_opened_at;
                    merged.added_at = existing.added_at;
                    db.data.projects[i] = merged;
                }
                None => {
                    index.insert(project.id.clone(), db.data.projects.len());
                    db.data.projects.push(project);
                    added += 1;
                }
            }
        }
        // 整轮扫描结束只落盘一次，而不是每扫到一个项目就重写整份配置
        if added > 0 || !db.data.projects.is_empty() {
            db.flush();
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
    let exists = {
        let db = ctx.db.lock().map_err(|_| lock_err())?;
        db.data.projects.iter().any(|p| p.id == id)
    };
    if !exists {
        return Ok(false);
    }
    if ctx.launcher.is_project_running(&id).is_some() {
        return Err(t("项目正在运行，请先关闭编辑器或终止进程"));
    }
    // 只取消登记：磁盘上的项目文件保持不动
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        db.remove_project(&id);
        db.flush();
    }
    ctx.notify_change();
    Ok(true)
}

#[tauri::command]
pub async fn project_delete(state: State<'_, Arc<Ctx>>, id: String) -> Result<bool, String> {
    let ctx = Arc::clone(&state);
    let project = {
        let db = ctx.db.lock().map_err(|_| lock_err())?;
        db.data
            .projects
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or_else(|| t("项目已不在列表中"))?
    };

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
        {
            let mut db = ctx.db.lock().map_err(|_| lock_err())?;
            db.remove_project(&id);
            db.flush();
        }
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

    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        db.remove_project(&id);
        db.flush();
    }
    ctx.notify_change();
    Ok(true)
}

#[tauri::command]
pub async fn project_refresh(state: State<'_, Arc<Ctx>>) -> Result<Vec<Project>, String> {
    let ctx = Arc::clone(&state);
    // 先在锁内取快照，磁盘读取放在锁外并行做，避免刷新期间卡住其它命令和界面
    let (snapshot, engines) = {
        let db = ctx.db.lock().map_err(|_| lock_err())?;
        (db.data.projects.clone(), db.engines())
    };
    let ctx_for_task = Arc::clone(&ctx);
    let updated = tokio::task::spawn_blocking(move || refresh_projects_parallel(&snapshot, &engines))
        .await
        .map_err(|e| e.to_string())?;

    let projects = {
        let mut db = ctx_for_task.db.lock().map_err(|_| lock_err())?;
        for refreshed in updated {
            if let Some(slot) = db.data.projects.iter_mut().find(|p| p.id == refreshed.id) {
                // 只覆盖磁盘检测字段，保留刷新期间用户可能改过的标签 / 收藏 / 启动参数 / 手动绑定
                slot.name = refreshed.name;
                slot.detected = refreshed.detected;
                slot.missing = refreshed.missing;
                if refreshed.has_icon {
                    slot.has_icon = true;
                }
                if slot.engine_locked != Some(true) {
                    slot.engine_id = refreshed.engine_id;
                }
            }
        }
        db.flush();
        db.projects()
    };
    ctx.notify_change();
    Ok(projects)
}

/// 按需批量拉取项目图标（data URL）：图标不进 Project 结构，也不随 evt:changed 广播；
/// 只返回确实登记在册的项目，避免被当成任意文件读取入口
#[tauri::command]
pub async fn project_icons(
    state: State<'_, Arc<Ctx>>,
    ids: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    let ctx = Arc::clone(&state);
    // 读图标缓存文件是磁盘 I/O，放到阻塞线程；锁内只挑出本次请求的 id，不整表克隆项目
    tokio::task::spawn_blocking(move || -> Result<HashMap<String, String>, String> {
        let wanted: HashSet<String> = ids.into_iter().collect();
        let known: Vec<String> = {
            let db = ctx.db.lock().map_err(|_| lock_err())?;
            db.data
                .projects
                .iter()
                .filter(|project| wanted.contains(&project.id))
                .map(|project| project.id.clone())
                .collect()
        };
        let mut icons = HashMap::new();
        for id in known {
            if let Some(data_url) = load_icon_data_url(&id) {
                icons.insert(id, data_url);
            }
        }
        Ok(icons)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 按项目 id 统计占用空间（跳过 .godot / .git 等生成目录）；只统计登记在册的项目
#[tauri::command]
pub async fn project_sizes(
    state: State<'_, Arc<Ctx>>,
    ids: Vec<String>,
) -> Result<HashMap<String, u64>, String> {
    let wanted: HashSet<String> = ids.into_iter().collect();
    let targets: Vec<(String, PathBuf)> = {
        let db = state.db.lock().map_err(|_| lock_err())?;
        db.data
            .projects
            .iter()
            .filter(|project| wanted.contains(&project.id))
            .map(|project| (project.id.clone(), PathBuf::from(&project.path)))
            .collect()
    };

    tokio::task::spawn_blocking(move || project_sizes_parallel(&targets))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn project_reveal(state: State<'_, Arc<Ctx>>, id: String) -> Result<(), String> {
    let path = {
        let db = state.db.lock().map_err(|_| lock_err())?;
        db.data
            .projects
            .iter()
            .find(|p| p.id == id)
            .map(|p| p.path.clone())
    };
    if let Some(path) = path {
        let _ = tauri_plugin_opener::open_path(path, None::<&str>);
    }
    Ok(())
}

#[tauri::command]
pub async fn project_git(state: State<'_, Arc<Ctx>>, id: String) -> Result<Option<GitInfo>, String> {
    let Some(path) = ({
        let db = state.db.lock().map_err(|_| lock_err())?;
        db.data
            .projects
            .iter()
            .find(|p| p.id == id)
            .map(|project| project.path.clone())
    }) else {
        return Ok(None);
    };
    // 三条 git 命令互不依赖：同一个阻塞任务里并行跑，三次进程启动只花一份等待时间
    let (branch, status, remote) = tokio::task::spawn_blocking(move || {
        let path = path.as_str();
        std::thread::scope(|scope| {
            let branch = scope.spawn(move || {
                run_ok("git", &["-C", path, "rev-parse", "--abbrev-ref", "HEAD"], 6_000)
            });
            let status = scope.spawn(move || {
                run_ok("git", &["-C", path, "status", "--porcelain"], 8_000)
            });
            let remote = scope.spawn(move || {
                run_ok("git", &["-C", path, "remote", "get-url", "origin"], 6_000)
            });
            let empty = || crate::sys::Capture {
                code: None,
                stdout: String::new(),
                stderr: String::new(),
            };
            (
                branch.join().unwrap_or_else(|_| empty()),
                status.join().unwrap_or_else(|_| empty()),
                remote.join().unwrap_or_else(|_| empty()),
            )
        })
    })
    .await
    .map_err(|e| e.to_string())?;
    if branch.code.unwrap_or(1) != 0 {
        return Ok(None);
    }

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