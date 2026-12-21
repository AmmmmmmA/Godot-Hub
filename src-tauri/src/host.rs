//! 主机平台描述：把「当前系统是什么、官方下载怎么命名」集中到这一处。
//! 其它模块只读 `Host::current()`，不再各自写 cfg / cfg! 分支；
//! 新增平台时只需要在这里补一条描述（策略表模式）。

/// 主机平台静态描述：全部字段在编译期确定，`current()` 零成本
#[derive(Clone, Copy)]
pub struct Host {
    /// 与清单 platform 字段同一套取值：windows / macos / linux
    pub id: &'static str,
    /// 官方引擎包架构标识：Windows=x64，macOS=universal
    pub engine_arch: &'static str,
    /// 下载页引擎 slug：(标准版, mono 版)
    pub engine_slugs: (&'static str, &'static str),
    /// 下载页平台参数
    pub engine_platform_param: &'static str,
    /// Adoptium JDK 包架构标识
    pub jdk_arch: &'static str,
    /// Android 索引里的 host-os 取值
    pub android_host_os: &'static str,
    /// 组件库里的可执行文件名（macOS 没有 .exe / .bat 后缀）
    pub adb_bin: &'static str,
    pub sdkmanager_bin: &'static str,
    pub java_bin: &'static str,
    pub gradle_script: &'static str,
    /// PATH 上查找 Gradle 时依次尝试的名字
    pub gradle_bins: &'static [&'static str],
    /// 引擎是否以 .app 包分发（macOS）
    pub engine_bundle: bool,
}

const WINDOWS_ADOTIUM_API: &str =
    "https://api.adoptium.net/v3/assets/latest/17/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse";

impl Host {
    /// 当前主机平台描述
    pub const fn current() -> Host {
        #[cfg(windows)]
        {
            Host {
                id: "windows",
                engine_arch: "x64",
                engine_slugs: ("win64.exe.zip", "mono_win64.zip"),
                engine_platform_param: "windows.64",
                jdk_arch: "x64",
                android_host_os: "windows",
                adb_bin: "adb.exe",
                sdkmanager_bin: "sdkmanager.bat",
                java_bin: "java.exe",
                gradle_script: "gradle.bat",
                gradle_bins: &["gradle.bat", "gradle.exe", "gradle"],
                engine_bundle: false,
            }
        }
        #[cfg(target_os = "macos")]
        {
            Host {
                id: "macos",
                engine_arch: "universal",
                engine_slugs: ("macos.universal.zip", "mono_macos.universal.zip"),
                engine_platform_param: "macos.64",
                jdk_arch: if cfg!(target_arch = "aarch64") {
                    "arm64"
                } else {
                    "x64"
                },
                android_host_os: "macosx",
                adb_bin: "adb",
                sdkmanager_bin: "sdkmanager",
                java_bin: "java",
                gradle_script: "gradle",
                gradle_bins: &["gradle"],
                engine_bundle: true,
            }
        }
        #[cfg(all(not(windows), not(target_os = "macos")))]
        {
            Host {
                id: "linux",
                engine_arch: "x64",
                engine_slugs: ("linux.x86_64.zip", "mono_linux_x86_64.zip"),
                engine_platform_param: "linux.64",
                jdk_arch: "x64",
                android_host_os: "linux",
                adb_bin: "adb",
                sdkmanager_bin: "sdkmanager",
                java_bin: "java",
                gradle_script: "gradle",
                gradle_bins: &["gradle"],
                engine_bundle: false,
            }
        }
    }

    /// GitHub release 直链里的引擎资产文件名
    pub fn release_engine_asset(&self, tag: &str, flavor: &str) -> String {
        if self.engine_bundle {
            let prefix = if flavor == "mono" { "mono_" } else { "" };
            format!("Godot_v{tag}_{prefix}macos.universal.zip")
        } else if flavor == "mono" {
            format!("Godot_v{tag}_mono_win64.zip")
        } else {
            format!("Godot_v{tag}_win64.exe.zip")
        }
    }

    /// Adoptium 查询地址：Windows 取 x64 zip，macOS 取对应架构的 tar.gz
    pub fn adoptium_api(&self) -> String {
        if self.engine_bundle {
            format!(
                "https://api.adoptium.net/v3/assets/latest/17/hotspot?architecture={}&image_type=jdk&os=mac&vendor=eclipse",
                self.jdk_arch
            )
        } else {
            WINDOWS_ADOTIUM_API.to_string()
        }
    }
}