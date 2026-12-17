CREATE TABLE settings (key TEXT PRIMARY KEY, json_value TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE accounts (
  id BLOB PRIMARY KEY NOT NULL, alias TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL, email TEXT NOT NULL, group_name TEXT NOT NULL, color TEXT NOT NULL,
  pinned INTEGER NOT NULL, archived_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE browser_profiles (
  id BLOB PRIMARY KEY NOT NULL, account_id BLOB NOT NULL REFERENCES accounts(id),
  engine TEXT NOT NULL CHECK(engine IN ('chrome', 'edge')),
  lifecycle TEXT NOT NULL CHECK(lifecycle IN ('active', 'quarantined', 'purged')),
  legacy_alias TEXT UNIQUE, created_at TEXT NOT NULL, retired_at TEXT
) STRICT;
CREATE UNIQUE INDEX only_active_profile ON browser_profiles(account_id) WHERE lifecycle = 'active';
CREATE TABLE service_identities (
  id BLOB PRIMARY KEY NOT NULL, account_id BLOB NOT NULL REFERENCES accounts(id),
  service_id TEXT NOT NULL CHECK(service_id IN ('gmail','chatgpt','claude','antigravity','gemini','ai_studio')),
  expected_email TEXT, workspace_label TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,
  preferred_mode TEXT NOT NULL DEFAULT 'web' CHECK(preferred_mode IN ('web','window','native')),
  UNIQUE(account_id, service_id), UNIQUE(id, service_id)
) STRICT;
CREATE TABLE native_environments (
  id BLOB PRIMARY KEY NOT NULL, label TEXT NOT NULL, windows_sid TEXT NOT NULL UNIQUE
) STRICT;
CREATE TABLE app_installations (
  id BLOB PRIMARY KEY NOT NULL, service_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('packaged','win32')), locator TEXT NOT NULL, name TEXT NOT NULL,
  version TEXT NOT NULL, publisher TEXT NOT NULL, approved_at TEXT NOT NULL,
  UNIQUE(service_id, kind, locator), UNIQUE(id, service_id)
) STRICT;
CREATE TABLE browser_installations (
  engine TEXT PRIMARY KEY NOT NULL, executable TEXT NOT NULL
) STRICT;
CREATE TABLE native_bindings (
  id BLOB PRIMARY KEY NOT NULL, identity_id BLOB NOT NULL, service_id TEXT NOT NULL,
  environment_id BLOB NOT NULL REFERENCES native_environments(id), installation_id BLOB NOT NULL,
  created_at TEXT NOT NULL, UNIQUE(identity_id, environment_id), UNIQUE(service_id, environment_id),
  FOREIGN KEY(identity_id, service_id) REFERENCES service_identities(id, service_id),
  FOREIGN KEY(installation_id, service_id) REFERENCES app_installations(id, service_id)
) STRICT;
CREATE TABLE identity_confirmations (
  identity_id BLOB NOT NULL REFERENCES service_identities(id),
  mode_scope TEXT NOT NULL CHECK(mode_scope IN ('web_profile','native_binding')),
  context_id BLOB NOT NULL, confirmed_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual',
  PRIMARY KEY(identity_id, mode_scope, context_id)
) STRICT;
CREATE TABLE workspaces (
  id BLOB PRIMARY KEY NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL,
  pinned INTEGER NOT NULL, created_at TEXT NOT NULL
) STRICT;
CREATE TABLE workspace_items (
  workspace_id BLOB NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  identity_id BLOB NOT NULL REFERENCES service_identities(id),
  mode TEXT NOT NULL CHECK(mode IN ('web','window','native')), environment_id BLOB,
  position INTEGER NOT NULL, PRIMARY KEY(workspace_id, position),
  CHECK((mode='native') = (environment_id IS NOT NULL))
) STRICT;
CREATE TABLE subscriptions (
  identity_id BLOB PRIMARY KEY NOT NULL REFERENCES service_identities(id),
  plan_label TEXT NOT NULL, amount_minor INTEGER, currency TEXT, renewal_date TEXT,
  note TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual', updated_at TEXT NOT NULL,
  CHECK((amount_minor IS NULL) = (currency IS NULL))
) STRICT;
CREATE TABLE workspace_runs (
  id BLOB PRIMARY KEY NOT NULL, workspace_id BLOB NOT NULL, started_at TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE launch_records (
  request_id BLOB PRIMARY KEY NOT NULL, identity_id BLOB NOT NULL REFERENCES service_identities(id),
  mode TEXT NOT NULL CHECK(mode IN ('web','window','native')), environment_id BLOB,
  status TEXT NOT NULL CHECK(status IN ('requested','dispatched','failed','cancelled','interrupted')),
  error_code TEXT, started_at TEXT NOT NULL, ended_at TEXT,
  workspace_run_id BLOB REFERENCES workspace_runs(id), position INTEGER,
  UNIQUE(workspace_run_id, position)
) STRICT;
CREATE INDEX activity_time ON launch_records(started_at DESC);
CREATE TABLE legacy_migrations (
  alias TEXT PRIMARY KEY NOT NULL, account_id BLOB NOT NULL REFERENCES accounts(id),
  imported_at TEXT NOT NULL
) STRICT;
