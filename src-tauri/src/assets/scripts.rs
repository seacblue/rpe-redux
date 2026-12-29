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

/// Script ids start with a lowercase letter, stay a single safe path segment,
/// and use only ASCII lowercase letters, digits, dots, hyphens, and underscores.
fn valid_id(id: &str) -> bool {
    let mut chars = id.chars();
    matches!(chars.next(), Some('a'..='z'))
        && id.len() <= 64
        && chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ".-_".contains(ch))
        && crate::storage::path_safety::single_segment(id).is_some()
}

/// Whether metadata belongs to a symlink or Windows reparse point.
fn is_symlink_or_reparse(metadata: &fs::Metadata) -> bool {
    if metadata.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Managed root of user-created script folders.
fn installed_script_root(app: &AppHandle) -> Result<PathBuf> {
    Ok(crate::storage::data_dir(app)?.join("scripts"))
}

/// Validate and canonicalize an existing script root directory, returning `None` when absent.
fn canonical_existing_root(root: &Path) -> Result<Option<PathBuf>> {
    let metadata = match fs::symlink_metadata(root) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if is_symlink_or_reparse(&metadata) || !metadata.is_dir() {
        return Err("Script root is not a regular directory".to_owned());
    }
    root.canonicalize()
        .map(Some)
        .map_err(|error| error.to_string())
}

/// Canonicalize one existing script folder and verify it stays strictly inside `canonical_root`.
fn ensure_child_within_root(
    canonical_root: &Path,
    candidate: &Path,
    expected_name: &str,
) -> Result<PathBuf> {
    let canonical = candidate
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if !canonical.starts_with(canonical_root) || canonical == canonical_root {
        return Err(format!(
            "Script folder escapes the scripts root: {expected_name}"
        ));
    }
    if canonical.file_name().and_then(|name| name.to_str()) != Some(expected_name) {
        return Err(format!(
            "Script folder name does not match its id: {expected_name}"
        ));
    }
    Ok(canonical)
}

/// Read one regular script file directly inside `canonical_folder`, enforcing containment and size bounds.
fn read_regular(
    canonical_folder: &Path,
    file_name: &str,
    max_bytes: u64,
    label: &str,
) -> Result<Option<String>> {
    let path = canonical_folder.join(file_name);
    let metadata = match fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if is_symlink_or_reparse(&metadata) || !metadata.is_file() {
        return Err(format!("Script {label} is not a regular file"));
    }
    let canonical_file = path.canonicalize().map_err(|error| error.to_string())?;
    if !canonical_file.starts_with(canonical_folder) || canonical_file == canonical_folder {
        return Err(format!("Script {label} escapes its script folder"));
    }
    if metadata.len() > max_bytes {
        return Err(format!("Script {label} is too large"));
    }
    fs::read_to_string(&canonical_file)
        .map(Some)
        .map_err(|error| error.to_string())
}

/// List every valid script folder under `root` in deterministic id order.
fn list_scripts_in(root: &Path) -> Result<Vec<ScriptFolderRecord>> {
    let Some(canonical_root) = canonical_existing_root(root)? else {
        return Ok(Vec::new());
    };
    let entries = match fs::read_dir(&canonical_root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut records = Vec::new();
    for entry in entries.flatten() {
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
        if is_symlink_or_reparse(&metadata) || !metadata.is_dir() {
            continue;
        }
        let Ok(canonical_folder) = ensure_child_within_root(&canonical_root, &folder, folder_name)
        else {
            continue;
        };
        let Ok(Some(manifest_text)) = read_regular(
            &canonical_folder,
            "script.json",
            MAX_MANIFEST_BYTES,
            "manifest",
        ) else {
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
        let Ok(source) = read_regular(&canonical_folder, "index.js", MAX_SOURCE_BYTES, "source")
        else {
            continue;
        };
        let Ok(translations_text) = read_regular(
            &canonical_folder,
            "i18n.json",
            MAX_TRANSLATIONS_BYTES,
            "translations",
        ) else {
            continue;
        };
        let translations =
            translations_text.and_then(|text| serde_json::from_str::<Value>(&text).ok());
        records.push(ScriptFolderRecord {
            id: folder_name.to_owned(),
            manifest,
            translations,
            source,
        });
    }
    records.sort_by(|left, right| left.id.cmp(&right.id));
    records.truncate(MAX_SCRIPTS);
    Ok(records)
}

/// Create or replace one script folder atomically under `root`.
fn save_script_in(
    root: &Path,
    id: &str,
    manifest: &str,
    translations: Option<&str>,
    source: Option<&str>,
) -> Result<PathBuf> {
    if !valid_id(id) {
        return Err(format!("Script id is invalid: {id}"));
    }
    if manifest.len() as u64 > MAX_MANIFEST_BYTES {
        return Err("Script manifest is too large".to_owned());
    }
    let parsed: Value = serde_json::from_str(manifest).map_err(|error| error.to_string())?;
    if parsed.get("id").and_then(Value::as_str) != Some(id) {
        return Err("Script manifest id must match its folder".to_owned());
    }
    if source.is_some_and(|text| text.len() as u64 > MAX_SOURCE_BYTES) {
        return Err("Script source is too large".to_owned());
    }
    if let Some(text) = translations {
        if text.len() as u64 > MAX_TRANSLATIONS_BYTES {
            return Err("Script translations are too large".to_owned());
        }
        serde_json::from_str::<Value>(text).map_err(|error| error.to_string())?;
    }
    let canonical_root = match canonical_existing_root(root)? {
        Some(path) => path,
        None => {
            fs::create_dir_all(root).map_err(|error| error.to_string())?;
            canonical_existing_root(root)?
                .ok_or_else(|| "Script root could not be resolved".to_owned())?
        }
    };
    let staging_name = format!(".install-{id}-{}", uuid::Uuid::new_v4());
    let staging = canonical_root.join(&staging_name);
    let canonical_staging = (|| -> Result<PathBuf> {
        fs::create_dir_all(&staging).map_err(|error| error.to_string())?;
        let canonical = ensure_child_within_root(&canonical_root, &staging, &staging_name)?;
        fs::write(canonical.join("script.json"), manifest.as_bytes())
            .map_err(|error| error.to_string())?;
        if let Some(text) = translations {
            fs::write(canonical.join("i18n.json"), text.as_bytes())
                .map_err(|error| error.to_string())?;
        }
        if let Some(text) = source {
            fs::write(canonical.join("index.js"), text.as_bytes())
                .map_err(|error| error.to_string())?;
        }
        Ok(canonical)
    })();
    let canonical_staging = match canonical_staging {
        Ok(path) => path,
        Err(error) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(format!("Unable to stage script folder: {error}"));
        }
    };
    let target = canonical_root.join(id);
    if target.parent() != Some(canonical_root.as_path()) {
        let _ = fs::remove_dir_all(&canonical_staging);
        return Err(format!("Script target escapes the scripts root: {id}"));
    }
    let existing_target = match fs::symlink_metadata(&target) {
        Ok(metadata) => {
            if is_symlink_or_reparse(&metadata) || !metadata.is_dir() {
                let _ = fs::remove_dir_all(&canonical_staging);
                return Err(format!("Script target is not a regular folder: {id}"));
            }
            match ensure_child_within_root(&canonical_root, &target, id) {
                Ok(canonical_target) => Some(canonical_target),
                Err(error) => {
                    let _ = fs::remove_dir_all(&canonical_staging);
                    return Err(error);
                }
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => {
            let _ = fs::remove_dir_all(&canonical_staging);
            return Err(error.to_string());
        }
    };
    let backup = existing_target
        .as_ref()
        .map(|_| canonical_root.join(format!(".backup-{id}-{}", uuid::Uuid::new_v4())));
    if let (Some(canonical_target), Some(backup)) = (&existing_target, &backup) {
        if let Err(error) = fs::rename(canonical_target, backup) {
            let _ = fs::remove_dir_all(&canonical_staging);
            return Err(format!("Unable to replace the existing script: {error}"));
        }
    }
    if let Err(error) = fs::rename(&canonical_staging, &target) {
        let _ = fs::remove_dir_all(&canonical_staging);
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
    Ok(root.join(id))
}

/// Delete one user-created script folder under `root`.
fn remove_script_in(root: &Path, id: &str) -> Result<()> {
    if !valid_id(id) {
        return Err(format!("Script id is invalid: {id}"));
    }
    let Some(canonical_root) = canonical_existing_root(root)? else {
        return Ok(());
    };
    let target = canonical_root.join(id);
    if target.parent() != Some(canonical_root.as_path()) {
        return Err(format!("Script target escapes the scripts root: {id}"));
    }
    let metadata = match fs::symlink_metadata(&target) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
    };
    if is_symlink_or_reparse(&metadata) || !metadata.is_dir() {
        return Err(format!("Script target is not a regular folder: {id}"));
    }
    let canonical_target = ensure_child_within_root(&canonical_root, &target, id)?;
    fs::remove_dir_all(&canonical_target).map_err(|error| error.to_string())
}

/// List every valid script folder in deterministic id order.
#[tauri::command]
pub async fn list_scripts(app: AppHandle) -> Result<Vec<ScriptFolderRecord>> {
    let root = installed_script_root(&app)?;
    list_scripts_in(&root)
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
    let root = installed_script_root(&app)?;
    let target = save_script_in(
        &root,
        &id,
        &manifest,
        translations.as_deref(),
        source.as_deref(),
    )?;
    Ok(target.to_string_lossy().into_owned())
}

/// Delete one user-created script folder.
#[tauri::command]
pub fn remove_script(app: AppHandle, id: String) -> Result<()> {
    let root = installed_script_root(&app)?;
    remove_script_in(&root, &id)
}

#[cfg(test)]
mod tests {
    use super::{
        ensure_child_within_root, list_scripts_in, remove_script_in, save_script_in, valid_id,
    };
    use std::fs;
    use std::path::Path;

    fn manifest_json(id: &str) -> String {
        serde_json::json!({
            "id": id,
            "name": { "key": "meta.name" },
            "sourceLanguage": "en",
            "folderId": ""
        })
        .to_string()
    }

    #[cfg(unix)]
    fn create_dir_symlink(target: &Path, link: &Path) -> std::io::Result<()> {
        std::os::unix::fs::symlink(target, link)
    }

    #[cfg(windows)]
    fn create_dir_symlink(target: &Path, link: &Path) -> std::io::Result<()> {
        std::os::windows::fs::symlink_dir(target, link)
    }

    #[test]
    fn valid_id_rejects_windows_reserved_names_trailing_dots_and_traversal() {
        assert!(valid_id("script-a"));
        assert!(valid_id("a.b_c-1"));
        assert!(valid_id(&"a".repeat(64)));

        for unsafe_id in [
            "",
            "Script-a",
            "1script",
            "../escape",
            "nested/script",
            r"nested\script",
            "con",
            "prn",
            "aux",
            "nul",
            "com1",
            "lpt9",
            "con.js",
            "nul.backup",
            "trailing.",
            "trailing ",
            &"a".repeat(65),
        ] {
            assert!(!valid_id(unsafe_id), "{unsafe_id:?} should be rejected");
        }
    }

    #[test]
    fn save_list_replace_and_remove_script_folders_round_trip() {
        let temp = tempfile::tempdir().expect("tempdir");
        let root = temp.path().join("scripts");

        assert!(list_scripts_in(&root).expect("empty list").is_empty());
        assert!(remove_script_in(&root, "script-alpha").is_ok());

        save_script_in(
            &root,
            "script-beta",
            &manifest_json("script-beta"),
            Some(r#"{"en":{"meta.name":"Beta"}}"#),
            Some("export function run() {}"),
        )
        .expect("save beta");
        save_script_in(
            &root,
            "script-alpha",
            &manifest_json("script-alpha"),
            None,
            None,
        )
        .expect("save alpha");

        let listed = list_scripts_in(&root).expect("list");
        let ids: Vec<&str> = listed.iter().map(|entry| entry.id.as_str()).collect();
        assert_eq!(ids, vec!["script-alpha", "script-beta"]);
        assert_eq!(
            listed[1].source.as_deref(),
            Some("export function run() {}")
        );
        assert!(listed[1].translations.is_some());

        save_script_in(
            &root,
            "script-beta",
            &manifest_json("script-beta"),
            None,
            None,
        )
        .expect("replace beta");
        let replaced = list_scripts_in(&root).expect("list after replace");
        assert!(replaced[1].source.is_none());
        assert!(replaced[1].translations.is_none());

        remove_script_in(&root, "script-alpha").expect("remove alpha");
        remove_script_in(&root, "script-alpha").expect("idempotent remove");
        let remaining = list_scripts_in(&root).expect("list after remove");
        let remaining_ids: Vec<&str> = remaining.iter().map(|entry| entry.id.as_str()).collect();
        assert_eq!(remaining_ids, vec!["script-beta"]);
    }

    #[test]
    fn save_and_remove_reject_invalid_ids_mismatched_manifest_and_regular_file_targets() {
        let temp = tempfile::tempdir().expect("tempdir");
        let root = temp.path().join("scripts");
        fs::create_dir_all(&root).expect("create root");

        for unsafe_id in ["con", "nul.foo", "bad.", "../escape", "a/b"] {
            assert!(
                save_script_in(&root, unsafe_id, &manifest_json(unsafe_id), None, None).is_err()
            );
            assert!(remove_script_in(&root, unsafe_id).is_err());
        }

        assert!(save_script_in(
            &root,
            "script-one",
            &manifest_json("script-two"),
            None,
            None
        )
        .is_err());

        let file_target = root.join("script-file");
        fs::write(&file_target, "plain file").expect("write file target");
        assert!(save_script_in(
            &root,
            "script-file",
            &manifest_json("script-file"),
            None,
            None
        )
        .is_err());
        assert!(remove_script_in(&root, "script-file").is_err());
        assert!(file_target.is_file());
    }

    #[test]
    fn containment_and_symlink_escapes_are_rejected() {
        let temp = tempfile::tempdir().expect("tempdir");
        let root = temp.path().join("scripts");
        let outside = temp.path().join("outside");
        fs::create_dir_all(&root).expect("create root");
        fs::create_dir_all(&outside).expect("create outside");
        let marker = outside.join("keep.txt");
        fs::write(&marker, "untouched").expect("write marker");

        let canonical_root = root.canonicalize().expect("canonical root");
        assert!(ensure_child_within_root(&canonical_root, &outside, "outside").is_err());
        assert!(ensure_child_within_root(&canonical_root, &root, "scripts").is_err());

        let linked = root.join("linked-script");
        match create_dir_symlink(&outside, &linked) {
            Ok(()) => {
                fs::write(outside.join("script.json"), manifest_json("linked-script"))
                    .expect("write outside manifest");
                assert!(list_scripts_in(&root)
                    .expect("list ignores symlink")
                    .is_empty());
                assert!(save_script_in(
                    &root,
                    "linked-script",
                    &manifest_json("linked-script"),
                    None,
                    None,
                )
                .is_err());
                assert!(remove_script_in(&root, "linked-script").is_err());
                assert!(marker.is_file(), "external target must remain untouched");
            }
            Err(error)
                if error.kind() == std::io::ErrorKind::PermissionDenied
                    || error.raw_os_error() == Some(1314) =>
            {
                // Unprivileged Windows environments without Developer Mode cannot create symlinks.
            }
            Err(error) => panic!("unexpected symlink error: {error}"),
        }
    }
}
