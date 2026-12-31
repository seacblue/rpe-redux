//! Startup synchronization for packaged resource folders beside the executable.
//!
//! Packaged resources are immutable. A writable deployment root may still hold a
//! legacy mirror from an older portable build, so this module reconciles only
//! package directories that the application can identify as bundled. A manifest
//! records the digest last written by this synchronizer; modified user copies
//! are never overwritten or deleted. Themes are intentionally cleanup-only:
//! the native theme contract is a top-level JSON document, while the bundled
//! source folders are compile-time frontend inputs. Standalone scripts are also
//! absent because the frontend embeds them with Vite and native `scripts.rs`
//! owns user scripts.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

type Result<T> = std::result::Result<T, String>;

const MANIFEST_FILE: &str = ".redux-bundled-resources.json";
const MANIFEST_VERSION: u32 = 1;
const RESOURCE_KINDS: [&str; 3] = ["themes", "extensions", "skins"];
const RETIRED_THEME_IDS: [&str; 1] = ["light"];
const RETIRED_EXTENSION_IDS: [&str; 1] = ["builtin.official"];

#[derive(Clone, Copy, PartialEq, Eq)]
enum PackageKind {
    Themes,
    Extensions,
    Skins,
}

impl PackageKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Themes => "themes",
            Self::Extensions => "extensions",
            Self::Skins => "skins",
        }
    }

    fn all() -> [Self; 3] {
        [Self::Themes, Self::Extensions, Self::Skins]
    }
}

#[derive(Debug, Default, Deserialize, Serialize)]
struct SyncManifest {
    version: u32,
    #[serde(default)]
    managed: BTreeMap<String, String>,
}

struct BundledPackage {
    kind: PackageKind,
    id: String,
    source: PathBuf,
    digest: String,
}

/// Synchronize packaged resource folders with the writable deployment root.
///
/// The Tauri adapter resolves the two roots, while this pure filesystem seam is
/// used by the regression tests and keeps startup independent of a window.
pub(crate) fn synchronize(app: &AppHandle) -> Result<()> {
    let resource_root = app
        .path()
        .resource_dir()
        .map_err(|error| format!("Could not resolve bundled resource directory: {error}"))?;
    let deployment_root = crate::storage::user_root()?;
    synchronize_roots(&resource_root, &deployment_root)
}

/// Reconcile native-discovered bundled package directories below `resource_root`
/// into `deployment_root`, while only cleaning retired legacy theme folders.
/// User data and standalone scripts are never copied or removed here.
pub(crate) fn synchronize_roots(resource_root: &Path, deployment_root: &Path) -> Result<()> {
    if !resource_root.is_dir() {
        return Ok(());
    }

    let packages = collect_packages(resource_root)?;
    let same_root = same_path(resource_root, deployment_root);
    let current = packages
        .iter()
        .filter(|package| !is_explicitly_retired(package.kind, &package.id))
        .map(|package| relative_path(package.kind, &package.id))
        .collect::<BTreeSet<_>>();

    // Portable packaging can expose the same folder as both the resource and
    // deployment root. There is nothing to copy in that case, but known retired
    // entries still need the one-time cleanup that fixes old portable folders.
    if same_root {
        let previous = read_manifest(deployment_root);
        remove_stale_managed(deployment_root, &current, &previous)?;
        cleanup_retired(deployment_root, &current)?;
        if deployment_root.join(MANIFEST_FILE).is_file() {
            let managed = previous
                .managed
                .iter()
                .filter_map(|(relative, expected)| {
                    (current.contains(relative)
                        && (tree_digest(&deployment_root.join(relative)).ok().as_deref()
                            == Some(expected.as_str())))
                    .then_some((relative.clone(), expected.clone()))
                })
                .collect();
            write_manifest(
                deployment_root,
                SyncManifest {
                    version: MANIFEST_VERSION,
                    managed,
                },
            )?;
        }
        return Ok(());
    }

    fs::create_dir_all(deployment_root).map_err(|error| error.to_string())?;
    let previous = read_manifest(deployment_root);
    let mut next = BTreeMap::new();

    for package in &packages {
        if is_explicitly_retired(package.kind, &package.id) {
            continue;
        }
        let relative = relative_path(package.kind, &package.id);
        let target = deployment_root.join(&relative);
        let target_exists = fs::symlink_metadata(&target).is_ok();
        let target_digest = target_exists.then(|| tree_digest(&target).ok()).flatten();
        let previously_owned = previous
            .managed
            .get(&relative)
            .zip(target_digest.as_ref())
            .is_some_and(|(expected, actual)| expected == actual);
        let unconditionally_bundled = match package.kind {
            // Theme folders are build-time packages, not native-discovered
            // documents, so they are never copied by this synchronizer.
            PackageKind::Themes => false,
            // Writable roots may not claim builtin.* Extension ids.
            PackageKind::Extensions => package.id.starts_with("builtin."),
            // A writable skin with the same id is explicitly supported as an
            // override; only a missing or previously-owned folder is replaced.
            PackageKind::Skins => false,
        };
        let should_replace = !target_exists || previously_owned || unconditionally_bundled;
        let mut wrote_package = false;

        if should_replace && target_digest.as_deref() != Some(package.digest.as_str()) {
            replace_tree(&package.source, &target)?;
            wrote_package = true;
        }
        if target.exists()
            && tree_digest(&target).ok().as_deref() == Some(package.digest.as_str())
            && (previously_owned || wrote_package)
        {
            next.insert(relative, package.digest.clone());
        }
    }

    remove_stale_managed(deployment_root, &current, &previous)?;
    cleanup_retired(deployment_root, &current)?;
    write_manifest(
        deployment_root,
        SyncManifest {
            version: MANIFEST_VERSION,
            managed: next,
        },
    )
}

/// Remove only unchanged paths from the prior app-owned manifest. A modified
/// path is a user override and remains in place, even if the bundle retired it.
fn remove_stale_managed(
    deployment_root: &Path,
    current: &BTreeSet<String>,
    previous: &SyncManifest,
) -> Result<()> {
    for (relative, expected) in &previous.managed {
        if current.contains(relative) {
            continue;
        }
        let Some(target) = managed_target(deployment_root, relative) else {
            continue;
        };
        if tree_digest(&target).ok().as_deref() == Some(expected.as_str()) {
            remove_path(&target)?;
        }
    }
    Ok(())
}

fn collect_packages(resource_root: &Path) -> Result<Vec<BundledPackage>> {
    let mut packages = Vec::new();
    // Theme folders are frontend build inputs, not native-discovered packages.
    // Keep their legacy directories eligible for explicit cleanup, but never
    // let a malformed theme asset block synchronization or copy it to a root
    // where the native scanner cannot consume it.
    for kind in [PackageKind::Extensions, PackageKind::Skins] {
        let root = resource_root.join(kind.as_str());
        let Ok(entries) = fs::read_dir(&root) else {
            continue;
        };
        for entry in entries {
            let entry = entry.map_err(|error| error.to_string())?;
            let path = entry.path();
            let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
            if !metadata.is_dir() || metadata.file_type().is_symlink() {
                continue;
            }
            let Some(id) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            packages.push(BundledPackage {
                kind,
                id,
                digest: tree_digest(&path)?,
                source: path,
            });
        }
    }
    Ok(packages)
}

fn relative_path(kind: PackageKind, id: &str) -> String {
    format!("{}/{}", kind.as_str(), id)
}

fn managed_target(deployment_root: &Path, relative: &str) -> Option<PathBuf> {
    let mut parts = relative.split('/');
    let kind = parts.next()?;
    let id = parts.next()?;
    if parts.next().is_some() || !RESOURCE_KINDS.contains(&kind) || !safe_segment(id) {
        return None;
    }
    Some(deployment_root.join(kind).join(id))
}

fn safe_segment(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && value != ".."
        && !value.contains('/')
        && !value.contains('\\')
}

fn read_manifest(root: &Path) -> SyncManifest {
    let path = root.join(MANIFEST_FILE);
    let Ok(bytes) = fs::read(path) else {
        return SyncManifest::default();
    };
    let Ok(manifest) = serde_json::from_slice::<SyncManifest>(&bytes) else {
        return SyncManifest::default();
    };
    if manifest.version != MANIFEST_VERSION {
        return SyncManifest::default();
    }
    manifest
}

fn write_manifest(root: &Path, manifest: SyncManifest) -> Result<()> {
    let path = root.join(MANIFEST_FILE);
    let temporary = root.join(format!(".{MANIFEST_FILE}.tmp-{}", std::process::id()));
    let backup = root.join(format!(".{MANIFEST_FILE}.backup-{}", std::process::id()));
    let bytes = serde_json::to_vec_pretty(&manifest).map_err(|error| error.to_string())?;
    remove_path(&temporary)?;
    remove_path(&backup)?;
    fs::write(&temporary, bytes).map_err(|error| error.to_string())?;
    let had_manifest = fs::symlink_metadata(&path).is_ok();
    if had_manifest {
        fs::rename(&path, &backup).map_err(|error| error.to_string())?;
    }
    if let Err(error) = fs::rename(&temporary, &path) {
        if had_manifest {
            let _ = fs::rename(&backup, &path);
        }
        let _ = remove_path(&temporary);
        return Err(error.to_string());
    }
    if had_manifest {
        remove_path(&backup)?;
    }
    Ok(())
}

fn cleanup_retired(root: &Path, current: &BTreeSet<String>) -> Result<()> {
    for kind in PackageKind::all() {
        let directory = root.join(kind.as_str());
        let Ok(entries) = fs::read_dir(&directory) else {
            continue;
        };
        for entry in entries {
            let entry = entry.map_err(|error| error.to_string())?;
            let Some(id) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let relative = relative_path(kind, &id);
            if current.contains(&relative) {
                continue;
            }
            if is_explicitly_retired(kind, &id) {
                remove_path(&entry.path())?;
            }
        }
    }
    Ok(())
}

fn is_explicitly_retired(kind: PackageKind, id: &str) -> bool {
    match kind {
        PackageKind::Themes => RETIRED_THEME_IDS.contains(&id),
        PackageKind::Extensions => RETIRED_EXTENSION_IDS.contains(&id),
        PackageKind::Skins => crate::assets::skins::LEGACY_BUILTIN_SKIN_IDS.contains(&id),
    }
}

fn replace_tree(source: &Path, target: &Path) -> Result<()> {
    let parent = target
        .parent()
        .ok_or_else(|| "Bundled resource target has no parent".to_owned())?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let name = target
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| "Bundled resource target has an invalid name".to_owned())?;
    let staging = parent.join(format!(".{name}.redux-sync-staging-{}", std::process::id()));
    let backup = parent.join(format!(".{name}.redux-sync-backup-{}", std::process::id()));
    remove_path(&staging)?;
    remove_path(&backup)?;
    copy_tree(source, &staging)?;

    let had_target = fs::symlink_metadata(target).is_ok();
    if had_target {
        fs::rename(target, &backup).map_err(|error| error.to_string())?;
    }
    if let Err(error) = fs::rename(&staging, target) {
        if had_target {
            let _ = fs::rename(&backup, target);
        }
        let _ = remove_path(&staging);
        return Err(error.to_string());
    }
    if had_target {
        remove_path(&backup)?;
    }
    Ok(())
}

fn copy_tree(source: &Path, target: &Path) -> Result<()> {
    let metadata = fs::symlink_metadata(source).map_err(|error| error.to_string())?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err(format!(
            "Bundled resource is not a real directory: {}",
            source.display()
        ));
    }
    fs::create_dir_all(target).map_err(|error| error.to_string())?;
    for entry in fs::read_dir(source).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let source_path = entry.path();
        let target_path = target.join(entry.file_name());
        let metadata = fs::symlink_metadata(&source_path).map_err(|error| error.to_string())?;
        if metadata.file_type().is_symlink() {
            return Err(format!(
                "Bundled resource contains a symlink: {}",
                source_path.display()
            ));
        }
        if metadata.is_dir() {
            copy_tree(&source_path, &target_path)?;
        } else if metadata.is_file() {
            fs::copy(source_path, target_path).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn remove_path(path: &Path) -> Result<()> {
    let Ok(metadata) = fs::symlink_metadata(path) else {
        return Ok(());
    };
    if metadata.is_dir() && !metadata.file_type().is_symlink() {
        fs::remove_dir_all(path).map_err(|error| error.to_string())
    } else {
        fs::remove_file(path).map_err(|error| error.to_string())
    }
}

fn tree_digest(path: &Path) -> Result<String> {
    let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err(format!("Not a real package directory: {}", path.display()));
    }
    let mut entries = Vec::new();
    collect_digest_entries(path, Path::new(""), &mut entries)?;
    entries.sort_by(|left, right| left.0.cmp(&right.0));
    let mut digest = Sha256::new();
    for (relative, directory, bytes) in entries {
        digest.update(if directory { b"D\0" } else { b"F\0" });
        digest.update(relative.as_bytes());
        digest.update(b"\0");
        if !directory {
            digest.update(bytes);
        }
    }
    Ok(hex::encode(digest.finalize()))
}

fn collect_digest_entries(
    root: &Path,
    relative: &Path,
    entries: &mut Vec<(String, bool, Vec<u8>)>,
) -> Result<()> {
    for entry in fs::read_dir(root.join(relative)).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        let child = relative.join(entry.file_name());
        let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
        if metadata.file_type().is_symlink() {
            return Err(format!("Package contains a symlink: {}", path.display()));
        }
        if metadata.is_dir() {
            entries.push((child.to_string_lossy().replace('\\', "/"), true, Vec::new()));
            collect_digest_entries(root, &child, entries)?;
        } else if metadata.is_file() {
            entries.push((
                child.to_string_lossy().replace('\\', "/"),
                false,
                fs::read(path).map_err(|error| error.to_string())?,
            ));
        }
    }
    Ok(())
}

fn same_path(left: &Path, right: &Path) -> bool {
    let left = fs::canonicalize(left).unwrap_or_else(|_| left.to_path_buf());
    let right = fs::canonicalize(right).unwrap_or_else(|_| right.to_path_buf());
    if cfg!(windows) {
        left.to_string_lossy()
            .eq_ignore_ascii_case(&right.to_string_lossy())
    } else {
        left == right
    }
}

#[cfg(test)]
mod tests {
    use super::{synchronize_roots, tree_digest, MANIFEST_FILE};
    use std::{fs, path::Path};
    use tempfile::TempDir;

    fn write(root: &Path, relative: &str, contents: &str) {
        let path = root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }

    fn read(root: &Path, relative: &str) -> String {
        fs::read_to_string(root.join(relative)).unwrap()
    }

    fn snapshot(root: &Path) -> Vec<(String, Vec<u8>)> {
        fn collect(root: &Path, relative: &Path, files: &mut Vec<(String, Vec<u8>)>) {
            for entry in fs::read_dir(root.join(relative)).unwrap() {
                let entry = entry.unwrap();
                let path = entry.path();
                let child = relative.join(entry.file_name());
                if path.is_dir() {
                    collect(root, &child, files);
                } else {
                    files.push((
                        child.to_string_lossy().replace('\\', "/"),
                        fs::read(path).unwrap(),
                    ));
                }
            }
        }

        let mut files = Vec::new();
        collect(root, Path::new(""), &mut files);
        files.sort_by(|left, right| left.0.cmp(&right.0));
        files
    }

    fn fixture() -> (TempDir, TempDir) {
        let resource = tempfile::tempdir().unwrap();
        let deployment = tempfile::tempdir().unwrap();

        write(resource.path(), "themes/dark/package.json", "new dark");
        write(
            resource.path(),
            "themes/rpe-classic/package.json",
            "classic",
        );
        write(
            resource.path(),
            "extensions/builtin.new/manifest.json",
            "new extension",
        );
        write(
            resource.path(),
            "skins/builtin_reducer_cells/info.yml",
            "new reducer",
        );
        write(
            resource.path(),
            "skins/builtin_phiskin/info.yml",
            "new phiskin",
        );
        write(resource.path(), "skins/builtin_same/info.yml", "same skin");
        write(
            resource.path(),
            "skins/builtin_invalid/info.yml",
            "bundled invalid",
        );

        write(deployment.path(), "themes/dark/package.json", "old dark");
        write(
            deployment.path(),
            "themes/light/package.json",
            "retired light",
        );
        write(
            deployment.path(),
            "themes/rpe-classic/package.json",
            "legacy classic",
        );
        write(deployment.path(), "themes/custom.json", "user theme");
        write(
            deployment.path(),
            "extensions/builtin.official/manifest.json",
            "retired extension",
        );
        write(
            deployment.path(),
            "extensions/builtin.unknown/manifest.json",
            "unmarked extension",
        );
        write(
            deployment.path(),
            "extensions/community.example/manifest.json",
            "user extension",
        );
        write(
            deployment.path(),
            "skins/builtin_reducer_cells/info.yml",
            "old reducer",
        );
        write(
            deployment.path(),
            "skins/builtin_phiskin/info.yml",
            "user override",
        );
        write(
            deployment.path(),
            "skins/builtin_same/info.yml",
            "same skin",
        );
        write(deployment.path(), "skins/builtin_invalid", "user file");
        write(
            deployment.path(),
            "skins/community-skin/info.yml",
            "user skin",
        );

        (resource, deployment)
    }

    #[test]
    fn startup_sync_syncs_owned_packages_and_removes_retired_entries() {
        let (resource, deployment) = fixture();

        synchronize_roots(resource.path(), deployment.path()).unwrap();

        assert_eq!(
            read(deployment.path(), "themes/dark/package.json"),
            "old dark"
        );
        assert_eq!(
            read(deployment.path(), "themes/rpe-classic/package.json"),
            "legacy classic"
        );
        assert!(!deployment.path().join("themes/light").exists());
        assert!(!deployment
            .path()
            .join("extensions/builtin.official")
            .exists());
        assert_eq!(
            read(
                deployment.path(),
                "extensions/builtin.unknown/manifest.json"
            ),
            "unmarked extension"
        );
        assert_eq!(
            read(deployment.path(), "extensions/builtin.new/manifest.json"),
            "new extension"
        );
        assert_eq!(
            read(deployment.path(), "skins/builtin_reducer_cells/info.yml"),
            "old reducer"
        );
        assert_eq!(
            read(deployment.path(), "skins/builtin_phiskin/info.yml"),
            "user override"
        );
        assert_eq!(
            read(deployment.path(), "skins/builtin_same/info.yml"),
            "same skin"
        );
        assert_eq!(
            read(deployment.path(), "skins/builtin_invalid"),
            "user file"
        );
        assert!(!read(deployment.path(), MANIFEST_FILE).contains("builtin_same"));
        assert_eq!(read(deployment.path(), "themes/custom.json"), "user theme");
        assert_eq!(
            read(
                deployment.path(),
                "extensions/community.example/manifest.json"
            ),
            "user extension"
        );
        assert_eq!(
            read(deployment.path(), "skins/community-skin/info.yml"),
            "user skin"
        );
    }

    #[test]
    fn startup_sync_is_idempotent() {
        let (resource, deployment) = fixture();

        synchronize_roots(resource.path(), deployment.path()).unwrap();
        let first = snapshot(deployment.path());

        synchronize_roots(resource.path(), deployment.path()).unwrap();
        let second = snapshot(deployment.path());

        assert_eq!(first, second);
    }

    #[test]
    fn startup_sync_updates_a_skin_after_it_has_been_owned() {
        let (resource, deployment) = fixture();
        fs::remove_dir_all(deployment.path().join("skins/builtin_reducer_cells")).unwrap();

        synchronize_roots(resource.path(), deployment.path()).unwrap();
        assert_eq!(
            read(deployment.path(), "skins/builtin_reducer_cells/info.yml"),
            "new reducer"
        );

        write(
            resource.path(),
            "skins/builtin_reducer_cells/info.yml",
            "updated reducer",
        );
        write(
            resource.path(),
            "skins/builtin_same/info.yml",
            "updated same skin",
        );
        synchronize_roots(resource.path(), deployment.path()).unwrap();
        assert_eq!(
            read(deployment.path(), "skins/builtin_reducer_cells/info.yml"),
            "updated reducer"
        );
        assert_eq!(
            read(deployment.path(), "skins/builtin_same/info.yml"),
            "same skin"
        );
    }

    #[test]
    fn startup_sync_removes_an_unchanged_managed_package_after_retirement() {
        let (resource, deployment) = fixture();
        let legacy_theme = deployment.path().join("themes/rpe-classic");
        let digest = tree_digest(&legacy_theme).unwrap();
        write(
            deployment.path(),
            MANIFEST_FILE,
            &format!("{{\"version\":1,\"managed\":{{\"themes/rpe-classic\":\"{digest}\"}}}}"),
        );

        synchronize_roots(resource.path(), deployment.path()).unwrap();

        synchronize_roots(resource.path(), deployment.path()).unwrap();

        assert!(!deployment.path().join("themes/rpe-classic").exists());
        assert_eq!(read(deployment.path(), "themes/custom.json"), "user theme");
    }

    #[test]
    fn startup_sync_cleans_retired_entries_when_resource_and_deployment_are_one_root() {
        let root = tempfile::tempdir().unwrap();
        write(root.path(), "themes/dark/package.json", "dark");
        write(root.path(), "themes/light/package.json", "retired light");
        write(
            root.path(),
            "extensions/builtin.official/manifest.json",
            "retired extension",
        );
        write(
            root.path(),
            "skins/built_in_original/info.yml",
            "retired skin",
        );
        write(root.path(), "skins/custom-skin/info.yml", "user skin");

        synchronize_roots(root.path(), root.path()).unwrap();

        assert!(root.path().join("themes/dark").is_dir());
        assert!(!root.path().join("themes/light").exists());
        assert!(!root.path().join("extensions/builtin.official").exists());
        assert!(!root.path().join("skins/built_in_original").exists());
        assert_eq!(read(root.path(), "skins/custom-skin/info.yml"), "user skin");
    }
}
