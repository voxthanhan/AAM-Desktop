use super::*;
use rusqlite::{OpenFlags, Transaction};
use serde::{Deserialize, Serialize};
use std::{fs, io::Read};

const MAX_FILE_SIZE: u64 = 32 * 1024 * 1024;
const MAX_ACCOUNTS: usize = 1_000;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    schema_version: i64,
    accounts: Vec<PortableAccount>,
    workspaces: Vec<PortableWorkspace>,
    subscriptions: Vec<PortableSubscription>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PortableAccount {
    id: Uuid,
    account: AccountInput,
    engine: Engine,
    archived_at: Option<String>,
    identities: Vec<PortableIdentity>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PortableIdentity {
    id: Uuid,
    service_id: ServiceId,
    config: IdentityInput,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PortableWorkspace {
    id: Uuid,
    workspace: WorkspaceInput,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PortableSubscription {
    identity_id: Uuid,
    subscription: SubscriptionInput,
}

pub(super) struct Import {
    snapshot: Snapshot,
    legacy: Vec<(Uuid, String)>,
    retain_legacy: bool,
}

#[derive(Serialize)]
pub struct ImportPreview {
    id: Uuid,
    accounts: usize,
    workspaces: usize,
    skipped: usize,
    legacy: bool,
    legacy_binding_hint: bool,
}

impl App {
    pub fn export_metadata(&self, path: &Path, redact: bool) -> Result<()> {
        let snapshot = self.read(|db| snapshot(db, redact))?;
        let ext = extension(path);
        if ext == "json" {
            write_file(path, |writer| {
                serde_json::to_writer_pretty(writer, &snapshot)
                    .map_err(|_| Error::StorageUnavailable)
            })
        } else if ext == "csv" {
            write_file(path, |writer| {
                let mut csv = csv::Writer::from_writer(writer);
                csv.write_record([
                    "alias",
                    "display_name",
                    "email",
                    "group_name",
                    "color",
                    "pinned",
                    "engine",
                ])
                .map_err(|_| Error::StorageUnavailable)?;
                for row in snapshot.accounts {
                    let a = row.account;
                    let cells = [
                        sheet_cell(&a.alias),
                        sheet_cell(&a.display_name),
                        sheet_cell(&a.email),
                        sheet_cell(&a.group_name),
                        a.color,
                        a.pinned.to_string(),
                        row.engine.key().to_owned(),
                    ];
                    csv.write_record(cells)
                        .map_err(|_| Error::StorageUnavailable)?;
                }
                csv.flush().map_err(|_| Error::StorageUnavailable)
            })
        } else {
            Err(Error::InvalidInput)
        }
    }

    pub fn backup_metadata(&self) -> Result<String> {
        let directory = profiles::checked_directory(&self.root.join("backups"), true)?;
        let name = format!(
            "metadata-{}-{}.db",
            chrono::Utc::now().format("%Y%m%d-%H%M%S"),
            Uuid::new_v4().simple()
        );
        let destination = directory.join(&name);
        let temp = directory.join(format!("{}.tmp", Uuid::new_v4()));
        let backup = self.read(|db| {
            let mut output = Connection::open(&temp)?;
            {
                let backup = rusqlite::backup::Backup::new(db, &mut output)?;
                backup.run_to_completion(128, Duration::from_millis(5), None)?;
            }
            let integrity: String = output.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
            if integrity != "ok" {
                return Err(Error::StorageUnavailable);
            }
            Ok(db::settings(db)?.backup_count)
        });
        let keep = match backup {
            Ok(keep) => keep,
            Err(error) => {
                let _ = fs::remove_file(&temp);
                return Err(error);
            }
        };
        fs::rename(&temp, &destination).map_err(|_| Error::StorageUnavailable)?;
        let mut backups = fs::read_dir(&directory)
            .map_err(|_| Error::StorageUnavailable)?
            .filter_map(std::result::Result::ok)
            .filter(|entry| {
                entry.file_type().is_ok_and(|kind| kind.is_file())
                    && entry.file_name().to_str().is_some_and(backup_name)
                    && entry.path() != destination
            })
            .collect::<Vec<_>>();
        backups.sort_by_key(|entry| std::cmp::Reverse(entry.file_name()));
        for entry in backups.into_iter().skip(usize::from(keep) - 1) {
            fs::remove_file(entry.path()).map_err(|_| Error::StorageUnavailable)?;
        }
        Ok(name)
    }

    pub fn preview_import(
        &self,
        path: Option<&Path>,
        legacy_engine: Engine,
        retain_legacy: bool,
    ) -> Result<ImportPreview> {
        let legacy = path.is_none();
        let mut imported = match path {
            None => {
                let root = profiles::checked_directory(&self.legacy_root, false)?;
                let file = root.join("accounts.tsv");
                profiles::reject_link_file(&file).map_err(|_| Error::ImportInvalid)?;
                let bytes = read_file(&file)?;
                let (snapshot, aliases) = csv_snapshot(&bytes, legacy_engine, true)?;
                Import {
                    snapshot,
                    legacy: aliases,
                    retain_legacy,
                }
            }
            Some(path) => {
                let snapshot = match extension(path).as_str() {
                    "json" => serde_json::from_slice(&read_file(path)?)
                        .map_err(|_| Error::ImportInvalid)?,
                    "csv" => csv_snapshot(&read_file(path)?, legacy_engine, false)?.0,
                    "db" => read_backup(path)?,
                    _ => return Err(Error::ImportInvalid),
                };
                Import {
                    snapshot,
                    legacy: vec![],
                    retain_legacy: false,
                }
            }
        };
        let mut skipped = 0;
        self.write(|db| {
            let tx = db.transaction()?;
            if legacy {
                let mut skip_ids = HashSet::new();
                for (id, alias) in &imported.legacy {
                    if tx.query_row(
                        "SELECT EXISTS(SELECT 1 FROM legacy_migrations WHERE alias=?1)",
                        [alias.to_ascii_lowercase()],
                        |r| r.get::<_, bool>(0),
                    )? {
                        skip_ids.insert(*id);
                    }
                }
                skipped = skip_ids.len();
                imported.legacy.retain(|(id, _)| !skip_ids.contains(id));
                imported
                    .snapshot
                    .accounts
                    .retain(|row| !skip_ids.contains(&row.id));
            }
            apply_import(&tx, &imported, &self.root, &self.legacy_root)?;
            tx.rollback()?;
            Ok(())
        })?;
        let id = Uuid::new_v4();
        let preview = ImportPreview {
            id,
            accounts: imported.snapshot.accounts.len(),
            workspaces: imported.snapshot.workspaces.len(),
            skipped,
            legacy,
            legacy_binding_hint: legacy && self.legacy_root.join("native-binding.tsv").is_file(),
        };
        let mut pending = self.imports.lock().map_err(|_| Error::StorageUnavailable)?;
        pending.retain(|_, (_, until)| *until > Instant::now());
        pending.clear();
        pending.insert(id, (imported, Instant::now() + Duration::from_secs(600)));
        Ok(preview)
    }

    pub fn commit_import(&self, id: Uuid) -> Result<()> {
        let (imported, deadline) = self
            .imports
            .lock()
            .map_err(|_| Error::StorageUnavailable)?
            .remove(&id)
            .ok_or(Error::ImportInvalid)?;
        if Instant::now() > deadline {
            return Err(Error::ImportInvalid);
        }
        self.write(|db| {
            let tx = db.transaction()?;
            apply_import(&tx, &imported, &self.root, &self.legacy_root)?;
            tx.commit()?;
            Ok(())
        })
    }
}

fn snapshot(db: &Connection, redact: bool) -> Result<Snapshot> {
    let accounts = db::accounts(db)?
        .into_iter()
        .map(|row| {
            let email = if redact {
                format!("{}@example.invalid", row.alias)
            } else {
                row.email
            };
            PortableAccount {
                id: row.id,
                engine: row.profile.engine,
                archived_at: row.archived_at,
                account: AccountInput {
                    alias: row.alias,
                    display_name: row.display_name,
                    email,
                    group_name: row.group_name,
                    color: row.color,
                    pinned: row.pinned,
                    allow_duplicate_email: true,
                },
                identities: row
                    .identities
                    .into_iter()
                    .map(|i| PortableIdentity {
                        id: i.id,
                        service_id: i.service_id,
                        config: IdentityInput {
                            expected_email: if redact { None } else { i.expected_email },
                            workspace_label: i.workspace_label,
                            enabled: i.enabled,
                            preferred_mode: i.preferred_mode,
                        },
                    })
                    .collect(),
            }
        })
        .collect();
    let workspaces = db::workspaces(db)?
        .into_iter()
        .map(|row| PortableWorkspace {
            id: row.id,
            workspace: row.input,
        })
        .collect();
    let subscriptions = db::subscriptions(db)?
        .into_iter()
        .map(|row| PortableSubscription {
            identity_id: row.identity_id,
            subscription: row.input,
        })
        .collect();
    Ok(Snapshot {
        schema_version: db::SCHEMA_VERSION,
        accounts,
        workspaces,
        subscriptions,
    })
}

fn apply_import(
    tx: &Transaction<'_>,
    import: &Import,
    root: &Path,
    legacy_root: &Path,
) -> Result<()> {
    let value = &import.snapshot;
    if value.schema_version != db::SCHEMA_VERSION
        || value.accounts.len() > MAX_ACCOUNTS
        || value.workspaces.len() > MAX_ACCOUNTS
        || value.subscriptions.len() > MAX_ACCOUNTS * SERVICES.len()
    {
        return Err(Error::ImportInvalid);
    }
    let mut accounts = HashSet::new();
    let mut alias_set = HashSet::new();
    let mut identities = HashSet::new();
    for row in &value.accounts {
        if row.id.is_nil()
            || !accounts.insert(row.id)
            || row.identities.len() != SERVICES.len()
            || row
                .archived_at
                .as_deref()
                .is_some_and(|at| !valid_timestamp(at))
        {
            return Err(Error::ImportInvalid);
        }
        let input = row
            .account
            .clone()
            .validate()
            .map_err(|_| Error::ImportInvalid)?;
        if !alias_set.insert(input.alias.clone()) {
            return Err(Error::DuplicateAlias);
        }
        let legacy = import
            .legacy
            .iter()
            .find(|(id, _)| *id == row.id)
            .map(|(_, alias)| alias.as_str());
        if let Some(alias) = legacy {
            if tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM legacy_migrations WHERE alias=?1)",
                [alias.to_ascii_lowercase()],
                |r| r.get::<_, bool>(0),
            )? {
                continue;
            }
        }
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM accounts WHERE id=?1)",
            [row.id],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(Error::ImportInvalid);
        }
        db::check_account(tx, row.id, &input)?;
        let retained = if import.retain_legacy {
            let legacy_profiles = legacy_root.join("profiles");
            legacy.and_then(|alias| {
                profiles::profile_path(root, &legacy_profiles, row.id, Some(alias), false)
                    .ok()
                    .filter(|path| path.is_dir())
                    .map(|_| alias)
            })
        } else {
            None
        };
        db::insert_account(tx, row.id, &input, row.engine, retained)?;
        tx.execute(
            "UPDATE accounts SET archived_at=?2 WHERE id=?1",
            params![row.id, row.archived_at],
        )?;
        let mut services = HashSet::new();
        for identity in &row.identities {
            if identity.id.is_nil()
                || !services.insert(identity.service_id)
                || !identities.insert(identity.id)
            {
                return Err(Error::ImportInvalid);
            }
            let input = identity
                .config
                .clone()
                .validate(identity.service_id)
                .map_err(|_| Error::ImportInvalid)?;
            tx.execute("INSERT INTO service_identities(id,account_id,service_id,expected_email,workspace_label,enabled,preferred_mode)
                VALUES(?1,?2,?3,?4,?5,?6,?7)",
                params![identity.id,row.id,identity.service_id,input.expected_email,input.workspace_label,input.enabled,input.preferred_mode])
                .map_err(|_| Error::ImportInvalid)?;
        }
        if let Some(alias) = legacy {
            tx.execute(
                "INSERT INTO legacy_migrations(alias,account_id,imported_at) VALUES(?1,?2,?3)",
                params![alias.to_ascii_lowercase(), row.id, now()],
            )?;
        }
    }
    let mut workspace_ids = HashSet::new();
    for row in &value.workspaces {
        if row.id.is_nil()
            || !workspace_ids.insert(row.id)
            || row
                .workspace
                .items
                .iter()
                .any(|item| !identities.contains(&item.identity_id))
            || tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM workspaces WHERE id=?1)",
                [row.id],
                |r| r.get::<_, bool>(0),
            )?
        {
            return Err(Error::ImportInvalid);
        }
        db::write_workspace(tx, row.id, row.workspace.clone()).map_err(|_| Error::ImportInvalid)?;
    }
    let mut subscription_ids = HashSet::new();
    for row in &value.subscriptions {
        if !identities.contains(&row.identity_id) || !subscription_ids.insert(row.identity_id) {
            return Err(Error::ImportInvalid);
        }
        db::save_subscription(tx, row.identity_id, Some(row.subscription.clone()))
            .map_err(|_| Error::ImportInvalid)?;
    }
    Ok(())
}

fn csv_snapshot(
    bytes: &[u8],
    engine: Engine,
    legacy: bool,
) -> Result<(Snapshot, Vec<(Uuid, String)>)> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(if legacy { b'\t' } else { b',' })
        .has_headers(false)
        .trim(csv::Trim::All)
        .from_reader(bytes);
    let mut rows = reader.records();
    let first = rows
        .next()
        .transpose()
        .map_err(|_| Error::ImportInvalid)?
        .ok_or(Error::ImportInvalid)?;
    let first_is_header = first
        .get(0)
        .is_some_and(|field| field.eq_ignore_ascii_case("alias"))
        && first
            .iter()
            .any(|field| field.eq_ignore_ascii_case("email"));
    let header = if first_is_header {
        first
            .iter()
            .map(str::to_ascii_lowercase)
            .collect::<Vec<_>>()
    } else if legacy && first.len() == 2 {
        vec!["alias".into(), "email".into()]
    } else {
        return Err(Error::ImportInvalid);
    };
    let column = |name: &str| header.iter().position(|field| field == name);
    if column("alias").is_none()
        || column("email").is_none()
        || header.iter().collect::<HashSet<_>>().len() != header.len()
    {
        return Err(Error::ImportInvalid);
    }
    let mut accounts = Vec::new();
    let mut aliases = Vec::new();
    for record in (!first_is_header)
        .then_some(Ok(first))
        .into_iter()
        .chain(rows)
    {
        let record = record.map_err(|_| Error::ImportInvalid)?;
        let field = |name| {
            column(name)
                .and_then(|i| record.get(i))
                .map(unescape_cell)
                .unwrap_or_default()
        };
        let alias = field("alias");
        let email = field("email");
        let display_name = field("display_name");
        let color = field("color");
        let engine = match field("engine").as_str() {
            "" => engine,
            "chrome" => Engine::Chrome,
            "edge" => Engine::Edge,
            _ => return Err(Error::ImportInvalid),
        };
        let pinned = match field("pinned").as_str() {
            "" | "false" => false,
            "true" => true,
            _ => return Err(Error::ImportInvalid),
        };
        let id = Uuid::new_v4();
        if legacy {
            if !profiles::safe_legacy_alias(&alias) {
                return Err(Error::ImportInvalid);
            }
            aliases.push((id, alias.clone()));
        }
        let input = AccountInput {
            display_name: if display_name.is_empty() {
                alias.clone()
            } else {
                display_name
            },
            alias,
            email,
            group_name: field("group_name"),
            color: if color.is_empty() {
                "#2563EB".into()
            } else {
                color
            },
            pinned,
            allow_duplicate_email: false,
        };
        accounts.push(PortableAccount {
            id,
            engine,
            account: input,
            archived_at: None,
            identities: SERVICES
                .iter()
                .map(|s| PortableIdentity {
                    id: Uuid::new_v4(),
                    service_id: s.id,
                    config: IdentityInput {
                        expected_email: None,
                        workspace_label: String::new(),
                        enabled: true,
                        preferred_mode: Mode::Web,
                    },
                })
                .collect(),
        });
        if accounts.len() > MAX_ACCOUNTS {
            return Err(Error::ImportInvalid);
        }
    }
    Ok((
        Snapshot {
            schema_version: db::SCHEMA_VERSION,
            accounts,
            workspaces: vec![],
            subscriptions: vec![],
        },
        aliases,
    ))
}

fn sheet_cell(value: &str) -> String {
    if value.starts_with(['=', '+', '-', '@', '\'', '\t', '\r', '\n']) {
        format!("'{value}")
    } else {
        value.to_owned()
    }
}

fn unescape_cell(value: &str) -> String {
    value
        .strip_prefix('\'')
        .filter(|v| v.starts_with(['=', '+', '-', '@', '\'', '\t', '\r', '\n']))
        .unwrap_or(value)
        .to_owned()
}

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}

fn read_file(path: &Path) -> Result<Vec<u8>> {
    let file = fs::File::open(path).map_err(|_| Error::ImportInvalid)?;
    if !file
        .metadata()
        .is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_FILE_SIZE)
    {
        return Err(Error::ImportInvalid);
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE_SIZE + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Error::ImportInvalid)?;
    if bytes.len() as u64 > MAX_FILE_SIZE {
        return Err(Error::ImportInvalid);
    }
    Ok(bytes)
}

fn read_backup(path: &Path) -> Result<Snapshot> {
    if !fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_FILE_SIZE) {
        return Err(Error::ImportInvalid);
    }
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| Error::ImportInvalid)?;
    db.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;")
        .map_err(|_| Error::ImportInvalid)?;
    let version: i64 = db
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(|_| Error::ImportInvalid)?;
    if version != db::SCHEMA_VERSION {
        return Err(Error::ImportInvalid);
    }
    snapshot(&db, false).map_err(|_| Error::ImportInvalid)
}

fn write_file(path: &Path, f: impl FnOnce(&mut fs::File) -> Result<()>) -> Result<()> {
    let parent = path.parent().ok_or(Error::InvalidInput)?;
    let temp = parent.join(format!(".aam-{}.tmp", Uuid::new_v4()));
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temp)
        .map_err(|_| Error::StorageUnavailable)?;
    let result = f(&mut file).and_then(|()| file.sync_all().map_err(|_| Error::StorageUnavailable));
    drop(file);
    let result =
        result.and_then(|()| fs::rename(&temp, path).map_err(|_| Error::StorageUnavailable));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn backup_name(name: &str) -> bool {
    name.strip_prefix("metadata-")
        .and_then(|name| name.strip_suffix(".db"))
        .is_some_and(|name| {
            name.len() == 48 && name.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-')
        })
}
