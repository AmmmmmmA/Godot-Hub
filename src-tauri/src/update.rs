//! 启动时 / 设置页手动检查 GitHub Releases 是否有新版本。
//! 只查询公开 Releases（不会下载或执行任何文件），下载由用户点击后打开 GitHub Release 页面完成。

use crate::i18n::t;
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

pub const RELEASES_PAGE: &str = "https://github.com/AmmmmmmA/Godot-Hub/releases";
const API_LATEST: &str = "https://api.github.com/repos/AmmmmmmA/Godot-Hub/releases/latest";
const REDIRECT_LATEST: &str = "https://github.com/AmmmmmmA/Godot-Hub/releases/latest";

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub has_update: bool,
    pub release_url: String,
    pub download_url: Option<String>,
    pub download_size: Option<u64>,
    pub published_at: Option<String>,
    pub notes: Option<String>,
}

fn version_parts(raw: &str) -> Vec<u64> {
    raw.trim()
        .trim_start_matches(['v', 'V'])
        .split('-')
        .next()
        .unwrap_or("")
        .split('.')
        .map(|part| part.parse::<u64>().unwrap_or(0))
        .collect()
}

/// 逐段比较主版本号：仅当 latest 严格大于 current 时返回 true
pub fn is_newer(latest: &str, current: &str) -> bool {
    let a = version_parts(latest);
    let b = version_parts(current);
    for index in 0..a.len().max(b.len()) {
        let x = *a.get(index).unwrap_or(&0);
        let y = *b.get(index).unwrap_or(&0);
        if x != y {
            return x > y;
        }
    }
    false
}

/// 按当前平台挑选 Release 里最合适的安装包
fn pick_asset<'a>(assets: &'a [Value]) -> Option<&'a Value> {
    let name_of = |asset: &Value| {
        asset
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_lowercase()
    };
    #[cfg(windows)]
    let picked = assets.iter().find(|asset| {
        let name = name_of(asset);
        name.ends_with(".exe") && name.contains("setup")
    });
    #[cfg(target_os = "macos")]
    let picked = assets.iter().find(|asset| name_of(asset).ends_with(".dmg"));
    #[cfg(not(any(windows, target_os = "macos")))]
    let picked: Option<&Value> = None;
    picked.or_else(|| {
        assets
            .iter()
            .find(|asset| !name_of(asset).is_empty())
    })
}

fn base_info(current: String) -> UpdateInfo {
    UpdateInfo {
        current_version: current,
        latest_version: None,
        has_update: false,
        release_url: RELEASES_PAGE.to_string(),
        download_url: None,
        download_size: None,
        published_at: None,
        notes: None,
    }
}

pub async fn check_update() -> Result<UpdateInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent(format!("GodotHub/{}", current))
        .build()
        .map_err(|error| error.to_string())?;

    let mut info = base_info(current.clone());
    let mut network_error: Option<String> = None;

    // 首选 GitHub API：能拿到 tag、下载地址与更新说明；匿名限流时回退到网页跳转
    match client
        .get(API_LATEST)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        Ok(response) if response.status().is_success() => {
            if let Ok(json) = response.json::<Value>().await {
                let tag = json
                    .get("tag_name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if !tag.is_empty() {
                    info.latest_version = Some(tag.trim_start_matches(['v', 'V']).to_string());
                    info.has_update = is_newer(&tag, &current);
                    if let Some(url) = json.get("html_url").and_then(Value::as_str) {
                        info.release_url = url.to_string();
                    }
                    info.published_at = json
                        .get("published_at")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    info.notes = json
                        .get("body")
                        .and_then(Value::as_str)
                        .map(|text| text.chars().take(1200).collect());
                    if let Some(assets) = json.get("assets").and_then(Value::as_array) {
                        if let Some(asset) = pick_asset(assets) {
                            info.download_url = asset
                                .get("browser_download_url")
                                .and_then(Value::as_str)
                                .map(str::to_string);
                            info.download_size = asset.get("size").and_then(Value::as_u64);
                        }
                    }
                    return Ok(info);
                }
            }
        }
        Ok(response) if response.status().as_u16() == 404 => {
            // 仓库还没有公开 Release，对用户来说就是“没有新版本”
            return Ok(info);
        }
        Ok(response) => {
            network_error = Some(format!("HTTP {}", response.status().as_u16()));
        }
        Err(error) => {
            network_error = Some(error.to_string());
        }
    }

    // 回退：网页 /releases/latest 会 302 到 /releases/tag/<tag>，不消耗 API 限额
    match client.get(REDIRECT_LATEST).send().await {
        Ok(response) if response.status().is_success() => {
            let final_url = response.url().to_string();
            if let Some(tag) = final_url.split("/releases/tag/").nth(1) {
                let tag = tag.split(['?', '#']).next().unwrap_or(tag).trim();
                if !tag.is_empty() {
                    info.latest_version = Some(tag.trim_start_matches(['v', 'V']).to_string());
                    info.has_update = is_newer(tag, &current);
                    info.release_url = final_url;
                    return Ok(info);
                }
            }
            Ok(info)
        }
        Ok(response) if response.status().as_u16() == 404 => Ok(info),
        Ok(response) => Err(network_error.unwrap_or_else(|| format!("HTTP {}", response.status().as_u16()))),
        Err(error) => Err(network_error.unwrap_or_else(|| error.to_string())),
    }
}

/// 下载地址只用于展示；真正打开前统一校验必须是 https
pub fn ensure_https(url: &str) -> Result<(), String> {
    if url.starts_with("https://") {
        Ok(())
    } else {
        Err(t("仅支持 https 链接"))
    }
}

#[cfg(test)]
mod tests {
    use super::is_newer;

    #[test]
    fn compares_versions_numerically() {
        assert!(is_newer("v0.2.0", "0.1.0"));
        assert!(is_newer("0.10.0", "0.9.9"));
        assert!(is_newer("1.0", "0.9.9"));
        assert!(!is_newer("v0.1.0", "0.1.0"));
        assert!(!is_newer("0.1.0", "0.2.0"));
    }
}