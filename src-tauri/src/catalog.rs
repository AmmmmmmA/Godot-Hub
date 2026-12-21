//! 组件清单：Godot 引擎与导出模板、JDK、Android SDK、Gradle。
//! 数据源与兜底顺序和 Electron 版保持一致。

use crate::download::http_client;
use crate::host::Host;
use crate::i18n::{t, t1, t_params};
use crate::model::{CatalogItem, Checksum};
use crate::parsers::{compare_version, parse_godot_asset_name};
use crate::paths::cache_dir;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;

const RELEASES_API: &str = "https://api.github.com/repos/godotengine/godot-builds/releases?per_page=15";
const ARCHIVE_PAGE: &str = "https://godotengine.org/download/archive/";
const DOWNLOADS_REDIRECT: &str = "https://downloads.godotengine.org/";
const RELEASES_ATOM: &str = "https://github.com/godotengine/godot-builds/releases.atom";
const GODOT_CACHE_TTL_MS: i64 = 6 * 60 * 60 * 1000;
const CACHE_VERSION: u32 = 5;

const ANDROID_INDEX: &str = "https://dl.google.com/android/repository/repository2-3.xml";
const ANDROID_BASE: &str = "https://dl.google.com/android/repository/";
const GRADLE_VERSION: &str = "8.10";

// ── 当前主机平台对应的下载命名 ─────────────────────────────
// 全部集中在 host::Host（见 host.rs），这里不再散落 cfg 分支。

static ARCHIVE_TAG: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"/download/archive/([0-9][\w.-]*?)(?:["'#?])"#).unwrap());
static VERSION_TAG: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^(\d+\.\d+(?:\.\d+)?)-(stable|rc\d*|beta\d*|dev\d*|alpha\d*)$").unwrap()
});
static ATOM_TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r#"releases/tag/([^"'<>]+)"#).unwrap());
static ATOM_STABLE_TAG: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^(\d+\.\d+(?:\.\d+)?)-stable$").unwrap());
static ANDROID_PACKAGE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?s)<remotePackage[^>]*path="[^"]+"[\s\S]*?</remotePackage>"#).unwrap()
});
static ANDROID_PATH: Lazy<Regex> = Lazy::new(|| Regex::new(r#"path="([^"]+)""#).unwrap());
static ANDROID_DISPLAY: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"<display-name>([^<]+)<").unwrap());
static ANDROID_ARCHIVE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)<archive>[\s\S]*?</archive>").unwrap());
static ANDROID_HOST_OS: Lazy<Regex> = Lazy::new(|| Regex::new(r"<host-os>([^<]+)<").unwrap());
static ANDROID_URL: Lazy<Regex> = Lazy::new(|| Regex::new(r"<url>([^<]+)<").unwrap());
static ANDROID_SIZE: Lazy<Regex> = Lazy::new(|| Regex::new(r"<size>(\d+)<").unwrap());
static ANDROID_CHECKSUM: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"<checksum[^>]*type="(sha1|sha256)"[^>]*>([0-9a-fA-F]+)<"#).unwrap()
});

/// 按正则从文本里抓第一组捕获并保序去重
fn unique_tags(text: &str, pattern: &Regex) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut tags: Vec<String> = Vec::new();
    for caps in pattern.captures_iter(text) {
        let tag = caps[1].to_string();
        if seen.insert(tag.clone()) {
            tags.push(tag);
        }
    }
    tags
}

fn cache_file(name: &str) -> std::path::PathBuf {
    cache_dir().join(name)
}

fn channel_of(raw: &str) -> String {
    if raw.starts_with("beta") {
        "beta"
    } else if raw.starts_with("rc") {
        "rc"
    } else if raw.starts_with("dev") || raw.starts_with("alpha") {
        "dev"
    } else {
        "stable"
    }
    .to_string()
}

fn sort_by_version_desc(items: &mut [CatalogItem]) {
    items.sort_by(|a, b| compare_version(&b.version, &a.version).cmp(&0));
}

// ── Godot 引擎 ────────────────────────────────────────────

fn read_godot_cache() -> Option<(i64, Vec<CatalogItem>)> {
    let text = fs::read_to_string(cache_file("godot-releases.json")).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    let version = value.get("version")?.as_u64()? as u32;
    if version != CACHE_VERSION {
        return None;
    }
    let fetched_at = value.get("fetchedAt")?.as_i64()?;
    let items: Vec<CatalogItem> = serde_json::from_value(value.get("items")?.clone()).ok()?;
    Some((fetched_at, items))
}

fn write_godot_cache(items: &[CatalogItem]) {
    let _ = fs::create_dir_all(cache_dir());
    let payload = serde_json::json!({
        "fetchedAt": crate::sys::now_ms(),
        "version": CACHE_VERSION,
        "items": items,
    });
    if let Ok(text) = serde_json::to_string_pretty(&payload) {
        let _ = fs::write(cache_file("godot-releases.json"), text);
    }
}

fn dedupe(items: Vec<CatalogItem>) -> Vec<CatalogItem> {
    fn dedupe_key(item: &CatalogItem) -> String {
        format!(
            "{}:{}:{}:{}:{}:{}",
            item.kind,
            item.version,
            item.channel.as_deref().unwrap_or_default(),
            item.flavor.as_deref().unwrap_or_default(),
            item.platform.as_deref().unwrap_or_default(),
            item.arch.as_deref().unwrap_or_default()
        )
    }

    // 哈希表索引，O(n)；原来每个条目都和已保留列表逐项拼 key 比较，是 O(n²) 且反复分配
    let mut index: HashMap<String, usize> = HashMap::with_capacity(items.len());
    let mut result: Vec<CatalogItem> = Vec::with_capacity(items.len());
    for item in items {
        let key = dedupe_key(&item);
        match index.get(&key) {
            Some(&position) => {
                // 同一版本同一变体可能同时有 .zip 与 .exe.zip，优先保留带 checksum 的那条
                if result[position].checksum.is_none() && item.checksum.is_some() {
                    result[position] = item;
                }
            }
            None => {
                index.insert(key, result.len());
                result.push(item);
            }
        }
    }
    result
}

async fn github_assets(client: &reqwest::Client) -> Result<Vec<(String, String, u64, Option<String>)>, String> {
    // (资产名, 发布时间, 体积, sha256)
    let mut request = client
        .get(RELEASES_API)
        .header("Accept", "application/vnd.github+json");
    if let Ok(token) = std::env::var("GITHUB_TOKEN") {
        request = request.header("Authorization", format!("Bearer {}", token));
    }
    let response = request.send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(t1(
            "GitHub API {status}（限流时请稍后重试，或设置 GITHUB_TOKEN）",
            "status",
            response.status().as_u16(),
        ));
    }
    let releases: Value = response.json().await.map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    if let Some(list) = releases.as_array() {
        for release in list {
            let published = release
                .get("published_at")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if let Some(assets) = release.get("assets").and_then(|v| v.as_array()) {
                for asset in assets {
                    let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
                    let size = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
                    let digest = asset
                        .get("digest")
                        .and_then(|v| v.as_str())
                        .and_then(|d| d.strip_prefix("sha256:").map(|s| s.to_string()));
                    out.push((name.to_string(), published.clone(), size, digest));
                }
            }
        }
    }
    Ok(out)
}

async fn fetch_archive_catalog(client: &reqwest::Client) -> Result<Vec<CatalogItem>, String> {
    let response = client
        .get(ARCHIVE_PAGE)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(t1("归档页 {status}", "status", response.status().as_u16()));
    }
    let html = response.text().await.map_err(|e| e.to_string())?;
    let tags = unique_tags(&html, &ARCHIVE_TAG);

    let host = Host::current();
    let (std_slug, mono_slug) = host.engine_slugs;
    let platform = host.id;
    let arch = host.engine_arch;
    let mut items: Vec<CatalogItem> = Vec::new();
    for tag in tags {
        let Some(caps) = VERSION_TAG.captures(&tag) else {
            continue;
        };
        let version = caps[1].to_string();
        // 1.x / 2.x 的资产命名规则与下载服务都不通用，直接裁掉
        let major: u32 = version
            .split('.')
            .next()
            .and_then(|m| m.parse().ok())
            .unwrap_or(0);
        if major < 3 {
            continue;
        }
        let flavor_tag = caps[2].to_string();
        let channel = channel_of(&flavor_tag);
        let suffix = if channel == "stable" {
            String::new()
        } else {
            format!(" ({})", flavor_tag)
        };

        for flavor in ["mono", "standard"] {
            let engine_slug = if flavor == "mono" { mono_slug } else { std_slug };
            items.push(CatalogItem {
                id: format!("godot:{}:{}:{}:{}:{}", version, flavor_tag, flavor, platform, arch),
                kind: "engine".into(),
                label: format!("Godot {} {} {}/{}{}", version, flavor, platform, arch, suffix),
                version: version.clone(),
                channel: Some(channel.clone()),
                flavor: Some(flavor.to_string()),
                platform: Some(platform.into()),
                arch: Some(arch.into()),
                url: format!(
                    "{}?version={}&flavor={}&slug={}&platform={}",
                    DOWNLOADS_REDIRECT,
                    version,
                    flavor_tag,
                    engine_slug,
                    host.engine_platform_param
                ),
                mirrors: None,
                size_bytes: 0,
                checksum: None,
                strategy: "unzip".into(),
                requires: if flavor == "mono" {
                    Some(vec!["dotnet-sdk".to_string()])
                } else {
                    None
                },
                published_at: None,
            });
            items.push(CatalogItem {
                id: format!("godot:{}:{}:{}:templates", version, flavor_tag, flavor),
                kind: "templates".into(),
                label: t_params(
                    "导出模板 {version} {flavor}{suffix}",
                    &[
                        ("version", version.clone()),
                        ("flavor", flavor.to_string()),
                        ("suffix", suffix.clone()),
                    ],
                ),
                version: version.clone(),
                channel: Some(channel.clone()),
                flavor: Some(flavor.to_string()),
                platform: None,
                arch: None,
                url: format!(
                    "{}?version={}&flavor={}&slug={}&platform=templates",
                    DOWNLOADS_REDIRECT,
                    version,
                    flavor_tag,
                    if flavor == "mono" {
                        "mono_export_templates.tpz"
                    } else {
                        "export_templates.tpz"
                    }
                ),
                mirrors: None,
                size_bytes: 0,
                checksum: None,
                strategy: "tpz-to-godot".into(),
                requires: Some(vec![format!("godot:{}:{}:{}", version, flavor_tag, flavor)]),
                published_at: None,
            });
        }
    }

    sort_by_version_desc(&mut items);
    Ok(items)
}

/// 从下载页跳转链接里取出 slug 参数
fn download_slug(url: &str) -> Option<&str> {
    url.split("slug=")
        .nth(1)
        .and_then(|rest| rest.split('&').next())
        .filter(|slug| !slug.is_empty())
}

/// releases API 返回的资产摘要，按名字索引前先分组，避免逐条目全表扫描
async fn enrich_from_release_assets(
    client: &reqwest::Client,
    items: &[CatalogItem],
) -> Result<Vec<CatalogItem>, String> {
    let assets = github_assets(client).await?;

    // 清单里出现的 slug 只有少数几种（标准/mono/模板），先按 slug 分桶：O(资产数 × slug 数)
    let slugs: HashSet<&str> = items
        .iter()
        .filter(|item| item.url.starts_with(DOWNLOADS_REDIRECT))
        .filter_map(|item| download_slug(&item.url))
        .collect();
    let mut buckets: HashMap<&str, Vec<&(String, String, u64, Option<String>)>> = HashMap::new();
    for slug in &slugs {
        let matched: Vec<_> = assets
            .iter()
            .filter(|(name, ..)| name.ends_with(slug))
            .collect();
        buckets.insert(slug, matched);
    }

    Ok(items
        .iter()
        .map(|item| {
            let Some(slug) = item
                .url
                .starts_with(DOWNLOADS_REDIRECT)
                .then(|| download_slug(&item.url))
                .flatten()
            else {
                return item.clone();
            };
            let hit = buckets
                .get(slug)
                .and_then(|list| list.iter().find(|(name, ..)| name.contains(&item.version)));
            match hit {
                Some((_, published, size, digest)) => CatalogItem {
                    size_bytes: *size,
                    published_at: if published.is_empty() {
                        None
                    } else {
                        Some(published.clone())
                    },
                    checksum: digest
                        .as_ref()
                        .map(|value| Checksum {
                            algo: "sha256".into(),
                            value: value.clone(),
                        })
                        .or_else(|| item.checksum.clone()),
                    ..item.clone()
                },
                None => item.clone(),
            }
        })
        .collect())
}

async fn fetch_atom_catalog(client: &reqwest::Client) -> Result<Vec<CatalogItem>, String> {
    let response = client
        .get(RELEASES_ATOM)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(t1("Atom 订阅 {status}", "status", response.status().as_u16()));
    }
    let xml = response.text().await.map_err(|e| e.to_string())?;
    let tags = unique_tags(&xml, &ATOM_TAG);

    let host = Host::current();
    let platform = host.id;
    let arch = host.engine_arch;
    let mut items: Vec<CatalogItem> = Vec::new();
    for tag in tags {
        let Some(caps) = ATOM_STABLE_TAG.captures(&tag) else {
            continue;
        };
        let version = caps[1].to_string();
        let tag_name = format!("{}-stable", version);
        for flavor in ["mono", "standard"] {
            let base = format!(
                "https://github.com/godotengine/godot-builds/releases/download/{}",
                tag_name
            );
            items.push(CatalogItem {
                id: format!("godot:{}:stable:{}:{}:{}", version, flavor, platform, arch),
                kind: "engine".into(),
                label: format!("Godot {} {} {}/{}", version, flavor, platform, arch),
                version: version.clone(),
                channel: Some("stable".into()),
                flavor: Some(flavor.to_string()),
                platform: Some(platform.into()),
                arch: Some(arch.into()),
                url: format!("{}/{}", base, host.release_engine_asset(&tag_name, flavor)),
                mirrors: None,
                size_bytes: 0,
                checksum: None,
                strategy: "unzip".into(),
                requires: if flavor == "mono" {
                    Some(vec!["dotnet-sdk".to_string()])
                } else {
                    None
                },
                published_at: None,
            });
            items.push(CatalogItem {
                id: format!("godot:{}:stable:{}:templates", version, flavor),
                kind: "templates".into(),
                label: t_params(
                    "导出模板 {version} {flavor}",
                    &[("version", version.clone()), ("flavor", flavor.to_string())],
                ),
                version: version.clone(),
                channel: Some("stable".into()),
                flavor: Some(flavor.to_string()),
                platform: None,
                arch: None,
                url: format!(
                    "{}/Godot_v{}_{}export_templates.tpz",
                    base,
                    tag_name,
                    if flavor == "mono" { "mono_" } else { "" }
                ),
                mirrors: None,
                size_bytes: 0,
                checksum: None,
                strategy: "tpz-to-godot".into(),
                requires: Some(vec![format!("godot:{}:stable:{}", version, flavor)]),
                published_at: None,
            });
        }
    }
    sort_by_version_desc(&mut items);
    Ok(items)
}

fn map_releases(releases: &Value) -> Vec<CatalogItem> {
    let mut items = Vec::new();
    let Some(list) = releases.as_array() else {
        return items;
    };

    for release in list {
        let published = release
            .get("published_at")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let Some(assets) = release.get("assets").and_then(|v| v.as_array()) else {
            continue;
        };
        for asset in assets {
            let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let Some(parsed) = parse_godot_asset_name(name) else {
                continue;
            };
            let url = asset
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let size = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            let checksum = asset
                .get("digest")
                .and_then(|v| v.as_str())
                .and_then(|d| d.strip_prefix("sha256:"))
                .map(|value| Checksum {
                    algo: "sha256".into(),
                    value: value.to_string(),
                });

            if parsed.kind == "templates" {
                items.push(CatalogItem {
                    id: format!(
                        "godot:{}:{}:{}:templates",
                        parsed.version, parsed.channel, parsed.flavor
                    ),
                    kind: "templates".into(),
                    label: t_params(
                        "导出模板 {version} {flavor}{suffix}",
                        &[
                            ("version", parsed.version.clone()),
                            ("flavor", parsed.flavor.clone()),
                            (
                                "suffix",
                                if parsed.channel == "stable" {
                                    String::new()
                                } else {
                                    format!(" ({})", parsed.channel)
                                },
                            ),
                        ],
                    ),
                    version: parsed.version.clone(),
                    channel: Some(parsed.channel.clone()),
                    flavor: Some(parsed.flavor.clone()),
                    platform: None,
                    arch: None,
                    url,
                    mirrors: None,
                    size_bytes: size,
                    checksum,
                    strategy: "tpz-to-godot".into(),
                    requires: Some(vec![format!(
                        "godot:{}:{}:{}",
                        parsed.version, parsed.channel, parsed.flavor
                    )]),
                    published_at: if published.is_empty() {
                        None
                    } else {
                        Some(published.clone())
                    },
                });
                continue;
            }

            let platform = parsed.platform.clone().unwrap_or_else(|| "windows".into());
            let arch = match parsed.arch.as_deref() {
                // macOS 官方只有通用二进制，保留 universal 才能和安装后的引擎 id 对上
                Some("universal") if platform == "macos" => "universal".to_string(),
                Some("universal") => "x64".to_string(),
                Some(value) => value.to_string(),
                None => "x64".into(),
            };
            items.push(CatalogItem {
                id: format!(
                    "godot:{}:{}:{}:{}:{}",
                    parsed.version, parsed.channel, parsed.flavor, platform, arch
                ),
                kind: "engine".into(),
                label: format!(
                    "Godot {} {} {}/{}",
                    parsed.version, parsed.flavor, platform, arch
                ),
                version: parsed.version.clone(),
                channel: Some(parsed.channel.clone()),
                flavor: Some(parsed.flavor.clone()),
                platform: Some(platform),
                arch: Some(arch),
                url,
                mirrors: None,
                size_bytes: size,
                checksum,
                strategy: "unzip".into(),
                requires: if parsed.flavor == "mono" {
                    Some(vec!["dotnet-sdk".to_string()])
                } else {
                    None
                },
                published_at: if published.is_empty() {
                    None
                } else {
                    Some(published.clone())
                },
            });
        }
    }
    items
}

/// 引擎清单：归档页给全量版本，releases API 只补体积/校验/发布日期
pub async fn fetch_godot(force: bool) -> Result<Vec<CatalogItem>, String> {
    let cached = read_godot_cache();
    if !force {
        if let Some((fetched_at, items)) = &cached {
            if crate::sys::now_ms() - fetched_at < GODOT_CACHE_TTL_MS {
                return Ok(items.clone());
            }
        }
    }

    let client = http_client();

    if let Ok(archive) = fetch_archive_catalog(client).await {
        if !archive.is_empty() {
            // 先按引用补体积/校验值，成功直接用新列表，失败回退原列表，避免整包多余克隆
            let enriched = enrich_from_release_assets(client, &archive)
                .await
                .unwrap_or(archive);
            write_godot_cache(&enriched);
            return Ok(enriched);
        }
    }

    let mut request = client
        .get(RELEASES_API)
        .header("Accept", "application/vnd.github+json");
    if let Ok(token) = std::env::var("GITHUB_TOKEN") {
        request = request.header("Authorization", format!("Bearer {}", token));
    }
    match request.send().await {
        Ok(response) if response.status().is_success() => {
            let body: Value = response.json().await.map_err(|e| e.to_string())?;
            let mut items = dedupe(map_releases(&body));
            sort_by_version_desc(&mut items);
            write_godot_cache(&items);
            Ok(items)
        }
        Ok(response) => {
            if let Some((_, items)) = cached {
                return Ok(items);
            }
            if let Ok(atom) = fetch_atom_catalog(client).await {
                if !atom.is_empty() {
                    return Ok(atom);
                }
            }
            Err(t1(
                "GitHub API {status}（限流时请稍后重试，或设置 GITHUB_TOKEN）",
                "status",
                response.status().as_u16(),
            ))
        }
        Err(error) => {
            if let Some((_, items)) = cached {
                return Ok(items);
            }
            if let Ok(atom) = fetch_atom_catalog(client).await {
                if !atom.is_empty() {
                    return Ok(atom);
                }
            }
            Err(error.to_string())
        }
    }
}

// ── JDK（Adoptium Temurin 17） ────────────────────────────

pub async fn fetch_jdk(force: bool) -> Result<Vec<CatalogItem>, String> {
    let cache = cache_file("adoptium.json");
    if !force {
        if let Ok(text) = fs::read_to_string(&cache) {
            if let Ok(value) = serde_json::from_str::<Value>(&text) {
                let at = value.get("at").and_then(|v| v.as_i64()).unwrap_or(0);
                if crate::sys::now_ms() - at < 7 * 86_400_000 {
                    if let Some(items) = value
                        .get("items")
                        .and_then(|v| serde_json::from_value::<Vec<CatalogItem>>(v.clone()).ok())
                    {
                        return Ok(items);
                    }
                }
            }
        }
    }

    let host = Host::current();
    let response = http_client()
        .get(host.adoptium_api())
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("Adoptium API {}", response.status().as_u16()));
    }
    let assets: Value = response.json().await.map_err(|e| e.to_string())?;
    let first = assets.get(0).cloned().unwrap_or(Value::Null);
    let package = first
        .get("binary")
        .and_then(|v| v.get("package"))
        .cloned()
        .unwrap_or(Value::Null);
    let link = package
        .get("link")
        .and_then(|v| v.as_str())
        .ok_or_else(|| t("Adoptium 未返回可下载的 JDK 包"))?
        .to_string();
    let version = first
        .get("version")
        .and_then(|v| v.get("semver"))
        .and_then(|v| v.as_str())
        .unwrap_or("17")
        .to_string();

    let jdk_arch = host.jdk_arch;
    let jdk_is_tar = link.to_lowercase().ends_with(".tar.gz");
    let items = vec![CatalogItem {
        id: format!("jdk:temurin:{}:{}", version, jdk_arch),
        kind: "jdk".into(),
        label: format!("Eclipse Temurin JDK {}", version),
        version,
        channel: None,
        flavor: None,
        platform: Some(host.id.into()),
        arch: Some(jdk_arch.into()),
        url: link,
        mirrors: None,
        size_bytes: package.get("size").and_then(|v| v.as_u64()).unwrap_or(0),
        checksum: package
            .get("checksum")
            .and_then(|v| v.as_str())
            .map(|value| Checksum {
                algo: "sha256".into(),
                value: value.to_string(),
            }),
        strategy: if jdk_is_tar {
            "untar".into()
        } else {
            "unzip".into()
        },
        requires: None,
        published_at: None,
    }];

    let _ = fs::create_dir_all(cache_dir());
    let payload = serde_json::json!({ "at": crate::sys::now_ms(), "items": items });
    if let Ok(text) = serde_json::to_string_pretty(&payload) {
        let _ = fs::write(cache, text);
    }
    Ok(items)
}

// ── Android SDK ───────────────────────────────────────────

pub fn parse_android_packages(xml: &str) -> Vec<CatalogItem> {
    let host = Host::current();
    let mut result: Vec<CatalogItem> = Vec::new();

    for block in ANDROID_PACKAGE.captures_iter(xml) {
        let text = &block[0];
        let Some(path) = ANDROID_PATH.captures(text).map(|c| c[1].to_string()) else {
            continue;
        };
        let display = ANDROID_DISPLAY
            .captures(text)
            .map(|c| c[1].to_string())
            .unwrap_or_else(|| path.clone());

        for archive in ANDROID_ARCHIVE.captures_iter(text) {
            let archive_text = &archive[0];
            // 只保留当前宿主系统的归档；没有 <host-os> 的视为通用包
            let host_matches = match ANDROID_HOST_OS.captures(archive_text) {
                Some(caps) => &caps[1] == host.android_host_os,
                None => true,
            };
            if !host_matches {
                continue;
            }
            let Some(url) = ANDROID_URL.captures(archive_text).map(|c| c[1].to_string()) else {
                continue;
            };
            let size = ANDROID_SIZE
                .captures(archive_text)
                .and_then(|c| c[1].parse::<u64>().ok())
                .unwrap_or(0);
            let checksum = ANDROID_CHECKSUM.captures(archive_text).map(|c| Checksum {
                algo: c[1].to_string(),
                value: c[2].to_string(),
            });

            let version = if path.contains(';') {
                path.split(';').nth(1).unwrap_or(&path).to_string()
            } else {
                path.clone()
            };

            result.push(CatalogItem {
                id: format!("android:{}", path),
                kind: if path.starts_with("cmdline-tools") {
                    "android-sdk".into()
                } else {
                    "android-pkg".into()
                },
                label: display.clone(),
                version,
                channel: None,
                flavor: None,
                platform: Some(host.id.into()),
                arch: Some(host.engine_arch.into()),
                url: if url.starts_with("http") {
                    url
                } else {
                    format!("{}{}", ANDROID_BASE, url)
                },
                mirrors: None,
                size_bytes: size,
                checksum,
                strategy: "unzip".into(),
                requires: None,
                published_at: None,
            });
            break;
        }
    }

    result
}

const ANDROID_REQUIRED: [&str; 4] = [
    "cmdline-tools;latest",
    "platform-tools",
    "build-tools;34.0.0",
    "platforms;android-34",
];

async fn load_android_index(force: bool) -> Result<String, String> {
    let cache = cache_file("android-repository.json");
    if !force {
        if let Ok(text) = fs::read_to_string(&cache) {
            if let Ok(value) = serde_json::from_str::<Value>(&text) {
                let at = value.get("at").and_then(|v| v.as_i64()).unwrap_or(0);
                if crate::sys::now_ms() - at < 86_400_000 {
                    if let Some(xml) = value.get("xml").and_then(|v| v.as_str()) {
                        return Ok(xml.to_string());
                    }
                }
            }
        }
    }

    let response = http_client()
        .get(ANDROID_INDEX)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(t1(
            "Android SDK 索引 {status}",
            "status",
            response.status().as_u16(),
        ));
    }
    let xml = response.text().await.map_err(|e| e.to_string())?;

    let _ = fs::create_dir_all(cache_dir());
    let payload = serde_json::json!({ "at": crate::sys::now_ms(), "xml": xml });
    if let Ok(text) = serde_json::to_string(&payload) {
        let _ = fs::write(cache, text);
    }
    Ok(xml)
}

pub async fn fetch_android(force: bool) -> Result<Vec<CatalogItem>, String> {
    let xml = load_android_index(force).await?;
    let packages = parse_android_packages(&xml);

    let mut items = Vec::with_capacity(ANDROID_REQUIRED.len());
    for wanted in ANDROID_REQUIRED {
        let wanted_id = format!("android:{}", wanted);
        let mut hit = packages.iter().find(|item| item.id == wanted_id).cloned();
        if hit.is_none() && wanted.starts_with("build-tools;") {
            hit = packages
                .iter()
                .filter(|item| item.id.starts_with("android:build-tools;34."))
                .max_by(|a, b| a.id.cmp(&b.id))
                .cloned();
        }
        if hit.is_none() && wanted == "platforms;android-34" {
            hit = packages
                .iter()
                .filter(|item| item.id.starts_with("android:platforms;android-"))
                .max_by(|a, b| a.id.cmp(&b.id))
                .cloned();
        }
        if let Some(item) = hit {
            items.push(item);
        }
    }
    Ok(items)
}

/// 索引里的全部包（工具链页的「选择版本下载」用这个）
pub async fn fetch_android_all(force: bool) -> Result<Vec<CatalogItem>, String> {
    let xml = load_android_index(force).await?;
    let mut packages = parse_android_packages(&xml);
    packages.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(packages)
}

// ── Gradle ────────────────────────────────────────────────

pub fn gradle_items() -> Vec<CatalogItem> {
    let host = Host::current();
    let (platform, arch) = (host.id, host.engine_arch);
    vec![CatalogItem {
        id: format!("gradle:{}", GRADLE_VERSION),
        kind: "gradle".into(),
        label: format!("Gradle {}", GRADLE_VERSION),
        version: GRADLE_VERSION.into(),
        channel: None,
        flavor: None,
        platform: Some(platform.into()),
        arch: Some(arch.into()),
        url: format!(
            "https://services.gradle.org/distributions/gradle-{}-bin.zip",
            GRADLE_VERSION
        ),
        mirrors: None,
        size_bytes: 0,
        checksum: None,
        strategy: "unzip".into(),
        requires: Some(vec!["jdk".to_string()]),
        published_at: None,
    }]
}

/// 引擎 + 组件统一清单；单个源失败不影响其它源
pub async fn fetch_all(force: bool) -> Result<Vec<CatalogItem>, String> {
    let (godot, jdk, android) = tokio::join!(
        fetch_godot(force),
        fetch_jdk(force),
        fetch_android(force)
    );

    let mut items = Vec::new();
    if let Ok(list) = godot {
        items.extend(list);
    }
    if let Ok(list) = jdk {
        items.extend(list);
    }
    if let Ok(list) = android {
        items.extend(list);
    }
    items.extend(gradle_items());

    if items.is_empty() {
        return Err(t("所有组件源均不可用（检查网络或代理）"));
    }
    Ok(items)
}