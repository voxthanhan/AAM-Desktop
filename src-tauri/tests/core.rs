use aam_desktop::{
    application::App,
    domain::*,
    infrastructure::{db, profiles},
};
use rusqlite::params;
use std::{fs, path::PathBuf};
use uuid::Uuid;

struct TestRoot(PathBuf);

impl TestRoot {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("aam-test-{}", Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn app(&self) -> App {
        App::open(self.0.join("data-root"), self.0.join("AAM-Rust")).unwrap()
    }
}

impl Drop for TestRoot {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn input(alias: &str) -> AccountInput {
    AccountInput {
        alias: alias.into(),
        display_name: format!("Fixture {alias}"),
        email: format!("{alias}@example.invalid"),
        group_name: "QA".into(),
        color: "#2563EB".into(),
        pinned: false,
        allow_duplicate_email: false,
    }
}

fn add(app: &App, alias: &str, engine: Option<Engine>) -> Uuid {
    app.write(|db| db::write_account(db, None, input(alias), engine, None))
        .unwrap()
}

fn accounts(app: &App) -> Vec<Account> {
    app.read(db::accounts).unwrap()
}

#[test]
fn enabling_a_service_preserves_its_configuration_and_confirmation() {
    let root = TestRoot::new();
    let app = root.app();
    add(&app, "work", None);
    let account = accounts(&app).pop().unwrap();
    let identity = &account.identities[0];
    app.write(|db| {
        db::update_identity(
            db,
            identity.id,
            IdentityInput {
                expected_email: Some("service@example.invalid".into()),
                workspace_label: "Work".into(),
                enabled: false,
                preferred_mode: Mode::Window,
            },
        )
    })
    .unwrap();
    app.confirm_identity(identity.id, Mode::Web, account.profile.id, true)
        .unwrap();

    app.write(|db| db::enable_identity(db, identity.id))
        .unwrap();
    let current = accounts(&app).pop().unwrap();
    let current = current
        .identities
        .iter()
        .find(|row| row.id == identity.id)
        .unwrap();
    assert!(current.enabled);
    assert_eq!(
        current.expected_email.as_deref(),
        Some("service@example.invalid")
    );
    assert_eq!(current.workspace_label, "Work");
    assert_eq!(current.preferred_mode, Mode::Window);
    assert!(current.web_confirmed_at.is_some());

    app.write(|db| db::archive_account(db, account.id, true))
        .unwrap();
    assert_eq!(
        app.write(|db| db::enable_identity(db, identity.id)),
        Err(Error::Inactive)
    );
}

#[test]
fn account_edits_persist_and_default_engine_only_affects_new_profiles() {
    let root = TestRoot::new();
    let app = root.app();
    let ids = (0..10)
        .map(|index| add(&app, &format!("user-{index}"), None))
        .collect::<Vec<_>>();
    let first = accounts(&app).into_iter().find(|a| a.id == ids[0]).unwrap();
    let mut changed = input("renamed");
    changed.pinned = true;
    app.write(|db| db::write_account(db, Some(first.id), changed, None, None))
        .unwrap();
    let mut settings = app.read(db::settings).unwrap();
    settings.default_engine = Engine::Chrome;
    app.write(|db| db::save_settings(db, &settings)).unwrap();
    add(&app, "new-chrome", None);
    drop(app);
    let app = root.app();
    let all = accounts(&app);
    assert_eq!(all.len(), 11);
    assert_eq!(all[0].alias, "renamed");
    assert_eq!(all[0].profile.id, first.profile.id);
    assert_eq!(all[0].profile.engine, Engine::Edge);
    assert_eq!(
        all.iter()
            .find(|a| a.alias == "new-chrome")
            .unwrap()
            .profile
            .engine,
        Engine::Chrome
    );
}

#[test]
fn profile_reset_changes_scope_and_archive_retains_old_data() {
    let root = TestRoot::new();
    let app = root.app();
    add(&app, "work", None);
    let account = accounts(&app).pop().unwrap();
    let identity = &account.identities[0];
    app.confirm_identity(identity.id, Mode::Window, account.profile.id, true)
        .unwrap();
    let folder =
        profiles::profile_path(&app.root, &app.legacy_root, account.profile.id, None, true)
            .unwrap();
    fs::write(folder.join("fixture.txt"), "isolated").unwrap();
    app.write(|db| db::archive_account(db, account.id, true))
        .unwrap();
    assert!(folder.exists());
    assert!(accounts(&app)[0].archived_at.is_some());
    app.write(|db| db::archive_account(db, account.id, false))
        .unwrap();
    let current = app
        .reset_profile(account.profile.id, Engine::Chrome)
        .unwrap();
    assert_ne!(current, account.profile.id);
    assert_eq!(accounts(&app)[0].identities[0].web_confirmed_at, None);
    assert_eq!(
        app.confirm_identity(identity.id, Mode::Web, account.profile.id, true)
            .unwrap_err(),
        Error::NotFound
    );
    assert!(folder.join("fixture.txt").is_file());
    assert!(app.purge_preview(account.profile.id).is_ok());
    assert_eq!(
        app.purge_preview(current).err(),
        Some(Error::UnsupportedMode)
    );
}

#[test]
fn native_binding_rejects_conflicts_and_wrong_sid() {
    let root = TestRoot::new();
    let app = root.app();
    add(&app, "one", None);
    add(&app, "two", None);
    let accounts = accounts(&app);
    let identities = accounts
        .iter()
        .map(|a| {
            a.identities
                .iter()
                .find(|i| i.service_id == ServiceId::Claude)
                .unwrap()
                .id
        })
        .collect::<Vec<_>>();
    let sid = "S-1-5-21-123456";
    app.write(|db| db::ensure_local(db, sid)).unwrap();
    let environment = app
        .read(|db| db::environments(db, Some(sid)))
        .unwrap()
        .into_iter()
        .find(|e| e.current)
        .unwrap();
    let candidate = Candidate {
        id: Uuid::new_v4(),
        service_id: ServiceId::Claude,
        name: "fixture".into(),
        kind: InstallKind::Win32,
        version: "1".into(),
        publisher: "fixture".into(),
        approved: false,
        locator: "fixture".into(),
    };
    app.write(|db| db::approve_installation(db, &candidate))
        .unwrap();
    let bind = |identity, sid| {
        app.write(|db| db::bind_native(db, identity, environment.id, candidate.id, Some(sid)))
    };
    assert_eq!(
        bind(identities[0], "S-1-5-21-54321").unwrap_err(),
        Error::WrongWindowsUser
    );
    let first = bind(identities[0], sid).unwrap();
    assert_eq!(bind(identities[0], sid).unwrap(), first);
    assert_eq!(
        bind(identities[1], sid).unwrap_err(),
        Error::NativeBindingConflict
    );
    let request = LaunchRequest {
        request_id: Uuid::new_v4(),
        identity_id: identities[0],
        mode: Mode::Native,
        environment_id: Some(environment.id),
    };
    assert_eq!(
        app.preflight(&request).error_code,
        Some(Error::WrongWindowsUser)
    );
}

#[test]
fn launch_ids_are_idempotent_and_workspace_retry_uses_original_failed_positions() {
    let root = TestRoot::new();
    let app = root.app();
    let account_id = add(&app, "work", None);
    let account = accounts(&app).pop().unwrap();
    let identities = &account.identities;
    app.write(|db| db::archive_account(db, account_id, true))
        .unwrap();
    let request = LaunchRequest {
        request_id: Uuid::new_v4(),
        identity_id: identities[0].id,
        mode: Mode::Web,
        environment_id: None,
    };
    assert_eq!(
        app.launch(request.clone(), false).unwrap().error_code,
        Some(Error::Inactive)
    );
    assert_eq!(
        app.launch(request.clone(), false).unwrap().error_code,
        Some(Error::Inactive)
    );
    let mut reused = request.clone();
    reused.mode = Mode::Window;
    assert_eq!(
        app.launch(reused, false).unwrap_err(),
        Error::RequestConflict
    );
    assert_eq!(app.read(|db| db::activity(db, 100, 0)).unwrap().len(), 1);
    let id = Uuid::new_v4();
    app.write(|db| {
        let tx = db.transaction()?;
        db::write_workspace(
            &tx,
            id,
            WorkspaceInput {
                name: "Fixture".into(),
                description: String::new(),
                pinned: true,
                items: vec![
                    WorkspaceItem {
                        identity_id: identities[0].id,
                        mode: Mode::Web,
                        environment_id: None,
                    },
                    WorkspaceItem {
                        identity_id: identities[1].id,
                        mode: Mode::Window,
                        environment_id: None,
                    },
                ],
            },
        )?;
        tx.commit()?;
        Ok(())
    })
    .unwrap();
    let run_id = Uuid::new_v4();
    assert_eq!(
        app.launch_workspace(id, run_id, false, false, None, |_| {})
            .unwrap_err(),
        Error::WorkspaceBlocked
    );
    let old = app
        .launch_workspace(id, run_id, true, false, None, |_| {})
        .unwrap();
    assert_eq!(old.len(), 2);
    // Simulate a successful first item without opening a real provider account.
    app.write(|db| {
        db.execute(
            "UPDATE launch_records SET status='dispatched',error_code=NULL WHERE request_id=?1",
            [old[0].outcome.request_id],
        )?;
        Ok(())
    })
    .unwrap();
    let retry = app
        .launch_workspace(id, Uuid::new_v4(), true, false, Some(run_id), |_| {})
        .unwrap();
    assert_eq!(retry.len(), 1);
    assert_eq!(retry[0].position, 1);
    assert_ne!(retry[0].outcome.request_id, old[1].outcome.request_id);
}

#[test]
fn snapshot_preview_is_transactional_and_backup_restores_metadata() {
    let root = TestRoot::new();
    let app = root.app();
    add(&app, "work", Some(Engine::Chrome));
    let export = root.0.join("export.json");
    app.export_metadata(&export, false).unwrap();
    assert_eq!(
        app.preview_import(Some(&export), Engine::Edge, false).err(),
        Some(Error::ImportInvalid)
    );
    assert_eq!(accounts(&app).len(), 1);
    let backup = app.backup_metadata().unwrap();
    let backup = app.root.join("backups").join(backup);
    assert!(backup.is_file());
    let target = TestRoot::new();
    let restored = target.app();
    let preview = restored
        .preview_import(Some(&backup), Engine::Edge, false)
        .unwrap();
    assert!(accounts(&restored).is_empty());
    let preview = serde_json::to_value(preview).unwrap();
    let id = preview["id"].as_str().unwrap().parse().unwrap();
    restored.commit_import(id).unwrap();
    assert_eq!(accounts(&restored)[0].email, "work@example.invalid");
    assert_eq!(accounts(&restored)[0].profile.engine, Engine::Chrome);
    assert_ne!(
        accounts(&app)[0].profile.id,
        accounts(&restored)[0].profile.id
    );
    let mut invalid: serde_json::Value =
        serde_json::from_slice(&fs::read(&export).unwrap()).unwrap();
    invalid["schema_version"] = 999.into();
    fs::write(&export, serde_json::to_vec(&invalid).unwrap()).unwrap();
    assert_eq!(
        restored
            .preview_import(Some(&export), Engine::Edge, false)
            .err(),
        Some(Error::ImportInvalid)
    );
}

#[test]
fn legacy_migration_is_idempotent_and_keeps_original_profile_in_place() {
    let root = TestRoot::new();
    let app = root.app();
    let legacy = app.legacy_root.join("profiles").join("Research");
    fs::create_dir_all(&legacy).unwrap();
    let sentinel = legacy.join("sentinel.txt");
    fs::write(&sentinel, "legacy fixture").unwrap();
    fs::write(
        app.legacy_root.join("accounts.tsv"),
        "alias\temail\nResearch\tlab@example.invalid\n",
    )
    .unwrap();
    let import = |engine| {
        let preview =
            serde_json::to_value(app.preview_import(None, engine, true).unwrap()).unwrap();
        app.commit_import(preview["id"].as_str().unwrap().parse().unwrap())
            .unwrap();
        preview
    };
    assert_eq!(import(Engine::Chrome)["accounts"], 1);
    assert_eq!(import(Engine::Edge)["skipped"], 1);
    let account = accounts(&app).pop().unwrap();
    assert_eq!(account.profile.engine, Engine::Chrome);
    assert_eq!(
        app.read(|db| db::profile(db, account.profile.id))
            .unwrap()
            .1
            .as_deref(),
        Some("Research")
    );
    assert_eq!(fs::read_to_string(sentinel).unwrap(), "legacy fixture");
}

#[test]
fn invalid_ids_and_paths_are_rejected_and_pending_requests_interrupt_on_restart() {
    let attack = r#"{"request_id":"00000000-0000-0000-0000-000000000000","identity_id":"../other","mode":"web","command":"test"}"#;
    assert!(serde_json::from_str::<LaunchRequest>(attack).is_err());
    let root = TestRoot::new();
    let app = root.app();
    assert_eq!(
        profiles::profile_path(
            &app.root,
            &app.legacy_root,
            Uuid::new_v4(),
            Some("../other"),
            false
        )
        .unwrap_err(),
        Error::ProfilePathInvalid
    );
    add(&app, "work", None);
    let account = accounts(&app).pop().unwrap();
    let id = Uuid::new_v4();
    app.write(|db| {
        db.execute("INSERT INTO launch_records(request_id,identity_id,mode,status,started_at) VALUES(?1,?2,'web','requested',?3)",
            params![id,account.identities[0].id,now()])?;
        Ok(())
    }).unwrap();
    drop(app);
    let app = root.app();
    let rows = app.read(|db| db::activity(db, 10, 0)).unwrap();
    assert_eq!(rows[0].status, Status::Interrupted);
}
