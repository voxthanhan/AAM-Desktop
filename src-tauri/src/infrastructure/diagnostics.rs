use crate::domain::{now, Error, Result};
use crate::infrastructure::profiles::{checked_directory, reject_link_file};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

const MAX_FILE_BYTES: u64 = 256 * 1024;
const MAX_FILES: usize = 7;

pub fn record(root: &Path, operation: &'static str, error: Error) -> Result<()> {
    let directory = checked_directory(&root.join("logs"), true)?;
    let day = chrono::Utc::now().format("%Y-%m-%d");
    let path = directory.join(format!("aam-{day}.log"));
    reject_link_file(&path)?;
    if fs::metadata(&path).is_ok_and(|metadata| metadata.len() >= MAX_FILE_BYTES) {
        let rotated = directory.join(format!("aam-{day}.1.log"));
        reject_link_file(&rotated)?;
        fs::rename(&path, &rotated).map_err(|_| Error::StorageUnavailable)?;
    }
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|_| Error::StorageUnavailable)?;
    let entry = serde_json::json!({ "time": now(), "operation": operation, "error": error });
    writeln!(file, "{entry}").map_err(|_| Error::StorageUnavailable)?;
    remove_logs(&directory, MAX_FILES)
}

pub fn clear(root: &Path) -> Result<()> {
    let directory = checked_directory(&root.join("logs"), false)?;
    if !directory.exists() {
        return Ok(());
    }
    remove_logs(&directory, 0)
}

fn remove_logs(directory: &Path, keep: usize) -> Result<()> {
    let mut paths = fs::read_dir(directory)
        .map_err(|_| Error::StorageUnavailable)?
        .filter_map(std::result::Result::ok)
        .filter(|entry| {
            entry.file_type().is_ok_and(|kind| kind.is_file())
                && entry.file_name().to_str().is_some_and(generated_name)
        })
        .map(|entry| entry.path())
        .collect::<Vec<PathBuf>>();
    paths.sort_by_key(|path| std::cmp::Reverse(path.file_name().map(|name| name.to_owned())));
    for path in paths.into_iter().skip(keep) {
        reject_link_file(&path)?;
        fs::remove_file(path).map_err(|_| Error::StorageUnavailable)?;
    }
    Ok(())
}

fn generated_name(name: &str) -> bool {
    let Some(stem) = name
        .strip_prefix("aam-")
        .and_then(|name| name.strip_suffix(".log"))
    else {
        return false;
    };
    chrono::NaiveDate::parse_from_str(stem.strip_suffix(".1").unwrap_or(stem), "%Y-%m-%d").is_ok()
}
