//! 设置读写、系统文件/文件夹选择、数据位置迁移与路径打开。

use super::install::normalize_components_root;
use super::lock_err;
use crate::i18n::{t, t1, t_params};
use crate::model::Settings;
use crate::paths::{
    app_data_dir, default_app_data_dir, default_engines_dir, default_godot_config_dir, engines_dir,
    godot_config_dir, godot_config_is_custom, set_components_root, set_data_root, set_engines_root,
    set_godot_config_root,
};
use crate::state::Ctx;
use crate::sys::{copy_dir, dir_size, is_inside_dir, same_dir};
use crate::update::{check_update as fetch_update, ensure_https, UpdateInfo};
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RootChangeResult {
    pub from: String,
    pub to: String,
    pub moved_bytes: u64,
}

/// 校验一个用户选择的绝对目录：存在 / 可创建、可写
fn normalize_dir(root: &str, empty_message: &str) -> Result<PathBuf, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err(t(empty_message));
    }
    let target = PathBuf::from(trimmed);
    if !target.is_absolute() {
        return Err(t("位置必须是绝对路径"));
    }
    fs::create_dir_all(&target).map_err(|error| t1("该位置不可写：{error}", "error", error))?;
    let probe = target.join(".godothub-write-test");
    fs::write(&probe, "ok").map_err(|error| t1("该位置不可写：{error}", "error", error))?;
    let _ = fs::remove_file(&probe);
    Ok(target)
}

fn dir_has_entries(path: &Path, ignore: &[&str]) -> bool {
    let Ok(entries) = fs::read_dir(path) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let name = entry.file_name().to_string_lossy().to_string();
        !ignore.contains(&name.as_str())
    })
}

fn copy_entry(source: &Path, target: &Path) -> std::io::Result<()> {
    let meta = fs::symlink_metadata(source)?;
    if meta.is_dir() {
        copy_dir(source, target)
    } else {
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(source, target)?;
        Ok(())
    }
}

fn copy_top_level(from: &Path, to: &Path) -> Result<u64, String> {
    fs::create_dir_all(to).map_err(|error| error.to_string())?;
    let mut total = 0u64;
    let entries = fs::read_dir(from).map_err(|error| error.to_string())?;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let source = entry.path();
        let target = to.join(&name);
        copy_entry(&source, &target).map_err(|error| {
            let _ = fs::remove_dir_all(to);
            t_params(
                "迁移 {name} 失败：{error}",
                &[
                    ("name", name.to_string_lossy().to_string()),
                    ("error", error.to_string()),
                ],
            )
        })?;
        total = total.saturating_add(if target.is_dir() {
            dir_size(&target)
        } else {
            fs::metadata(&target).map(|m| m.len()).unwrap_or(0)
        });
    }
    Ok(total)
}

fn remove_entries_except(path: &Path, keep: &[&str]) {
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if keep.contains(&name.as_str()) {
                continue;
            }
            let target = entry.path();
            if target.is_dir() {
                let _ = fs::remove_dir_all(&target);
            } else {
                let _ = fs::remove_file(&target);
            }
        }
    }
}

fn has_active_jobs(ctx: &Ctx) -> bool {
    ctx.jobs.list().iter().any(|job| {
        !matches!(
            job.state.as_str(),
            "done" | "failed" | "cancelled" | "canceled"
        )
    })
}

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
    if let Some(root) = patch.get("enginesRoot").and_then(|v| v.as_str()) {
        set_engines_root(root);
    }
    if let Some(root) = patch.get("godotConfigRoot").and_then(|v| v.as_str()) {
        set_godot_config_root(root);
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

/// 迁移「配置与索引」目录：godothub.json、store 缓存、图标一起搬走；root 为空表示恢复默认位置
#[tauri::command]
pub async fn data_root_change(
    state: State<'_, Arc<Ctx>>,
    root: String,
) -> Result<RootChangeResult, String> {
    let ctx = Arc::clone(&state);
    if has_active_jobs(&ctx) {
        return Err(t("请先等待或取消正在进行的下载任务，再更改数据目录"));
    }
    let default_root = default_app_data_dir();
    let to = if root.trim().is_empty() {
        default_root.clone()
    } else {
        normalize_dir(&root, "请选择数据目录")?
    };
    let from = app_data_dir();
    if same_dir(&from.to_string_lossy(), &to.to_string_lossy()) {
        return Ok(RootChangeResult {
            from: from.to_string_lossy().to_string(),
            to: to.to_string_lossy().to_string(),
            moved_bytes: 0,
        });
    }
    if is_inside_dir(&to.to_string_lossy(), &from) || is_inside_dir(&from.to_string_lossy(), &to)
    {
        return Err(t("新位置不能位于旧目录内部（或反过来）"));
    }
    let is_default_target = same_dir(&to.to_string_lossy(), &default_root.to_string_lossy());
    if to.exists() && dir_has_entries(&to, if is_default_target { &["data-root.txt"] } else { &[] })
    {
        return Err(t("目标目录必须为空，请换一个空文件夹"));
    }

    let from_task = from.clone();
    let to_task = to.clone();
    let default_task = default_root.clone();
    let from_is_default = same_dir(
        &from_task.to_string_lossy(),
        &default_task.to_string_lossy(),
    );
    let moved_bytes = tokio::task::spawn_blocking(move || -> Result<u64, String> {
        let mut total = 0u64;
        if from_task.exists() {
            let entries = fs::read_dir(&from_task).map_err(|error| error.to_string())?;
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if from_is_default && name == "data-root.txt" {
                    continue;
                }
                let source = entry.path();
                let target = to_task.join(&name);
                copy_entry(&source, &target).map_err(|error| {
                    let _ = fs::remove_dir_all(&to_task);
                    t_params(
                        "迁移 {name} 失败：{error}",
                        &[("name", name.clone()), ("error", error.to_string())],
                    )
                })?;
                total = total.saturating_add(if target.is_dir() {
                    dir_size(&target)
                } else {
                    fs::metadata(&target).map(|m| m.len()).unwrap_or(0)
                });
            }
            remove_entries_except(&from_task, if from_is_default { &["data-root.txt"] } else { &[] });
        }
        Ok(total)
    })
    .await
    .map_err(|error| error.to_string())??;

    let to_text = to.to_string_lossy().to_string();
    let applied = set_data_root(if is_default_target { "" } else { &to_text })?;
    let new_file = applied.join("godothub.json");
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        db.relocate(new_file);
        db.flush();
    }
    ctx.notify_change();
    Ok(RootChangeResult {
        from: from.to_string_lossy().to_string(),
        to: applied.to_string_lossy().to_string(),
        moved_bytes,
    })
}

fn remap_engine_path(old: &str, from: &Path, to: &Path) -> String {
    Path::new(old)
        .strip_prefix(from)
        .map(|rest| to.join(rest).to_string_lossy().to_string())
        .unwrap_or_else(|_| old.to_string())
}

/// 迁移「引擎安装库」：move_existing 时连同已下载引擎一起搬走，并同步更新登记路径
#[tauri::command]
pub async fn engines_root_change(
    state: State<'_, Arc<Ctx>>,
    root: String,
    move_existing: Option<bool>,
) -> Result<RootChangeResult, String> {
    let ctx = Arc::clone(&state);
    if has_active_jobs(&ctx) {
        return Err(t("请先等待或取消正在进行的下载任务，再更改引擎安装库"));
    }
    let default_root = default_engines_dir();
    let resetting = root.trim().is_empty()
        || same_dir(&root, &default_root.to_string_lossy());
    let to = if resetting {
        default_root.clone()
    } else {
        normalize_dir(&root, "请选择引擎安装库位置")?
    };
    let from = engines_dir();
    if same_dir(&from.to_string_lossy(), &to.to_string_lossy()) {
        return Ok(RootChangeResult {
            from: from.to_string_lossy().to_string(),
            to: to.to_string_lossy().to_string(),
            moved_bytes: 0,
        });
    }
    if is_inside_dir(&to.to_string_lossy(), &from) || is_inside_dir(&from.to_string_lossy(), &to)
    {
        return Err(t("新位置不能位于旧目录内部（或反过来）"));
    }

    let move_existing = move_existing.unwrap_or(false);
    let has_old_entries = from.exists() && dir_has_entries(&from, &[]);
    if move_existing && has_old_entries && to.exists() && dir_has_entries(&to, &[]) {
        return Err(t("目标目录必须为空，请换一个空文件夹"));
    }

    let mut moved_bytes = 0u64;
    if move_existing && has_old_entries {
        let from_task = from.clone();
        let to_task = to.clone();
        moved_bytes = tokio::task::spawn_blocking(move || -> Result<u64, String> {
            let total = copy_top_level(&from_task, &to_task)?;
            remove_entries_except(&from_task, &[]);
            Ok(total)
        })
        .await
        .map_err(|error| error.to_string())??;

        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        for engine in db.data.engines.iter_mut() {
            engine.exe_path = remap_engine_path(&engine.exe_path, &from, &to);
            if let Some(console) = engine.console_path.as_mut() {
                *console = remap_engine_path(console, &from, &to);
            }
        }
    }

    let to_text = to.to_string_lossy().to_string();
    set_engines_root(if resetting { "" } else { &to_text });
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        let stored = if resetting {
            "".to_string()
        } else {
            to.to_string_lossy().to_string()
        };
        db.update_settings(&serde_json::json!({ "enginesRoot": stored }));
        db.flush();
    }
    ctx.notify_change();
    Ok(RootChangeResult {
        from: from.to_string_lossy().to_string(),
        to: to.to_string_lossy().to_string(),
        moved_bytes,
    })
}

fn is_dir_link(path: &Path) -> bool {
    fs::read_link(path).is_ok()
}

fn remove_dir_link(path: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        fs::remove_dir(path)
    }
    #[cfg(not(windows))]
    {
        fs::remove_file(path)
    }
}

fn create_dir_link(target: &Path, link: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use std::process::{Command, Stdio};
        let line = format!(
            "mklink /J \"{}\" \"{}\"",
            link.display(),
            target.display()
        );
        let status = Command::new("cmd")
            .arg("/C")
            .raw_arg(line)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|error| error.to_string())?;
        if status.success() {
            return Ok(());
        }
        std::os::windows::fs::symlink_dir(target, link).map_err(|error| error.to_string())
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, link).map_err(|error| error.to_string())
    }
}

/// 迁移「Godot 配置目录」：把目录搬到新位置，并在 Godot 默认路径留一个目录链接（Windows junction / macOS symlink），
/// 这样 Godot 编辑器与 Hub 写入导出模板、编辑器设置时看到的始终是同一份数据。root 为空表示恢复默认位置。
#[tauri::command]
pub async fn godot_config_root_change(
    state: State<'_, Arc<Ctx>>,
    root: String,
) -> Result<RootChangeResult, String> {
    let ctx = Arc::clone(&state);
    let default_dir = default_godot_config_dir();
    let current_dir = godot_config_dir();
    let resetting =
        root.trim().is_empty() || same_dir(&root, &default_dir.to_string_lossy());
    let target = if resetting {
        default_dir.clone()
    } else {
        let dir = normalize_dir(&root, "请选择 Godot 配置目录")?;
        if same_dir(&dir.to_string_lossy(), &default_dir.to_string_lossy()) {
            return godot_config_reset(ctx, current_dir, default_dir).await;
        }
        dir
    };

    if !resetting {
        if is_inside_dir(&target.to_string_lossy(), &default_dir)
            || is_inside_dir(&default_dir.to_string_lossy(), &target)
        {
            return Err(t("新位置不能位于 Godot 默认配置目录内部（或反过来）"));
        }
        if godot_config_is_custom()
            && same_dir(&current_dir.to_string_lossy(), &target.to_string_lossy())
        {
            return Ok(RootChangeResult {
                from: current_dir.to_string_lossy().to_string(),
                to: target.to_string_lossy().to_string(),
                moved_bytes: 0,
            });
        }
    }

    if resetting {
        return godot_config_reset(ctx, current_dir, default_dir).await;
    }

    // 把当前数据源里的内容搬到 target
    let source_dir: PathBuf;
    let default_is_link = is_dir_link(&default_dir);
    if default_is_link {
        source_dir = fs::read_link(&default_dir).unwrap_or_else(|_| current_dir.clone());
    } else {
        source_dir = default_dir.clone();
    }
    if same_dir(&target.to_string_lossy(), &source_dir.to_string_lossy()) {
        return Ok(RootChangeResult {
            from: current_dir.to_string_lossy().to_string(),
            to: target.to_string_lossy().to_string(),
            moved_bytes: 0,
        });
    }
    if source_dir.exists() && dir_has_entries(&source_dir, &[]) && dir_has_entries(&target, &[]) {
        return Err(t("目标目录必须为空，请换一个空文件夹"));
    }

    let source_task = source_dir.clone();
    let target_task = target.clone();
    let default_task = default_dir.clone();
    let target_is_default = same_dir(&target_task.to_string_lossy(), &default_task.to_string_lossy());
    let moved_bytes = tokio::task::spawn_blocking(move || -> Result<u64, String> {
        let mut total = 0u64;
        // 先把数据复制到目标目录
        if source_task.exists() && dir_has_entries(&source_task, &[]) {
            total = copy_top_level(&source_task, &target_task)?;
        } else {
            fs::create_dir_all(&target_task).map_err(|error| error.to_string())?;
        }

        // 把 Godot 默认路径替换成指向目标的目录链接
        if default_task.exists() || is_dir_link(&default_task) {
            if is_dir_link(&default_task) {
                remove_dir_link(&default_task).map_err(|error| error.to_string())?;
            } else if default_task.exists() {
                let backup = default_task.with_file_name(format!(
                    "Godot.godothub-old-{}",
                    std::process::id()
                ));
                let _ = fs::remove_dir_all(&backup);
                fs::rename(&default_task, &backup).map_err(|error| {
                    t1("备份原 Godot 配置目录失败：{error}", "error", error)
                })?;
                if let Err(error) = create_dir_link(&target_task, &default_task) {
                    let _ = fs::rename(&backup, &default_task);
                    let _ = if target_is_default {
                        Ok(())
                    } else {
                        fs::remove_dir_all(&target_task)
                    };
                    return Err(t1("创建目录链接失败：{error}", "error", error));
                }
                let _ = fs::remove_dir_all(&backup);
                return Ok(total);
            }
        }
        if let Err(error) = create_dir_link(&target_task, &default_task) {
            let _ = if target_is_default {
                Ok(())
            } else {
                fs::remove_dir_all(&target_task)
            };
            return Err(t1("创建目录链接失败：{error}", "error", error));
        }
        Ok(total)
    })
    .await
    .map_err(|error| error.to_string())??;

    // 旧自定义位置的内容已搬空，删掉空壳
    if !same_dir(
        &source_dir.to_string_lossy(),
        &default_dir.to_string_lossy(),
    ) && !same_dir(
        &source_dir.to_string_lossy(),
        &target.to_string_lossy(),
    ) {
        let _ = fs::remove_dir_all(&source_dir);
    }

    set_godot_config_root(&target.to_string_lossy());
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        db.update_settings(&serde_json::json!({
            "godotConfigRoot": target.to_string_lossy().to_string()
        }));
        db.flush();
    }
    ctx.notify_change();
    Ok(RootChangeResult {
        from: current_dir.to_string_lossy().to_string(),
        to: target.to_string_lossy().to_string(),
        moved_bytes,
    })
}

async fn godot_config_reset(
    ctx: Arc<Ctx>,
    current_dir: PathBuf,
    default_dir: PathBuf,
) -> Result<RootChangeResult, String> {
    let default_is_link = is_dir_link(&default_dir);
    if !godot_config_is_custom() && !default_is_link {
        return Ok(RootChangeResult {
            from: current_dir.to_string_lossy().to_string(),
            to: default_dir.to_string_lossy().to_string(),
            moved_bytes: 0,
        });
    }

    let current_task = current_dir.clone();
    let default_task = default_dir.clone();
    let moved_bytes = tokio::task::spawn_blocking(move || -> Result<u64, String> {
        let source = if is_dir_link(&default_task) {
            let resolved = fs::read_link(&default_task).unwrap_or_else(|_| current_task.clone());
            remove_dir_link(&default_task).map_err(|error| error.to_string())?;
            fs::create_dir_all(&default_task).map_err(|error| error.to_string())?;
            resolved
        } else if !default_task.exists() && current_task.exists() {
            fs::create_dir_all(&default_task).map_err(|error| error.to_string())?;
            current_task.clone()
        } else {
            return Ok(0);
        };
        if !same_dir(&source.to_string_lossy(), &default_task.to_string_lossy())
            && source.exists()
            && dir_has_entries(&source, &[])
        {
            if dir_has_entries(&default_task, &[]) {
                return Err(t("默认配置目录非空，无法自动迁回；请把文件手动移回默认目录"));
            }
            let total = copy_top_level(&source, &default_task)?;
            let _ = fs::remove_dir_all(&source);
            Ok(total)
        } else {
            Ok(0)
        }
    })
    .await
    .map_err(|error| error.to_string())??;

    set_godot_config_root("");
    {
        let mut db = ctx.db.lock().map_err(|_| lock_err())?;
        db.update_settings(&serde_json::json!({ "godotConfigRoot": "" }));
        db.flush();
    }
    ctx.notify_change();
    Ok(RootChangeResult {
        from: current_dir.to_string_lossy().to_string(),
        to: default_dir.to_string_lossy().to_string(),
        moved_bytes,
    })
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

#[tauri::command]
pub async fn update_check() -> Result<UpdateInfo, String> {
    fetch_update().await
}

#[tauri::command]
pub fn open_url(url: String) -> Result<bool, String> {
    ensure_https(&url)?;
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())?;
    Ok(true)
}