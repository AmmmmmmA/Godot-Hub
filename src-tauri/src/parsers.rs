//! 版本号 / 资产名 / project.godot 的解析。逻辑逐条对齐 `src/shared/parsers.ts`。

use crate::model::Engine;
use once_cell::sync::Lazy;
use regex::Regex;

static VERSION_STRING: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^(\d+\.\d+\.\d+)[.-](stable|beta\d*|rc\d*|dev)[\w.-]*").unwrap()
});
static ENGINE_FILE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)Godot_v(\d+\.\d+\.\d+)-(stable|beta\d*|rc\d*|dev)[\w.-]*?_(.+)?\.exe$")
        .unwrap()
});
static ASSET_NAME: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^Godot_v(\d+\.\d+\.\d+)-(stable|beta\d*|rc\d*|dev)[\w.-]*?_(.+)$").unwrap()
});
static PROJECT_NAME: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?m)^\s*config/name\s*=\s*"((?:[^"\\]|\\.)*)""#).unwrap());
static PROJECT_FEATURES: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?m)^\s*config/features\s*=\s*PackedStringArray\(([^)]*)\)").unwrap()
});
static QUOTED: Lazy<Regex> = Lazy::new(|| Regex::new(r#""((?:[^"\\]|\\.)*)""#).unwrap());
static DOTNET_SECTION: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^\s*\[dotnet\]").unwrap());
static PROJECT_ICON: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?m)^\s*config/icon\s*=\s*"([^"]+)""#).unwrap());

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

#[derive(Clone, Debug)]
pub struct ParsedVersion {
    pub version: String,
    pub channel: String,
    pub flavor: String,
}

/// 解析 `--version` 输出，例：4.7.2.stable.mono.official.ed1daf0bf
pub fn parse_engine_version_string(raw: &str) -> Option<ParsedVersion> {
    let text = raw.lines().next().unwrap_or("").trim();
    let caps = VERSION_STRING.captures(text)?;
    let channel = channel_of(&caps[2]);
    let flavor = if text.contains(".mono.") || text.contains("mono ") || text.ends_with("mono") {
        "mono"
    } else {
        "standard"
    };
    Some(ParsedVersion {
        version: caps[1].to_string(),
        channel,
        flavor: flavor.to_string(),
    })
}

/// 从文件名兜底推断版本，例：Godot_v4.7.2-stable_mono_win64.exe
pub fn parse_engine_file_name(file_name: &str) -> Option<ParsedVersion> {
    let caps = ENGINE_FILE.captures(file_name)?;
    Some(ParsedVersion {
        version: caps[1].to_string(),
        channel: channel_of(&caps[2]),
        flavor: if file_name.to_lowercase().contains("mono") {
            "mono".to_string()
        } else {
            "standard".to_string()
        },
    })
}

pub fn engine_slug(version: &str, channel: &str, flavor: &str, platform: &str, arch: &str) -> String {
    format!("godot-{}-{}-{}-{}-{}", version, channel, flavor, platform, arch).to_lowercase()
}

#[derive(Clone, Debug)]
pub struct ParsedAsset {
    pub version: String,
    pub channel: String,
    pub flavor: String,
    pub platform: Option<String>,
    pub arch: Option<String>,
    /// engine | templates
    pub kind: String,
}

/// 解析 godot-builds release 资产名
pub fn parse_godot_asset_name(file: &str) -> Option<ParsedAsset> {
    let blocked = [
        "web_editor",
        "android_source",
        "perfetto",
        "debug_symbols",
        ".aar",
        ".tar.",
        ".zip.sha256",
    ];
    if blocked.iter().any(|token| file.contains(token)) {
        return None;
    }
    if !(file.ends_with(".zip") || file.ends_with(".tpz")) {
        return None;
    }

    let caps = ASSET_NAME.captures(file)?;
    let version = caps[1].to_string();
    let channel = channel_of(&caps[2]);

    let mut rest = caps[3].to_string();
    rest = rest.replace(".zip", "").replace(".tpz", "");
    rest = rest.replace(".exe", "");

    let mut flavor = if rest.starts_with("mono_") { "mono" } else { "standard" };
    if flavor == "mono" {
        rest = rest[5..].to_string();
        flavor = "mono";
    }
    let flavor = flavor.to_string();

    if rest == "export_templates" {
        return Some(ParsedAsset {
            version,
            channel,
            flavor,
            platform: None,
            arch: None,
            kind: "templates".into(),
        });
    }

    let mapped = match rest.as_str() {
        "win64" => Some(("windows", "x64")),
        "win32" => Some(("windows", "x86")),
        "windows_arm64" => Some(("windows", "arm64")),
        "linux.x86_64" => Some(("linux", "x64")),
        "linux_arm64" => Some(("linux", "arm64")),
        "osx.universal" => Some(("macos", "universal")),
        "macos.universal" => Some(("macos", "universal")),
        _ => None,
    }?;

    Some(ParsedAsset {
        version,
        channel,
        flavor,
        platform: Some(mapped.0.to_string()),
        arch: Some(mapped.1.to_string()),
        kind: "engine".into(),
    })
}

#[derive(Clone, Debug, Default)]
pub struct ProjectGodotInfo {
    pub name: String,
    pub version: Option<String>,
    pub renderer: Option<String>,
    pub dotnet: bool,
    pub icon: Option<String>,
}

fn unescape_godot_string(value: &str) -> String {
    value
        .replace("\\\"", "\"")
        .replace("\\\\", "\\")
        .replace("\\n", "\n")
}

const RENDERER_HINTS: [&str; 7] = [
    "Forward",
    "Mobile",
    "Compatibility",
    "GL Compatibility",
    "Vulkan",
    "Metal",
    "Direct3D",
];

/// 只做行级定向提取，容忍非标准写法
pub fn parse_project_godot(text: &str) -> ProjectGodotInfo {
    let name = PROJECT_NAME
        .captures(text)
        .map(|c| unescape_godot_string(&c[1]))
        .unwrap_or_default();

    let features_raw = PROJECT_FEATURES
        .captures(text)
        .map(|c| c[1].to_string())
        .unwrap_or_default();
    let features: Vec<String> = QUOTED
        .captures_iter(&features_raw)
        .map(|c| unescape_godot_string(&c[1]))
        .collect();

    let version = features
        .iter()
        .find(|f| {
            let parts: Vec<&str> = f.split('.').collect();
            parts.len() == 2 && parts.iter().all(|p| p.chars().all(|c| c.is_ascii_digit()))
        })
        .cloned();

    let renderer = features
        .iter()
        .find(|f| {
            let lower = f.to_lowercase();
            RENDERER_HINTS
                .iter()
                .any(|hint| lower.contains(&hint.to_lowercase()))
        })
        .cloned();

    ProjectGodotInfo {
        name,
        version,
        renderer,
        dotnet: DOTNET_SECTION.is_match(text),
        icon: PROJECT_ICON.captures(text).map(|c| c[1].to_string()),
    }
}

/// 命令行参数的一行文本 → argv。
/// 双引号内只有 \" 算转义，其它反斜杠原样保留（否则 "D:\a\b.pck" 会被吃掉路径分隔符）
pub fn split_args(input: &str) -> Vec<String> {
    let chars: Vec<char> = input.chars().collect();
    let mut out: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut quoted: Option<char> = None;
    let mut started = false;
    let mut index = 0;

    while index < chars.len() {
        let ch = chars[index];
        if let Some(quote) = quoted {
            if ch == '\\' && quote == '"' && chars.get(index + 1) == Some(&'"') {
                current.push('"');
                index += 2;
                continue;
            }
            if ch == quote {
                quoted = None;
                index += 1;
                continue;
            }
            current.push(ch);
            index += 1;
            continue;
        }

        if ch == '"' || ch == '\'' {
            quoted = Some(ch);
            started = true;
            index += 1;
            continue;
        }

        if ch.is_whitespace() {
            if started || !current.is_empty() {
                out.push(current.clone());
                current.clear();
                started = false;
            }
            index += 1;
            continue;
        }

        current.push(ch);
        index += 1;
    }

    if started || !current.is_empty() {
        out.push(current);
    }
    out
}

pub fn compare_version(a: &str, b: &str) -> i32 {
    let pa: Vec<i32> = a.split('.').map(|n| n.parse::<i32>().unwrap_or(0)).collect();
    let pb: Vec<i32> = b.split('.').map(|n| n.parse::<i32>().unwrap_or(0)).collect();
    for i in 0..3 {
        let diff = pa.get(i).copied().unwrap_or(0) - pb.get(i).copied().unwrap_or(0);
        if diff != 0 {
            return diff;
        }
    }
    0
}

fn latest(engines: &[Engine]) -> Option<Engine> {
    engines
        .iter()
        .cloned()
        .max_by(|a, b| compare_version(&a.version, &b.version).cmp(&0))
}

/// 按项目声明的版本挑选最合适的引擎
pub fn pick_engine_for_project(engines: &[Engine], version: Option<&str>, dotnet: bool) -> Option<Engine> {
    let usable: Vec<Engine> = engines
        .iter()
        .filter(|e| e.is_missing != Some(true))
        .cloned()
        .collect();
    if usable.is_empty() {
        return None;
    }

    let mono_only: Vec<Engine> = usable
        .iter()
        .filter(|e| e.flavor == "mono")
        .cloned()
        .collect();
    let pool = if dotnet && !mono_only.is_empty() {
        mono_only
    } else {
        usable
    };

    if let Some(version) = version {
        let prefix = format!("{}.", version);
        let same_minor: Vec<Engine> = pool
            .iter()
            .filter(|e| e.version.starts_with(&prefix))
            .cloned()
            .collect();
        if !same_minor.is_empty() {
            return latest(&same_minor);
        }
    }
    latest(&pool)
}