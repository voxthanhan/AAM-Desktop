use crate::domain::*;
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction};
use std::{collections::HashSet, path::Path, time::Duration};
use uuid::Uuid;

pub const SCHEMA_VERSION: i64 = 1;

pub fn open(path: &Path) -> Result<Connection> {
    let mut db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(3))?;
    db.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;")?;
    let version = db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))?;
    match version {
        0 => {
            let tx = db.transaction()?;
            tx.execute_batch(include_str!("schema.sql"))?;
            tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
            tx.commit()?;
        }
        SCHEMA_VERSION => {}
        _ => return Err(Error::SchemaUnsupported),
    }
    Ok(db)
}

pub fn startup(db: &Connection) -> Result<()> {
    db.execute(
        "UPDATE launch_records SET status='interrupted',error_code='INTERRUPTED',ended_at=?1 WHERE status='requested'",
        [now()],
    )?;
    db.execute(
        "UPDATE workspace_runs SET completed=1 WHERE completed=0",
        [],
    )?;
    prune_activity(db, settings(db)?.log_days)
}

pub fn settings(db: &Connection) -> Result<Settings> {
    let value: Option<String> = db
        .query_row(
            "SELECT json_value FROM settings WHERE key='preferences'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    value
        .map(|value| serde_json::from_str(&value).map_err(|_| Error::StorageUnavailable))
        .transpose()
        .map(Option::unwrap_or_default)
}

pub fn save_settings(db: &Connection, value: &Settings) -> Result<()> {
    value.validate()?;
    let json = serde_json::to_string(value).map_err(|_| Error::InvalidInput)?;
    db.execute(
        "INSERT INTO settings(key,json_value) VALUES('preferences',?1)
         ON CONFLICT(key) DO UPDATE SET json_value=excluded.json_value",
        [json],
    )?;
    prune_activity(db, value.log_days)
}

pub fn prune_activity(db: &Connection, days: u16) -> Result<()> {
    let cutoff = (chrono::Utc::now() - chrono::Days::new(days.into()))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    db.execute("DELETE FROM launch_records WHERE started_at<?1 AND status<>'requested' AND workspace_run_id IS NULL", [&cutoff])?;
    db.execute("DELETE FROM launch_records WHERE workspace_run_id IN (SELECT id FROM workspace_runs WHERE started_at<?1 AND completed=1)", [&cutoff])?;
    db.execute(
        "DELETE FROM workspace_runs WHERE started_at<?1 AND completed=1",
        [&cutoff],
    )?;
    Ok(())
}

pub fn profiles(db: &Connection, account_id: Uuid) -> Result<Vec<Profile>> {
    let mut st = db.prepare(
        "SELECT id,account_id,engine,lifecycle,retired_at FROM browser_profiles
         WHERE account_id=?1 AND lifecycle<>'purged' ORDER BY created_at DESC",
    )?;
    let result = st
        .query_map([account_id], profile_from_row)?
        .collect::<rusqlite::Result<_>>()?;
    Ok(result)
}

fn profile_from_row(row: &Row<'_>) -> rusqlite::Result<Profile> {
    Ok(Profile {
        id: row.get(0)?,
        account_id: row.get(1)?,
        engine: row.get(2)?,
        lifecycle: row.get(3)?,
        retired_at: row.get(4)?,
    })
}

pub fn profile(db: &Connection, id: Uuid) -> Result<(Profile, Option<String>)> {
    Ok(db.query_row(
        "SELECT id,account_id,engine,lifecycle,retired_at,legacy_alias FROM browser_profiles WHERE id=?1",
        [id], |row| Ok((profile_from_row(row)?, row.get(5)?)),
    )?)
}

pub fn accounts(db: &Connection) -> Result<Vec<Account>> {
    let mut st = db.prepare(
        "SELECT a.id,a.alias,a.display_name,a.email,a.group_name,a.color,a.pinned,a.archived_at,
         p.id,p.engine FROM accounts a JOIN browser_profiles p ON p.account_id=a.id AND p.lifecycle='active'
         ORDER BY a.pinned DESC,a.display_name COLLATE NOCASE,a.id",
    )?;
    let mut accounts = st
        .query_map([], |row| {
            let id = row.get(0)?;
            Ok(Account {
                id,
                alias: row.get(1)?,
                display_name: row.get(2)?,
                email: row.get(3)?,
                group_name: row.get(4)?,
                color: row.get(5)?,
                pinned: row.get(6)?,
                archived_at: row.get(7)?,
                profile: Profile {
                    id: row.get(8)?,
                    account_id: id,
                    engine: row.get(9)?,
                    lifecycle: "active".into(),
                    retired_at: None,
                },
                identities: Vec::new(),
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut st = db.prepare(
        "SELECT i.id,i.account_id,i.service_id,i.expected_email,i.workspace_label,i.enabled,i.preferred_mode,
         w.confirmed_at,n.confirmed_at,b.id,b.environment_id,b.installation_id
         FROM service_identities i JOIN browser_profiles p ON p.account_id=i.account_id AND p.lifecycle='active'
         LEFT JOIN native_bindings b ON b.id=(SELECT x.id FROM native_bindings x
           WHERE x.identity_id=i.id ORDER BY x.created_at DESC,x.id LIMIT 1)
         LEFT JOIN identity_confirmations w ON w.identity_id=i.id AND w.mode_scope='web_profile' AND w.context_id=p.id
         LEFT JOIN identity_confirmations n ON n.identity_id=i.id AND n.mode_scope='native_binding' AND n.context_id=b.id
         ORDER BY i.account_id,i.service_id,b.id",
    )?;
    let mut identities = std::collections::HashMap::<Uuid, Vec<Identity>>::new();
    let rows = st.query_map([], |row| {
        let binding = match row.get::<_, Option<Uuid>>(9)? {
            Some(id) => Some(Binding {
                id,
                environment_id: row.get(10)?,
                installation_id: row.get(11)?,
            }),
            None => None,
        };
        Ok(Identity {
            id: row.get(0)?,
            account_id: row.get(1)?,
            service_id: row.get(2)?,
            expected_email: row.get(3)?,
            workspace_label: row.get(4)?,
            enabled: row.get(5)?,
            preferred_mode: row.get(6)?,
            web_confirmed_at: row.get(7)?,
            native_confirmed_at: row.get(8)?,
            binding,
        })
    })?;
    for row in rows {
        let identity = row?;
        identities
            .entry(identity.account_id)
            .or_default()
            .push(identity);
    }
    for account in &mut accounts {
        account.identities = identities.remove(&account.id).unwrap_or_default();
    }
    Ok(accounts)
}

pub fn write_account(
    db: &mut Connection,
    id: Option<Uuid>,
    input: AccountInput,
    engine: Option<Engine>,
    services: Option<&[ServiceId]>,
) -> Result<Uuid> {
    let input = input.validate()?;
    let tx = db.transaction()?;
    let account_id = id.unwrap_or_else(Uuid::new_v4);
    check_account(&tx, account_id, &input)?;
    if id.is_none() {
        let engine = engine.unwrap_or(settings(&tx)?.default_engine);
        insert_account(&tx, account_id, &input, engine, None)?;
        for service in SERVICES {
            tx.execute("INSERT INTO service_identities(id,account_id,service_id,enabled) VALUES(?1,?2,?3,?4)",
                params![Uuid::new_v4(), account_id, service.id, services.is_none_or(|ids| ids.contains(&service.id))])?;
        }
    } else {
        let old_email: String = tx.query_row(
            "SELECT email FROM accounts WHERE id=?1",
            [account_id],
            |r| r.get(0),
        )?;
        tx.execute(
            "UPDATE accounts SET alias=?2,display_name=?3,email=?4,group_name=?5,color=?6,pinned=?7,updated_at=?8 WHERE id=?1",
            params![account_id,input.alias,input.display_name,input.email,input.group_name,input.color,input.pinned,now()],
        )?;
        if !old_email.eq_ignore_ascii_case(&input.email) {
            tx.execute(
                "DELETE FROM identity_confirmations WHERE identity_id IN
                 (SELECT id FROM service_identities WHERE account_id=?1 AND expected_email IS NULL)",
                [account_id],
            )?;
        }
    }
    tx.commit()?;
    Ok(account_id)
}

pub fn check_account(db: &Connection, id: Uuid, input: &AccountInput) -> Result<()> {
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM accounts WHERE alias=?1 AND id<>?2)",
        params![input.alias, id],
        |row| row.get::<_, bool>(0),
    )? {
        return Err(Error::DuplicateAlias);
    }
    if !input.allow_duplicate_email
        && db.query_row(
            "SELECT EXISTS(SELECT 1 FROM accounts WHERE email=?1 COLLATE NOCASE AND id<>?2)",
            params![input.email, id],
            |row| row.get::<_, bool>(0),
        )?
    {
        return Err(Error::DuplicateEmail);
    }
    Ok(())
}

pub fn insert_account(
    db: &Connection,
    id: Uuid,
    input: &AccountInput,
    engine: Engine,
    legacy_alias: Option<&str>,
) -> Result<()> {
    let timestamp = now();
    db.execute(
        "INSERT INTO accounts(id,alias,display_name,email,group_name,color,pinned,created_at,updated_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?8)",
        params![id,input.alias,input.display_name,input.email,input.group_name,input.color,input.pinned,timestamp],
    )?;
    insert_profile(db, id, engine, legacy_alias)?;
    Ok(())
}

pub fn insert_profile(
    db: &Connection,
    account_id: Uuid,
    engine: Engine,
    legacy_alias: Option<&str>,
) -> Result<Uuid> {
    let id = Uuid::new_v4();
    db.execute(
        "INSERT INTO browser_profiles(id,account_id,engine,lifecycle,legacy_alias,created_at) VALUES(?1,?2,?3,'active',?4,?5)",
        params![id,account_id,engine,legacy_alias,now()],
    )?;
    Ok(id)
}

pub fn archive_account(db: &Connection, id: Uuid, archive: bool) -> Result<()> {
    let timestamp = now();
    changed(db.execute(
        "UPDATE accounts SET archived_at=?2,updated_at=?3 WHERE id=?1",
        params![id, archive.then_some(&timestamp), timestamp],
    )?)
}

pub fn reset_profile(db: &mut Connection, id: Uuid, engine: Engine) -> Result<Uuid> {
    let tx = db.transaction()?;
    let (profile, _) = self::profile(&tx, id)?;
    if profile.lifecycle != "active" {
        return Err(Error::Inactive);
    }
    tx.execute(
        "UPDATE browser_profiles SET lifecycle='quarantined',retired_at=?2 WHERE id=?1",
        params![id, now()],
    )?;
    tx.execute(
        "DELETE FROM identity_confirmations WHERE mode_scope='web_profile' AND context_id=?1",
        [id],
    )?;
    let new_profile = insert_profile(&tx, profile.account_id, engine, None)?;
    tx.commit()?;
    Ok(new_profile)
}

pub fn update_identity(db: &mut Connection, id: Uuid, input: IdentityInput) -> Result<()> {
    let tx = db.transaction()?;
    let (service, old_email): (ServiceId, Option<String>) = tx.query_row(
        "SELECT service_id,expected_email FROM service_identities WHERE id=?1",
        [id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let input = input.validate(service)?;
    tx.execute("UPDATE service_identities SET expected_email=?2,workspace_label=?3,enabled=?4,preferred_mode=?5 WHERE id=?1",
        params![id,input.expected_email,input.workspace_label,input.enabled,input.preferred_mode])?;
    if old_email != input.expected_email {
        tx.execute(
            "DELETE FROM identity_confirmations WHERE identity_id=?1",
            [id],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn enable_identity(db: &Connection, id: Uuid) -> Result<()> {
    let updated = db.execute(
        "UPDATE service_identities SET enabled=1 WHERE id=?1
         AND account_id IN (SELECT id FROM accounts WHERE archived_at IS NULL)",
        [id],
    )?;
    if updated == 0 {
        return Err(Error::Inactive);
    }
    Ok(())
}

pub fn identity_service(db: &Connection, id: Uuid) -> Result<ServiceId> {
    Ok(db.query_row(
        "SELECT service_id FROM service_identities WHERE id=?1",
        [id],
        |r| r.get(0),
    )?)
}

pub fn environments(db: &Connection, current_sid: Option<&str>) -> Result<Vec<Environment>> {
    let mut st =
        db.prepare("SELECT id,label,windows_sid FROM native_environments ORDER BY label")?;
    let rows = st
        .query_map([], |row| {
            let sid: String = row.get(2)?;
            Ok(Environment {
                id: row.get(0)?,
                label: row.get(1)?,
                current: current_sid == Some(sid.as_str()),
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn ensure_local(db: &Connection, sid: &str) -> Result<()> {
    db.execute("INSERT OR IGNORE INTO native_environments(id,label,windows_sid) VALUES(?1,'Windows Local',?2)",
        params![Uuid::new_v4(),sid])?;
    Ok(())
}

pub fn installations(db: &Connection) -> Result<Vec<Candidate>> {
    let mut st = db.prepare(
        "SELECT id,service_id,kind,locator,name,version,publisher FROM app_installations",
    )?;
    let rows = st
        .query_map([], |r| {
            Ok(Candidate {
                id: r.get(0)?,
                service_id: r.get(1)?,
                kind: r.get(2)?,
                locator: r.get(3)?,
                name: r.get(4)?,
                version: r.get(5)?,
                publisher: r.get(6)?,
                approved: true,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn approve_installation(db: &mut Connection, candidate: &Candidate) -> Result<Uuid> {
    let tx = db.transaction()?;
    let id: Option<Uuid> = tx
        .query_row(
            "SELECT id FROM app_installations WHERE service_id=?1 AND kind=?2 AND locator=?3",
            params![candidate.service_id, candidate.kind, candidate.locator],
            |r| r.get(0),
        )
        .optional()?;
    let id = id.unwrap_or(candidate.id);
    tx.execute(
        "INSERT INTO app_installations(id,service_id,kind,locator,name,version,publisher,approved_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name,version=excluded.version,
         publisher=excluded.publisher,approved_at=excluded.approved_at",
        params![id,candidate.service_id,candidate.kind,candidate.locator,candidate.name,candidate.version,candidate.publisher,now()],
    )?;
    tx.execute(
        "DELETE FROM identity_confirmations WHERE mode_scope='native_binding' AND context_id IN
        (SELECT id FROM native_bindings WHERE installation_id=?1)",
        [id],
    )?;
    tx.commit()?;
    Ok(id)
}

pub fn bind_native(
    db: &Connection,
    identity: Uuid,
    environment: Uuid,
    installation: Uuid,
    sid: Option<&str>,
) -> Result<Uuid> {
    let owner: String = db.query_row(
        "SELECT windows_sid FROM native_environments WHERE id=?1",
        [environment],
        |r| r.get(0),
    )?;
    if sid != Some(owner.as_str()) {
        return Err(Error::WrongWindowsUser);
    }
    let service = identity_service(db, identity)?;
    if !service.service().native {
        return Err(Error::UnsupportedMode);
    }
    let approved: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM app_installations WHERE id=?1 AND service_id=?2)",
        params![installation, service],
        |r| r.get(0),
    )?;
    if !approved {
        return Err(Error::NativeNotInstalled);
    }
    let existing: Option<(Uuid, Uuid, Uuid)> = db.query_row(
        "SELECT id,identity_id,installation_id FROM native_bindings WHERE service_id=?1 AND environment_id=?2",
        params![service,environment], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)),
    ).optional()?;
    if let Some((id, current_identity, current_install)) = existing {
        return if (current_identity, current_install) == (identity, installation) {
            Ok(id)
        } else {
            Err(Error::NativeBindingConflict)
        };
    }
    let id = Uuid::new_v4();
    db.execute("INSERT INTO native_bindings(id,identity_id,service_id,environment_id,installation_id,created_at)
        VALUES(?1,?2,?3,?4,?5,?6)", params![id,identity,service,environment,installation,now()])?;
    Ok(id)
}

pub fn unbind_native(db: &mut Connection, id: Uuid) -> Result<()> {
    let tx = db.transaction()?;
    changed(tx.execute("DELETE FROM native_bindings WHERE id=?1", [id])?)?;
    tx.execute(
        "DELETE FROM identity_confirmations WHERE mode_scope='native_binding' AND context_id=?1",
        [id],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn changed(count: usize) -> Result<()> {
    if count == 0 {
        Err(Error::NotFound)
    } else {
        Ok(())
    }
}

pub fn workspaces(db: &Connection) -> Result<Vec<Workspace>> {
    let mut st = db.prepare("SELECT id,name,description,pinned FROM workspaces ORDER BY pinned DESC,name COLLATE NOCASE,id")?;
    let mut result = st
        .query_map([], |r| {
            Ok(Workspace {
                id: r.get(0)?,
                input: WorkspaceInput {
                    name: r.get(1)?,
                    description: r.get(2)?,
                    pinned: r.get(3)?,
                    items: Vec::new(),
                },
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut items = db.prepare("SELECT identity_id,mode,environment_id FROM workspace_items WHERE workspace_id=?1 ORDER BY position")?;
    for workspace in &mut result {
        workspace.input.items = items
            .query_map([workspace.id], |r| {
                Ok(WorkspaceItem {
                    identity_id: r.get(0)?,
                    mode: r.get(1)?,
                    environment_id: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
    }
    Ok(result)
}

pub fn workspace(db: &Connection, id: Uuid) -> Result<Workspace> {
    workspaces(db)?
        .into_iter()
        .find(|row| row.id == id)
        .ok_or(Error::NotFound)
}

pub fn write_workspace(db: &Transaction<'_>, id: Uuid, input: WorkspaceInput) -> Result<()> {
    let name = clean(&input.name, 90, false)?;
    let description = clean(&input.description, 240, true)?;
    if input.items.is_empty()
        || input.items.len() > 30
        || input.items.iter().collect::<HashSet<_>>().len() != input.items.len()
    {
        return Err(Error::InvalidInput);
    }
    for item in &input.items {
        LaunchRequest {
            request_id: id,
            identity_id: item.identity_id,
            mode: item.mode,
            environment_id: item.environment_id,
        }
        .validate()?;
        let service = identity_service(db, item.identity_id)?;
        if item.mode == Mode::Native && !service.service().native {
            return Err(Error::UnsupportedMode);
        }
    }
    db.execute("INSERT INTO workspaces(id,name,description,pinned,created_at) VALUES(?1,?2,?3,?4,?5)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,pinned=excluded.pinned",
        params![id,name,description,input.pinned,now()])?;
    db.execute("DELETE FROM workspace_items WHERE workspace_id=?1", [id])?;
    let mut st = db.prepare("INSERT INTO workspace_items(workspace_id,identity_id,mode,environment_id,position) VALUES(?1,?2,?3,?4,?5)")?;
    for (position, item) in (0u32..).zip(&input.items) {
        st.execute(params![
            id,
            item.identity_id,
            item.mode,
            item.environment_id,
            position
        ])?;
    }
    Ok(())
}

pub fn subscriptions(db: &Connection) -> Result<Vec<Subscription>> {
    let mut st = db.prepare("SELECT identity_id,plan_label,amount_minor,currency,renewal_date,note FROM subscriptions ORDER BY renewal_date IS NULL,renewal_date")?;
    let records = st
        .query_map([], |r| {
            Ok(Subscription {
                identity_id: r.get(0)?,
                input: SubscriptionInput {
                    plan_label: r.get(1)?,
                    amount_minor: r.get(2)?,
                    currency: r.get(3)?,
                    renewal_date: r.get(4)?,
                    note: r.get(5)?,
                },
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(records)
}

pub fn save_subscription(
    db: &Connection,
    identity: Uuid,
    input: Option<SubscriptionInput>,
) -> Result<()> {
    identity_service(db, identity)?;
    if let Some(input) = input {
        let input = input.validate()?;
        db.execute("INSERT INTO subscriptions(identity_id,plan_label,amount_minor,currency,renewal_date,note,updated_at)
            VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(identity_id) DO UPDATE SET plan_label=excluded.plan_label,
            amount_minor=excluded.amount_minor,currency=excluded.currency,renewal_date=excluded.renewal_date,note=excluded.note,updated_at=excluded.updated_at",
            params![identity,input.plan_label,input.amount_minor,input.currency,input.renewal_date,input.note,now()])?;
    } else {
        db.execute("DELETE FROM subscriptions WHERE identity_id=?1", [identity])?;
    }
    Ok(())
}

pub fn activity(db: &Connection, limit: u16, offset: u32) -> Result<Vec<Activity>> {
    let mut st = db.prepare("SELECT r.request_id,a.display_name,r.identity_id,i.service_id,r.mode,r.environment_id,r.status,r.error_code,r.started_at
        FROM launch_records r JOIN service_identities i ON i.id=r.identity_id JOIN accounts a ON a.id=i.account_id
        ORDER BY r.started_at DESC,r.rowid DESC LIMIT ?1 OFFSET ?2")?;
    let records = st
        .query_map(params![limit.min(250), offset], |r| {
            Ok(Activity {
                request_id: r.get(0)?,
                account_name: r.get(1)?,
                identity_id: r.get(2)?,
                service_id: r.get(3)?,
                mode: r.get(4)?,
                environment_id: r.get(5)?,
                status: r.get(6)?,
                error_code: r.get(7)?,
                started_at: r.get(8)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(records)
}
