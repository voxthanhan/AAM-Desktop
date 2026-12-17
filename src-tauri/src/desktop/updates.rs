use super::{background, Store};
use crate::domain::{Error, Result};
use serde::Serialize;
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{async_runtime::Mutex, ipc::Channel, AppHandle, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub(super) struct PendingUpdate(Mutex<Option<Update>>);

#[derive(Serialize)]
pub(super) struct UpdateOffer {
    version: String,
    notes: Option<String>,
}

#[derive(Clone, Copy, Serialize)]
#[serde(tag = "stage", rename_all = "snake_case")]
pub(super) enum UpdateProgress {
    Downloading { received: u64, total: Option<u64> },
    BackingUp,
    Installing,
}

fn trusted_download(url: &Url, version: &str) -> bool {
    url.as_str()
        == format!(
            "https://github.com/voxthanhan/AAM-Desktop/releases/download/v{version}/aam-desktop_{version}_x64-setup.exe"
        )
}

#[tauri::command]
pub(super) async fn check_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<Option<UpdateOffer>> {
    let mut pending = pending.0.try_lock().map_err(|_| Error::UpdateBusy)?;
    *pending = None;
    let mut candidate = app
        .updater_builder()
        .configure_client(|client| client.https_only(true))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| Error::UpdateCheckFailed)?
        .check()
        .await
        .map_err(|_| Error::UpdateCheckFailed)?;
    let Some(update) = candidate.as_mut() else {
        return Ok(None);
    };
    if !trusted_download(&update.download_url, &update.version) {
        return Err(Error::UpdateCheckFailed);
    }

    // The manifest is small. The installer needs a longer timeout on slow connections.
    update.timeout = Some(Duration::from_secs(300));
    let offer = UpdateOffer {
        version: update.version.clone(),
        notes: update
            .body
            .as_ref()
            .map(|text| text.chars().take(4000).collect()),
    };
    *pending = candidate;
    Ok(Some(offer))
}

#[tauri::command(rename_all = "snake_case")]
pub(super) async fn install_update(
    app: AppHandle,
    store: Store<'_>,
    pending: State<'_, PendingUpdate>,
    version: String,
    on_progress: Channel<UpdateProgress>,
) -> Result<()> {
    let pending = pending.0.try_lock().map_err(|_| Error::UpdateBusy)?;
    let update = pending
        .as_ref()
        .filter(|candidate| candidate.version == version)
        .ok_or(Error::UpdateStale)?;

    let mut received = 0_u64;
    let mut last_report = None::<Instant>;
    let bytes = update
        .download(
            |size, total| {
                received += size as u64;
                if last_report.is_none_or(|last| last.elapsed() >= Duration::from_millis(120)) {
                    let _ = on_progress.send(UpdateProgress::Downloading { received, total });
                    last_report = Some(Instant::now());
                }
            },
            || {},
        )
        .await
        .map_err(|_| Error::UpdateDownloadFailed)?;

    // Download verifies the signed bytes before the SQLite backup and installation.
    let _ = on_progress.send(UpdateProgress::BackingUp);
    let store = Arc::clone(&store);
    background(move || {
        store
            .backup_metadata()
            .map_err(|_| Error::UpdateBackupFailed)
    })
    .await?;
    let _ = on_progress.send(UpdateProgress::Installing);
    let update = update.clone();
    background(move || {
        update
            .install(bytes)
            .map_err(|_| Error::UpdateInstallFailed)
    })
    .await?;
    // The Windows updater exits AAM and asks the installer to relaunch it.
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn download_matches_the_published_windows_asset() {
        let expected = "https://github.com/voxthanhan/AAM-Desktop/releases/download/v1.1.1/aam-desktop_1.1.1_x64-setup.exe";
        let url = Url::parse(expected).unwrap();
        assert!(trusted_download(&url, "1.1.1"));
        assert!(!trusted_download(&url, "1.1.2"));
        for untrusted in [
            expected.replace("https:", "http:"),
            expected.replace("github.com", "github.com.example.org"),
            expected.replace("voxthanhan", "another-owner"),
            format!("{expected}?token=example"),
        ] {
            assert!(!trusted_download(&Url::parse(&untrusted).unwrap(), "1.1.1"));
        }
    }
}
