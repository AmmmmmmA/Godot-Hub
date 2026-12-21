//! 引擎发现与探测：找 exe、跑 `--version` 校验、算出引擎 id。

use crate::host::Host;
use crate::model::Engine;
use crate::parsers::{
    engine_slug, parse_engine_file_name, parse_engine_version_string, ParsedVersion,
};
use crate::paths::engines_dir;
use crate::sys::{dir_size, now_ms, read_dir, run_capture};
use std::collections::{HashMap, HashSet};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;

/// 各磁盘根下常见的 Godot 存放目录：Windows 不写死盘符，C/D/E 都试一遍
#[cfg(windows)]
fn godot_dirs_on_drives() -> Vec<PathBuf> {
    let mut found = Vec::new();
    for code in b'C'..=b'Z' {
        let candidate = PathBuf::from(format!("{}:\\Godot", code as char));
        if candidate.exists() {
            found.push(candidate);
        }
    }
    found
}

/// 各磁盘根下常见的 Godot 存放目录（Windows）
#[cfg(not(windows))]
fn godot_dirs_on_drives() -> Vec<PathBuf> {
    Vec::new()
}

/// macOS 的 .app 包里的可执行文件：Godot.app/Contents/MacOS/Godot
/// 不依赖权限位判断（压缩包解压后可能丢可执行位），找到后顺手补齐权限
#[allow(dead_code)]
pub fn app_bundle_executable(bundle: &Path) -> Option<PathBuf> {
    let macos = bundle.join("Contents").join("MacOS");
    let names = read_dir(&macos);
    let picked = names
        .iter()
        .find(|name| name.to_lowercase().starts_with("godot"))
        .cloned()
        .or_else(|| names.iter().find(|name| !name.starts_with('.') && macos.join(name).is_file()).cloned())?;
    let candidate = macos.join(picked);
    if !candidate.is_file() {
        return None;
    }
    crate::sys::ensure_executable(&candidate);
    Some(candidate)
}

/// 把用户选中/扫描到的路径归一成真正的引擎可执行文件：
/// macOS 选 .app 包时取包内二进制，Windows 原样返回
pub fn resolve_engine_path(path: &str) -> String {
    let p = Path::new(path);
    if p.is_dir() {
        #[cfg(target_os = "macos")]
        {
            if p.to_string_lossy().to_lowercase().ends_with(".app") {
                if let Some(exe) = app_bundle_executable(p) {
                    return exe.to_string_lossy().to_string();
                }
            }
        }
        if let Some(found) = find_godot_exes(p, 3).into_iter().next() {
            return found.to_string_lossy().to_string();
        }
    }
    path.to_string()
}

/// 引擎所在目录的顶层 .app 包（macOS 的引擎体积要算整个包；Windows 路径不含 .app 返回 None）
pub fn bundle_root(exe_path: &Path) -> Option<PathBuf> {
    let mut current = exe_path.parent()?;
    loop {
        if current
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase().ends_with(".app"))
            .unwrap_or(false)
        {
            return Some(current.to_path_buf());
        }
        current = current.parent()?;
    }
}

pub fn default_engine_roots(extra: &[String]) -> Vec<PathBuf> {
    let home = crate::paths::home_dir();
    let mut candidates: Vec<PathBuf> = vec![engines_dir()];

    #[cfg(windows)]
    {
        if let Ok(pf) = env::var("ProgramFiles") {
            candidates.push(PathBuf::from(pf).join("Godot"));
        }
        if let Ok(pf86) = env::var("ProgramFiles(x86)") {
            candidates.push(PathBuf::from(pf86).join("Godot"));
        }
        if let Ok(local) = env::var("LOCALAPPDATA") {
            candidates.push(PathBuf::from(local).join("Programs"));
        }
    }
    #[cfg(target_os = "macos")]
    {
        // 常见位置：/Applications、~/Applications、brew cask 的软链
        candidates.push(PathBuf::from("/Applications"));
        candidates.push(home.join("Applications"));
        candidates.push(PathBuf::from("/opt/homebrew/Caskroom"));
    }
    candidates.extend(godot_dirs_on_drives());
    candidates.push(home.join("Downloads"));
    candidates.push(home.join("Desktop"));
    candidates.push(home.join("Documents"));
    for item in extra {
        if !item.trim().is_empty() {
            candidates.push(PathBuf::from(item));
        }
    }

    let mut seen: HashSet<String> = HashSet::with_capacity(candidates.len());
    let mut result = Vec::with_capacity(candidates.len());
    for path in candidates {
        if !path.exists() {
            continue;
        }
        let key = path.to_string_lossy().to_lowercase();
        if !seen.insert(key) {
            continue;
        }
        result.push(path);
    }
    result
}

pub fn find_godot_exes(root: &Path, max_depth: u32) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = Vec::new();
    let mut seen: HashSet<PathBuf> = HashSet::new();

    fn walk(
        dir: &Path,
        depth: u32,
        max_depth: u32,
        found: &mut Vec<PathBuf>,
        seen: &mut HashSet<PathBuf>,
    ) {
        if depth > max_depth || !seen.insert(dir.to_path_buf()) {
            return;
        }

        for name in read_dir(dir) {
            if name.starts_with('.') || name == "node_modules" || name == "GodotSharp" {
                continue;
            }
            let full = dir.join(&name);
            match fs::metadata(&full) {
                Ok(meta) if meta.is_dir() => {
                    #[cfg(target_os = "macos")]
                    {
                        // .app 是包，直接看 Contents/MacOS，不再往包里深挖
                        if name.to_lowercase().ends_with(".app") {
                            if let Some(exe) = app_bundle_executable(&full) {
                                found.push(exe);
                            }
                            continue;
                        }
                    }
                    walk(&full, depth + 1, max_depth, found, seen);
                }
                Ok(_) => {
                    let lower = name.to_lowercase();
                    #[cfg(windows)]
                    {
                        if lower.starts_with("godot")
                            && lower.ends_with(".exe")
                            && !lower.ends_with("_console.exe")
                        {
                            found.push(full);
                            continue;
                        }
                    }
                    #[cfg(all(not(windows), not(target_os = "macos")))]
                    {
                        if lower == "godot" && crate::sys::is_executable(&full) {
                            found.push(full);
                            continue;
                        }
                    }
                    let _ = (&lower, &full);
                }
                Err(_) => continue,
            }
        }
    }

    walk(root, 0, max_depth, &mut found, &mut seen);
    found
}

/// 同目录下优先使用 *_console.exe，Windows 上才拿得到 stdout。
/// macOS 的 Godot.app/Contents/MacOS/Godot 直接跑就能拿到 stdout，不需要 console 变体。
pub fn find_console_variant(exe_path: &str) -> Option<String> {
    #[cfg(windows)]
    {
        let path = Path::new(exe_path);
        let dir = path.parent()?;
        let base = path.file_name()?.to_string_lossy().to_string();

        let explicit = dir.join(base.replace(".exe", "_console.exe"));
        if explicit.exists() {
            return Some(explicit.to_string_lossy().to_string());
        }

        if !exe_path.to_lowercase().ends_with(".exe") {
            return None;
        }
        let candidates: Vec<String> = read_dir(dir)
            .into_iter()
            .filter(|name| name.to_lowercase().ends_with("_console.exe"))
            .collect();
        if candidates.is_empty() {
            return None;
        }
        let prefer_mono = base.contains("mono");
        let picked = candidates
            .iter()
            .find(|name| name.contains("mono") == prefer_mono)
            .unwrap_or(&candidates[0])
            .clone();
        Some(dir.join(picked).to_string_lossy().to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = exe_path;
        None
    }
}

pub fn detect_platform() -> String {
    Host::current().id.to_string()
}

fn detect_arch(exe_path: &str) -> String {
    let lower = exe_path.to_lowercase();
    if lower.contains("arm64") {
        "arm64".into()
    } else if cfg!(target_os = "macos") {
        // 官方 macOS 版是 universal 二进制，路径里看不出来就按 universal 记
        if lower.contains("x86_64") || lower.contains("intel") {
            "x64".into()
        } else {
            "universal".into()
        }
    } else if lower.contains("win32") || (lower.contains("x86") && !lower.contains("x86_64")) {
        "x86".into()
    } else {
        "x64".into()
    }
}

pub struct ProbeResult {
    pub version: Option<String>,
    pub channel: String,
    pub flavor: String,
    pub verified: bool,
}

/// 跑一次 --version 拿真实版本；失败则回退文件名
pub fn probe_version(exe_path: &str) -> ProbeResult {
    let console = find_console_variant(exe_path).unwrap_or_else(|| exe_path.to_string());
    let capture = run_capture(&console, &["--version".to_string()], 12_000);
    let combined = format!("{}\n{}", capture.stdout, capture.stderr);
    if let Some(parsed) = parse_engine_version_string(&combined) {
        return ProbeResult {
            version: Some(parsed.version),
            channel: parsed.channel,
            flavor: parsed.flavor,
            verified: true,
        };
    }

    let file_name = Path::new(exe_path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    if let Some(ParsedVersion {
        version,
        channel,
        flavor,
    }) = parse_engine_file_name(&file_name)
    {
        return ProbeResult {
            version: Some(version),
            channel,
            flavor,
            verified: false,
        };
    }

    ProbeResult {
        version: None,
        channel: "stable".into(),
        flavor: if exe_path.to_lowercase().contains("mono") {
            "mono".into()
        } else {
            "standard".into()
        },
        verified: false,
    }
}

pub fn build_engine(exe_path: &str, source: &str) -> Engine {
    let probe = probe_version(exe_path);
    let version = probe.version.clone().unwrap_or_else(|| "0.0.0".into());
    let platform = detect_platform();
    let arch = detect_arch(exe_path);
    let id = engine_slug(&version, &probe.channel, &probe.flavor, &platform, &arch);
    let exe = Path::new(exe_path);
    let size = bundle_root(exe)
        .map(|root| dir_size(&root))
        .unwrap_or_else(|| exe.parent().map(dir_size).unwrap_or_default());

    Engine {
        id,
        version,
        channel: probe.channel,
        flavor: probe.flavor,
        platform,
        arch,
        exe_path: exe_path.to_string(),
        console_path: find_console_variant(exe_path),
        source: source.to_string(),
        verified: probe.verified,
        is_default: None,
        installed_at: now_ms(),
        size_bytes: size,
        is_missing: Some(!Path::new(exe_path).exists()),
    }
}

/// 并行探测多个引擎可执行文件（每次探测都要起一个 `--version` 进程），
/// 最多同时 4 路，结果按输入顺序回收，保证与串行扫描时顺序一致
fn probe_engines(paths: &[PathBuf], engines_root: &str) -> Vec<Engine> {
    let total = paths.len();
    if total == 0 {
        return Vec::new();
    }
    let workers = total.min(4);
    let next = AtomicUsize::new(0);
    let (tx, rx) = mpsc::channel::<(usize, Engine)>();

    std::thread::scope(|scope| {
        for _ in 0..workers {
            let tx = tx.clone();
            let next = &next;
            scope.spawn(move || loop {
                let index = next.fetch_add(1, Ordering::Relaxed);
                if index >= total {
                    break;
                }
                let text = paths[index].to_string_lossy().to_string();
                let source = if text.to_lowercase().starts_with(engines_root) {
                    "downloaded"
                } else {
                    "manual"
                };
                if tx.send((index, build_engine(&text, source))).is_err() {
                    break;
                }
            });
        }
        // 必须丢掉主线程持有的发送端，否则收端永远等不到通道关闭
        drop(tx);

        let mut slots: Vec<Option<Engine>> = (0..total).map(|_| None).collect();
        for (index, engine) in rx {
            slots[index] = Some(engine);
        }
        slots.into_iter().flatten().collect()
    })
}

/// 扫描本机已有引擎，按 id 去重（安装库内的优先）
pub fn locate_engines(extra_roots: &[String]) -> Vec<Engine> {
    let engines_root = engines_dir().to_string_lossy().to_lowercase();
    let roots = default_engine_roots(extra_roots);

    // 同一个目录只探一次，取第一个 exe
    let mut seen_dirs: HashSet<String> = HashSet::new();
    let mut picked: Vec<PathBuf> = Vec::new();
    for root in &roots {
        for exe in find_godot_exes(root, 4) {
            let dir = exe
                .parent()
                .map(|p| p.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if seen_dirs.insert(dir) {
                picked.push(exe);
            }
        }
    }

    let mut result: Vec<Engine> = Vec::with_capacity(picked.len());
    let mut index_by_id: HashMap<String, usize> = HashMap::new();
    for engine in probe_engines(&picked, &engines_root) {
        if engine.version.is_empty() || engine.version == "0.0.0" {
            continue;
        }
        match index_by_id.get(&engine.id) {
            Some(&position) => {
                if engine.source == "downloaded" {
                    result[position] = engine;
                }
            }
            None => {
                index_by_id.insert(engine.id.clone(), result.len());
                result.push(engine);
            }
        }
    }

    result.sort_by(|a, b| b.version.cmp(&a.version));
    result
}

pub fn register_engine_at(exe_path: &str) -> Engine {
    let exe_path = resolve_engine_path(exe_path);
    let exe_path = exe_path.as_str();
    let engines_root = engines_dir().to_string_lossy().to_lowercase();
    let source = if exe_path.to_lowercase().starts_with(&engines_root) {
        "downloaded"
    } else {
        "manual"
    };
    build_engine(exe_path, source)
}