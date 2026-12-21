//! 下载：断点续传、进度回调、可中断，最后算 SHA-256。

use crate::i18n::{t, t1};
use futures_util::StreamExt;
use once_cell::sync::Lazy;
use sha2::{Digest, Sha256};
use std::fmt::Write as _;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncWriteExt, BufWriter};

/// 下载写盘缓冲：小块 chunk 先攒在内存里，攒满 512KB 再落一次盘，减少系统调用次数
const DOWNLOAD_BUFFER_BYTES: usize = 512 * 1024;

fn parse_total_from_range(header: &str) -> u64 {
    header
        .split('/')
        .nth(1)
        .and_then(|value| value.trim().parse::<u64>().ok())
        .unwrap_or(0)
}

/// 支持断点续传的下载（服务端返回 200 时自动从头开始）
pub async fn download_to_file(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    expected_total: u64,
    cancel: &Arc<AtomicBool>,
    progress: &(dyn Fn(u64, u64) + Send + Sync),
) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }

    let mut start = tokio::fs::metadata(dest)
        .await
        .map(|meta| meta.len())
        .unwrap_or(0);

    // 之前已经下完整（比如在暂停/校验阶段中断），直接复用本地文件
    if expected_total > 0 && start >= expected_total {
        progress(start, expected_total);
        return Ok(());
    }

    loop {
        let mut request = client.get(url).header("User-Agent", "GodotHub");
        if start > 0 {
            request = request.header("Range", format!("bytes={}-", start));
        }

        let response = request
            .send()
            .await
            .map_err(|error| t1("下载请求失败：{error}", "error", error))?;
        let status = response.status();

        if status.as_u16() == 416 {
            // 本地文件比服务端还大，说明残包脏了，删掉重下
            let _ = tokio::fs::remove_file(dest).await;
            start = 0;
            continue;
        }
        if !status.is_success() {
            return Err(t1("下载失败：HTTP {status}", "status", status.as_u16()));
        }

        let mut total = expected_total;
        if status.as_u16() == 206 {
            if let Some(range) = response.headers().get("content-range") {
                let value = parse_total_from_range(&range.to_str().unwrap_or(""));
                if value > 0 {
                    total = value;
                }
            }
        } else {
            if let Some(length) = response.headers().get("content-length") {
                if let Ok(value) = length.to_str().unwrap_or("").parse::<u64>() {
                    if value > 0 {
                        total = value;
                    }
                }
            }
            start = 0;
        }

        let file = tokio::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(start > 0)
            .truncate(start == 0)
            .open(dest)
            .await
            .map_err(|error| error.to_string())?;
        let mut file = BufWriter::with_capacity(DOWNLOAD_BUFFER_BYTES, file);

        let mut received = start;
        let mut stream = response.bytes_stream();
        while let Some(chunk) = stream.next().await {
            if cancel.load(Ordering::Relaxed) {
                let _ = file.flush().await;
                return Err(t("已取消"));
            }
            let chunk = chunk.map_err(|error| error.to_string())?;
            file.write_all(&chunk).await.map_err(|error| error.to_string())?;
            received += chunk.len() as u64;
            progress(received, total);
        }
        let _ = file.flush().await;
        return Ok(());
    }
}

/// 转十六进制用的查表，避免每个字节分配一个 String
const HEX: &[u8; 16] = b"0123456789abcdef";

fn to_hex(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        let _ = text.write_char(HEX[(byte >> 4) as usize] as char);
        let _ = text.write_char(HEX[(byte & 0x0f) as usize] as char);
    }
    text
}

pub async fn sha256_of_file(path: &Path) -> Result<String, String> {
    let path = path.to_path_buf();
    tokio::task::spawn_blocking(move || -> Result<String, String> {
        use std::io::Read;
        let mut file = std::fs::File::open(&path).map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut buffer = vec![0u8; 256 * 1024];
        loop {
            let read = file.read(&mut buffer).map_err(|e| e.to_string())?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
        }
        Ok(to_hex(&hasher.finalize()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 全局复用一个 HTTP Client：连接池、DNS、TLS 会话都能复用，
/// 不再每次请求都重新建一遍客户端
static HTTP_CLIENT: Lazy<reqwest::Client> = Lazy::new(|| {
    reqwest::Client::builder()
        .user_agent("GodotHub")
        .timeout(std::time::Duration::from_secs(30 * 60))
        .connect_timeout(std::time::Duration::from_secs(20))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
});

pub fn http_client() -> &'static reqwest::Client {
    &HTTP_CLIENT
}