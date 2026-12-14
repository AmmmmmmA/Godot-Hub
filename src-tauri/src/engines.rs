//! 引擎发现与探测：找 exe、跑 `--version` 校验、算出引擎 id。

use crate::model::Engine;
use crate::parsers::{
    engine_slug, parse_engine_file_name, parse_engine_version_string, ParsedVersion,
};
use crate::paths::engines_dir;
use crate::sys::{dir_size, now_ms, read_dir, run_capture};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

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

/// 各磁盘根下常见的 Godot 存放目录：不写死盘符，C/D/E 都试一遍
pub fn default_engine_roots(extra: &[String]) -> Vec<PathBuf> {
    let home = crate::paths::home_dir();
    let mut candidates: Vec<PathBuf> = vec![engines_dir()];

    if let Ok(pf) = env::var("ProgramFiles") {
        candidates.push(PathBuf::from(pf).join("Godot"));
    }
    if let Ok(pf86) = env::var("ProgramFiles(x86)") {
        candidates.push(PathBuf::from(pf86).join("Godot"));
    }
    candidates.extend(godot_dirs_on_drives());
    candidates.push(home.join("Downloads"));
    candidates.push(home.join("Desktop"));
    candidates.push(home.join("Documents"));
    if let Ok(local) = env::var("LOCALAPPDATA") {
        candidates.push(PathBuf::from(local).join("Programs"));
    }
    for item in extra {
        if !item.trim().is_empty() {
            candidates.push(PathBuf::from(item));
        }
    }

    let mut seen = Vec::new();
    let mut result = Vec::new();
    for path in candidates {
        if !path.exists() {
            continue;
        }
        let key = path.to_string_lossy().to_lowercase();
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        result.push(path);
    }
    result
}

pub fn find_godot_exes(root: &Path, max_depth: u32) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = Vec::new();
    let mut seen: Vec<PathBuf> = Vec::new();

    fn walk(dir: &Path, depth: u32, max_depth: u32, found: &mut Vec<PathBuf>, seen: &mut Vec<PathBuf>) {
        if depth > max_depth || seen.contains(&dir.to_path_buf()) {
            return;
        }
        seen.push(dir.to_path_buf());

        for name in read_dir(dir) {
            if name.starts_with('.') || name == "node_modules" || name == "GodotSharp" {
                continue;
            }
            let full = dir.join(&name);
            match fs::metadata(&full) {
                Ok(meta) if meta.is_dir() => walk(&full, depth + 1, max_depth, found, seen),
                Ok(_) => {
                    let lower = name.to_lowercase();
                    if lower.starts_with("godot")
                        && lower.ends_with(".exe")
                        && !lower.ends_with("_console.exe")
                    {
                        found.push(full);
                    }
                }
                Err(_) => continue,
            }
        }
    }

    walk(root, 0, max_depth, &mut found, &mut seen);
    found
}

/// 同目录下优先使用 *_console.exe，Windows 上才拿得到 stdout
pub fn find_console_variant(exe_path: &str) -> Option<String> {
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

pub fn detect_platform() -> String {
    if cfg!(windows) {
        "windows".into()
    } else if cfg!(target_os = "macos") {
        "macos".into()
    } else {
        "linux".into()
    }
}

fn detect_arch(exe_path: &str) -> String {
    let lower = exe_path.to_lowercase();
    if lower.contains("arm64") {
        "arm64".into()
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
    let size = Path::new(exe_path)
        .parent()
        .map(dir_size)
        .unwrap_or_default();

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

/// 扫描本机已有引擎，按 id 去重（安装库内的优先）
pub fn locate_engines(extra_roots: &[String]) -> Vec<Engine> {
    let engines_root = engines_dir().to_string_lossy().to_lowercase();
    let roots = default_engine_roots(extra_roots);
    let mut exes: Vec<PathBuf> = Vec::new();
    for root in &roots {
        exes.extend(find_godot_exes(root, 4));
    }

    // 同一个目录只探一次，取第一个 exe
    let mut by_dir: Vec<(String, PathBuf)> = Vec::new();
    for exe in exes {
        let dir = exe
            .parent()
            .map(|p| p.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if !by_dir.iter().any(|(key, _)| key == &dir) {
            by_dir.push((dir, exe));
        }
    }

    let mut result: Vec<Engine> = Vec::new();
    for (_, exe) in by_dir {
        let text = exe.to_string_lossy().to_string();
        let source = if text.to_lowercase().starts_with(&engines_root) {
            "downloaded"
        } else {
            "manual"
        };
        let engine = build_engine(&text, source);
        if engine.version.is_empty() || engine.version == "0.0.0" {
            continue;
        }
        match result.iter_mut().find(|e| e.id == engine.id) {
            Some(existing) => {
                if engine.source == "downloaded" {
                    *existing = engine;
                }
            }
            None => result.push(engine),
        }
    }

    result.sort_by(|a, b| b.version.cmp(&a.version));
    result
}

pub fn register_engine_at(exe_path: &str) -> Engine {
    let engines_root = engines_dir().to_string_lossy().to_lowercase();
    let source = if exe_path.to_lowercase().starts_with(&engines_root) {
        "downloaded"
    } else {
        "manual"
    };
    build_engine(exe_path, source)
}