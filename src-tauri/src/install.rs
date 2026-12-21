//! 安装流水线：下载 → 校验 → 解压 → 落盘（引擎 / 导出模板 / JDK / Gradle / Android 包）。

use crate::download::{download_to_file, http_client, sha256_of_file};
use crate::engines::build_engine;
use crate::i18n::{t, t1};
use crate::model::CatalogItem;
use crate::parsers::{engine_slug, parse_engine_file_name};
use crate::paths::{
    android_sdk_dir, downloads_dir, engines_dir, export_templates_dir, gradle_dir, jdk_dir,
};
use crate::state::Ctx;
use crate::sys::{move_dir, now_ms, read_dir};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

fn url_basename(url: &str) -> String {
    let without_query = url.split('?').next().unwrap_or(url);
    without_query
        .rsplit('/')
        .next()
        .filter(|name| !name.is_empty())
        .unwrap_or("download.bin")
        .to_string()
}

/// 把压缩包条目名归一成安全的相对路径：拒绝绝对路径、盘符、`..`，防止写出目标目录
fn safe_relative(raw_name: &str) -> Option<PathBuf> {
    let normalized = raw_name.replace('\\', "/");
    if normalized.starts_with('/') || normalized.contains(':') {
        return None;
    }
    let mut relative = PathBuf::new();
    for segment in normalized.split('/') {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." {
            return None;
        }
        relative.push(segment);
    }
    if relative.as_os_str().is_empty() {
        None
    } else {
        Some(relative)
    }
}

pub fn extract_zip(
    zip_path: &Path,
    target_dir: &Path,
    mut on_entry: impl FnMut(&str),
) -> Result<(), String> {
    use zip::ZipArchive;

    fs::create_dir_all(target_dir).map_err(|e| e.to_string())?;
    let file = fs::File::open(zip_path).map_err(|_| t("无法打开压缩包"))?;
    let mut archive = ZipArchive::new(file).map_err(|_| t("无法打开压缩包"))?;

    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|_| t("读取压缩项失败"))?;
        let raw_name = entry.name().replace('\\', "/");
        let Some(relative) = safe_relative(&raw_name) else {
            continue;
        };
        on_entry(&raw_name);

        let full = target_dir.join(&relative);
        if raw_name.ends_with('/') {
            fs::create_dir_all(&full).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = full.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = fs::File::create(&full).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        let _ = out.flush();
        // macOS 上 Godot 二进制、gradle 脚本要靠 zip 里记录的可执行位
        #[cfg(unix)]
        if let Some(mode) = entry.unix_mode() {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&full, fs::Permissions::from_mode(mode));
        }
    }
    Ok(())
}

/// 解压 .tar.gz（macOS 的 Temurin JDK），保留权限位与符号链接
pub fn extract_tar_gz(
    archive_path: &Path,
    target_dir: &Path,
    mut on_entry: impl FnMut(&str),
) -> Result<(), String> {
    use flate2::read::GzDecoder;
    use tar::Archive;

    fs::create_dir_all(target_dir).map_err(|e| e.to_string())?;
    let file = fs::File::open(archive_path).map_err(|_| t("无法打开压缩包"))?;
    let decoder = GzDecoder::new(file);
    let mut archive = Archive::new(decoder);
    let entries = archive.entries().map_err(|e| e.to_string())?;

    for entry in entries {
        let mut entry = entry.map_err(|e| e.to_string())?;
        let name = entry
            .path()
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/");
        if safe_relative(&name).is_none() {
            continue;
        }
        on_entry(&name);
        entry.unpack_in(target_dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 按后缀选解压方式：.tar.gz / .tgz 走 tar，其余走 zip
pub fn extract_auto(archive: &Path, target_dir: &Path) -> Result<(), String> {
    let lower = archive
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        extract_tar_gz(archive, target_dir, |_| {})
    } else {
        extract_zip(archive, target_dir, |_| {})
    }
}

/// 判断某个文件是不是 Godot 引擎可执行文件（分平台）
fn is_godot_executable(path: &Path, name: &str) -> bool {
    let lower = name.to_lowercase();
    #[cfg(windows)]
    {
        let _ = path;
        lower.starts_with("godot") && lower.ends_with(".exe") && !lower.ends_with("_console.exe")
    }
    #[cfg(target_os = "macos")]
    {
        // macOS 只认 .app 包里的 Contents/MacOS/Godot；权限位由 ensure_executable 兜底补齐
        let in_bundle = path
            .parent()
            .map(|p| p.ends_with("Contents/MacOS"))
            .unwrap_or(false);
        in_bundle && lower.starts_with("godot")
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        lower == "godot" && crate::sys::is_executable(path)
    }
}

fn find_godot_exe(dir: &Path, depth: u32) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    fn walk(current: &Path, level: u32, depth: u32, candidates: &mut Vec<PathBuf>) {
        if level > depth {
            return;
        }
        let entries = match fs::read_dir(current) {
            Ok(entries) => entries,
            Err(_) => return,
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let path = entry.path();
            match entry.metadata() {
                Ok(meta) if meta.is_dir() => {
                    if name != "GodotSharp" {
                        walk(&path, level + 1, depth, candidates);
                    }
                }
                Ok(_) => {
                    if is_godot_executable(&path, &name) {
                        candidates.push(path);
                    }
                }
                Err(_) => continue,
            }
        }
    }

    walk(dir, 0, depth, &mut candidates);
    if candidates.is_empty() {
        return None;
    }
    let preferred = candidates.iter().find(|path| {
        let lower = path.to_string_lossy().to_lowercase();
        !lower.contains("headless") && !lower.contains("server")
    });
    Some(preferred.cloned().unwrap_or_else(|| candidates[0].clone()))
}

/// 下载进度节流状态：底层每个 chunk 回调一次，这里合并成约 10 次/秒推给前端
struct DownloadProgress {
    received: u64,
    last_emit_at: i64,
    speed_at: i64,
    speed_bytes: u64,
}

impl DownloadProgress {
    fn new() -> Self {
        let now = now_ms();
        Self {
            received: 0,
            last_emit_at: 0,
            speed_at: now,
            speed_bytes: 0,
        }
    }
}

const PROGRESS_EMIT_INTERVAL_MS: i64 = 100;
const SPEED_WINDOW_MS: i64 = 400;

/// 下载 + 校验，返回本地压缩包路径
async fn download_item(ctx: &Arc<Ctx>, item: &CatalogItem, job_id: &str) -> Result<PathBuf, String> {
    let cancel = ctx.jobs.cancel_flag(job_id);
    let dest = downloads_dir().join(format!("{}-{}", job_id, url_basename(&item.url)));

    let progress = Arc::new(Mutex::new(DownloadProgress::new()));
    let jobs = Arc::clone(&ctx.jobs);
    let id = job_id.to_string();
    let expected = item.size_bytes;

    ctx.jobs.patch(job_id, |job| {
        job.state = "downloading".into();
        job.total_bytes = expected;
        job.message = Some(t("下载中"));
    });

    let client = http_client();
    let progress_for_cb = Arc::clone(&progress);
    download_to_file(
        client,
        &item.url,
        &dest,
        expected,
        &cancel,
        &move |received, total| {
            let now = now_ms();
            let mut guard = match progress_for_cb.lock() {
                Ok(guard) => guard,
                Err(_) => return,
            };
            guard.received = received;
            let done = total > 0 && received >= total;
            let should_emit = now - guard.last_emit_at >= PROGRESS_EMIT_INTERVAL_MS || done;
            let mut speed = None;
            if now - guard.speed_at >= SPEED_WINDOW_MS {
                let delta = received.saturating_sub(guard.speed_bytes) as f64;
                speed = Some(delta * 1000.0 / (now - guard.speed_at) as f64);
                guard.speed_at = now;
                guard.speed_bytes = received;
            }
            if should_emit {
                guard.last_emit_at = now;
            }
            drop(guard);
            if !should_emit {
                return;
            }
            jobs.patch(&id, |job| {
                job.received_bytes = received;
                job.total_bytes = if total > 0 { total } else { expected };
                if let Some(speed) = speed {
                    job.speed_bps = speed;
                }
            });
        },
    )
    .await?;

    // 收尾时补一次最终进度：节流窗口里最后一个 chunk 可能没发出去
    let final_received = progress.lock().map(|guard| guard.received).unwrap_or(0);
    ctx.jobs.patch(job_id, |job| {
        job.received_bytes = final_received;
        job.state = "verifying".into();
        job.message = Some(t("校验 SHA-256"));
    });

    // 只信清单里带的校验值：归档兜底的下载地址是官方跳转服务，
    // 追加 “.sha256” 会被忽略并返回整包，不能用来取校验文件。
    let expected_sum = item
        .checksum
        .as_ref()
        .filter(|checksum| checksum.algo == "sha256")
        .map(|checksum| checksum.value.trim().to_lowercase());

    match expected_sum {
        Some(expected_sum) => {
            let actual = sha256_of_file(&dest).await?;
            if actual != expected_sum {
                // 残包必须删掉，否则重试时会复用坏包，永远校验失败
                let _ = fs::remove_file(&dest);
                return Err(t("SHA-256 校验失败，损坏的残包已删除，请重试"));
            }
            ctx.jobs.patch(job_id, |job| {
                job.message = Some(t("SHA-256 校验通过"));
            });
        }
        None => {
            ctx.jobs.patch(job_id, |job| {
                job.message = Some(t("清单无校验值，跳过校验"));
            });
        }
    }

    Ok(dest)
}

async fn run_engine(ctx: &Arc<Ctx>, item: &CatalogItem, job_id: &str) -> Result<(), String> {
    let zip = download_item(ctx, item, job_id).await?;
    ctx.jobs.patch(job_id, |job| {
        job.state = "installing".into();
        job.message = Some(t("解压中"));
    });

    let engines_root = engines_dir();
    fs::create_dir_all(&engines_root).map_err(|e| e.to_string())?;
    let short_id: String = job_id.chars().take(8).collect();
    let tmp = engines_root.join(format!(".tmp-{}", short_id));
    let _ = fs::remove_dir_all(&tmp);

    let jobs = Arc::clone(&ctx.jobs);
    let id = job_id.to_string();
    let tmp_for_zip = tmp.clone();
    let zip_for_task = zip.clone();
    tokio::task::spawn_blocking(move || {
        let mut count = 0usize;
        extract_zip(&zip_for_task, &tmp_for_zip, |_name| {
            count += 1;
            if count % 200 == 0 {
                jobs.patch(&id, |job| {
                    job.message = Some(t1("解压中 {count} 个文件", "count", count));
                });
            }
        })
    })
    .await
    .map_err(|e| e.to_string())??;

    let exe = find_godot_exe(&tmp, 3).ok_or_else(|| t("压缩包里没有找到 Godot 可执行文件"))?;
    crate::sys::ensure_executable(&exe);
    let file_name = exe
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let slug = match parse_engine_file_name(&file_name) {
        Some(parsed) => engine_slug(
            &parsed.version,
            &parsed.channel,
            &parsed.flavor,
            item.platform.as_deref().unwrap_or("windows"),
            item.arch.as_deref().unwrap_or("x64"),
        ),
        // macOS 包里二进制就叫 Godot，文件名里没有版本 → 用清单里的信息算 slug
        None => engine_slug(
            &item.version,
            item.channel.as_deref().unwrap_or("stable"),
            item.flavor.as_deref().unwrap_or("standard"),
            item.platform.as_deref().unwrap_or("windows"),
            item.arch.as_deref().unwrap_or("x64"),
        ),
    };

    let final_dir = engines_root.join(slug);
    let _ = fs::remove_dir_all(&final_dir);
    move_dir(&tmp, &final_dir).map_err(|e| e.to_string())?;

    let final_exe = find_godot_exe(&final_dir, 3).ok_or_else(|| t("安装后未找到可执行文件"))?;
    crate::sys::ensure_executable(&final_exe);
    let mut engine = build_engine(&final_exe.to_string_lossy(), "downloaded");

    {
        let mut db = ctx.db.lock().map_err(|_| t("配置库不可用"))?;
        if db.engines().is_empty() {
            engine.is_default = Some(true);
        }
        db.upsert_engine(engine.clone());
        db.flush();
    }

    let _ = fs::remove_file(&zip);
    ctx.notify_change();

    ctx.jobs.patch(job_id, |job| {
        job.state = "done".into();
        job.message = Some(crate::i18n::t_params(
            "已安装 {version} {flavor}",
            &[
                ("version", engine.version.clone()),
                ("flavor", engine.flavor.clone()),
            ],
        ));
    });
    Ok(())
}

async fn run_templates(ctx: &Arc<Ctx>, item: &CatalogItem, job_id: &str) -> Result<(), String> {
    let zip = download_item(ctx, item, job_id).await?;
    ctx.jobs.patch(job_id, |job| {
        job.state = "installing".into();
        job.message = Some(t("解压导出模板"));
    });

    let short_id: String = job_id.chars().take(8).collect();
    let tmp = downloads_dir().join(format!("tpz-{}", short_id));
    let _ = fs::remove_dir_all(&tmp);

    let zip_for_task = zip.clone();
    let tmp_for_task = tmp.clone();
    tokio::task::spawn_blocking(move || extract_zip(&zip_for_task, &tmp_for_task, |_| {}))
        .await
        .map_err(|e| e.to_string())??;

    let templates_root = tmp.join("templates");
    let version_file = templates_root.join("version.txt");
    if !version_file.exists() {
        let _ = fs::remove_dir_all(&tmp);
        return Err(t("模板包结构异常：缺少 templates/version.txt"));
    }
    let version = fs::read_to_string(&version_file)
        .map_err(|e| e.to_string())?
        .trim()
        .to_string();

    let final_dir = export_templates_dir().join(&version);
    fs::create_dir_all(&final_dir).map_err(|e| e.to_string())?;
    crate::sys::copy_dir(&templates_root, &final_dir).map_err(|e| e.to_string())?;

    let _ = fs::remove_dir_all(&tmp);
    let _ = fs::remove_file(&zip);

    ctx.jobs.patch(job_id, |job| {
        job.state = "done".into();
        job.message = Some(t1("导出模板已安装：{version}", "version", version.clone()));
    });
    ctx.notify_change();
    Ok(())
}

/// 解压出来的目录通常套了一层，把它拍平到目标路径
fn settle_into(source: &Path, target: &Path) -> Result<(), String> {
    move_dir(source, target).map_err(|e| e.to_string())
}

fn flatten_root(temp: &Path) -> PathBuf {
    let entries = read_dir(temp);
    if entries.len() == 1 {
        let only = temp.join(&entries[0]);
        if only.is_dir() {
            return only;
        }
    }
    temp.to_path_buf()
}

fn extract_to_temp(zip: &Path, temp: &Path) -> Result<(), String> {
    let _ = fs::remove_dir_all(temp);
    extract_auto(zip, temp)
}

fn install_jdk_sync(zip: &Path, version: &str, job_id: &str) -> Result<PathBuf, String> {
    let jdk_root = jdk_dir();
    let temp = jdk_root.join(format!(".tmp-{}", job_id.chars().take(8).collect::<String>()));
    extract_to_temp(zip, &temp)?;

    // 解压结果可能套了一层：Windows 是 jdk-17.x/bin，macOS 是 jdk-17.x/Contents/Home/bin
    let root = flatten_root(&temp);
    let target = jdk_root.join(version);
    settle_into(&locate_jdk_home(&root), &target)?;
    let _ = fs::remove_dir_all(&temp);
    Ok(target)
}

/// JDK 解压后的真实 JAVA_HOME：目录下直接有 bin 就是根；再下一层有 bin 或 Contents/Home/bin 就用那一层
fn locate_jdk_home(root: &Path) -> PathBuf {
    for name in read_dir(root) {
        let candidate = root.join(&name);
        if !candidate.is_dir() {
            continue;
        }
        if name.to_lowercase().contains("bin") {
            return root.to_path_buf();
        }
        if candidate.join("bin").exists() {
            return candidate;
        }
        let mac_home = candidate.join("Contents").join("Home");
        if mac_home.join("bin").exists() {
            return mac_home;
        }
    }
    root.to_path_buf()
}

fn install_gradle_sync(zip: &Path, version: &str, job_id: &str) -> Result<PathBuf, String> {
    let gradle_root = gradle_dir();
    let temp = gradle_root.join(format!(".tmp-{}", job_id.chars().take(8).collect::<String>()));
    extract_to_temp(zip, &temp)?;
    let target = gradle_root.join(version);
    settle_into(&flatten_root(&temp), &target)?;
    let _ = fs::remove_dir_all(&temp);
    Ok(target)
}

/// 预写 license 哈希，避免 sdkmanager / Gradle 卡在交互式授权
pub fn ensure_android_licenses() {
    let licenses = android_sdk_dir().join("licenses");
    let _ = fs::create_dir_all(&licenses);
    let sdk_license = "24333f8a63b6825ea9c5514f83c2829b004d1fee\nd56f5187479451eabf01fb78af6dfcb131a6481e\n";
    let _ = fs::write(licenses.join("android-sdk-license"), sdk_license);
    let _ = fs::write(
        licenses.join("android-sdk-preview-license"),
        "84831b9409646a918e30573bab4c9c91346d8abd\n",
    );
}

fn install_android_sync(zip: &Path, item: &CatalogItem, job_id: &str) -> Result<PathBuf, String> {
    let android_root = android_sdk_dir();
    let path = item.id.replace("android:", "");
    let target = if path == "cmdline-tools;latest" {
        android_root.join("cmdline-tools").join("latest")
    } else {
        let mut target = android_root.clone();
        for segment in path.split(';') {
            target = target.join(segment);
        }
        target
    };

    let temp = android_root.join(format!(".tmp-{}", job_id.chars().take(8).collect::<String>()));
    extract_to_temp(zip, &temp)?;
    settle_into(&flatten_root(&temp), &target)?;
    let _ = fs::remove_dir_all(&temp);
    ensure_android_licenses();
    Ok(target)
}

/// 组件类安装的三种落盘方式：每种对应组件库下的一个子目录
#[derive(Clone, Copy)]
enum ComponentKind {
    Jdk,
    Gradle,
    Android,
}

impl ComponentKind {
    fn from_item_kind(kind: &str) -> Option<Self> {
        match kind {
            "jdk" => Some(Self::Jdk),
            "gradle" => Some(Self::Gradle),
            "android-sdk" | "android-pkg" => Some(Self::Android),
            _ => None,
        }
    }

    fn install_sync(self, zip: &Path, item: &CatalogItem, job_id: &str) -> Result<PathBuf, String> {
        let version = item.version.as_str();
        match self {
            Self::Jdk => install_jdk_sync(zip, version, job_id),
            Self::Gradle => install_gradle_sync(zip, version, job_id),
            Self::Android => install_android_sync(zip, item, job_id),
        }
    }
}

async fn run_component(
    ctx: &Arc<Ctx>,
    kind: ComponentKind,
    item: &CatalogItem,
    job_id: &str,
) -> Result<(), String> {
    let zip = download_item(ctx, item, job_id).await?;
    ctx.jobs.patch(job_id, |job| {
        job.state = "installing".into();
        job.message = Some(t("解压并落盘"));
    });

    let item_for_task = item.clone();
    let id = job_id.to_string();
    let zip_for_task = zip.clone();
    tokio::task::spawn_blocking(move || kind.install_sync(&zip_for_task, &item_for_task, &id))
        .await
        .map_err(|e| e.to_string())??;

    let _ = fs::remove_file(&zip);

    ctx.jobs.patch(job_id, |job| {
        job.state = "done".into();
        job.message = Some(t1("{label} 已安装", "label", item.label.clone()));
    });
    ctx.notify_change();
    Ok(())
}

/// 清单里的 kind 字符串 → 安装流水线。新增一种可安装项时只改这里（和对应的 run_* 函数）。
enum Pipeline {
    Engine,
    Templates,
    Component(ComponentKind),
}

impl Pipeline {
    fn from_kind(kind: &str) -> Option<Self> {
        if kind == "engine" {
            return Some(Self::Engine);
        }
        if kind == "templates" {
            return Some(Self::Templates);
        }
        ComponentKind::from_item_kind(kind).map(Self::Component)
    }

    async fn run(self, ctx: &Arc<Ctx>, item: &CatalogItem, job_id: &str) -> Result<(), String> {
        match self {
            Self::Engine => run_engine(ctx, item, job_id).await,
            Self::Templates => run_templates(ctx, item, job_id).await,
            Self::Component(kind) => run_component(ctx, kind, item, job_id).await,
        }
    }
}

/// 队列里的实际执行体：按清单项的 kind 分派到对应流水线
pub async fn run_item(ctx: Arc<Ctx>, item: CatalogItem, job_id: String) {
    let result = match Pipeline::from_kind(&item.kind) {
        Some(pipeline) => pipeline.run(&ctx, &item, &job_id).await,
        None => Err(t1("暂不支持的组件类型：{kind}", "kind", item.kind.clone())),
    };

    if let Err(error) = result {
        if ctx.jobs.is_paused(&job_id) {
            return;
        }
        let short: String = job_id.chars().take(8).collect();
        let _ = fs::remove_dir_all(engines_dir().join(format!(".tmp-{}", short)));
        ctx.jobs.patch(&job_id, |job| {
            job.state = "failed".into();
            job.error = Some(error);
        });
    }
}