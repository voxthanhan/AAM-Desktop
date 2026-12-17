use super::Dashboard;
use crate::domain::{Language, Mode, Status};
use serde::Serialize;
use std::collections::HashSet;
use tauri::{
    menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager,
};
use uuid::Uuid;

const TRAY: &str = "aam-tray";

#[derive(Clone, Serialize)]
struct Target {
    identity_id: Uuid,
    mode: Mode,
    environment_id: Option<Uuid>,
}

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn quick_launch(app: &AppHandle) {
    show(app);
    let _ = app.emit_to("main", "tray:quick", ());
}

fn mode_name(mode: Mode) -> &'static str {
    match mode {
        Mode::Web => "Web",
        Mode::Window => "Web Window",
        Mode::Native => "Native",
    }
}

fn tray_text(text: &str) -> String {
    text.replace('&', "&&")
}

fn menu(
    app: &AppHandle,
    language: Language,
    data: Option<&Dashboard>,
) -> tauri::Result<Menu<tauri::Wry>> {
    let vi = language == Language::Vi;
    let mut menu = MenuBuilder::new(app)
        .text("open", if vi { "Mở AAM" } else { "Open AAM" })
        .text("quick", if vi { "Mở nhanh" } else { "Quick launch" });
    if let Some(d) = data {
        for workspace in d.workspaces.iter().filter(|w| w.input.pinned).take(4) {
            menu = menu.text(
                format!("w:{}", workspace.id),
                format!("▶ {}", tray_text(&workspace.input.name)),
            );
        }
        for account in d
            .accounts
            .iter()
            .filter(|a| a.pinned && a.archived_at.is_none())
            .take(4)
        {
            let mut submenu = SubmenuBuilder::new(app, tray_text(&account.display_name));
            for service in d.services {
                if let Some(identity) = account
                    .identities
                    .iter()
                    .find(|i| i.service_id == service.id && i.enabled)
                {
                    let env = identity
                        .binding
                        .as_ref()
                        .map(|binding| binding.environment_id);
                    let mode = identity.preferred_mode;
                    let env = if mode == Mode::Native {
                        env.map(|env| env.to_string()).unwrap_or_default()
                    } else {
                        String::new()
                    };
                    submenu = submenu.text(
                        format!("a:{}:{}:{env}", identity.id, mode.key()),
                        format!("{} · {}", service.name, mode_name(mode)),
                    );
                }
            }
            menu = menu.item(&submenu.build()?);
        }
        let mut seen = HashSet::new();
        let mut recent = SubmenuBuilder::new(app, if vi { "Gần đây" } else { "Recent" });
        for item in d
            .activity
            .iter()
            .filter(|r| r.status == Status::Dispatched)
            .filter(|r| seen.insert((r.identity_id, r.mode, r.environment_id)))
            .take(4)
        {
            let env = item
                .environment_id
                .map(|id| id.to_string())
                .unwrap_or_default();
            let action = MenuItemBuilder::with_id(
                format!("r:{}:{}:{env}", item.identity_id, item.mode.key()),
                format!(
                    "{} · {} · {}",
                    tray_text(&item.account_name),
                    item.service_id.service().name,
                    mode_name(item.mode)
                ),
            )
            .build(app)?;
            recent = recent.item(&action);
        }
        if !seen.is_empty() {
            menu = menu.item(&recent.build()?);
        }
    }
    menu.separator()
        .text("exit", if vi { "Thoát AAM" } else { "Exit AAM" })
        .build()
}

pub fn rebuild(app: &AppHandle, dashboard: &Dashboard) {
    if let (Some(tray), Ok(menu)) = (
        app.tray_by_id(TRAY),
        menu(app, dashboard.settings.language, Some(dashboard)),
    ) {
        let _ = tray.set_menu(Some(menu));
    }
}

pub fn setup(app: &AppHandle, language: Language) -> tauri::Result<()> {
    let menu = menu(app, language, None)?;
    let mut tray = TrayIconBuilder::with_id(TRAY)
        .menu(&menu)
        .tooltip("AAM Desktop")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| {
            let action = event.id().as_ref();
            match action {
                "open" => show(app),
                "exit" => app.exit(0),
                "quick" => quick_launch(app),
                _ => {
                    let mut fields = action.split(':');
                    match fields.next() {
                        Some("w") => {
                            if let Some(id) = fields.next().and_then(|v| v.parse::<Uuid>().ok()) {
                                show(app);
                                let _ = app.emit_to("main", "tray:workspace", id);
                            }
                        }
                        Some("a" | "r") => {
                            let Some(identity_id) =
                                fields.next().and_then(|v| v.parse::<Uuid>().ok())
                            else {
                                return;
                            };
                            let Some(mode) = fields.next().and_then(|v| match v {
                                "web" => Some(Mode::Web),
                                "window" => Some(Mode::Window),
                                "native" => Some(Mode::Native),
                                _ => None,
                            }) else {
                                return;
                            };
                            show(app);
                            let _ = app.emit_to(
                                "main",
                                "tray:launch",
                                Target {
                                    identity_id,
                                    mode,
                                    environment_id: fields.next().and_then(|v| v.parse().ok()),
                                },
                            );
                        }
                        _ => {}
                    }
                }
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
