//! 环境体检：.NET / 导出模板 / JDK / Android SDK / Gradle / Git / 磁盘 / 组件库。

use crate::godot_settings::list_godot_settings;
use crate::model::{
    AndroidRoot, AndroidSdkReport, DiskReport, DotnetReport, EnvReport, ExportTemplate, GitReport,
    GradleDist, GradleReport, JdkReport, ManagedAndroid, ManagedComponents, PathJava,
};
use crate::paths::{components_dir, export_templates_dir, godot_config_dir, local_data_dir};
use crate::sys::{dir_size, drive_roots, find_on_path, read_dir, run_ok, same_dir};
use once_cell::sync::Lazy;
use regex::Regex;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

static RELEASE_VERSION: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"JAVA_VERSION="([^"]+)""#).unwrap());
static JAVA_VERSION: Lazy<Regex> = Lazy::new(|| Regex::new(r#"version "([^"]+)""#).unwrap());
static GIT_VERSION: Lazy<Regex> = Lazy::new(|| Regex::new(r"git version (\S+)").unwrap());
static SDK_DIR: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[(.+?)\]").unwrap());
static GRADLE_BIN: Lazy<Regex> = Lazy::new(|| Regex::new(r"^gradle-.+-bin$").unwrap());

fn looks_like_android_sdk(dir: &Path) -> bool {
    dir.join("platform-tools").join("adb.exe").exists()
        || dir.join("platforms").exists()
        || dir.join("build-tools").exists()
        || dir.join("cmdline-tools").exists()
}

fn unique_paths(list: Vec<String>) -> Vec<String> {
    let mut seen: Vec<String> = Vec::new();
    let mut result = Vec::new();
    for item in list {
        if item.trim().is_empty() {
            continue;
        }
        let normalized = PathBuf::from(&item)
            .to_string_lossy()
            .to_string();
        let key = normalized.to_lowercase();
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        result.push(normalized);
    }
    result
}

/// Android SDK 候选：配置过的路径 → 环境变量 → Hub 组件库 → 系统默认 → 各盘根下的常见命名
fn android_sdk_candidates(configured: &[String]) -> Vec<String> {
    let mut list: Vec<String> = configured.to_vec();
    for key in ["ANDROID_HOME", "ANDROID_SDK_ROOT"] {
        if let Ok(value) = env::var(key) {
            if !value.trim().is_empty() {
                list.push(value);
            }
        }
    }
    list.push(components_dir().join("android-sdk").to_string_lossy().to_string());
    if let Ok(local) = env::var("LOCALAPPDATA") {
        list.push(
            PathBuf::from(local)
                .join("Android")
                .join("Sdk")
                .to_string_lossy()
                .to_string(),
        );
    }
    for root in drive_roots() {
        for name in ["Android SDK", "AndroidSDK", "Android\\Sdk", "Android", "Sdk"] {
            list.push(root.join(name).to_string_lossy().to_string());
        }
    }

    unique_paths(list)
        .into_iter()
        .filter(|dir| {
            let path = Path::new(dir);
            path.exists() && looks_like_android_sdk(path)
        })
        .collect()
}

/// JDK 候选：配置过的路径 → JAVA_HOME → Hub 组件库 → PATH 上的 java → Program Files 里各发行版
fn java_home_candidates(configured: &[String]) -> Vec<String> {
    let mut list: Vec<String> = configured.to_vec();
    if let Ok(home) = env::var("JAVA_HOME") {
        if !home.trim().is_empty() {
            list.push(home);
        }
    }
    let hub_jdk = components_dir().join("jdk");
    for name in read_dir(&hub_jdk) {
        list.push(hub_jdk.join(name).to_string_lossy().to_string());
    }

    let vendors = [
        "Java",
        "Eclipse Adoptium",
        "Eclipse Foundation",
        "Microsoft",
        "Amazon Corretto",
        "Zulu",
        "JetBrains",
    ];
    for base in [env::var("ProgramFiles").ok(), env::var("ProgramFiles(x86)").ok()]
        .into_iter()
        .flatten()
    {
        for vendor in vendors {
            let vendor_dir = PathBuf::from(&base).join(vendor);
            for name in read_dir(&vendor_dir) {
                list.push(vendor_dir.join(name).to_string_lossy().to_string());
            }
        }
    }

    if let Some(java_exe) = find_on_path("java.exe") {
        if let Some(home) = java_exe.parent().and_then(|p| p.parent()) {
            list.push(home.to_string_lossy().to_string());
        }
    }

    unique_paths(list)
        .into_iter()
        .filter(|dir| Path::new(dir).join("bin").join("java.exe").exists())
        .collect()
}

fn read_jdk_version(home: &str) -> Option<String> {
    let text = fs::read_to_string(Path::new(home).join("release")).ok()?;
    RELEASE_VERSION.captures(&text).map(|c| c[1].to_string())
}

/// 项目自带的 gradle wrapper 会把发行版下到 ~/.gradle/wrapper/dists/
fn gradle_cache_distributions() -> Vec<GradleDist> {
    let base = crate::paths::home_dir().join(".gradle").join("wrapper").join("dists");
    let mut found = Vec::new();

    for name in read_dir(&base) {
        if !GRADLE_BIN.is_match(&name) {
            continue;
        }
        for hash in read_dir(&base.join(&name)) {
            for dist in read_dir(&base.join(&name).join(&hash)) {
                if !dist.starts_with("gradle-") {
                    continue;
                }
                let dir = base.join(&name).join(&hash).join(&dist);
                if !dir.join("bin").join("gradle.bat").exists() {
                    continue;
                }
                found.push(GradleDist {
                    version: dist.trim_start_matches("gradle-").to_string(),
                    path: dir.to_string_lossy().to_string(),
                });
            }
        }
    }

    found.sort_by(|a, b| {
        crate::parsers::compare_version(&b.version, &a.version).cmp(&0)
    });
    found
}

fn android_reduce(dir: &str) -> AndroidRoot {
    let base = Path::new(dir);
    AndroidRoot {
        path: dir.to_string(),
        platform_tools: base.join("platform-tools").join("adb.exe").exists(),
        cmdline_tools: base
            .join("cmdline-tools")
            .join("latest")
            .join("bin")
            .join("sdkmanager.bat")
            .exists(),
        build_tools: read_dir(&base.join("build-tools")),
        platforms: read_dir(&base.join("platforms")),
        active: false,
    }
}

fn android_score(root: &AndroidRoot) -> i64 {
    (if root.platform_tools { 2 } else { 0 })
        + (if root.cmdline_tools { 2 } else { 0 })
        + root.build_tools.len() as i64
        + root.platforms.len() as i64
}

/// 同步版本的体检（调用方负责放到阻塞线程里）
pub fn check_env_sync() -> EnvReport {
    // 先把编辑器设置读出来：Godot 实际用哪个 SDK / JDK 就写在这儿
    let settings_files = list_godot_settings();
    let configured_jdk: Vec<String> = settings_files
        .iter()
        .filter_map(|file| file.java_sdk_path.clone())
        .collect();
    let configured_sdk: Vec<String> = settings_files
        .iter()
        .filter_map(|file| file.android_sdk_path.clone())
        .collect();

    // .NET SDK
    let dotnet = run_ok("dotnet", &["--list-sdks"], 8_000);
    let sdk_lines: Vec<String> = dotnet
        .stdout
        .lines()
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
        .collect();
    let versions: Vec<String> = sdk_lines
        .iter()
        .filter_map(|line| line.split(' ').next().map(|v| v.to_string()))
        .filter(|v| {
            let parts: Vec<&str> = v.split('.').collect();
            parts.len() >= 3 && parts[0].chars().all(|c| c.is_ascii_digit())
        })
        .collect();
    let sdk_dirs: Vec<String> = sdk_lines
        .iter()
        .filter_map(|line| SDK_DIR.captures(line).map(|c| c[1].to_string()))
        .collect();
    let dotnet_path = sdk_dirs.first().map(|dir| {
        Path::new(dir)
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| dir.clone())
    });

    // 导出模板
    let templates_dir = export_templates_dir();
    let export_templates: Vec<ExportTemplate> = read_dir(&templates_dir)
        .into_iter()
        .filter_map(|name| {
            let dir = templates_dir.join(&name);
            let version_file = dir.join("version.txt");
            let version = fs::read_to_string(&version_file).ok()?.trim().to_string();
            Some(ExportTemplate {
                version,
                path: dir.to_string_lossy().to_string(),
            })
        })
        .collect();

    // JDK
    let jdk_home = java_home_candidates(&configured_jdk).into_iter().next();
    let mut jdk_version = jdk_home.as_ref().and_then(|home| read_jdk_version(home));
    if jdk_version.is_none() {
        if let Some(home) = &jdk_home {
            let probe = run_ok(
                &Path::new(home).join("bin").join("java.exe").to_string_lossy(),
                &["-version"],
                6_000,
            );
            jdk_version = JAVA_VERSION.captures(&probe.stderr).map(|c| c[1].to_string());
        }
    }

    // PATH 上的那个 java：Godot 在编辑器设置和 JAVA_HOME 都空的时候会回退到它
    let path_java_exe = find_on_path("java.exe");
    let mut path_java_home = path_java_exe
        .as_ref()
        .and_then(|exe| exe.parent().and_then(|p| p.parent()))
        .map(|p| p.to_string_lossy().to_string());
    let mut path_java_version = None;
    if path_java_exe.is_some() {
        let probe = run_ok("java", &["-version"], 8_000);
        path_java_version = JAVA_VERSION.captures(&probe.stderr).map(|c| c[1].to_string());
        if let Some(exe) = &path_java_exe {
            if let Ok(real) = fs::canonicalize(exe) {
                if let Some(real_home) = real.parent().and_then(|p| p.parent()) {
                    if real_home.join("release").exists() {
                        path_java_home = Some(real_home.to_string_lossy().to_string());
                    }
                }
            }
        }
    }

    // Android SDK：Godot 只认一个根（编辑器设置里那个）
    let mut android_infos: Vec<AndroidRoot> = android_sdk_candidates(&configured_sdk)
        .iter()
        .map(|dir| android_reduce(dir))
        .collect();
    let best = android_infos
        .iter()
        .max_by_key(|root| android_score(root))
        .cloned();
    let configured_root = configured_sdk
        .iter()
        .find(|path| android_infos.iter().any(|info| same_dir(&info.path, path)))
        .cloned();
    let active_index = configured_root
        .as_ref()
        .and_then(|root| android_infos.iter().position(|info| same_dir(&info.path, root)))
        .or_else(|| {
            best.as_ref()
                .and_then(|best| android_infos.iter().position(|info| info.path == best.path))
        });
    if let Some(index) = active_index {
        android_infos[index].active = true;
    }
    let active = active_index.and_then(|index| android_infos.get(index).cloned());
    let android_sdk = AndroidSdkReport {
        installed: !android_infos.is_empty(),
        path: active.as_ref().map(|root| root.path.clone()),
        platform_tools: active.as_ref().map(|r| r.platform_tools).unwrap_or(false),
        cmdline_tools: active.as_ref().map(|r| r.cmdline_tools).unwrap_or(false),
        build_tools: active.as_ref().map(|r| r.build_tools.clone()).unwrap_or_default(),
        platforms: active.as_ref().map(|r| r.platforms.clone()).unwrap_or_default(),
        roots: android_infos,
    };

    // Git
    let git_probe = run_ok("git", &["--version"], 6_000);
    let git_version = GIT_VERSION.captures(&git_probe.stdout).map(|c| c[1].to_string());

    // 磁盘
    let local = local_data_dir();
    let free_bytes = fs2::available_space(&local).unwrap_or(0);

    // GodotHub 自己管理的组件库
    let components = components_dir();
    let managed_jdk = read_dir(&components.join("jdk"))
        .into_iter()
        .filter(|name| !name.starts_with('.'))
        .collect();
    let managed_gradle = read_dir(&components.join("gradle"))
        .into_iter()
        .filter(|name| !name.starts_with('.'))
        .collect();
    let managed_android_dir = components.join("android-sdk");
    let managed_android = ManagedAndroid {
        present: managed_android_dir.exists(),
        platform_tools: managed_android_dir
            .join("platform-tools")
            .join("adb.exe")
            .exists(),
        cmdline_tools: managed_android_dir
            .join("cmdline-tools")
            .join("latest")
            .join("bin")
            .join("sdkmanager.bat")
            .exists(),
        build_tools: read_dir(&managed_android_dir.join("build-tools")),
        platforms: read_dir(&managed_android_dir.join("platforms")),
    };

    EnvReport {
        dotnet: DotnetReport {
            sdk_count: versions.len(),
            versions,
            path: dotnet_path,
        },
        export_templates,
        jdk: JdkReport {
            installed: jdk_home.is_some(),
            version: jdk_version,
            home: jdk_home,
            java_home_env: env::var("JAVA_HOME").ok().filter(|v| !v.trim().is_empty()),
            path_java: path_java_home.map(|home| PathJava {
                home,
                version: path_java_version,
            }),
        },
        android_sdk,
        gradle: GradleReport {
            cached: gradle_cache_distributions(),
            home_env: env::var("GRADLE_HOME").ok().filter(|v| !v.trim().is_empty()),
            on_path: find_on_path("gradle.bat")
                .or_else(|| find_on_path("gradle.exe"))
                .or_else(|| find_on_path("gradle"))
                .map(|p| p.to_string_lossy().to_string()),
        },
        git: GitReport {
            installed: git_version.is_some(),
            version: git_version,
        },
        disk: DiskReport {
            path: local.to_string_lossy().to_string(),
            free_bytes,
        },
        godot_config_dir: godot_config_dir().to_string_lossy().to_string(),
        editor_settings: settings_files,
        components_dir: components.to_string_lossy().to_string(),
        components_bytes: dir_size(&components),
        managed: ManagedComponents {
            jdk: managed_jdk,
            gradle: managed_gradle,
            android: managed_android,
        },
    }
}

#[allow(dead_code)]
fn unused_console(exe: &str) -> Option<String> {
    crate::engines::find_console_variant(exe)
}