//! 系统托盘：显示主窗口 / 最近项目 / 退出。

use crate::i18n::t;
use crate::state::Ctx;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

fn recent_projects(ctx: &Ctx, limit: usize) -> Vec<(String, String)> {
    let mut projects = ctx.snapshot().projects;
    projects.sort_by(|a, b| {
        b.last_opened_at
            .unwrap_or(0)
            .cmp(&a.last_opened_at.unwrap_or(0))
    });
    projects
        .into_iter()
        .take(limit)
        .map(|project| (project.id, project.name))
        .collect()
}

fn build_menu(ctx: &Ctx) -> tauri::Result<Menu<tauri::Wry>> {
    let app = &ctx.app;
    let menu = Menu::new(app)?;

    let show = MenuItem::with_id(app, "show", t("显示主窗口"), true, None::<&str>)?;
    menu.append(&show)?;

    let recent = recent_projects(ctx, 5);
    let recent_menu = Submenu::with_id(app, "recent", t("最近项目"), !recent.is_empty())?;
    for (id, name) in recent {
        let item = MenuItem::with_id(app, format!("project:{}", id), name, true, None::<&str>)?;
        recent_menu.append(&item)?;
    }
    menu.append(&recent_menu)?;

    let separator = PredefinedMenuItem::separator(app)?;
    menu.append(&separator)?;

    let quit = MenuItem::with_id(app, "quit", t("退出"), true, None::<&str>)?;
    menu.append(&quit)?;

    Ok(menu)
}

fn handle_menu_event(app: &AppHandle, event: tauri::menu::MenuEvent) {
    let id = event.id().as_ref().to_string();
    let Some(ctx) = app.try_state::<Arc<Ctx>>() else {
        return;
    };

    match id.as_str() {
        "show" => crate::commands::focus_main(app),
        "quit" => {
            crate::QUITTING.store(true, Ordering::Relaxed);
            ctx.launcher.stop_all();
            if let Ok(db) = ctx.db.lock() {
                db.flush();
            }
            app.exit(0);
        }
        other if other.starts_with("project:") => {
            let project_id = other.trim_start_matches("project:").to_string();
            crate::commands::focus_main(app);
            let _ = app.emit("evt:openProject", project_id);
        }
        _ => {}
    }
}

pub fn create(ctx: &Arc<Ctx>) -> tauri::Result<()> {
    let menu = build_menu(ctx)?;
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("Godot Hub")
        .on_menu_event(handle_menu_event)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                crate::commands::focus_main(tray.app_handle());
            }
        });

    if let Some(icon) = ctx.app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    let tray = builder.build(&ctx.app)?;
    if let Ok(mut slot) = ctx.tray.lock() {
        *slot = Some(tray);
    }
    Ok(())
}

/// 项目改名/新增/最近打开变化后重建菜单
pub fn refresh(ctx: &Ctx) {
    let Ok(menu) = build_menu(ctx) else { return };
    if let Ok(slot) = ctx.tray.lock() {
        if let Some(tray) = slot.as_ref() {
            let _ = tray.set_menu(Some(menu));
        }
    }
}