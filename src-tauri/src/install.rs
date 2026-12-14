//! 安装流水线：下载 → 校验 → 解压 → 落盘（引擎 / 导出模板 / JDK / Gradle / Android 包）。

use crate::download::{download_to_file, http_client, sha256_of_file};
use crate::engines::build_engine;
use crate::i18n::{t, t1};
use crate::model::CatalogItem;
use crate::parsers::{engine_slug, parse_engine_file_name};
use crate::paths::{components_dir, downloads_dir, engines_dir, export_templates_dir};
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
        if raw_name.starts_with('/') || raw_name.contains("..") {
            continue;
        }
        on_entry(&raw_name);

        let full = target_dir.join(&raw_name);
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
    }
    Ok(())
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
                    let lower = name.to_lowercase();
                    if lower.starts_with("godot")
                        && lower.ends_with(".exe")
                        && !lower.ends_with("_console.exe")
                    {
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

/// 下载 + 校验，返回本地压缩包路径
async fn download_item(ctx: &Arc<Ctx>, item: &CatalogItem, job_id: &str) -> Result<PathBuf, String> {
    let cancel = ctx.jobs.cancel_flag(job_id);
    let dest = downloads_dir().join(format!("{}-{}", job_id, url_basename(&item.url)));

    let last = Arc::new(Mutex::new((now_ms(), 0u64)));
    let jobs = Arc::clone(&ctx.jobs);
    let id = job_id.to_string();
    let expected = item.size_bytes;

    ctx.jobs.patch(job_id, |job| {
        job.state = "downloading".into();
        job.total_bytes = expected;
        job.message = Some(t("下载中"));
    });

    let client = http_client();
    download_to_file(
        &client,
        &item.url,
        &dest,
        expected,
        &cancel,
        &move |received, total| {
            let now = now_ms();
            let mut guard = match last.lock() {
                Ok(guard) => guard,
                Err(_) => return,
            };
            let (last_at, last_bytes) = *guard;
            let mut speed = None;
            if now - last_at > 400 {
                let delta = received.saturating_sub(last_bytes) as f64;
                speed = Some(delta * 1000.0 / (now - last_at) as f64);
                *guard = (now, received);
            }
            drop(guard);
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

    ctx.jobs.patch(job_id, |job| {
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

async fn run_engine(ctx: Arc<Ctx>, item: CatalogItem, job_id: String) -> Result<(), String> {
    let zip = download_item(&ctx, &item, &job_id).await?;
    ctx.jobs.patch(&job_id, |job| {
        job.state = "installing".into();
        job.message = Some(t("解压中"));
    });

    let engines_root = engines_dir();
    fs::create_dir_all(&engines_root).map_err(|e| e.to_string())?;
    let short_id: String = job_id.chars().take(8).collect();
    let tmp = engines_root.join(format!(".tmp-{}", short_id));
    let _ = fs::remove_dir_all(&tmp);

    let jobs = Arc::clone(&ctx.jobs);
    let id = job_id.clone();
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
        None => short_id.clone(),
    };

    let final_dir = engines_root.join(slug);
    let _ = fs::remove_dir_all(&final_dir);
    move_dir(&tmp, &final_dir).map_err(|e| e.to_string())?;

    let final_exe = find_godot_exe(&final_dir, 3).ok_or_else(|| t("安装后未找到可执行文件"))?;
    let mut engine = build_engine(&final_exe.to_string_lossy(), "downloaded");

    {
        let mut db = ctx.db.lock().map_err(|_| t("配置库不可用"))?;
        if db.engines().is_empty() {
            engine.is_default = Some(true);
        }
        db.upsert_engine(engine.clone());
    }

    let _ = fs::remove_file(&zip);
    ctx.notify_change();

    ctx.jobs.patch(&job_id, |job| {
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

async fn run_templates(ctx: Arc<Ctx>, item: CatalogItem, job_id: String) -> Result<(), String> {
    let zip = download_item(&ctx, &item, &job_id).await?;
    ctx.jobs.patch(&job_id, |job| {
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

    ctx.jobs.patch(&job_id, |job| {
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
    extract_zip(zip, temp, |_| {})
}

fn install_jdk_sync(zip: &Path, version: &str, job_id: &str) -> Result<PathBuf, String> {
    let jdk_root = components_dir().join("jdk");
    let temp = jdk_root.join(format!(".tmp-{}", job_id.chars().take(8).collect::<String>()));
    extract_to_temp(zip, &temp)?;

    let mut root = flatten_root(&temp);
    for entry in read_dir(&root) {
        if entry.to_lowercase().contains("bin") && root.join(&entry).is_dir() {
            break;
        }
        let candidate = root.join(&entry);
        if candidate.is_dir() && candidate.join("bin").exists() {
            root = candidate;
            break;
        }
    }

    let target = jdk_root.join(version);
    settle_into(&root, &target)?;
    let _ = fs::remove_dir_all(&temp);
    Ok(target)
}

fn install_gradle_sync(zip: &Path, version: &str, job_id: &str) -> Result<PathBuf, String> {
    let gradle_root = components_dir().join("gradle");
    let temp = gradle_root.join(format!(".tmp-{}", job_id.chars().take(8).collect::<String>()));
    extract_to_temp(zip, &temp)?;
    let target = gradle_root.join(version);
    settle_into(&flatten_root(&temp), &target)?;
    let _ = fs::remove_dir_all(&temp);
    Ok(target)
}

/// 预写 license 哈希，避免 sdkmanager / Gradle 卡在交互式授权
pub fn ensure_android_licenses() {
    let licenses = components_dir().join("android-sdk").join("licenses");
    let _ = fs::create_dir_all(&licenses);
    let sdk_license = "24333f8a63b6825ea9c5514f83c2829b004d1fee\nd56f5187479451eabf01fb78af6dfcb131a6481e\n";
    let _ = fs::write(licenses.join("android-sdk-license"), sdk_license);
    let _ = fs::write(
        licenses.join("android-sdk-preview-license"),
        "84831b9409646a918e30573bab4c9c91346d8abd\n",
    );
}

fn install_android_sync(zip: &Path, item: &CatalogItem, job_id: &str) -> Result<PathBuf, String> {
    let android_root = components_dir().join("android-sdk");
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

async fn run_component(ctx: Arc<Ctx>, item: CatalogItem, job_id: String) -> Result<(), String> {
    let zip = download_item(&ctx, &item, &job_id).await?;
    ctx.jobs.patch(&job_id, |job| {
        job.state = "installing".into();
        job.message = Some(t("解压并落盘"));
    });

    let kind = item.kind.clone();
    let version = item.version.clone();
    let item_for_task = item.clone();
    let id = job_id.clone();
    let zip_for_task = zip.clone();
    tokio::task::spawn_blocking(move || -> Result<PathBuf, String> {
        match kind.as_str() {
            "jdk" => install_jdk_sync(&zip_for_task, &version, &id),
            "gradle" => install_gradle_sync(&zip_for_task, &version, &id),
            _ => install_android_sync(&zip_for_task, &item_for_task, &id),
        }
    })
    .await
    .map_err(|e| e.to_string())??;

    let _ = fs::remove_file(&zip);

    ctx.jobs.patch(&job_id, |job| {
        job.state = "done".into();
        job.message = Some(t1("{label} 已安装", "label", item.label.clone()));
    });
    ctx.notify_change();
    Ok(())
}

/// 队列里的实际执行体：分派到引擎 / 模板 / 组件三条流水线
pub async fn run_item(ctx: Arc<Ctx>, item: CatalogItem, job_id: String) {
    let kind = item.kind.clone();
    let result = match kind.as_str() {
        "engine" => run_engine(Arc::clone(&ctx), item.clone(), job_id.clone()).await,
        "templates" => run_templates(Arc::clone(&ctx), item.clone(), job_id.clone()).await,
        "jdk" | "android-sdk" | "android-pkg" | "gradle" => {
            run_component(Arc::clone(&ctx), item.clone(), job_id.clone()).await
        }
        other => Err(t1("暂不支持的组件类型：{kind}", "kind", other)),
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