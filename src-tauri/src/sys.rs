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

pub fn dir_size(dir: &Path) -> u64 {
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
    total
}

/// 在 PATH 里找一个可执行文件（去掉引号，跳过空项）
pub fn find_on_path(exe: &str) -> Option<PathBuf> {
    let path = env::var("PATH").unwrap_or_default();
    for dir in path.split(';') {
        let clean = dir.trim().trim_matches('"');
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

pub fn drive_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for code in b'C'..=b'Z' {
        let root = PathBuf::from(format!("{}:\\", code as char));
        if root.exists() {
            roots.push(root);
        }
    }
    roots
}

/// Windows 下大小写、正反斜杠都不敏感，末尾斜杠也忽略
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
        if entry.file_type()?.is_dir() {
            copy_dir(&from, &to)?;
        } else {
            fs::copy(&from, &to)?;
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