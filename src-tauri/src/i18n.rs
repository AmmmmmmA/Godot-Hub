//! 后端文案：和界面同一套「中文原文即 key」的策略，英文取自 i18n_table（由脚本从界面词典生成）。
//! 语言随设置变化，运行时用一张全局 locale 保存。

use crate::i18n_table::BACKEND_STRINGS;
use once_cell::sync::Lazy;
use std::collections::HashMap;
use std::sync::RwLock;

static LOCALE: Lazy<RwLock<String>> = Lazy::new(|| RwLock::new("zh-CN".to_string()));

static TABLE: Lazy<HashMap<&'static str, &'static str>> =
    Lazy::new(|| BACKEND_STRINGS.iter().copied().collect());

/// 系统语言 → 支持的两种之一
pub fn normalize_locale(input: Option<&str>) -> String {
    let lower = input.unwrap_or("").to_lowercase();
    if lower.starts_with("zh") {
        "zh-CN".into()
    } else if lower.starts_with("en") {
        "en-US".into()
    } else {
        "zh-CN".into()
    }
}

pub fn set_locale(locale: &str) {
    if let Ok(mut guard) = LOCALE.write() {
        *guard = normalize_locale(Some(locale));
    }
}

pub fn locale() -> String {
    LOCALE.read().map(|v| v.clone()).unwrap_or_else(|_| "zh-CN".into())
}

fn is_english() -> bool {
    locale() == "en-US"
}

/// `{name}` 插值，values 里没有的占位符原样保留
pub fn t_params(source: &str, values: &[(&str, String)]) -> String {
    let template = if is_english() {
        TABLE.get(source).copied().unwrap_or(source).to_string()
    } else {
        source.to_string()
    };
    let mut out = template;
    for (key, value) in values {
        out = out.replace(&format!("{{{}}}", key), value);
    }
    out
}

pub fn t(source: &str) -> String {
    t_params(source, &[])
}

/// 带一个参数的便捷写法：t1("下载失败：HTTP {status}", "status", 404)
pub fn t1(source: &str, key: &str, value: impl ToString) -> String {
    t_params(source, &[(key, value.to_string())])
}