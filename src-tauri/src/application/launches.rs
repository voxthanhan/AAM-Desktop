use super::*;
use std::sync::{atomic::Ordering, Arc};

struct Target {
    key: Uuid,
    unconfirmed: bool,
    method: Method,
}

enum Method {
    Browser(Engine, Uuid, Option<String>, &'static str),
    Native(Box<Candidate>),
}

#[derive(Clone)]
struct Job {
    position: usize,
    request: LaunchRequest,
    check: Preflight,
}

impl App {
    fn target(&self, request: &LaunchRequest, manage: bool) -> Result<Target> {
        request.validate()?;
        self.read(|db| {
            let (service, active, profile, engine, legacy, confirmed): (ServiceId,bool,Uuid,Engine,Option<String>,bool) = db.query_row(
                "SELECT i.service_id,(i.enabled AND a.archived_at IS NULL),p.id,p.engine,p.legacy_alias,
                 EXISTS(SELECT 1 FROM identity_confirmations c WHERE c.identity_id=i.id AND c.context_id=p.id AND c.mode_scope='web_profile')
                 FROM service_identities i JOIN accounts a ON a.id=i.account_id
                 JOIN browser_profiles p ON p.account_id=a.id AND p.lifecycle='active' WHERE i.id=?1",
                [request.identity_id], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?)),
            )?;
            if !active { return Err(Error::Inactive); }
            let Some(environment) = request.environment_id else {
                let service = service.service();
                return Ok(Target { key:profile, unconfirmed:!confirmed, method:Method::Browser(
                    engine,profile,legacy,if manage { service.manage_url } else { service.url }
                )});
            };
            if manage || !service.service().native { return Err(Error::UnsupportedMode); }
            let owner: String = db.query_row("SELECT windows_sid FROM native_environments WHERE id=?1", [environment], |r| r.get(0))
                .optional()?.ok_or(Error::WrongWindowsUser)?;
            if self.sid.as_deref() != Some(owner.as_str()) { return Err(Error::WrongWindowsUser); }
            let match_record = db.query_row(
                "SELECT b.identity_id,b.id,x.id,x.kind,x.locator,x.name,x.version,x.publisher,
                 EXISTS(SELECT 1 FROM identity_confirmations c WHERE c.identity_id=b.identity_id AND c.context_id=b.id AND c.mode_scope='native_binding')
                 FROM native_bindings b JOIN app_installations x ON x.id=b.installation_id
                 WHERE b.environment_id=?1 AND b.service_id=?2",
                params![environment,service], |r| Ok((r.get::<_,Uuid>(0)?,r.get::<_,bool>(8)?,Candidate {
                    id:r.get(2)?,service_id:service,kind:r.get(3)?,locator:r.get(4)?,name:r.get(5)?,
                    version:r.get(6)?,publisher:r.get(7)?,approved:true,
                })),
            ).optional()?.ok_or(Error::NativeNotInstalled)?;
            if match_record.0 != request.identity_id { return Err(Error::NativeBindingConflict); }
            Ok(Target { key:environment, unconfirmed:!match_record.1, method:Method::Native(Box::new(match_record.2)) })
        })
    }

    fn browser_target(
        &self,
        engine: Engine,
        id: Uuid,
        legacy: Option<&str>,
        create: bool,
    ) -> Result<(PathBuf, PathBuf)> {
        let approved = self.browser_override(engine)?;
        let exe = platform::browser(engine, approved.as_deref())?;
        let profile = profiles::profile_path(
            &self.root,
            &self.legacy_root.join("profiles"),
            id,
            legacy,
            create && legacy.is_none(),
        )?;
        if legacy.is_some() && !profile.is_dir() {
            return Err(Error::ProfilePathInvalid);
        }
        Ok((exe, profile))
    }

    fn checked_target(&self, request: &LaunchRequest) -> Result<Target> {
        let target = self.target(request, false)?;
        match &target.method {
            Method::Browser(engine, id, legacy, _) => {
                self.browser_target(*engine, *id, legacy.as_deref(), false)?;
            }
            Method::Native(candidate) => {
                if !self
                    .discover(false)?
                    .0
                    .iter()
                    .any(|current| platform::same_installation(current, candidate))
                {
                    return Err(Error::NativeNotInstalled);
                }
            }
        }
        Ok(target)
    }

    pub fn preflight(&self, request: &LaunchRequest) -> Preflight {
        match self.checked_target(request) {
            Ok(target) => Preflight {
                error_code: None,
                confirmation_needed: request.mode == Mode::Native && target.unconfirmed,
            },
            Err(error) => Preflight {
                error_code: Some(error),
                confirmation_needed: false,
            },
        }
    }

    fn dispatch(
        &self,
        request: &LaunchRequest,
        acknowledge: bool,
        manage: bool,
        cancelled: Option<&AtomicBool>,
    ) -> Result<bool> {
        let target = self.target(request, manage)?;
        let limit = usize::from(self.read(db::settings)?.concurrency);
        let _slot = self.slots.enter(target.key, limit)?;
        if cancelled.is_some_and(|flag| flag.load(Ordering::Acquire)) {
            return Ok(false);
        }
        let _guard = self.changes.read().map_err(|_| Error::StorageUnavailable)?;
        let current = self.target(request, manage)?;
        if current.key != target.key {
            return Err(Error::ProfileEngineMismatch);
        }
        match current.method {
            Method::Browser(engine, id, legacy, url) => {
                let (exe, profile) = self.browser_target(engine, id, legacy.as_deref(), true)?;
                platform::launch_browser(&exe, &profile, url, request.mode)?;
            }
            Method::Native(candidate) => {
                if current.unconfirmed && !acknowledge {
                    return Err(Error::ConfirmationRequired);
                }
                platform::launch_native(&candidate)?;
            }
        }
        Ok(true)
    }

    pub fn open_management(&self, identity: Uuid) -> Result<()> {
        self.dispatch(
            &LaunchRequest {
                request_id: Uuid::new_v4(),
                identity_id: identity,
                mode: Mode::Web,
                environment_id: None,
            },
            false,
            true,
            None,
        )?;
        Ok(())
    }

    pub fn launch(&self, request: LaunchRequest, acknowledge: bool) -> Result<Outcome> {
        request.validate()?;
        {
            let db = self.connection()?;
            let prior = db.query_row(
                "SELECT identity_id,mode,environment_id,workspace_run_id FROM launch_records WHERE request_id=?1",
                [request.request_id], |r| Ok((r.get::<_,Uuid>(0)?,r.get::<_,Mode>(1)?,r.get::<_,Option<Uuid>>(2)?,r.get::<_,Option<Uuid>>(3)?)),
            ).optional()?;
            if let Some(prior) = prior {
                if prior
                    != (
                        request.identity_id,
                        request.mode,
                        request.environment_id,
                        None,
                    )
                {
                    return Err(Error::RequestConflict);
                }
                return load_outcome(&db, request.request_id);
            }
            db::identity_service(&db, request.identity_id)?;
            insert_request(&db, &request, None)?;
        }
        self.finish(
            request.request_id,
            self.dispatch(&request, acknowledge, false, None),
        )
    }

    fn finish(&self, id: Uuid, result: Result<bool>) -> Result<Outcome> {
        if let Err(error) = result {
            self.record_error("launch", error);
        }
        let (status, error_code) = match result {
            Ok(true) => (Status::Dispatched, None),
            Ok(false) => (Status::Cancelled, None),
            Err(error) => (Status::Failed, Some(error)),
        };
        self.read(|db| {
            let code = error_code.and_then(|error| serde_json::to_value(error).ok()).and_then(|value| value.as_str().map(str::to_owned));
            db.execute("UPDATE launch_records SET status=?2,error_code=?3,ended_at=?4 WHERE request_id=?1 AND status='requested'",
                params![id,status,code,now()])?;
            Ok(Outcome { request_id:id,status,error_code })
        })
    }

    pub fn preflight_workspace(&self, id: Uuid) -> Result<Vec<WorkspacePlan>> {
        let workspace = self.read(|db| db::workspace(db, id))?;
        Ok(workspace
            .input
            .items
            .into_iter()
            .enumerate()
            .map(|(position, item)| {
                let request = request_for(item.clone());
                WorkspacePlan {
                    position,
                    item,
                    check: self.preflight(&request),
                }
            })
            .collect())
    }

    pub fn launch_workspace(
        &self,
        id: Uuid,
        run_id: Uuid,
        skip: bool,
        acknowledge: bool,
        retry: Option<Uuid>,
        progress: impl Fn(&WorkspaceResult) + Sync,
    ) -> Result<Vec<WorkspaceResult>> {
        if id.is_nil() || run_id.is_nil() || retry == Some(run_id) {
            return Err(Error::InvalidInput);
        }
        if let Some(existing) = self.read(|db| run_status(db, run_id))? {
            return self.existing_run(id, run_id, existing);
        }
        let mut jobs = match retry {
            Some(prior) => self.read(|db| {
                if run_status(db,prior)? != Some((id,true)) { return Err(Error::InvalidInput); }
                let mut st = db.prepare("SELECT position,identity_id,mode,environment_id FROM launch_records WHERE workspace_run_id=?1
                    AND status IN ('failed','cancelled') ORDER BY position")?;
                let jobs = st.query_map([prior], |r| Ok((r.get::<_,usize>(0)?,WorkspaceItem {
                    identity_id:r.get(1)?,mode:r.get(2)?,environment_id:r.get(3)?,
                })))?.collect::<rusqlite::Result<Vec<_>>>()?;
                Ok(jobs)
            })?,
            None => self.read(|db| db::workspace(db,id))?.input.items.into_iter().enumerate().collect(),
        }.into_iter().map(|(position,item)| {
            let request = request_for(item);
            let check = self.preflight(&request);
            Job { position,request,check }
        }).collect::<Vec<_>>();
        if jobs.iter().any(|j| j.check.error_code.is_some()) && !skip {
            return Err(Error::WorkspaceBlocked);
        }
        if jobs.iter().any(|j| j.check.confirmation_needed) && !acknowledge {
            return Err(Error::ConfirmationRequired);
        }
        let flag = Arc::new(AtomicBool::new(false));
        {
            let mut runs = self.runs.lock().map_err(|_| Error::StorageUnavailable)?;
            let mut db = self.connection()?;
            if let Some(existing) = run_status(&db, run_id)? {
                drop(db);
                return self.existing_run(id, run_id, existing);
            }
            let tx = db.transaction()?;
            tx.execute(
                "INSERT INTO workspace_runs(id,workspace_id,started_at) VALUES(?1,?2,?3)",
                params![run_id, id, now()],
            )?;
            for job in &jobs {
                insert_request(&tx, &job.request, Some((run_id, job.position)))?;
            }
            tx.commit()?;
            runs.insert(run_id, Arc::clone(&flag));
        }
        let result = (|| {
            let limit = usize::from(self.read(db::settings)?.concurrency);
            let mut results = Vec::with_capacity(jobs.len());
            while !jobs.is_empty() {
                let mut keys = HashSet::new();
                let count = jobs
                    .iter()
                    .take(limit)
                    .take_while(|job| {
                        let key = self
                            .target(&job.request, false)
                            .map(|target| target.key)
                            .unwrap_or(job.request.request_id);
                        keys.insert(key)
                    })
                    .count();
                let batch = jobs.drain(..count).collect::<Vec<_>>();
                std::thread::scope(|scope| -> Result<()> {
                    let handles = batch
                        .into_iter()
                        .map(|job| {
                            let flag = &flag;
                            let progress = &progress;
                            scope.spawn(move || -> Result<WorkspaceResult> {
                                let result = if flag.load(Ordering::Acquire) {
                                    Ok(false)
                                } else if let Some(error) = job.check.error_code {
                                    Err(error)
                                } else {
                                    self.dispatch(&job.request, acknowledge, false, Some(flag))
                                };
                                let result = WorkspaceResult {
                                    position: job.position,
                                    outcome: self.finish(job.request.request_id, result)?,
                                };
                                progress(&result);
                                Ok(result)
                            })
                        })
                        .collect::<Vec<_>>();
                    for handle in handles {
                        results.push(handle.join().map_err(|_| Error::Interrupted)??);
                    }
                    Ok(())
                })?;
            }
            Ok(results)
        })();
        self.runs
            .lock()
            .map_err(|_| Error::StorageUnavailable)?
            .remove(&run_id);
        self.read(|db| {
            db.execute("UPDATE launch_records SET status='interrupted',error_code='INTERRUPTED',ended_at=?2
                WHERE workspace_run_id=?1 AND status='requested'", params![run_id,now()])?;
            db.execute("UPDATE workspace_runs SET completed=1 WHERE id=?1", [run_id])?;
            Ok(())
        })?;
        result
    }

    fn existing_run(
        &self,
        id: Uuid,
        run_id: Uuid,
        existing: (Uuid, bool),
    ) -> Result<Vec<WorkspaceResult>> {
        if existing.0 != id {
            return Err(Error::RequestConflict);
        }
        if !existing.1 {
            return Err(Error::WorkspaceBusy);
        }
        self.read(|db| {
            let mut st = db.prepare("SELECT position,request_id FROM launch_records WHERE workspace_run_id=?1 ORDER BY position")?;
            let rows = st.query_map([run_id], |r| Ok((r.get::<_,usize>(0)?,r.get::<_,Uuid>(1)?)))?;
            rows.map(|row| {
                let (position,id) = row?;
                Ok(WorkspaceResult { position,outcome:load_outcome(db,id)? })
            }).collect()
        })
    }

    pub fn cancel_workspace(&self, run: Uuid) -> Result<()> {
        let runs = self.runs.lock().map_err(|_| Error::StorageUnavailable)?;
        runs.get(&run)
            .ok_or(Error::NotFound)?
            .store(true, Ordering::Release);
        Ok(())
    }
}

fn request_for(item: WorkspaceItem) -> LaunchRequest {
    LaunchRequest {
        request_id: Uuid::new_v4(),
        identity_id: item.identity_id,
        mode: item.mode,
        environment_id: item.environment_id,
    }
}

fn run_status(db: &Connection, id: Uuid) -> Result<Option<(Uuid, bool)>> {
    Ok(db
        .query_row(
            "SELECT workspace_id,completed FROM workspace_runs WHERE id=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

fn insert_request(
    db: &Connection,
    request: &LaunchRequest,
    run: Option<(Uuid, usize)>,
) -> Result<()> {
    db.execute("INSERT INTO launch_records(request_id,identity_id,mode,environment_id,status,started_at,workspace_run_id,position)
        VALUES(?1,?2,?3,?4,'requested',?5,?6,?7)",
        params![request.request_id,request.identity_id,request.mode,request.environment_id,now(),run.map(|r| r.0),run.map(|r| r.1)])?;
    Ok(())
}

fn load_outcome(db: &Connection, id: Uuid) -> Result<Outcome> {
    let (status, code): (Status, Option<String>) = db.query_row(
        "SELECT status,error_code FROM launch_records WHERE request_id=?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let error_code =
        code.and_then(|code| serde_json::from_value(serde_json::Value::String(code)).ok());
    Ok(Outcome {
        request_id: id,
        status,
        error_code,
    })
}
