use crate::domain::*;
use std::path::{Path, PathBuf};

#[cfg(windows)]
use std::{
    collections::HashSet,
    ffi::OsString,
    io::Read,
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

#[cfg(windows)]
use serde::Deserialize;
#[cfg(windows)]
use uuid::Uuid;

#[cfg(windows)]
fn system(name: &str) -> PathBuf {
    std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
        .join("System32")
        .join(name)
}

#[cfg(windows)]
fn hidden(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = Command::new(program);
    command
        .creation_flags(0x0800_0000)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    command
}

#[cfg(windows)]
fn capture(mut command: Command, timeout: Duration) -> Result<Vec<u8>> {
    let mut child = command
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| Error::DiscoveryFailed)?;
    let stdout = child.stdout.take().ok_or(Error::DiscoveryFailed)?;
    let reader = thread::spawn(move || {
        let mut buffer = Vec::new();
        stdout
            .take(2_000_001)
            .read_to_end(&mut buffer)
            .map(|_| buffer)
    });
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => {
                let bytes = reader
                    .join()
                    .map_err(|_| Error::DiscoveryFailed)?
                    .map_err(|_| Error::DiscoveryFailed)?;
                return if bytes.len() <= 2_000_000 {
                    Ok(bytes)
                } else {
                    Err(Error::DiscoveryFailed)
                };
            }
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(25)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(Error::DiscoveryFailed);
            }
        }
    }
}

pub fn sid() -> Option<String> {
    #[cfg(windows)]
    {
        let mut command = hidden(system("whoami.exe"));
        command.args(["/user", "/fo", "csv", "/nh"]);
        let output = capture(command, Duration::from_secs(2)).ok()?;
        String::from_utf8_lossy(&output)
            .split('"')
            .find(|part| {
                part.starts_with("S-1-")
                    && part[2..].bytes().all(|c| c.is_ascii_digit() || c == b'-')
            })
            .map(str::to_owned)
    }
    #[cfg(not(windows))]
    None
}

#[cfg(windows)]
fn binary(engine: Engine) -> &'static str {
    match engine {
        Engine::Chrome => "chrome.exe",
        Engine::Edge => "msedge.exe",
    }
}

#[cfg(windows)]
fn checked_exe(path: &Path, basename: &str) -> Option<PathBuf> {
    let path = path.canonicalize().ok()?;
    if !path.is_file() || !path.file_name()?.to_str()?.eq_ignore_ascii_case(basename) {
        return None;
    }
    Some(path)
}

pub fn browser(engine: Engine, approved: Option<&Path>) -> Result<PathBuf> {
    #[cfg(windows)]
    {
        use winreg::{enums::*, RegKey};
        if let Some(approved) = approved {
            return verify_browser(engine, approved);
        }
        let suffix = match engine {
            Engine::Chrome => r"Google\Chrome\Application\chrome.exe",
            Engine::Edge => r"Microsoft\Edge\Application\msedge.exe",
        };
        for root in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            if let Some(exe) = std::env::var_os(root)
                .and_then(|base| checked_exe(&PathBuf::from(base).join(suffix), binary(engine)))
            {
                if root != "LOCALAPPDATA" || verify_browser(engine, &exe).is_ok() {
                    return Ok(exe);
                }
            }
        }
        let key = format!(
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{}",
            binary(engine)
        );
        for hive in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
            for view in [KEY_WOW64_64KEY, KEY_WOW64_32KEY] {
                let candidate = RegKey::predef(hive)
                    .open_subkey_with_flags(&key, KEY_READ | view)
                    .and_then(|key| key.get_value::<String, _>(""));
                if let Ok(candidate) = candidate {
                    let path = Path::new(candidate.trim_matches('"'));
                    if let Some(exe) = checked_exe(path, binary(engine)) {
                        if verify_browser(engine, &exe).is_ok() {
                            return Ok(exe);
                        }
                    }
                }
            }
        }
    }
    let _ = (engine, approved);
    Err(Error::BrowserNotFound)
}

#[cfg(windows)]
fn powershell() -> Command {
    let mut command = hidden(system(r"WindowsPowerShell\v1.0\powershell.exe"));
    command.args(["-NoLogo", "-NoProfile", "-NonInteractive"]);
    command
}

#[cfg(windows)]
#[derive(Deserialize)]
struct Signature {
    version: String,
    publisher: String,
    product: String,
}

#[cfg(windows)]
fn signature(path: &Path) -> Result<Signature> {
    let mut command = powershell();
    command
        .env("AAM_VERIFY_FILE", path)
        .arg("-Command")
        .arg(include_str!("discover.ps1"));
    serde_json::from_slice(&capture(command, Duration::from_secs(6))?)
        .map_err(|_| Error::DiscoveryFailed)
}

pub fn verify_browser(engine: Engine, path: &Path) -> Result<PathBuf> {
    #[cfg(windows)]
    {
        let executable = checked_exe(path, binary(engine)).ok_or(Error::BrowserNotFound)?;
        let ordinary = executable
            .to_str()
            .and_then(|path| path.strip_prefix(r"\\?\"))
            .filter(|path| path.as_bytes().get(1) == Some(&b':'));
        let identity = signature(ordinary.map(Path::new).unwrap_or(&executable))
            .map_err(|_| Error::BrowserNotFound)?;
        let (product, vendor) = match engine {
            Engine::Chrome => ("Google Chrome", "Google LLC"),
            Engine::Edge => ("Microsoft Edge", "Microsoft Corporation"),
        };
        if identity.product == product && publisher(&identity.publisher, vendor) {
            return Ok(executable);
        }
    }
    let _ = (engine, path);
    Err(Error::BrowserNotFound)
}

#[cfg(windows)]
fn publisher(subject: &str, vendor: &str) -> bool {
    let mut quoted = false;
    subject
        .split(|c| {
            if c == '"' {
                quoted = !quoted;
            }
            c == ',' && !quoted
        })
        .map(str::trim)
        .any(|part| {
            part.strip_prefix("CN=")
                .or_else(|| part.strip_prefix("O="))
                .is_some_and(|value| value.trim_matches('"').eq_ignore_ascii_case(vendor))
        })
}

#[cfg(windows)]
fn official(service: ServiceId, subject: &str) -> bool {
    let allowed: &[&str] = match service {
        ServiceId::Chatgpt => &[
            "OpenAI",
            "OpenAI, L.L.C.",
            "OpenAI OpCo, LLC",
            "OpenAI LLC",
            "OpenAI, LLC",
            "OpenAI OpCo LLC",
        ],
        ServiceId::Claude => &[
            "Anthropic",
            "Anthropic, PBC",
            "Anthropic PBC",
            "Anthropic, Inc.",
        ],
        ServiceId::Antigravity => &["Google LLC"],
        _ => &[],
    };
    allowed.iter().any(|name| publisher(subject, name))
}

#[cfg(windows)]
#[derive(Deserialize)]
struct Discovered {
    service_id: ServiceId,
    kind: InstallKind,
    locator: String,
    name: String,
    version: String,
    publisher: String,
    #[serde(default)]
    store_signed: bool,
}

#[cfg(windows)]
impl Discovered {
    fn is_official(&self) -> bool {
        let chatgpt_store = self.service_id == ServiceId::Chatgpt
            && self.kind == InstallKind::Packaged
            && self.store_signed
            && self
                .locator
                .eq_ignore_ascii_case("OpenAI.Codex_2p2nqsd0c76g0!App")
            && self
                .publisher
                .eq_ignore_ascii_case("CN=50BDFD77-8903-4850-9FFE-6E8522F64D5B");
        chatgpt_store || official(self.service_id, &self.publisher)
    }
}

pub fn discover_native() -> Result<(Vec<Candidate>, bool)> {
    #[cfg(windows)]
    {
        let mut command = powershell();
        command
            .env_remove("AAM_VERIFY_FILE")
            .arg("-Command")
            .arg(include_str!("discover.ps1"));
        #[derive(Deserialize)]
        struct Inventory {
            rows: Vec<Discovered>,
            partial: bool,
        }
        let inventory: Inventory =
            serde_json::from_slice(&capture(command, Duration::from_secs(20))?)
                .map_err(|_| Error::DiscoveryFailed)?;
        let mut seen = HashSet::new();
        let rows = inventory
            .rows
            .into_iter()
            .filter(|row| {
                row.service_id.service().native
                    && row.is_official()
                    && seen.insert((row.service_id, row.kind, row.locator.to_ascii_lowercase()))
            })
            .map(|row| Candidate {
                id: Uuid::new_v4(),
                service_id: row.service_id,
                kind: row.kind,
                locator: row.locator,
                name: row.name,
                version: row.version,
                publisher: row.publisher,
                approved: false,
            })
            .collect();
        Ok((rows, inventory.partial))
    }
    #[cfg(not(windows))]
    Ok((vec![], false))
}

pub fn launch_browser(exe: &Path, profile: &Path, url: &'static str, mode: Mode) -> Result<()> {
    #[cfg(windows)]
    {
        let mut user_dir = OsString::from("--user-data-dir=");
        user_dir.push(profile);
        let mut command = Command::new(exe);
        command.arg(user_dir);
        match mode {
            Mode::Web => {
                command.arg("--new-window").arg(url);
            }
            Mode::Window => {
                command.arg(format!("--app={url}"));
            }
            Mode::Native => return Err(Error::UnsupportedMode),
        }
        command
            .spawn()
            .map(|_| ())
            .map_err(|_| Error::ActivationFailed)
    }
    #[cfg(not(windows))]
    {
        let _ = (exe, profile, url, mode);
        Err(Error::UnsupportedMode)
    }
}

pub fn launch_native(candidate: &Candidate) -> Result<()> {
    #[cfg(windows)]
    {
        match candidate.kind {
            InstallKind::Packaged => {
                // Confirm the package and version still match the approved Start entry.
                let (current, _) = discover_native().map_err(|_| Error::NativeNotInstalled)?;
                if !current.iter().any(|app| same_installation(app, candidate)) {
                    return Err(Error::NativeNotInstalled);
                }
                activate_packaged(&candidate.locator)
            }
            InstallKind::Win32 => {
                let path = Path::new(&candidate.locator);
                let current = signature(path).map_err(|_| Error::NativeNotInstalled)?;
                if current.publisher != candidate.publisher
                    || current.version != candidate.version
                    || !official(candidate.service_id, &current.publisher)
                {
                    return Err(Error::NativeNotInstalled);
                }
                Command::new(path)
                    .spawn()
                    .map(|_| ())
                    .map_err(|_| Error::ActivationFailed)
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = candidate;
        Err(Error::UnsupportedMode)
    }
}

pub fn same_installation(a: &Candidate, b: &Candidate) -> bool {
    a.service_id == b.service_id
        && a.kind == b.kind
        && a.locator.eq_ignore_ascii_case(&b.locator)
        && a.version == b.version
        && a.publisher == b.publisher
}

#[cfg(windows)]
fn activate_packaged(locator: &str) -> Result<()> {
    use windows::{
        core::{HSTRING, PCWSTR},
        Win32::{
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_LOCAL_SERVER,
                COINIT_APARTMENTTHREADED,
            },
            UI::Shell::{ApplicationActivationManager, IApplicationActivationManager, AO_NONE},
        },
    };
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|_| Error::ActivationFailed)?;
        let result = (|| -> windows::core::Result<()> {
            let manager: IApplicationActivationManager =
                CoCreateInstance(&ApplicationActivationManager, None, CLSCTX_LOCAL_SERVER)?;
            manager.ActivateApplication(&HSTRING::from(locator), PCWSTR::null(), AO_NONE)?;
            Ok(())
        })();
        CoUninitialize();
        result.map_err(|_| Error::ActivationFailed)
    }
}

pub fn require_browser_closed(engine: Engine) -> Result<()> {
    #[cfg(windows)]
    {
        use windows::Win32::{
            Foundation::{CloseHandle, ERROR_NO_MORE_FILES},
            System::Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
        };
        unsafe {
            let snapshot =
                CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).map_err(|_| Error::ProfileInUse)?;
            let mut record = PROCESSENTRY32W {
                dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            let result = (|| {
                Process32FirstW(snapshot, &mut record).map_err(|_| Error::ProfileInUse)?;
                loop {
                    let end = record
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(record.szExeFile.len());
                    if String::from_utf16_lossy(&record.szExeFile[..end])
                        .eq_ignore_ascii_case(binary(engine))
                    {
                        return Err(Error::ProfileInUse);
                    }
                    if let Err(error) = Process32NextW(snapshot, &mut record) {
                        return if error.code()
                            == windows::core::HRESULT::from_win32(ERROR_NO_MORE_FILES.0)
                        {
                            Ok(())
                        } else {
                            Err(Error::ProfileInUse)
                        };
                    }
                }
            })();
            let _ = CloseHandle(snapshot);
            result
        }
    }
    #[cfg(not(windows))]
    {
        let _ = engine;
        Err(Error::ProfileInUse)
    }
}
