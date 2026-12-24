//! 环境体检：.NET / 导出模板 / JDK / Android SDK / Gradle / Git / 磁盘 / 组件库。

use crate::godot_settings::list_godot_settings;
use crate::host::Host;
use crate::model::{
    AndroidRoot, AndroidSdkReport, DiskReport, DotnetReport, EnvReport, ExportTemplate, GitReport,
    GradleDist, GradleReport, JdkReport, ManagedAndroid, ManagedComponents, PathJava, XcodeReport,
};
use crate::paths::{
    android_sdk_dir, export_templates_dir, godot_config_dir, gradle_dir, jdk_dir,
    local_data_dir,
};
use crate::sys::{dir_size, drive_roots, find_on_path, read_dir, run_ok, same_dir, Capture};
use once_cell::sync::Lazy;
use regex::Regex;
use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

// 平台相关的可执行文件名统一来自 Host（见 host.rs），这里不再各自 cfg。

static RELEASE_VERSION: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"JAVA_VERSION="([^"]+)""#).unwrap());
static JAVA_VERSION: Lazy<Regex> = Lazy::new(|| Regex::new(r#"version "([^"]+)""#).unwrap());
static GIT_VERSION: Lazy<Regex> = Lazy::new(|| Regex::new(r"git version (\S+)").unwrap());
static SDK_DIR: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[(.+?)\]").unwrap());
static GRADLE_BIN: Lazy<Regex> = Lazy::new(|| Regex::new(r"^gradle-.+-bin$").unwrap());

fn looks_like_android_sdk(dir: &Path) -> bool {
    dir.join("platform-tools").join(Host::current().adb_bin).exists()
        || dir.join("platforms").exists()
        || dir.join("build-tools").exists()
        || dir.join("cmdline-tools").exists()
}

fn unique_paths(list: Vec<String>) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::with_capacity(list.len());
    let mut result = Vec::with_capacity(list.len());
    for item in list {
        if item.trim().is_empty() {
            continue;
        }
        let normalized = PathBuf::from(&item).to_string_lossy().to_string();
        let key = normalized.to_lowercase();
        if !seen.insert(key) {
            continue;
        }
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
    list.push(android_sdk_dir().to_string_lossy().to_string());
    #[cfg(windows)]
    {
        if let Ok(local) = env::var("LOCALAPPDATA") {
            list.push(
                PathBuf::from(local)
                    .join("Android")
                    .join("Sdk")
                    .to_string_lossy()
                    .to_string(),
            );
        }
    }
    // macOS 上 Android Studio / sdkmanager 的默认落点：~/Library/Android/sdk
    #[cfg(not(windows))]
    {
        list.push(
            crate::paths::home_dir()
                .join("Library")
                .join("Android")
                .join("sdk")
                .to_string_lossy()
                .to_string(),
        );
    }
    for root in drive_roots() {
        for name in ["Android SDK", "AndroidSDK"] {
            list.push(root.join(name).to_string_lossy().to_string());
        }
        list.push(root.join("Android").join("Sdk").to_string_lossy().to_string());
        list.push(root.join("Android").to_string_lossy().to_string());
        list.push(root.join("Sdk").to_string_lossy().to_string());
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
    let hub_jdk = jdk_dir();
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

    let host = Host::current();
    if let Some(java_exe) = find_on_path(host.java_bin) {
        if let Some(home) = java_exe.parent().and_then(|p| p.parent()) {
            list.push(home.to_string_lossy().to_string());
        }
    }

    // macOS：/Library/Java/JavaVirtualMachines 下是标准位置；Homebrew 的 openjdk 在 opt 里
    #[cfg(target_os = "macos")]
    {
        let mut mac_bases: Vec<PathBuf> = vec![PathBuf::from("/Library/Java/JavaVirtualMachines")];
        mac_bases.push(
            crate::paths::home_dir()
                .join("Library")
                .join("Java")
                .join("JavaVirtualMachines"),
        );
        for base in mac_bases {
            for name in read_dir(&base) {
                if name.starts_with('.') {
                    continue;
                }
                list.push(
                    base.join(&name)
                        .join("Contents")
                        .join("Home")
                        .to_string_lossy()
                        .to_string(),
                );
            }
        }
        for opt in ["/opt/homebrew/opt", "/usr/local/opt"] {
            for name in read_dir(Path::new(opt)) {
                if name.contains("openjdk") {
                    list.push(
                        Path::new(opt)
                            .join(&name)
                            .join("libexec")
                            .join("openjdk.jdk")
                            .join("Contents")
                            .join("Home")
                            .to_string_lossy()
                            .to_string(),
                    );
                }
            }
        }
    }

    unique_paths(list)
        .into_iter()
        // macOS 没装 JDK 时 /usr/bin/java 仍是系统桩，别把它当成 JDK
        .filter(|dir| dir != "/usr" && Path::new(dir).join("bin").join(host.java_bin).exists())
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
                if !dir.join("bin").join(Host::current().gradle_script).exists() {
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
    let host = Host::current();
    let base = Path::new(dir);
    AndroidRoot {
        path: dir.to_string(),
        platform_tools: base.join("platform-tools").join(host.adb_bin).exists(),
        cmdline_tools: base
            .join("cmdline-tools")
            .join("latest")
            .join("bin")
            .join(host.sdkmanager_bin)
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

fn empty_capture() -> Capture {
    Capture {
        code: None,
        stdout: String::new(),
        stderr: String::new(),
    }
}

fn join_capture(handle: std::thread::ScopedJoinHandle<'_, Capture>) -> Capture {
    handle.join().unwrap_or_else(|_| empty_capture())
}

/// 同步版本的体检（调用方负责放到阻塞线程里）
pub fn check_env_sync() -> EnvReport {
    let host = Host::current();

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

    // JDK：候选路径都是纯文件系统操作，先定下来；真正起进程放到后面的并发行里
    let jdk_home = java_home_candidates(&configured_jdk).into_iter().next();
    let jdk_release_version = jdk_home.as_ref().and_then(|home| read_jdk_version(home));
    let jdk_probe_home = if jdk_release_version.is_none() {
        jdk_home.clone()
    } else {
        None
    };

    // PATH 上的那个 java：Godot 在编辑器设置和 JAVA_HOME 都空的时候会回退到它
    let path_java_exe = find_on_path(host.java_bin);
    let mut path_java_home = path_java_exe
        .as_ref()
        .and_then(|exe| exe.parent().and_then(|p| p.parent()))
        .map(|p| p.to_string_lossy().to_string());
    if let Some(exe) = &path_java_exe {
        if let Ok(real) = fs::canonicalize(exe) {
            if let Some(real_home) = real.parent().and_then(|p| p.parent()) {
                if real_home.join("release").exists() {
                    path_java_home = Some(real_home.to_string_lossy().to_string());
                }
            }
        }
    }

    // Android SDK 候选（目录扫描，很快）
    let mut android_infos: Vec<AndroidRoot> = android_sdk_candidates(&configured_sdk)
        .iter()
        .map(|dir| android_reduce(dir))
        .collect();

    // 外部命令（dotnet / git / java / xcode-select）和组件库体积统计互不依赖，
    // 放进同一个线程作用域并行跑：总耗时取最慢的一项，而不是逐项累加
    let (
        dotnet,
        git_probe,
        xcode_probe,
        jdk_probe,
        path_java_probe,
        gradle_cached,
        components_bytes,
    ) = std::thread::scope(|scope| {
        let dotnet = scope.spawn(|| run_ok("dotnet", &["--list-sdks"], 8_000));
        let git = scope.spawn(|| run_ok("git", &["--version"], 6_000));
        #[cfg(target_os = "macos")]
        let xcode = Some(scope.spawn(|| run_ok("xcode-select", &["-p"], 5_000)));
        #[cfg(not(target_os = "macos"))]
        let xcode = None::<std::thread::ScopedJoinHandle<'_, Capture>>;
        let jdk_probe = jdk_probe_home.as_ref().map(|home| {
            let java = Path::new(home)
                .join("bin")
                .join(host.java_bin)
                .to_string_lossy()
                .to_string();
            scope.spawn(move || run_ok(&java, &["-version"], 6_000))
        });
        let path_java_probe = path_java_exe
            .as_ref()
            .map(|_| scope.spawn(move || run_ok(host.java_bin, &["-version"], 8_000)));
        let gradle_cached = scope.spawn(gradle_cache_distributions);
        let components_bytes = scope.spawn(|| dir_size(&crate::paths::components_dir()));

        // 全部起完再统一回收，保证它们真的并行
        (
            join_capture(dotnet),
            join_capture(git),
            xcode.map(join_capture),
            jdk_probe.map(join_capture),
            path_java_probe.map(join_capture),
            gradle_cached.join().unwrap_or_default(),
            components_bytes.join().unwrap_or(0),
        )
    });

    // .NET SDK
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

    // JDK 版本：优先读 release 文件，没有就解析 java -version 输出
    let mut jdk_version = jdk_release_version;
    if jdk_version.is_none() {
        if let Some(probe) = &jdk_probe {
            jdk_version = JAVA_VERSION.captures(&probe.stderr).map(|c| c[1].to_string());
        }
    }
    let path_java_version = path_java_probe
        .and_then(|probe| JAVA_VERSION.captures(&probe.stderr).map(|c| c[1].to_string()));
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
    let git_version = GIT_VERSION
        .captures(&git_probe.stdout)
        .map(|c| c[1].to_string());

    // Xcode：只有 macOS 能出 iOS 包；xcode-select -p 指向 Xcode.app 才算装了完整 Xcode
    #[cfg(target_os = "macos")]
    let xcode = {
        let probe = xcode_probe.unwrap_or_else(empty_capture);
        let path = probe.stdout.trim().to_string();
        let installed = path.contains("Xcode.app") && Path::new(&path).exists();
        XcodeReport {
            installed,
            path: if path.is_empty() { None } else { Some(path) },
        }
    };
    #[cfg(not(target_os = "macos"))]
    let xcode = {
        let _ = xcode_probe;
        XcodeReport::default()
    };

    // 磁盘
    let local = local_data_dir();
    let free_bytes = fs2::available_space(&local).unwrap_or(0);

    // GodotHub 自己管理的组件库
    let managed_jdk = read_dir(&jdk_dir())
        .into_iter()
        .filter(|name| !name.starts_with('.'))
        .collect();
    let managed_gradle = read_dir(&gradle_dir())
        .into_iter()
        .filter(|name| !name.starts_with('.'))
        .collect();
    let managed_android_dir = android_sdk_dir();
    let managed_android = ManagedAndroid {
        present: managed_android_dir.exists(),
        platform_tools: managed_android_dir
            .join("platform-tools")
            .join(host.adb_bin)
            .exists(),
        cmdline_tools: managed_android_dir
            .join("cmdline-tools")
            .join("latest")
            .join("bin")
            .join(host.sdkmanager_bin)
            .exists(),
        build_tools: read_dir(&managed_android_dir.join("build-tools")),
        platforms: read_dir(&managed_android_dir.join("platforms")),
    };

    EnvReport {
        platform: host.id.to_string(),
        xcode,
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
            cached: gradle_cached,
            home_env: env::var("GRADLE_HOME").ok().filter(|v| !v.trim().is_empty()),
            on_path: host
                .gradle_bins
                .iter()
                .find_map(|name| find_on_path(name))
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
        home_dir: crate::paths::home_dir().to_string_lossy().to_string(),
        app_data_dir: crate::paths::app_data_dir().to_string_lossy().to_string(),
        engines_dir: crate::paths::engines_dir().to_string_lossy().to_string(),
        data_root_custom: crate::paths::data_root_is_custom(),
        editor_settings: settings_files,
        components_dir: crate::paths::components_dir().to_string_lossy().to_string(),
        components_bytes,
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