//! IPC 命令按领域拆分：本文件只保留共享小工具与 re-export。
//! `lib.rs` 注册与 `tray.rs` 调用仍走 `commands::xxx`，子模块位置对调用方透明。

mod engines;
mod env;
mod install;
mod launch;
mod projects;
mod settings;

pub use engines::*;
pub use env::*;
pub use install::*;
pub use launch::*;
pub use projects::*;
pub use settings::*;

use tauri::{AppHandle, Manager};

/// 配置库锁中毒时的统一错误文案
pub(crate) fn lock_err() -> String {
    "配置库不可用".to_string()
}

/// 供托盘与前端共用：把窗口叫到前台
pub fn focus_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}