//! 与渲染层共享的数据结构。
//! 字段一律 camelCase，和 `src/shared/types.ts` 一一对应；可选字段缺省即不序列化，
//! 保证前端拿到的 JSON 形状和 Electron 版完全一致。

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Engine {
    pub id: String,
    pub version: String,
    pub channel: String,
    pub flavor: String,
    pub platform: String,
    pub arch: String,
    pub exe_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub console_path: Option<String>,
    pub source: String,
    pub verified: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_default: Option<bool>,
    pub installed_at: i64,
    pub size_bytes: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_missing: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct DetectedProjectInfo {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub renderer: Option<String>,
    #[serde(default)]
    pub dotnet: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Project {
    pub id: String,
    pub path: String,
    pub name: String,
    pub engine_id: Option<String>,
    pub engine_locked: Option<bool>,
    pub detected: DetectedProjectInfo,
    pub tags: Vec<String>,
    pub favorite: bool,
    pub args: Option<String>,
    /// 图标是否已缓存到磁盘（内容走 project_icons 命令按需读取，不进配置也不随事件广播）
    #[serde(default)]
    pub has_icon: bool,
    pub last_opened_at: Option<i64>,
    pub open_count: u32,
    pub missing: bool,
    pub added_at: i64,
}

impl Default for Project {
    fn default() -> Self {
        Self {
            id: String::new(),
            path: String::new(),
            name: String::new(),
            engine_id: None,
            engine_locked: None,
            detected: DetectedProjectInfo::default(),
            tags: Vec::new(),
            favorite: false,
            args: None,
            has_icon: false,
            last_opened_at: None,
            open_count: 0,
            missing: false,
            added_at: 0,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitInfo {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dirty: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub project_roots: Vec<String>,
    pub extra_engine_roots: Vec<String>,
    pub theme: String,
    pub language: String,
    pub confirm_version_mismatch: bool,
    pub close_to_tray: bool,
    pub components_root: String,
    pub engines_root: String,
    pub godot_config_root: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            project_roots: Vec::new(),
            extra_engine_roots: Vec::new(),
            theme: "dark".into(),
            language: "zh-CN".into(),
            confirm_version_mismatch: true,
            close_to_tray: true,
            components_root: String::new(),
            engines_root: String::new(),
            godot_config_root: String::new(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExportTemplate {
    pub version: String,
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GodotSettingFile {
    pub version: String,
    pub file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub android_sdk_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub java_sdk_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub android_sdk_exists: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub java_sdk_exists: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct AndroidRoot {
    pub path: String,
    pub platform_tools: bool,
    pub cmdline_tools: bool,
    pub build_tools: Vec<String>,
    pub platforms: Vec<String>,
    pub active: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct AndroidSdkReport {
    pub installed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub platform_tools: bool,
    pub cmdline_tools: bool,
    pub build_tools: Vec<String>,
    pub platforms: Vec<String>,
    pub roots: Vec<AndroidRoot>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct DotnetReport {
    pub sdk_count: usize,
    pub versions: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct JdkReport {
    pub installed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub home: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub java_home_env: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path_java: Option<PathJava>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PathJava {
    pub home: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GradleReport {
    pub cached: Vec<GradleDist>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub home_env: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on_path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GradleDist {
    pub version: String,
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitReport {
    pub installed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct DiskReport {
    pub path: String,
    pub free_bytes: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ManagedAndroid {
    pub present: bool,
    pub platform_tools: bool,
    pub cmdline_tools: bool,
    pub build_tools: Vec<String>,
    pub platforms: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ManagedComponents {
    pub jdk: Vec<String>,
    pub gradle: Vec<String>,
    pub android: ManagedAndroid,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct XcodeReport {
    pub installed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct EnvReport {
    /// 当前运行的宿主平台：windows / macos / linux
    pub platform: String,
    /// 仅 macOS 有意义：是否装了完整的 Xcode（iOS 导出必需）
    #[serde(default)]
    pub xcode: XcodeReport,
    pub dotnet: DotnetReport,
    pub export_templates: Vec<ExportTemplate>,
    pub jdk: JdkReport,
    pub android_sdk: AndroidSdkReport,
    pub gradle: GradleReport,
    pub git: GitReport,
    pub disk: DiskReport,
    pub godot_config_dir: String,
    /// 用户主目录与 Hub 自己的配置目录（界面显示真实路径用，不再写死 %APPDATA%）
    pub home_dir: String,
    pub app_data_dir: String,
    pub engines_dir: String,
    pub data_root_custom: bool,
    pub editor_settings: Vec<GodotSettingFile>,
    pub components_dir: String,
    pub components_bytes: u64,
    pub managed: ManagedComponents,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Checksum {
    pub algo: String,
    pub value: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CatalogItem {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flavor: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platform: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arch: Option<String>,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mirrors: Option<Vec<String>>,
    pub size_bytes: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checksum: Option<Checksum>,
    pub strategy: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requires: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub published_at: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub item_id: String,
    pub title: String,
    pub state: String,
    pub received_bytes: u64,
    pub total_bytes: u64,
    pub speed_bps: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub project_id: String,
    pub engine_id: String,
    pub mode: String,
    pub pid: u32,
    pub started_at: i64,
    pub running: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    pub session_id: String,
    pub stream: String,
    pub text: String,
    pub at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreateProjectInput {
    pub name: String,
    pub parent_dir: String,
    pub engine_id: String,
    pub template: String,
    pub renderer: String,
    pub dotnet: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ChangedPayload {
    pub engines: Vec<Engine>,
    pub projects: Vec<Project>,
}

/// 写盘用：和 Electron 版的 godothub.json 结构一模一样，老配置文件可直接读
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StoreData {
    pub schema_version: u32,
    pub engines: Vec<Engine>,
    pub projects: Vec<Project>,
    pub settings: Settings,
}

impl Default for StoreData {
    fn default() -> Self {
        Self {
            schema_version: 1,
            engines: Vec::new(),
            projects: Vec::new(),
            settings: Settings::default(),
        }
    }
}