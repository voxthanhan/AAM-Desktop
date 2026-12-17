use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, thiserror::Error)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Error {
    #[error("Invalid input")]
    InvalidInput,
    #[error("The alias already exists")]
    DuplicateAlias,
    #[error("The account email already exists")]
    DuplicateEmail,
    #[error("The record does not exist")]
    NotFound,
    #[error("The account or service is disabled")]
    Inactive,
    #[error("Browser not found")]
    BrowserNotFound,
    #[error("The profile belongs to a different browser engine")]
    ProfileEngineMismatch,
    #[error("The profile path is unsafe")]
    ProfilePathInvalid,
    #[error("The profile may still be in use")]
    ProfileInUse,
    #[error("Native app is missing or needs approval")]
    NativeNotInstalled,
    #[error("This service is already bound in the environment")]
    NativeBindingConflict,
    #[error("The native app requires a first-launch acknowledgment")]
    ConfirmationRequired,
    #[error("Switch to the Windows user that owns the binding")]
    WrongWindowsUser,
    #[error("This launch mode is unsupported")]
    UnsupportedMode,
    #[error("Could not dispatch the launch")]
    ActivationFailed,
    #[error("The request ID already belongs to a different operation")]
    RequestConflict,
    #[error("Workspace requires attention before launch")]
    WorkspaceBlocked,
    #[error("Workspace is already running")]
    WorkspaceBusy,
    #[error("Invalid or conflicting metadata")]
    ImportInvalid,
    #[error("Could not access local storage")]
    StorageUnavailable,
    #[error("Database is busy")]
    DbBusy,
    #[error("Database schema is newer than this application")]
    SchemaUnsupported,
    #[error("Discovery was unavailable")]
    DiscoveryFailed,
    #[error("Shortcut is unavailable")]
    ShortcutUnavailable,
    #[error("Request was interrupted")]
    Interrupted,
    #[error("An update operation is already running")]
    UpdateBusy,
    #[error("Could not check GitHub Releases for updates")]
    UpdateCheckFailed,
    #[error("The update selection is no longer current")]
    UpdateStale,
    #[error("Could not download or verify the signed update")]
    UpdateDownloadFailed,
    #[error("Could not save a local backup before updating")]
    UpdateBackupFailed,
    #[error("Could not start the update installer")]
    UpdateInstallFailed,
}

impl From<rusqlite::Error> for Error {
    fn from(error: rusqlite::Error) -> Self {
        use rusqlite::{Error::*, ErrorCode::*};
        match error {
            QueryReturnedNoRows => Self::NotFound,
            SqliteFailure(inner, _) if matches!(inner.code, DatabaseBusy | DatabaseLocked) => {
                Self::DbBusy
            }
            _ => Self::StorageUnavailable,
        }
    }
}

macro_rules! values {
    ($name:ident { $($variant:ident = $value:literal),+ $(,)? }) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
        pub enum $name { $(#[serde(rename = $value)] $variant),+ }
        impl $name {
            pub const fn key(self) -> &'static str {
                match self { $(Self::$variant => $value),+ }
            }
        }
        impl rusqlite::types::ToSql for $name {
            fn to_sql(&self) -> rusqlite::Result<rusqlite::types::ToSqlOutput<'_>> {
                Ok(self.key().into())
            }
        }
        impl rusqlite::types::FromSql for $name {
            fn column_result(value: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
                match value.as_str()? {
                    $($value => Ok(Self::$variant)),+,
                    _ => Err(rusqlite::types::FromSqlError::InvalidType),
                }
            }
        }
    };
}

values!(Engine { Chrome = "chrome", Edge = "edge" });
values!(ServiceId {
    Gmail = "gmail", Chatgpt = "chatgpt", Claude = "claude",
    Antigravity = "antigravity", Gemini = "gemini", AiStudio = "ai_studio"
});
values!(Mode { Web = "web", Window = "window", Native = "native" });
values!(Status { Requested = "requested", Dispatched = "dispatched", Failed = "failed", Cancelled = "cancelled", Interrupted = "interrupted" });
values!(InstallKind { Packaged = "packaged", Win32 = "win32" });

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Service {
    pub id: ServiceId,
    pub name: &'static str,
    pub url: &'static str,
    pub native: bool,
    pub manage_url: &'static str,
}

pub const SERVICES: [Service; 6] = [
    Service {
        id: ServiceId::Gmail,
        name: "Gmail",
        url: "https://mail.google.com/",
        native: false,
        manage_url: "https://myaccount.google.com/",
    },
    Service {
        id: ServiceId::Chatgpt,
        name: "ChatGPT",
        url: "https://chatgpt.com/",
        native: true,
        manage_url: "https://chatgpt.com/",
    },
    Service {
        id: ServiceId::Claude,
        name: "Claude",
        url: "https://claude.ai/",
        native: true,
        manage_url: "https://claude.ai/settings/billing",
    },
    Service {
        id: ServiceId::Antigravity,
        name: "Antigravity",
        url: "https://antigravity.google.com/",
        native: true,
        manage_url: "https://antigravity.google/",
    },
    Service {
        id: ServiceId::Gemini,
        name: "Gemini",
        url: "https://gemini.google.com/",
        native: false,
        manage_url: "https://one.google.com/",
    },
    Service {
        id: ServiceId::AiStudio,
        name: "AI Studio",
        url: "https://aistudio.google.com/",
        native: false,
        manage_url: "https://aistudio.google.com/",
    },
];

impl ServiceId {
    pub fn service(self) -> &'static Service {
        SERVICES.iter().find(|service| service.id == self).unwrap()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AccountInput {
    pub alias: String,
    pub display_name: String,
    pub email: String,
    pub group_name: String,
    pub color: String,
    pub pinned: bool,
    #[serde(default)]
    pub allow_duplicate_email: bool,
}

impl AccountInput {
    pub fn validate(mut self) -> Result<Self> {
        self.alias = self.alias.trim().to_ascii_lowercase();
        if self.alias.is_empty()
            || self.alias.len() > 48
            || !self
                .alias
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
        {
            return Err(Error::InvalidInput);
        }
        self.display_name = clean(&self.display_name, 80, false)?;
        self.email = email(&self.email)?;
        self.group_name = clean(&self.group_name, 60, true)?;
        if self.color.len() != 7
            || !self.color.starts_with('#')
            || !self.color.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
        {
            return Err(Error::InvalidInput);
        }
        Ok(self)
    }
}

pub fn clean(value: &str, max: usize, optional: bool) -> Result<String> {
    let value = value.trim();
    if (!optional && value.is_empty())
        || value.chars().count() > max
        || value.chars().any(char::is_control)
    {
        return Err(Error::InvalidInput);
    }
    Ok(value.to_owned())
}

pub fn email(value: &str) -> Result<String> {
    let value = clean(value, 254, false)?;
    let (name, domain) = value.split_once('@').ok_or(Error::InvalidInput)?;
    if name.is_empty()
        || domain.is_empty()
        || domain.contains('@')
        || !domain.contains('.')
        || domain.split('.').any(str::is_empty)
        || value.chars().any(char::is_whitespace)
    {
        return Err(Error::InvalidInput);
    }
    Ok(value)
}

pub fn now() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

#[derive(Debug, Clone, Serialize)]
pub struct Account {
    pub id: Uuid,
    pub alias: String,
    pub display_name: String,
    pub email: String,
    pub group_name: String,
    pub color: String,
    pub pinned: bool,
    pub archived_at: Option<String>,
    pub profile: Profile,
    pub identities: Vec<Identity>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Profile {
    pub id: Uuid,
    pub account_id: Uuid,
    pub engine: Engine,
    pub lifecycle: String,
    pub retired_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Identity {
    pub id: Uuid,
    pub account_id: Uuid,
    pub service_id: ServiceId,
    pub expected_email: Option<String>,
    pub workspace_label: String,
    pub enabled: bool,
    pub preferred_mode: Mode,
    pub web_confirmed_at: Option<String>,
    pub native_confirmed_at: Option<String>,
    pub binding: Option<Binding>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IdentityInput {
    pub expected_email: Option<String>,
    pub workspace_label: String,
    pub enabled: bool,
    pub preferred_mode: Mode,
}

impl IdentityInput {
    pub fn validate(mut self, service: ServiceId) -> Result<Self> {
        if self.preferred_mode == Mode::Native && !service.service().native {
            return Err(Error::UnsupportedMode);
        }
        self.expected_email = self
            .expected_email
            .filter(|value| !value.trim().is_empty())
            .map(|value| email(&value))
            .transpose()?;
        self.workspace_label = clean(&self.workspace_label, 80, true)?;
        Ok(self)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Environment {
    pub id: Uuid,
    pub label: String,
    pub current: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Binding {
    pub id: Uuid,
    pub environment_id: Uuid,
    pub installation_id: Uuid,
}

#[derive(Debug, Clone, Serialize)]
pub struct Candidate {
    pub id: Uuid,
    pub service_id: ServiceId,
    pub name: String,
    pub kind: InstallKind,
    pub version: String,
    pub publisher: String,
    pub approved: bool,
    #[serde(skip)]
    pub locator: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct LaunchRequest {
    pub request_id: Uuid,
    pub identity_id: Uuid,
    pub mode: Mode,
    pub environment_id: Option<Uuid>,
}

impl LaunchRequest {
    pub fn validate(&self) -> Result<()> {
        if self.request_id.is_nil()
            || self.identity_id.is_nil()
            || self.environment_id.is_some_and(|id| id.is_nil())
            || (self.mode == Mode::Native) != self.environment_id.is_some()
        {
            return Err(Error::InvalidInput);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Outcome {
    pub request_id: Uuid,
    pub status: Status,
    pub error_code: Option<Error>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Preflight {
    pub error_code: Option<Error>,
    pub confirmation_needed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Activity {
    pub request_id: Uuid,
    pub account_name: String,
    pub identity_id: Uuid,
    pub service_id: ServiceId,
    pub mode: Mode,
    pub environment_id: Option<Uuid>,
    pub status: Status,
    pub error_code: Option<String>,
    pub started_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceInput {
    pub name: String,
    pub description: String,
    pub pinned: bool,
    pub items: Vec<WorkspaceItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceItem {
    pub identity_id: Uuid,
    pub mode: Mode,
    pub environment_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Workspace {
    pub id: Uuid,
    #[serde(flatten)]
    pub input: WorkspaceInput,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkspacePlan {
    pub position: usize,
    pub item: WorkspaceItem,
    pub check: Preflight,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkspaceResult {
    pub position: usize,
    pub outcome: Outcome,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SubscriptionInput {
    pub plan_label: String,
    pub amount_minor: Option<i64>,
    pub currency: Option<String>,
    pub renewal_date: Option<NaiveDate>,
    pub note: String,
}

impl SubscriptionInput {
    pub fn validate(mut self) -> Result<Self> {
        self.plan_label = clean(&self.plan_label, 80, false)?;
        self.note = clean(&self.note, 240, true)?;
        self.currency = self.currency.map(|c| c.trim().to_ascii_uppercase());
        if self
            .amount_minor
            .is_some_and(|amount| !(0..=1_000_000_000_000).contains(&amount))
            || self.amount_minor.is_some() != self.currency.is_some()
            || self
                .currency
                .as_ref()
                .is_some_and(|c| c.len() != 3 || !c.bytes().all(|b| b.is_ascii_uppercase()))
        {
            return Err(Error::InvalidInput);
        }
        Ok(self)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Subscription {
    pub identity_id: Uuid,
    #[serde(flatten)]
    pub input: SubscriptionInput,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Language {
    Vi,
    En,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Settings {
    pub default_engine: Engine,
    pub theme: Theme,
    pub language: Language,
    pub shortcut: String,
    pub close_to_tray: bool,
    pub privacy: bool,
    pub cards: bool,
    pub show_optional_services: bool,
    pub log_days: u16,
    pub retention_days: u16,
    pub backup_count: u8,
    pub concurrency: u8,
    pub onboarded: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            default_engine: Engine::Edge,
            theme: Theme::System,
            language: Language::Vi,
            shortcut: "Ctrl+Alt+Space".into(),
            close_to_tray: true,
            privacy: false,
            cards: false,
            show_optional_services: false,
            log_days: 30,
            retention_days: 30,
            backup_count: 5,
            concurrency: 2,
            onboarded: false,
        }
    }
}

impl Settings {
    pub fn validate(&self) -> Result<()> {
        if !(1..=365).contains(&self.log_days)
            || !(1..=365).contains(&self.retention_days)
            || !(1..=20).contains(&self.backup_count)
            || !(1..=3).contains(&self.concurrency)
            || self.shortcut.len() > 50
            || self.shortcut.chars().any(char::is_control)
        {
            return Err(Error::InvalidInput);
        }
        Ok(())
    }
}

pub fn valid_timestamp(value: &str) -> bool {
    DateTime::parse_from_rfc3339(value).is_ok()
}
