//! Persistent standalone script folders under `user-data/scripts/<id>/`.
//!
//! Each script owns one directory with a `script.json` manifest, an optional
//! `i18n.json` translation catalog, and an optional `index.js` whole-script
//! source file. Scripts are independent of Extension packages: listing, saving,
//! and deleting a script touches only its own folder.
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

type Result<T> = std::result::Result<T, String>;

/// Largest accepted script manifest, in bytes.
const MAX_MANIFEST_BYTES: u64 = 4 * 1024 * 1024;
/// Largest accepted script translation catalog, in bytes.
const MAX_TRANSLATIONS_BYTES: u64 = 2 * 1024 * 1024;
/// Largest accepted whole-script source, in bytes.
const MAX_SOURCE_BYTES: u64 = 8 * 1024 * 1024;
/// Maximum discovered script folders.
const MAX_SCRIPTS: usize = 256;

/// One script folder returned to the frontend.
#[derive(Clone, Serialize)]
pub struct ScriptFolderRecord {
    /// Directory name and stable script id.
    pub id: String,
    /// Parsed `script.json` manifest.
    pub manifest: Value,
    /// Parsed `i18n.json` catalog, when present.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub translations: Option<Value>,
    /// Whole-script `index.js` source, when present.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

/// Script ids start with a lowercase letter and use only safe path characters.
fn valid_id(id: &str) -> bool {
    let mut chars = id.chars();
    matches!(chars.next(), Some('a'..='z'))
        && id.len() <= 64
        && chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ".-_".contains(ch))
}

/// Managed root of user-created script folders.
fn installed_script_root(app: &AppHandle) -> Result<PathBuf> {
    Ok(crate::storage::data_dir(app)?.join("scripts"))
}

/// Read one regular script file, enforcing the size bound.
fn read_regular(path: &Path, max_bytes: u64, label: &str) -> Result<Option<String>> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(format!("Script {label} is not a regular file"));
    }
    if metadata.len() > max_bytes {
        return Err(format!("Script {label} is too large"));
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|error| error.to_string())
}

/// List every valid script folder in deterministic id order.
#[tauri::command]
pub async fn list_scripts(app: AppHandle) -> Result<Vec<ScriptFolderRecord>> {
    let root = installed_script_root(&app)?;
    let entries = match fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut records = Vec::new();
    for entry in entries.flatten() {
        if records.len() >= MAX_SCRIPTS {
            break;
        }
        let folder = entry.path();
        let Some(folder_name) = folder.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if !valid_id(folder_name) {
            continue;
        }
        let Ok(metadata) = fs::symlink_metadata(&folder) else {
            continue;
        };
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            continue;
        }
        let Some(manifest_text) =
            read_regular(&folder.join("script.json"), MAX_MANIFEST_BYTES, "manifest")?
        else {
            continue;
        };
        let Ok(manifest) = serde_json::from_str::<Value>(&manifest_text) else {
            continue;
        };
        let Some(manifest_id) = manifest.get("id").and_then(Value::as_str) else {
            continue;
        };
        if manifest_id != folder_name {
            continue;
        }
        let source = read_regular(&folder.join("index.js"), MAX_SOURCE_BYTES, "source")?;
        let translations = read_regular(
            &folder.join("i18n.json"),
            MAX_TRANSLATIONS_BYTES,
            "translations",
        )?
        .and_then(|text| serde_json::from_str::<Value>(&text).ok());
        records.push(ScriptFolderRecord {
            id: folder_name.to_owned(),
            manifest,
            translations,
            source,
        });
    }
    records.sort_by(|left, right| left.id.cmp(&right.id));
    Ok(records)
}

/// Create or replace one script folder atomically.
#[tauri::command]
pub fn save_script(
    app: AppHandle,
    id: String,
    manifest: String,
    translations: Option<String>,
    source: Option<String>,
) -> Result<String> {
    if !valid_id(&id) {
        return Err(format!("Script id is invalid: {id}"));
    }
    if manifest.len() as u64 > MAX_MANIFEST_BYTES {
        return Err("Script manifest is too large".to_owned());
    }
    let parsed: Value = serde_json::from_str(&manifest).map_err(|error| error.to_string())?;
    if parsed.get("id").and_then(Value::as_str) != Some(id.as_str()) {
        return Err("Script manifest id must match its folder".to_owned());
    }
    if source
        .as_ref()
        .is_some_and(|text| text.len() as u64 > MAX_SOURCE_BYTES)
    {
        return Err("Script source is too large".to_owned());
    }
    if let Some(text) = &translations {
        if text.len() as u64 > MAX_TRANSLATIONS_BYTES {
            return Err("Script translations are too large".to_owned());
        }
        serde_json::from_str::<Value>(text).map_err(|error| error.to_string())?;
    }
    let root = installed_script_root(&app)?;
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    let staging = root.join(format!(".install-{id}-{}", uuid::Uuid::new_v4()));
    let write: std::io::Result<()> = (|| {
        fs::create_dir_all(&staging)?;
        fs::write(staging.join("script.json"), manifest.as_bytes())?;
        if let Some(text) = &translations {
            fs::write(staging.join("i18n.json"), text.as_bytes())?;
        }
        if let Some(text) = &source {
            fs::write(staging.join("index.js"), text.as_bytes())?;
        }
        Ok(())
    })();
    if let Err(error) = write {
        let _ = fs::remove_dir_all(&staging);
        return Err(format!("Unable to stage script folder: {error}"));
    }
    let target = root.join(&id);
    let metadata = fs::symlink_metadata(&target);
    if let Ok(metadata) = &metadata {
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            let _ = fs::remove_dir_all(&staging);
            return Err(format!("Script target is not a regular folder: {id}"));
        }
    }
    let backup = metadata
        .is_ok()
        .then(|| root.join(format!(".backup-{id}-{}", uuid::Uuid::new_v4())));
    if let Some(backup) = &backup {
        if let Err(error) = fs::rename(&target, backup) {
            let _ = fs::remove_dir_all(&staging);
            return Err(format!("Unable to replace the existing script: {error}"));
        }
    }
    if let Err(error) = fs::rename(&staging, &target) {
        let _ = fs::remove_dir_all(&staging);
        if let Some(backup) = &backup {
            let _ = fs::rename(backup, &target);
        }
        return Err(format!(
            "Unable to move the script folder into place: {error}"
        ));
    }
    if let Some(backup) = backup {
        let _ = fs::remove_dir_all(backup);
    }
    Ok(target.to_string_lossy().into_owned())
}

/// Delete one user-created script folder.
#[tauri::command]
pub fn remove_script(app: AppHandle, id: String) -> Result<()> {
    if !valid_id(&id) {
        return Err(format!("Script id is invalid: {id}"));
    }
    let target = installed_script_root(&app)?.join(&id);
    let metadata = match fs::symlink_metadata(&target) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
    };
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(format!("Script target is not a regular folder: {id}"));
    }
    fs::remove_dir_all(target).map_err(|error| error.to_string())
}
