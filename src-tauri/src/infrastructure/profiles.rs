use crate::domain::{Error, Result};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub fn checked_directory(path: &Path, create: bool) -> Result<PathBuf> {
    if !path.is_absolute() {
        return Err(Error::ProfilePathInvalid);
    }
    for parent in path
        .ancestors()
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .filter(|p| p.parent().is_some())
    {
        match fs::symlink_metadata(parent) {
            Ok(meta) if meta.is_dir() && !is_link(&meta) => {}
            Err(error) if create && error.kind() == io::ErrorKind::NotFound => {
                if let Err(error) = fs::create_dir(parent) {
                    if error.kind() != io::ErrorKind::AlreadyExists {
                        return Err(Error::StorageUnavailable);
                    }
                }
                let meta = fs::symlink_metadata(parent).map_err(|_| Error::ProfilePathInvalid)?;
                if !meta.is_dir() || is_link(&meta) {
                    return Err(Error::ProfilePathInvalid);
                }
            }
            Err(error) if !create && error.kind() == io::ErrorKind::NotFound => {
                return Ok(path.to_owned())
            }
            _ => return Err(Error::ProfilePathInvalid),
        }
    }
    // Keep the ordinary path for Chromium and verify containment using canonical paths separately.
    Ok(path.to_owned())
}

pub fn profile_path(
    root: &Path,
    legacy_root: &Path,
    id: Uuid,
    legacy: Option<&str>,
    create: bool,
) -> Result<PathBuf> {
    if id.is_nil() {
        return Err(Error::ProfilePathInvalid);
    }
    let (parent, name) = if let Some(alias) = legacy {
        if !safe_legacy_alias(alias) || create {
            return Err(Error::ProfilePathInvalid);
        }
        (legacy_root.to_owned(), alias.to_owned())
    } else {
        (root.join("profiles"), id.to_string())
    };
    checked_directory(&parent, create)?;
    let path = checked_directory(&parent.join(name), create)?;
    if path.exists() {
        let canonical = path.canonicalize().map_err(|_| Error::ProfilePathInvalid)?;
        let expected = parent
            .canonicalize()
            .map_err(|_| Error::ProfilePathInvalid)?;
        if canonical.parent() != Some(expected.as_path()) {
            return Err(Error::ProfilePathInvalid);
        }
    }
    Ok(path)
}

pub fn safe_legacy_alias(alias: &str) -> bool {
    let upper = alias.to_ascii_uppercase();
    !alias.is_empty()
        && alias.len() <= 48
        && alias
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        && !matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        && !(upper.len() == 4
            && (upper.starts_with("COM") || upper.starts_with("LPT"))
            && upper.as_bytes()[3].is_ascii_digit())
}

pub fn reject_link_file(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && !is_link(&meta) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        _ => Err(Error::ProfilePathInvalid),
    }
}

fn is_link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}

pub fn purge(root: &Path, legacy_root: &Path, id: Uuid) -> Result<()> {
    let path = profile_path(root, legacy_root, id, None, false)?;
    match fs::remove_dir_all(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(Error::StorageUnavailable),
    }
}
