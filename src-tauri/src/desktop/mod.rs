mod tray;
mod updates;

use crate::{
    application::{metadata::ImportPreview, App, PurgePreview},
    domain::*,
    infrastructure::db,
};
use serde::Serialize;
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use uuid::Uuid;

type Store<'a> = State<'a, Arc<App>>;

#[derive(Default)]
struct ShellState {
    shortcut: Mutex<Option<Shortcut>>,
}

#[derive(Serialize)]
struct Dashboard {
    app_version: String,
    accounts: Vec<Account>,
    services: &'static [Service],
    settings: Settings,
    workspaces: Vec<Workspace>,
    subscriptions: Vec<Subscription>,
    activity: Vec<Activity>,
    environments: Vec<Environment>,
    shortcut_ready: bool,
    legacy_available: bool,
}

async fn background<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| Error::Interrupted)?
}

#[tauri::command]
fn get_dashboard(
    store: Store<'_>,
    shell: State<'_, ShellState>,
    app: tauri::AppHandle,
) -> Result<Dashboard> {
    let shortcut_ready = shell
        .shortcut
        .lock()
        .map_err(|_| Error::StorageUnavailable)?
        .is_some();
    let dashboard = store.read(|db| {
        Ok(Dashboard {
            app_version: app.package_info().version.to_string(),
            accounts: db::accounts(db)?,
            services: &SERVICES,
            settings: db::settings(db)?,
            workspaces: db::workspaces(db)?,
            subscriptions: db::subscriptions(db)?,
            environments: db::environments(db, store.sid.as_deref())?,
            activity: db::activity(db, 20, 0)?,
            shortcut_ready,
            legacy_available: store.legacy_root.join("accounts.tsv").is_file(),
        })
    })?;
    tray::rebuild(&app, &dashboard);
    Ok(dashboard)
}

#[tauri::command]
fn list_accounts(store: Store<'_>) -> Result<Vec<Account>> {
    store.read(db::accounts)
}

#[tauri::command]
fn create_account(
    store: Store<'_>,
    input: AccountInput,
    engine: Option<Engine>,
    services: Option<Vec<ServiceId>>,
) -> Result<Uuid> {
    store.write(|db| db::write_account(db, None, input, engine, services.as_deref()))
}

#[tauri::command]
fn update_account(store: Store<'_>, id: Uuid, input: AccountInput) -> Result<Uuid> {
    store.write(|db| db::write_account(db, Some(id), input, None, None))
}

#[tauri::command]
fn archive_account(store: Store<'_>, id: Uuid) -> Result<()> {
    store.write(|db| db::archive_account(db, id, true))
}

#[tauri::command]
fn restore_account(store: Store<'_>, id: Uuid) -> Result<()> {
    store.write(|db| db::archive_account(db, id, false))
}

#[tauri::command]
fn configure_identity(store: Store<'_>, id: Uuid, input: IdentityInput) -> Result<()> {
    store.write(|db| db::update_identity(db, id, input))
}

#[tauri::command]
fn enable_identity(store: Store<'_>, id: Uuid) -> Result<()> {
    store.write(|db| db::enable_identity(db, id))
}

#[derive(Serialize)]
struct Inventory {
    browsers: Vec<Engine>,
    candidates: Vec<Candidate>,
    native_error: Option<Error>,
}

#[tauri::command]
async fn discover_apps(store: Store<'_>, refresh: bool) -> Result<Inventory> {
    let store = Arc::clone(&store);
    background(move || {
        let browsers = store.browsers()?;
        let (candidates, native_error) = match store.discover(refresh) {
            Ok((candidates, partial)) => (candidates, partial.then_some(Error::DiscoveryFailed)),
            Err(error) => (vec![], Some(error)),
        };
        Ok(Inventory {
            browsers,
            candidates,
            native_error,
        })
    })
    .await
}

#[tauri::command]
async fn approve_installation(store: Store<'_>, id: Uuid) -> Result<Uuid> {
    let store = Arc::clone(&store);
    background(move || store.approve_installation(id)).await
}

#[tauri::command]
async fn approve_browser(store: Store<'_>, app: tauri::AppHandle, engine: Engine) -> Result<bool> {
    let store = Arc::clone(&store);
    background(move || {
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("Windows executable", &["exe"])
            .blocking_pick_file()
            .and_then(|path| path.into_path().ok())
        else {
            return Ok(false);
        };
        store.approve_browser(engine, &path)?;
        Ok(true)
    })
    .await
}

#[tauri::command]
fn list_environments(store: Store<'_>) -> Result<Vec<Environment>> {
    store.read(|db| db::environments(db, store.sid.as_deref()))
}

#[tauri::command(rename_all = "snake_case")]
fn bind_native(
    store: Store<'_>,
    identity_id: Uuid,
    environment_id: Uuid,
    installation_id: Uuid,
) -> Result<Uuid> {
    store.write(|db| {
        db::bind_native(
            db,
            identity_id,
            environment_id,
            installation_id,
            store.sid.as_deref(),
        )
    })
}

#[tauri::command]
fn unbind_native(store: Store<'_>, id: Uuid) -> Result<()> {
    store.write(|db| db::unbind_native(db, id))
}

#[tauri::command(rename_all = "snake_case")]
fn confirm_identity(
    store: Store<'_>,
    identity_id: Uuid,
    mode: Mode,
    context_id: Uuid,
    confirmed: bool,
) -> Result<()> {
    store.confirm_identity(identity_id, mode, context_id, confirmed)
}

#[tauri::command]
async fn preflight_launch(store: Store<'_>, request: LaunchRequest) -> Result<Preflight> {
    let store = Arc::clone(&store);
    background(move || Ok(store.preflight(&request))).await
}

#[tauri::command]
async fn launch(
    store: Store<'_>,
    app: tauri::AppHandle,
    request: LaunchRequest,
    acknowledge: bool,
) -> Result<Outcome> {
    let store = Arc::clone(&store);
    background(move || {
        let outcome = store.launch(request, acknowledge)?;
        let _ = app.emit_to("main", "launch:progress", &outcome);
        Ok(outcome)
    })
    .await
}

#[tauri::command]
fn save_workspace(store: Store<'_>, id: Option<Uuid>, input: WorkspaceInput) -> Result<Uuid> {
    store.write(|db| {
        let tx = db.transaction()?;
        if let Some(id) = id {
            db::workspace(&tx, id)?;
        }
        let id = id.unwrap_or_else(Uuid::new_v4);
        db::write_workspace(&tx, id, input)?;
        tx.commit()?;
        Ok(id)
    })
}

#[tauri::command]
fn list_workspaces(store: Store<'_>) -> Result<Vec<Workspace>> {
    store.read(db::workspaces)
}

#[tauri::command]
fn delete_workspace(store: Store<'_>, id: Uuid) -> Result<()> {
    store.write(|db| db::changed(db.execute("DELETE FROM workspaces WHERE id=?1", [id])?))
}

#[tauri::command]
async fn preflight_workspace(store: Store<'_>, id: Uuid) -> Result<Vec<WorkspacePlan>> {
    let store = Arc::clone(&store);
    background(move || store.preflight_workspace(id)).await
}

#[derive(Clone, Serialize)]
struct WorkspaceProgress {
    run_id: Uuid,
    result: WorkspaceResult,
}

#[tauri::command(rename_all = "snake_case")]
async fn launch_workspace(
    store: Store<'_>,
    app: tauri::AppHandle,
    id: Uuid,
    run_id: Uuid,
    skip: bool,
    acknowledge: bool,
    retry: Option<Uuid>,
) -> Result<Vec<WorkspaceResult>> {
    let store = Arc::clone(&store);
    background(move || {
        store.launch_workspace(id, run_id, skip, acknowledge, retry, |result| {
            let _ = app.emit_to(
                "main",
                "workspace:progress",
                WorkspaceProgress {
                    run_id,
                    result: result.clone(),
                },
            );
        })
    })
    .await
}

#[tauri::command]
fn cancel_workspace(store: Store<'_>, id: Uuid) -> Result<()> {
    store.cancel_workspace(id)
}

#[tauri::command]
fn list_activity(store: Store<'_>, limit: u16, offset: u32) -> Result<Vec<Activity>> {
    store.read(|db| db::activity(db, limit, offset))
}

#[tauri::command]
fn clear_activity(store: Store<'_>) -> Result<()> {
    store.write(|db| {
        let tx = db.transaction()?;
        tx.execute("DELETE FROM launch_records WHERE status<>'requested' AND
            (workspace_run_id IS NULL OR workspace_run_id IN (SELECT id FROM workspace_runs WHERE completed=1))", [])?;
        tx.execute("DELETE FROM workspace_runs WHERE completed=1", [])?;
        tx.commit()?;
        Ok(())
    })?;
    store.clear_diagnostics()
}

#[tauri::command]
fn get_settings(store: Store<'_>) -> Result<Settings> {
    store.read(db::settings)
}

fn shortcut(app: &tauri::AppHandle, setting: &str) -> Result<()> {
    let state = app.state::<ShellState>();
    let mut current = state
        .shortcut
        .lock()
        .map_err(|_| Error::ShortcutUnavailable)?;
    let next = if setting.trim().is_empty() {
        None
    } else {
        Some(
            setting
                .trim()
                .parse::<Shortcut>()
                .map_err(|_| Error::ShortcutUnavailable)?,
        )
    };
    if *current == next {
        return Ok(());
    }
    if let Some(next) = next {
        app.global_shortcut()
            .on_shortcut(next, |app, _, event| {
                if event.state() == ShortcutState::Pressed {
                    tray::quick_launch(app);
                }
            })
            .map_err(|_| Error::ShortcutUnavailable)?;
    }
    if let Some(old) = *current {
        if app.global_shortcut().unregister(old).is_err() {
            if let Some(next) = next {
                let _ = app.global_shortcut().unregister(next);
            }
            return Err(Error::ShortcutUnavailable);
        }
    }
    *current = next;
    Ok(())
}

#[tauri::command]
async fn update_settings(
    store: Store<'_>,
    app: tauri::AppHandle,
    settings: Settings,
) -> Result<()> {
    let store = Arc::clone(&store);
    background(move || {
        settings.validate()?;
        let prior = store.read(db::settings)?;
        let changed = prior.shortcut != settings.shortcut;
        if changed {
            shortcut(&app, &settings.shortcut)?;
        }
        if let Err(error) = store.write(|db| db::save_settings(db, &settings)) {
            if changed {
                let _ = shortcut(&app, &prior.shortcut);
            }
            return Err(error);
        }
        let _ = app.emit_to("main", "settings:changed", ());
        Ok(())
    })
    .await
}

#[tauri::command]
async fn export_metadata(
    store: Store<'_>,
    app: tauri::AppHandle,
    csv: bool,
    redact: bool,
) -> Result<bool> {
    let store = Arc::clone(&store);
    background(move || {
        let extension = if csv { "csv" } else { "json" };
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("AAM metadata", &[extension])
            .set_file_name(format!("aam-metadata.{extension}"))
            .blocking_save_file()
            .and_then(|path| path.into_path().ok())
        else {
            return Ok(false);
        };
        store.export_metadata(&path, redact)?;
        Ok(true)
    })
    .await
}

#[tauri::command(rename_all = "snake_case")]
async fn import_preview(
    store: Store<'_>,
    app: tauri::AppHandle,
    legacy: bool,
    engine: Engine,
    retain_legacy: bool,
) -> Result<Option<ImportPreview>> {
    let store = Arc::clone(&store);
    background(move || {
        if legacy {
            return store.preview_import(None, engine, retain_legacy).map(Some);
        }
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("AAM metadata", &["json", "csv", "db"])
            .blocking_pick_file()
            .and_then(|path| path.into_path().ok())
        else {
            return Ok(None);
        };
        store.preview_import(Some(&path), engine, false).map(Some)
    })
    .await
}

#[tauri::command]
async fn import_commit(store: Store<'_>, id: Uuid) -> Result<()> {
    let store = Arc::clone(&store);
    background(move || store.commit_import(id)).await
}

#[tauri::command]
async fn backup_metadata(store: Store<'_>) -> Result<String> {
    let store = Arc::clone(&store);
    background(move || store.backup_metadata()).await
}

#[tauri::command]
fn list_profiles(store: Store<'_>, id: Uuid) -> Result<Vec<Profile>> {
    store.read(|db| db::profiles(db, id))
}

#[tauri::command]
fn reset_profile(store: Store<'_>, id: Uuid, engine: Engine) -> Result<Uuid> {
    store.reset_profile(id, engine)
}

#[tauri::command]
fn purge_preview(store: Store<'_>, id: Uuid) -> Result<PurgePreview> {
    store.purge_preview(id)
}

#[tauri::command(rename_all = "snake_case")]
async fn purge_profile(store: Store<'_>, id: Uuid, confirmation_id: Uuid) -> Result<()> {
    let store = Arc::clone(&store);
    background(move || store.purge_profile(id, confirmation_id)).await
}

#[tauri::command]
fn save_subscription(store: Store<'_>, id: Uuid, input: Option<SubscriptionInput>) -> Result<()> {
    store.write(|db| db::save_subscription(db, id, input))
}

#[tauri::command]
async fn open_management(store: Store<'_>, id: Uuid) -> Result<()> {
    let store = Arc::clone(&store);
    background(move || store.open_management(id)).await
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show(app)
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(ShellState::default())
        .manage(updates::PendingUpdate::default())
        .setup(|app| {
            let root = app.path().app_local_data_dir()?;
            let legacy_root = app.path().local_data_dir()?.join("AAM-Rust");
            let core = App::open(root, legacy_root)?;
            let settings = core.read(db::settings)?;
            app.manage(Arc::new(core));
            tray::setup(app.handle(), settings.language)?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let _ = shortcut(&handle, &settings.shortcut);
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let store = window.state::<Arc<App>>();
                if window.label() == "main"
                    && store.read(db::settings).is_ok_and(|s| s.close_to_tray)
                {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_dashboard,
            list_accounts,
            create_account,
            update_account,
            archive_account,
            restore_account,
            configure_identity,
            enable_identity,
            discover_apps,
            approve_installation,
            approve_browser,
            list_environments,
            bind_native,
            unbind_native,
            confirm_identity,
            preflight_launch,
            launch,
            save_workspace,
            list_workspaces,
            delete_workspace,
            preflight_workspace,
            launch_workspace,
            cancel_workspace,
            list_activity,
            clear_activity,
            get_settings,
            update_settings,
            export_metadata,
            import_preview,
            import_commit,
            backup_metadata,
            list_profiles,
            reset_profile,
            purge_preview,
            purge_profile,
            save_subscription,
            open_management,
            updates::check_update,
            updates::install_update,
        ])
        .run(tauri::generate_context!())
        .expect("AAM Desktop could not start");
}
