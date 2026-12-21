//! 系统层小工具：跑外部命令、遍历目录、找 PATH、判断路径包含关系。

use std::env;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub struct Capture {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

fn hide_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW：跑 dotnet / java / git 时不要闪黑框
        cmd.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

/// 跑外部命令并抓输出，超时就杀掉（等价于 TS 里的 runCapture）
pub fn run_capture(file: &str, args: &[String], timeout_ms: u64) -> Capture {
    let mut cmd = Command::new(file);
    cmd.args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(Stdio::null());
    hide_window(&mut cmd);

    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(error) => {
            return Capture {
                code: None,
                stdout: String::new(),
                stderr: error.to_string(),
            }
        }
    };

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let out_handle = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(mut pipe) = stdout_pipe {
            let _ = pipe.read_to_string(&mut text);
        }
        text
    });
    let err_handle = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(mut pipe) = stderr_pipe {
            let _ = pipe.read_to_string(&mut text);
        }
        text
    });

    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    let code = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.code(),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => break None,
        }
    };

    Capture {
        code,
        stdout: out_handle.join().unwrap_or_default(),
        stderr: err_handle.join().unwrap_or_default(),
    }
}

pub fn run_ok(file: &str, args: &[&str], timeout_ms: u64) -> Capture {
    let owned: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    run_capture(file, &owned, timeout_ms)
}

pub fn read_dir(dir: &Path) -> Vec<String> {
    match fs::read_dir(dir) {
        Ok(entries) => entries
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .collect(),
        Err(_) => Vec::new(),
    }
}

/// dir_size 结果缓存：同一目录 60 秒内且 mtime 未变就直接返回上次统计值。
/// 目录 mtime 只在直接子项增删时变动，深层变化靠 TTL 兜底；条目很少，顺手清掉过期项。
struct SizeCacheEntry {
    computed_at: Instant,
    modified: Option<std::time::SystemTime>,
    bytes: u64,
}

const SIZE_CACHE_TTL: Duration = Duration::from_secs(60);

static SIZE_CACHE: once_cell::sync::Lazy<std::sync::Mutex<std::collections::HashMap<PathBuf, SizeCacheEntry>>> =
    once_cell::sync::Lazy::new(|| std::sync::Mutex::new(std::collections::HashMap::new()));

pub fn dir_size(dir: &Path) -> u64 {
    let modified = fs::metadata(dir).and_then(|meta| meta.modified()).ok();
    if let Ok(cache) = SIZE_CACHE.lock() {
        if let Some(entry) = cache.get(dir) {
            if entry.modified == modified && entry.computed_at.elapsed() < SIZE_CACHE_TTL {
                return entry.bytes;
            }
        }
    }
    fn walk(current: &Path, total: &mut u64, depth: u32) {
        if depth > 12 {
            return;
        }
        let entries = match fs::read_dir(current) {
            Ok(entries) => entries,
            Err(_) => return,
        };
        for entry in entries.flatten() {
            match entry.metadata() {
                Ok(meta) => {
                    if meta.is_dir() {
                        walk(&entry.path(), total, depth + 1);
                    } else {
                        *total += meta.len();
                    }
                }
                Err(_) => continue,
            }
        }
    }
    let mut total = 0;
    walk(dir, &mut total, 0);
    if let Ok(mut cache) = SIZE_CACHE.lock() {
        cache.retain(|_, entry| entry.computed_at.elapsed() < SIZE_CACHE_TTL);
        cache.insert(
            dir.to_path_buf(),
            SizeCacheEntry {
                computed_at: Instant::now(),
                modified,
                bytes: total,
            },
        );
    }
    total
}

/// 在 PATH 里找一个可执行文件（去掉引号，跳过空项）；分隔符由标准库按平台处理
pub fn find_on_path(exe: &str) -> Option<PathBuf> {
    let path = env::var("PATH").or_else(|_| env::var("Path")).unwrap_or_default();
    for dir in env::split_paths(&path) {
        // 直接借用 Cow 视图，不再给每个 PATH 项都分配一次 String
        let raw = dir.to_string_lossy();
        let clean = raw.trim().trim_matches('"');
        if clean.is_empty() {
            continue;
        }
        let full = Path::new(clean).join(exe);
        if full.exists() {
            return Some(full);
        }
    }
    None
}

/// Windows 返回存在的盘符根；macOS 返回 / 与 /Volumes 下挂载的卷
pub fn drive_roots() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        let mut roots = Vec::new();
        for code in b'C'..=b'Z' {
            let root = PathBuf::from(format!("{}:\\", code as char));
            if root.exists() {
                roots.push(root);
            }
        }
        roots
    }
    #[cfg(not(windows))]
    {
        let mut roots = vec![PathBuf::from("/")];
        if let Ok(entries) = fs::read_dir("/Volumes") {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    roots.push(path);
                }
            }
        }
        roots
    }
}

/// 文件是否带可执行权限（Windows 只看存在与否，Unix 看权限位）
#[allow(dead_code)]
pub fn is_executable(path: &Path) -> bool {
    match fs::metadata(path) {
        Ok(meta) => {
            if !meta.is_file() {
                return false;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                meta.permissions().mode() & 0o111 != 0
            }
            #[cfg(not(unix))]
            {
                true
            }
        }
        Err(_) => false,
    }
}

/// 确保文件带可执行权限（macOS 上解压丢了权限位时补回来；Windows 无事可做）
pub fn ensure_executable(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(path) {
            let mut perm = meta.permissions();
            let mode = perm.mode();
            if meta.is_file() && mode & 0o111 == 0 {
                perm.set_mode(mode | 0o755);
                let _ = fs::set_permissions(path, perm);
            }
        }
    }
    #[cfg(not(unix))]
    let _ = path;
}

/// Windows 下大小写、正反斜杠都不敏感，末尾斜杠也忽略；macOS 默认 APFS 同样不区分大小写
pub fn same_dir(a: &str, b: &str) -> bool {
    if a.is_empty() || b.is_empty() {
        return false;
    }
    let norm = |value: &str| -> String {
        value
            .replace('\\', "/")
            .trim_end_matches('/')
            .to_lowercase()
    };
    norm(a) == norm(b)
}

/// path 是否位于 parent 目录之内
pub fn is_inside_dir(child: &str, parent: &Path) -> bool {
    let child = fs::canonicalize(child).unwrap_or_else(|_| PathBuf::from(child));
    let parent = fs::canonicalize(parent).unwrap_or_else(|_| parent.to_path_buf());
    child.starts_with(&parent) && child != parent
}

pub fn copy_dir(source: &Path, target: &Path) -> std::io::Result<()> {
    fs::create_dir_all(target)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let from = entry.path();
        let to = target.join(entry.file_name());
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            copy_dir(&from, &to)?;
        } else if file_type.is_symlink() {
            // Godot.app 里带符号链接（如 Versions/Current），复制时重建链接而不是解引用
            #[cfg(unix)]
            {
                let link = fs::read_link(&from)?;
                let _ = fs::remove_file(&to);
                std::os::unix::fs::symlink(link, &to)?;
            }
            #[cfg(not(unix))]
            {
                fs::copy(&from, &to)?;
            }
        } else {
            fs::copy(&from, &to)?;
            #[cfg(unix)]
            {
                if let Ok(meta) = entry.metadata() {
                    let _ = fs::set_permissions(&to, meta.permissions());
                }
            }
        }
    }
    Ok(())
}

/// 移动目录：优先 rename，跨盘失败再退回复制 + 删除
pub fn move_dir(source: &Path, target: &Path) -> std::io::Result<()> {
    if let Some(parent) = target.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if target.exists() {
        let _ = fs::remove_dir_all(target);
        let _ = fs::remove_file(target);
    }
    match fs::rename(source, target) {
        Ok(()) => Ok(()),
        Err(_) => {
            copy_dir(source, target)?;
            let _ = fs::remove_dir_all(source);
            Ok(())
        }
    }
}

pub fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}