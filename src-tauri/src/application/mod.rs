mod launches;
pub mod metadata;

use crate::{
    domain::*,
    infrastructure::{db, diagnostics, platform, profiles},
};
use rusqlite::{params, Connection, OptionalExtension};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Condvar, Mutex, MutexGuard, RwLock},
    time::{Duration, Instant},
};
use uuid::Uuid;

#[derive(Default)]
struct Discovery {
    found_at: Option<Instant>,
    candidates: Vec<Candidate>,
    partial: bool,
}

#[derive(Default)]
struct Slots {
    keys: Mutex<HashSet<Uuid>>,
    freed: Condvar,
}

struct Slot<'a>(&'a Slots, Uuid);

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        if let Ok(mut keys) = self.0.keys.lock() {
            keys.remove(&self.1);
            self.0.freed.notify_all();
        }
    }
}

impl Slots {
    fn enter(&self, key: Uuid, limit: usize) -> Result<Slot<'_>> {
        let keys = self.keys.lock().map_err(|_| Error::StorageUnavailable)?;
        let mut keys = self
            .freed
            .wait_while(keys, |keys| keys.contains(&key) || keys.len() >= limit)
            .map_err(|_| Error::StorageUnavailable)?;
        keys.insert(key);
        Ok(Slot(self, key))
    }
}

pub struct App {
    db: Mutex<Connection>,
    changes: RwLock<()>,
    pub root: PathBuf,
    pub legacy_root: PathBuf,
    pub sid: Option<String>,
    slots: Slots,
    discovery: Mutex<Discovery>,
    runs: Mutex<HashMap<Uuid, std::sync::Arc<AtomicBool>>>,
    purge_challenges: Mutex<HashMap<Uuid, (Uuid, Instant)>>,
    diagnostic_lock: Mutex<()>,
    imports: Mutex<HashMap<Uuid, (metadata::Import, Instant)>>,
}

impl App {
    pub fn open(root: PathBuf, legacy_root: PathBuf) -> Result<Self> {
        let data = profiles::checked_directory(&root.join("data"), true)?;
        let path = data.join("aam.sqlite3");
        for name in ["aam.sqlite3", "aam.sqlite3-wal", "aam.sqlite3-shm"] {
            profiles::reject_link_file(&data.join(name))?;
        }
        let connection = db::open(&path)?;
        db::startup(&connection)?;
        let sid = platform::sid();
        if let Some(sid) = &sid {
            db::ensure_local(&connection, sid)?;
        }
        Ok(Self {
            db: Mutex::new(connection),
            changes: RwLock::new(()),
            root,
            legacy_root,
            sid,
            slots: Slots::default(),
            discovery: Mutex::default(),
            runs: Mutex::default(),
            purge_challenges: Mutex::default(),
            diagnostic_lock: Mutex::default(),
            imports: Mutex::default(),
        })
    }

    pub fn connection(&self) -> Result<MutexGuard<'_, Connection>> {
        self.db.lock().map_err(|_| Error::StorageUnavailable)
    }

    pub fn read<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let db = self.connection()?;
        f(&db)
    }

    pub fn write<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T>) -> Result<T> {
        let _change = self
            .changes
            .write()
            .map_err(|_| Error::StorageUnavailable)?;
        let mut db = self.connection()?;
        f(&mut db)
    }

    pub fn browsers(&self) -> Result<Vec<Engine>> {
        let mut engines = Vec::new();
        for engine in [Engine::Chrome, Engine::Edge] {
            let approved = self.browser_override(engine)?;
            if platform::browser(engine, approved.as_deref()).is_ok() {
                engines.push(engine);
            }
        }
        Ok(engines)
    }

    fn browser_override(&self, engine: Engine) -> Result<Option<PathBuf>> {
        self.read(|db| {
            Ok(db
                .query_row(
                    "SELECT executable FROM browser_installations WHERE engine=?1",
                    [engine],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
                .map(PathBuf::from))
        })
    }

    pub fn approve_browser(&self, engine: Engine, path: &Path) -> Result<()> {
        let path = platform::verify_browser(engine, path)?;
        let executable = path.to_str().ok_or(Error::BrowserNotFound)?;
        self.write(|db| {
            db.execute(
                "INSERT INTO browser_installations(engine,executable) VALUES(?1,?2)
                ON CONFLICT(engine) DO UPDATE SET executable=excluded.executable",
                params![engine, executable],
            )?;
            Ok(())
        })
    }

    pub fn discover(&self, refresh: bool) -> Result<(Vec<Candidate>, bool)> {
        let mut inventory = self.discovery.lock().map_err(|_| Error::DiscoveryFailed)?;
        if refresh
            || !inventory
                .found_at
                .is_some_and(|at| at.elapsed() < Duration::from_secs(300))
        {
            let (mut found, partial) = platform::discover_native().inspect_err(|error| {
                self.record_error("native_discovery", *error);
            })?;
            if partial {
                self.record_error("native_discovery", Error::DiscoveryFailed);
            }
            let approved = self.read(db::installations)?;
            for app in &mut found {
                if let Some(prior) = approved.iter().find(|prior| {
                    prior.service_id == app.service_id
                        && prior.kind == app.kind
                        && prior.locator.eq_ignore_ascii_case(&app.locator)
                }) {
                    app.id = prior.id;
                    app.approved = platform::same_installation(prior, app);
                }
            }
            inventory.candidates = found;
            inventory.found_at = Some(Instant::now());
            inventory.partial = partial;
        }
        Ok((inventory.candidates.clone(), inventory.partial))
    }

    pub fn approve_installation(&self, id: Uuid) -> Result<Uuid> {
        let candidate = self
            .discover(false)?
            .0
            .into_iter()
            .find(|app| app.id == id)
            .ok_or(Error::NativeNotInstalled)?;
        if candidate.approved {
            return Ok(id);
        }
        let approved = self.write(|db| db::approve_installation(db, &candidate))?;
        // Keep the current list usable when the user approves several candidates in succession.
        let mut inventory = self.discovery.lock().map_err(|_| Error::DiscoveryFailed)?;
        if let Some(row) = inventory
            .candidates
            .iter_mut()
            .find(|row| platform::same_installation(row, &candidate))
        {
            row.id = approved;
            row.approved = true;
        }
        Ok(approved)
    }

    pub fn confirm_identity(
        &self,
        identity: Uuid,
        mode: Mode,
        context: Uuid,
        confirmed: bool,
    ) -> Result<()> {
        self.write(|db| {
            let (scope, valid) = if mode == Mode::Native {
                ("native_binding", db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM native_bindings b JOIN native_environments e ON e.id=b.environment_id
                     WHERE b.id=?1 AND b.identity_id=?2 AND e.windows_sid=?3)",
                    params![context, identity, self.sid], |row| row.get::<_,bool>(0))?)
            } else {
                ("web_profile", db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM browser_profiles p JOIN service_identities i ON i.account_id=p.account_id
                     WHERE p.id=?1 AND i.id=?2 AND p.lifecycle='active')",
                    params![context, identity], |row| row.get::<_,bool>(0))?)
            };
            if !valid { return Err(Error::NotFound); }
            if confirmed {
                db.execute("INSERT INTO identity_confirmations(identity_id,mode_scope,context_id,confirmed_at)
                    VALUES(?1,?2,?3,?4) ON CONFLICT(identity_id,mode_scope,context_id)
                    DO UPDATE SET confirmed_at=excluded.confirmed_at", params![identity,scope,context,now()])?;
            } else {
                db.execute("DELETE FROM identity_confirmations WHERE identity_id=?1 AND mode_scope=?2 AND context_id=?3",
                    params![identity,scope,context])?;
            }
            Ok(())
        })
    }

    pub fn reset_profile(&self, id: Uuid, engine: Engine) -> Result<Uuid> {
        self.write(|db| db::reset_profile(db, id, engine))
    }

    fn record_error(&self, operation: &'static str, error: Error) {
        if let Ok(_guard) = self.diagnostic_lock.lock() {
            let _ = diagnostics::record(&self.root, operation, error);
        }
    }

    pub fn clear_diagnostics(&self) -> Result<()> {
        let _guard = self
            .diagnostic_lock
            .lock()
            .map_err(|_| Error::StorageUnavailable)?;
        diagnostics::clear(&self.root)
    }

    pub fn purge_preview(&self, profile_id: Uuid) -> Result<PurgePreview> {
        let (profile, legacy) = self.read(|db| db::profile(db, profile_id))?;
        if profile.lifecycle != "quarantined" || legacy.is_some() {
            return Err(Error::UnsupportedMode);
        }
        let path = profiles::profile_path(&self.root, &self.legacy_root, profile_id, None, false)?;
        let mut challenges = self
            .purge_challenges
            .lock()
            .map_err(|_| Error::StorageUnavailable)?;
        challenges.retain(|_, (_, until)| *until > Instant::now());
        let confirmation_id = Uuid::new_v4();
        challenges.insert(
            confirmation_id,
            (profile_id, Instant::now() + Duration::from_secs(120)),
        );
        Ok(PurgePreview {
            confirmation_id,
            path: path.to_string_lossy().into_owned(),
            engine: profile.engine,
        })
    }

    pub fn purge_profile(&self, profile_id: Uuid, confirmation_id: Uuid) -> Result<()> {
        let mut challenges = self
            .purge_challenges
            .lock()
            .map_err(|_| Error::StorageUnavailable)?;
        let (id, until) = challenges
            .remove(&confirmation_id)
            .ok_or(Error::InvalidInput)?;
        if id != profile_id || until < Instant::now() {
            return Err(Error::InvalidInput);
        }
        drop(challenges);
        self.write(|db| {
            let (profile, legacy) = db::profile(db, id)?;
            if profile.lifecycle != "quarantined" || legacy.is_some() {
                return Err(Error::UnsupportedMode);
            }
            platform::require_browser_closed(profile.engine)?;
            profiles::purge(&self.root, &self.legacy_root, id)?;
            db.execute(
                "UPDATE browser_profiles SET lifecycle='purged' WHERE id=?1",
                [id],
            )?;
            Ok(())
        })
    }
}

#[derive(serde::Serialize)]
pub struct PurgePreview {
    pub confirmation_id: Uuid,
    pub path: String,
    pub engine: Engine,
}
