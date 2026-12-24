//! 项目扫描 / 新建 / 刷新。

use crate::i18n::{t, t1};
use crate::model::{CreateProjectInput, Engine, Project};
use crate::parsers::{parse_project_godot, pick_engine_for_project};
use crate::sys::now_ms;
use base64::Engine as _;
use sha1::{Digest, Sha1};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

const SKIP_DIRS: [&str; 9] = [
    ".godot",
    ".git",
    ".import",
    "node_modules",
    ".svn",
    "build",
    "dist",
    "target",
    "release",
];

/// 固定扫描上限：命中 project.godot 后不再向项目内部递归，因此实际常见层级远低于此值
const MAX_SCAN_DEPTH: u32 = 6;

/// 统计项目占用时跳过的生成 / 缓存目录：避免把 .godot 导入缓存和 .git 历史算进项目体积
const SIZE_SKIP_DIRS: [&str; 6] = [".godot", ".import", ".git", ".svn", "node_modules", "target"];

pub fn project_size_bytes(root: &Path) -> u64 {
    if !root.is_dir() {
        return 0;
    }
    let mut total = 0u64;
    let mut pending: Vec<PathBuf> = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            // 一次 metadata 同时拿到类型和大小；符号链接直接跳过，避免统计外溢或循环
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                let file_name = entry.file_name();
                let name = file_name.to_string_lossy();
                if name.starts_with('.') || SIZE_SKIP_DIRS.contains(&name.as_ref()) {
                    continue;
                }
                pending.push(entry.path());
            } else if meta.is_file() {
                total = total.saturating_add(meta.len());
            }
        }
    }
    total
}

/// 最多用 4 个线程并行处理批量磁盘任务（统计体积 / 刷新项目），避免项目多时串行排队
const IO_THREADS: usize = 4;

/// 用固定数量的工作线程消费任务下标，结果按任务下标放回，顺序稳定
fn parallel_map<T, R, F>(items: &[T], worker: F) -> Vec<R>
where
    T: Sync,
    R: Send,
    F: Fn(&T) -> R + Sync,
{
    if items.is_empty() {
        return Vec::new();
    }
    let slots: Mutex<Vec<Option<R>>> =
        Mutex::new((0..items.len()).map(|_| None).collect());
    let threads = items.len().min(IO_THREADS);
    let next = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| loop {
                let index = next.fetch_add(1, Ordering::Relaxed);
                if index >= items.len() {
                    break;
                }
                let value = worker(&items[index]);
                if let Ok(mut slots) = slots.lock() {
                    slots[index] = Some(value);
                }
            });
        }
    });
    slots
        .into_inner()
        .map(|slots| slots.into_iter().flatten().collect())
        .unwrap_or_default()
}

/// 批量统计多个项目占用：项目间并行，单项目内部仍深度优先顺序遍历
pub fn project_sizes_parallel(targets: &[(String, PathBuf)]) -> HashMap<String, u64> {
    let results = parallel_map(targets, |(id, path)| {
        (id.clone(), project_size_bytes(path))
    });
    results.into_iter().collect()
}

/// 批量刷新项目：磁盘读取放到最多 4 个线程并行，返回顺序与输入一致
pub fn refresh_projects_parallel(projects: &[Project], engines: &[Engine]) -> Vec<Project> {
    parallel_map(projects, |project| refresh_project(project, engines))
}

pub fn project_id_for(path: &str) -> String {
    let mut hasher = Sha1::new();
    hasher.update(path.to_lowercase().as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest.iter().map(|b| format!("{:02x}", b)).collect();
    format!("p-{}", &hex[..12])
}

/// 项目图标缓存目录：数据 URL 按项目 id 落成单独文件，
/// 不写进 godothub.json，也不随 evt:changed 每次广播
pub fn icon_cache_dir() -> PathBuf {
    crate::paths::app_data_dir().join("icons")
}

/// 只允许字母数字和 `-` 作为文件名，杜绝路径穿越
fn icon_cache_file(project_id: &str) -> Option<PathBuf> {
    if project_id.is_empty()
        || !project_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return None;
    }
    Some(icon_cache_dir().join(project_id))
}

pub fn store_icon_data_url(project_id: &str, data_url: &str) {
    let Some(file) = icon_cache_file(project_id) else {
        return;
    };
    // 内容没变就不重写，避免每次扫描都刷盘
    if fs::read_to_string(&file).map(|old| old == data_url).unwrap_or(false) {
        return;
    }
    let _ = fs::create_dir_all(icon_cache_dir());
    let tmp = file.with_extension("tmp");
    if fs::write(&tmp, data_url).is_ok() {
        let _ = fs::rename(&tmp, &file);
    }
}

pub fn load_icon_data_url(project_id: &str) -> Option<String> {
    let file = icon_cache_file(project_id)?;
    fs::read_to_string(file)
        .ok()
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
}

pub fn remove_icon(project_id: &str) {
    if let Some(file) = icon_cache_file(project_id) {
        let _ = fs::remove_file(file);
    }
}

/// 旧版把图标 data URL 直接存在 godothub.json 的 iconDataUrl 字段里：
/// 加载时迁移到图标缓存目录并打上 hasIcon 标记，下次 flush 就把大字段从配置里清掉
pub fn migrate_legacy_icons(raw: Option<&serde_json::Value>, projects: &mut [Project]) -> bool {
    let Some(list) = raw.and_then(|value| value.as_array()) else {
        return false;
    };
    let mut migrated = false;
    for item in list {
        let Some(id) = item.get("id").and_then(|v| v.as_str()) else {
            continue;
        };
        let Some(data_url) = item.get("iconDataUrl").and_then(|v| v.as_str()) else {
            continue;
        };
        if !data_url.starts_with("data:") {
            continue;
        }
        if load_icon_data_url(id).is_none() {
            store_icon_data_url(id, data_url);
        }
        if let Some(project) = projects.iter_mut().find(|project| project.id == id) {
            project.has_icon = true;
        }
        migrated = true;
    }
    migrated
}

fn icon_to_data_url(dir: &Path, icon_path: Option<&str>) -> Option<String> {
    let icon_path = icon_path?;
    let relative = icon_path.strip_prefix("res://").unwrap_or(icon_path);
    let full = dir.join(relative);
    let meta = fs::metadata(&full).ok()?;
    if meta.len() > 512 * 1024 {
        return None;
    }
    let ext = full
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let mime = match ext.as_str() {
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "webp" => "image/webp",
        "jpg" | "jpeg" => "image/jpeg",
        _ => return None,
    };
    let bytes = fs::read(&full).ok()?;
    Some(format!(
        "data:{};base64,{}",
        mime,
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

pub fn read_project_at(dir: &Path, engines: &[Engine]) -> Option<Project> {
    let file = dir.join("project.godot");
    if !file.exists() {
        return None;
    }
    let text = fs::read_to_string(&file).ok()?;
    let info = parse_project_godot(&text);

    let name = if info.name.is_empty() {
        dir.file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default()
    } else {
        info.name.clone()
    };

    let suggested = pick_engine_for_project(engines, info.version.as_deref(), info.dotnet);
    let id = project_id_for(&dir.to_string_lossy());
    let has_icon = match icon_to_data_url(dir, info.icon.as_deref()) {
        Some(data_url) => {
            store_icon_data_url(&id, &data_url);
            true
        }
        None => false,
    };

    Some(Project {
        id,
        path: dir.to_string_lossy().to_string(),
        name,
        engine_id: suggested.map(|e| e.id),
        engine_locked: Some(false),
        detected: crate::model::DetectedProjectInfo {
            version: info.version.clone(),
            renderer: info.renderer.clone(),
            dotnet: info.dotnet,
        },
        tags: Vec::new(),
        favorite: false,
        args: None,
        has_icon,
        last_opened_at: None,
        open_count: 0,
        missing: false,
        added_at: now_ms(),
    })
}

#[derive(Debug)]
pub struct ScanCancelled;

/// 在指定根目录下递归查找 project.godot
pub fn find_project_dirs(
    root: &Path,
    cancel: &std::sync::atomic::AtomicBool,
) -> Result<Vec<PathBuf>, ScanCancelled> {
    let mut dirs = Vec::new();
    let mut pending: Vec<(PathBuf, u32)> = vec![(root.to_path_buf(), 0)];

    while let Some((dir, depth)) = pending.pop() {
        if cancel.load(Ordering::Relaxed) {
            return Err(ScanCancelled);
        }
        if dir.join("project.godot").is_file() {
            dirs.push(dir);
            continue;
        }
        if depth >= MAX_SCAN_DEPTH {
            continue;
        }
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            // 先判断类型再取文件名：普通文件（占绝大多数）不产生任何字符串分配
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if !file_type.is_dir() {
                continue;
            }
            let file_name = entry.file_name();
            let name = file_name.to_string_lossy();
            if name.starts_with('.') || SKIP_DIRS.contains(&name.as_ref()) {
                continue;
            }
            pending.push((entry.path(), depth + 1));
        }
    }
    Ok(dirs)
}

pub fn scan_roots(
    roots: &[String],
    engines: &[Engine],
    cancel: &std::sync::atomic::AtomicBool,
) -> Result<Vec<Project>, String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut projects = Vec::new();

    for root in roots {
        let path = Path::new(root);
        if !path.exists() {
            continue;
        }
        let dirs = find_project_dirs(path, cancel).map_err(|_| t("扫描已取消"))?;
        for dir in dirs {
            let key = dir.to_string_lossy().to_lowercase();
            if !seen.insert(key) {
                continue;
            }
            if let Some(project) = read_project_at(&dir, engines) {
                projects.push(project);
            }
        }
    }
    Ok(projects)
}

/// 刷新已有项目：更新缺失状态与检测信息，保留用户数据（标签/收藏/引擎绑定）
pub fn refresh_project(project: &Project, engines: &[Engine]) -> Project {
    let dir = Path::new(&project.path);
    if !dir.join("project.godot").exists() {
        let mut next = project.clone();
        next.missing = true;
        return next;
    }
    let reread = match read_project_at(dir, engines) {
        Some(value) => value,
        None => {
            let mut next = project.clone();
            next.missing = true;
            return next;
        }
    };

    let mut next = project.clone();
    next.name = reread.name;
    next.detected = reread.detected;
    if reread.has_icon {
        next.has_icon = true;
    }
    if project.engine_locked != Some(true) {
        next.engine_id = reread.engine_id;
    }
    next.missing = false;
    next
}

const NAME_ILLEGAL: [char; 9] = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];

fn minor_of(version: &str) -> String {
    let parts: Vec<&str> = version.split('.').collect();
    if parts.len() >= 2 {
        format!("{}.{}", parts[0], parts[1])
    } else {
        version.to_string()
    }
}

fn project_file(
    name: &str,
    engine_version: &str,
    renderer: &str,
    template: &str,
    dotnet: bool,
) -> String {
    let major3 = engine_version.starts_with('3');
    let features = [minor_of(engine_version), renderer.to_string()];
    let mut lines: Vec<String> = vec![
        "; Engine configuration file.".into(),
        t("; 由 Godot Hub 创建，之后请用编辑器修改。"),
        String::new(),
        format!("config_version={}", if major3 { 4 } else { 5 }),
        String::new(),
        "[application]".into(),
        String::new(),
        format!("config/name=\"{}\"", name),
    ];
    if template != "empty" {
        lines.push("run/main_scene=\"res://scenes/main.tscn\"".into());
    }
    let quoted: Vec<String> = features.iter().map(|f| format!("\"{}\"", f)).collect();
    lines.push(format!(
        "config/features=PackedStringArray({})",
        quoted.join(", ")
    ));
    lines.push(String::new());

    if dotnet {
        lines.push("[dotnet]".into());
        lines.push(String::new());
        lines.push(format!("project/assembly_name=\"{}\"", name));
        lines.push(String::new());
    }

    let method = match renderer {
        "Forward Plus" => Some("forward_plus"),
        "Mobile" => Some("mobile"),
        "Compatibility" => Some("gl_compatibility"),
        _ => None,
    };
    if let Some(method) = method {
        lines.push("[rendering]".into());
        lines.push(String::new());
        lines.push(format!("renderer/rendering_method=\"{}\"", method));
        lines.push(String::new());
    }

    let mut out = lines.join("\n");
    out.push('\n');
    out
}

fn scene_file(template: &str, engine_version: &str) -> String {
    let format = if engine_version.starts_with('3') { 2 } else { 3 };
    if template == "3d" {
        [
            format!("[gd_scene format={}]", format),
            String::new(),
            "[node name=\"Main\" type=\"Node3D\"]".into(),
            String::new(),
            "[node name=\"Camera3D\" type=\"Camera3D\" parent=\".\"]".into(),
            "transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 4)".into(),
            String::new(),
        ]
        .join("\n")
    } else {
        [
            format!("[gd_scene format={}]", format),
            String::new(),
            "[node name=\"Main\" type=\"Node2D\"]".into(),
            String::new(),
            "[node name=\"Camera2D\" type=\"Camera2D\" parent=\".\"]".into(),
            String::new(),
        ]
        .join("\n")
    }
}

/// 在 parentDir/name 下生成一个最小可打开的 Godot 项目
pub fn create_project(input: &CreateProjectInput, engines: &[Engine]) -> Result<Project, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(t("请填写项目名称"));
    }
    if name.chars().any(|c| NAME_ILLEGAL.contains(&c)) || name.chars().any(|c| (c as u32) < 0x20)
    {
        return Err(t("项目名称不能包含 < > : \" / \\ | ? * 等字符"));
    }
    if !Path::new(&input.parent_dir).is_absolute() {
        return Err(t("项目位置必须是绝对路径"));
    }

    let engine = engines
        .iter()
        .find(|item| item.id == input.engine_id)
        .ok_or_else(|| t("请选择用来创建的引擎版本"))?;
    if input.dotnet && engine.flavor != "mono" {
        return Err(t("该引擎不是 .NET 版，无法创建 C# 项目"));
    }

    let target = Path::new(&input.parent_dir).join(&name);
    if target.exists() {
        let count = fs::read_dir(&target).map(|e| e.count()).unwrap_or(0);
        if count > 0 {
            return Err(t1(
                "目录已存在且不为空：{path}",
                "path",
                target.to_string_lossy(),
            ));
        }
    } else {
        fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    }

    fs::write(
        target.join("project.godot"),
        project_file(
            &name,
            &engine.version,
            &input.renderer,
            &input.template,
            input.dotnet,
        ),
    )
    .map_err(|e| e.to_string())?;
    fs::write(target.join(".gitignore"), ".godot/\n").map_err(|e| e.to_string())?;

    if input.template != "empty" {
        fs::create_dir_all(target.join("scenes")).map_err(|e| e.to_string())?;
        fs::write(
            target.join("scenes").join("main.tscn"),
            scene_file(&input.template, &engine.version),
        )
        .map_err(|e| e.to_string())?;
    }

    let project = read_project_at(&target, engines)
        .ok_or_else(|| t("项目创建后无法读取 project.godot"))?;
    let mut project = project;
    project.engine_id = Some(engine.id.clone());
    Ok(project)
}