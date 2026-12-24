//! Godot Hub 的 Tauri 后端入口：插件、共享状态、托盘、窗口生命周期、命令注册。

mod catalog;
mod commands;
mod db;
mod download;
mod engines;
mod envcheck;
mod godot_settings;
mod host;
mod i18n;
mod i18n_table;
mod install;
mod jobs;
mod launch;
mod model;
mod parsers;
mod paths;
mod projects;
mod state;
mod sys;
mod tray;
mod update;

use state::Ctx;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::Manager;

/// 真正的「退出」标记：关窗只隐藏到托盘，只有托盘菜单 / 系统退出才置位
pub static QUITTING: AtomicBool = AtomicBool::new(false);

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            commands::focus_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let ctx = Ctx::new(handle.clone());

            // 首次启动按系统语言定界面语言；之后以用户在设置里的选择为准
            let first_run = ctx.db.lock().map(|db| db.first_run).unwrap_or(false);
            if first_run {
                let system = sys_locale::get_locale().unwrap_or_default();
                let locale = i18n::normalize_locale(Some(&system));
                if let Ok(mut db) = ctx.db.lock() {
                    db.update_settings(&serde_json::json!({ "language": locale }));
                    db.flush();
                }
            }
            let language = ctx
                .db
                .lock()
                .map(|db| db.settings().language)
                .unwrap_or_else(|_| "zh-CN".into());
            i18n::set_locale(&language);

            app.manage(Arc::clone(&ctx));
            tray::create(&ctx)?;

            // 后台预热一次 release 清单，失败不打扰用户
            tauri::async_runtime::spawn(async move {
                let _ = catalog::fetch_godot(false).await;
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                if let Some(ctx) = app.try_state::<Arc<Ctx>>() {
                    let close_to_tray = ctx
                        .db
                        .lock()
                        .map(|db| db.settings().close_to_tray)
                        .unwrap_or(false);
                    // 关窗 = 收回托盘，进程、下载队列和托盘都继续活着
                    if close_to_tray && !QUITTING.load(Ordering::Relaxed) {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::engines_list,
            commands::engine_scan,
            commands::engine_add,
            commands::engine_remove,
            commands::engine_set_default,
            commands::engine_reveal,
            commands::projects_list,
            commands::project_add,
            commands::project_create,
            commands::project_scan,
            commands::project_scan_cancel,
            commands::project_update,
            commands::project_remove,
            commands::project_delete,
            commands::project_refresh,
            commands::project_icons,
            commands::project_sizes,
            commands::project_reveal,
            commands::project_git,
            commands::catalog_query,
            commands::install_start,
            commands::job_cancel,
            commands::job_pause,
            commands::job_resume,
            commands::jobs_list,
            commands::jobs_clear,
            commands::component_remove,
            commands::components_root_change,
            commands::launch_start,
            commands::launch_stop,
            commands::sessions_list,
            commands::launch_logs,
            commands::env_check,
            commands::env_write_android,
            commands::android_packages,
            commands::settings_get,
            commands::settings_set,
            commands::data_root_change,
            commands::engines_root_change,
            commands::godot_config_root_change,
            commands::pick_folder,
            commands::pick_file,
            commands::open_path,
            commands::update_check,
            commands::open_url,
        ])
        .build(tauri::generate_context!())
        .expect("error while running Godot Hub")
        .run(|app, event| {
            // macOS：窗口被隐藏后点 Dock 图标，把主窗口叫回来（其它平台没有这个事件）
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows,
                ..
            } = event
            {
                if !has_visible_windows {
                    commands::focus_main(app);
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                let _ = (app, event);
            }
        });
}