//! Sidecar host for the Go + SQLite service (`src/backend/`).
//!
//! The Go + SQLite service ships as a helper beside the desktop executable.
//! The web layer talks to it over loopback HTTP.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// The room server rides in the same sidecar; the default matches the
/// standalone `npm run dev:collab` contract.
pub(crate) const DEFAULT_COLLAB_PORT: u16 = 47830;

/// Default ports written to the user-editable runtime configuration file.
const DEFAULT_FRONTEND_PORT: u16 = 4173;
pub(crate) const DEFAULT_BACKEND_PORT: u16 = 47821;
const DEFAULT_AI_PORT: u16 = 47822;

/// Ports that take effect on the next application start.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimePorts {
    pub frontend_port: u16,
    pub backend_port: u16,
    pub ai_port: u16,
    #[serde(default = "default_collab_port")]
    pub collab_port: u16,
}

/// Structured failure returned when the desktop cannot make the Go service
/// ready. The frontend keeps `message` for diagnostics and routes by `code`.
#[derive(Clone, Debug, Serialize)]
pub struct BackendStartupFailure {
    pub code: String,
    pub message: String,
    pub source: &'static str,
    pub retryable: bool,
}

/// Classify a native startup error without exposing its text as user-facing
/// policy. The original message remains available in the startup report.
fn classify_startup_error(message: String) -> BackendStartupFailure {
    let lower = message.to_lowercase();
    let (code, retryable) = if lower.contains("already in use")
        || lower.contains("address in use")
        || lower.contains("port") && lower.contains("bound")
    {
        ("backend_port_conflict", true)
    } else if lower.contains("timed out") || lower.contains("health check") {
        ("backend_timeout", true)
    } else if lower.contains("sqlite")
        || lower.contains("database")
        || lower.contains("library schema")
    {
        ("database_open", false)
    } else {
        ("backend_startup", true)
    };
    BackendStartupFailure {
        code: code.to_owned(),
        message,
        source: "native",
        retryable,
    }
}

/// Whether a failed launch may succeed when the sidecar is spawned again.
/// Deterministic configuration, identity, database, and port failures should be
/// reported immediately instead of repeating the same failing operation.
fn is_transient_startup_failure(message: &str) -> bool {
    let lower = message.to_lowercase();
    lower.contains("exited before reporting readiness")
        || lower.contains("backend exited early")
        || lower.contains("did not report readiness")
        || lower.contains("readiness reader stopped")
        || lower.contains("health check timed out")
        || lower.contains("failed to start")
}

/// Return the exponential backoff before the next launch attempt.
fn startup_retry_delay(retry_index: usize) -> Duration {
    STARTUP_RETRY_DELAY.saturating_mul(2u32.saturating_pow(retry_index as u32))
}

/// Missing or legacy configuration files use the standalone room port.
fn default_collab_port() -> u16 {
    DEFAULT_COLLAB_PORT
}

/// One-process port overrides supplied by a desktop launch or its development
/// wrapper. Overrides are intentionally not persisted, so parallel test runs
/// can choose isolated ports without changing the user's normal profile.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct RuntimePortOverrides {
    frontend: Option<u16>,
    backend: Option<u16>,
    ai: Option<u16>,
    collab: Option<u16>,
}

impl Default for RuntimePorts {
    fn default() -> Self {
        Self {
            frontend_port: DEFAULT_FRONTEND_PORT,
            backend_port: DEFAULT_BACKEND_PORT,
            ai_port: DEFAULT_AI_PORT,
            collab_port: DEFAULT_COLLAB_PORT,
        }
    }
}

fn runtime_ports_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(crate::storage::data_dir(app)?.join("runtime-ports.json"))
}

/// Parse one explicit port value and reject the ephemeral-port sentinel used
/// by the standalone Go service; desktop clients need a stable URL.
fn parse_runtime_port(flag: &str, value: &str) -> Result<u16, String> {
    let port = value
        .parse::<u32>()
        .map_err(|_| format!("{flag} must be an integer between 1 and 65535"))?;
    if !(1..=u32::from(u16::MAX)).contains(&port) {
        return Err(format!("{flag} must be between 1 and 65535"));
    }
    Ok(port as u16)
}

/// Parse desktop launch arguments in both `--flag=value` and `--flag value`
/// forms. Unknown application arguments remain untouched by this helper.
fn parse_runtime_port_args<I, S>(args: I) -> Result<RuntimePortOverrides, String>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let mut overrides = RuntimePortOverrides::default();
    let mut args = args.into_iter().map(Into::into).peekable();
    while let Some(argument) = args.next() {
        let (name, inline) = if let Some(value) = argument.strip_prefix("--frontend-port=") {
            ("frontend", Some(value.to_owned()))
        } else if let Some(value) = argument.strip_prefix("--backend-port=") {
            ("backend", Some(value.to_owned()))
        } else if let Some(value) = argument.strip_prefix("--ai-port=") {
            ("ai", Some(value.to_owned()))
        } else if let Some(value) = argument.strip_prefix("--collab-port=") {
            ("collab", Some(value.to_owned()))
        } else if matches!(
            argument.as_str(),
            "--frontend-port" | "--backend-port" | "--ai-port" | "--collab-port"
        ) {
            let value = args
                .next()
                .ok_or_else(|| format!("{argument} requires a port value"))?;
            (
                argument.trim_start_matches("--").trim_end_matches("-port"),
                Some(value),
            )
        } else {
            continue;
        };
        let flag = format!("--{name}-port");
        let value = parse_runtime_port(&flag, inline.as_deref().unwrap_or_default())?;
        match name {
            "frontend" => overrides.frontend = Some(value),
            "backend" => overrides.backend = Some(value),
            "ai" => overrides.ai = Some(value),
            "collab" => overrides.collab = Some(value),
            _ => unreachable!("only known runtime ports are parsed"),
        }
    }
    Ok(overrides)
}

/// Read optional process environment overrides used by `npm run dev:desktop`.
fn runtime_port_env_overrides() -> Result<RuntimePortOverrides, String> {
    let read = |name: &str, flag: &str| {
        std::env::var(name)
            .ok()
            .filter(|value| !value.trim().is_empty())
            .map(|value| parse_runtime_port(flag, &value))
            .transpose()
    };
    Ok(RuntimePortOverrides {
        frontend: read("REDUX_FRONTEND_PORT", "--frontend-port")?,
        backend: read("REDUX_BACKEND_PORT", "--backend-port")?,
        ai: read("REDUX_AI_PORT", "--ai-port")?,
        collab: read("REDUX_COLLAB_PORT", "--collab-port")?,
    })
}

/// Apply process-only overrides over the persisted next-launch configuration.
fn effective_runtime_ports(mut ports: RuntimePorts) -> Result<RuntimePorts, String> {
    let environment = runtime_port_env_overrides()?;
    let arguments = parse_runtime_port_args(std::env::args())?;
    ports.frontend_port = arguments
        .frontend
        .or(environment.frontend)
        .unwrap_or(ports.frontend_port);
    ports.backend_port = arguments
        .backend
        .or(environment.backend)
        .unwrap_or(ports.backend_port);
    ports.ai_port = arguments.ai.or(environment.ai).unwrap_or(ports.ai_port);
    ports.collab_port = arguments
        .collab
        .or(environment.collab)
        .unwrap_or(ports.collab_port);
    Ok(ports)
}

/// Read only the persisted values so a process-only launch override is never
/// accidentally written back when the settings page updates another port.
fn read_persisted_runtime_ports_file(app: &AppHandle) -> Result<RuntimePorts, String> {
    let path = runtime_ports_path(app)?;
    match std::fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str(&raw)
            .map_err(|error| format!("Invalid runtime port configuration: {error}")),
        Err(_) => Ok(RuntimePorts::default()),
    }
}

/// Read the next-launch port configuration, falling back to product defaults.
#[tauri::command]
pub fn read_runtime_ports(app: AppHandle) -> Result<RuntimePorts, String> {
    read_runtime_ports_file(&app)
}

/// Read the next-launch port configuration for host code that already borrows the app.
fn read_runtime_ports_file(app: &AppHandle) -> Result<RuntimePorts, String> {
    effective_runtime_ports(read_persisted_runtime_ports_file(app)?)
}

/// Update one next-launch port in the dedicated runtime configuration file.
#[tauri::command]
pub fn write_runtime_port(app: AppHandle, name: String, port: u16) -> Result<RuntimePorts, String> {
    if port == 0 {
        return Err("Runtime ports must be between 1 and 65535".to_owned());
    }
    let path = runtime_ports_path(&app)?;
    let mut ports = read_persisted_runtime_ports_file(&app)?;
    match name.as_str() {
        "frontend" => ports.frontend_port = port,
        "backend" => ports.backend_port = port,
        "ai" => ports.ai_port = port,
        _ => return Err(format!("Unknown runtime port: {name}")),
    }
    let raw = serde_json::to_vec_pretty(&ports).map_err(|error| error.to_string())?;
    std::fs::write(path, raw).map_err(|error| error.to_string())?;
    Ok(ports)
}

/// Service identity and API version accepted from the readiness line and health.
const SERVICE_NAME: &str = "rpe-redux-server";
const SERVICE_API: u64 = 1;

/// Packaged documentation directory below the Tauri resource directory.
const DOCS_RESOURCE_DIR: &str = "docs-site-dist";

/// Environment override for the documentation directory.
const DOCS_DIR_ENV: &str = "REDUX_DOCS_DIR";

/// How long the host waits for a sidecar that accepted a shutdown request.
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(10);

/// How long the host waits for a freshly spawned sidecar to print readiness.
const READINESS_TIMEOUT: Duration = Duration::from_secs(15);

/// Maximum number of sidecar launch attempts for transient startup failures.
const STARTUP_ATTEMPTS: usize = 3;

/// Initial delay between transient sidecar launch attempts.
const STARTUP_RETRY_DELAY: Duration = Duration::from_millis(250);

/// Poll interval while waiting for the sidecar to exit.
const SHUTDOWN_POLL: Duration = Duration::from_millis(50);

/// Default header name carrying the sidecar's per-process internal write token.
const DEFAULT_INTERNAL_WRITE_TOKEN_HEADER: &str = "X-Redux-Preference-Token";

/// Endpoint file written beside `redux.db` with the per-process write token.
const PREFERENCES_ENDPOINT_FILE: &str = "preferences-endpoint.json";

/// Holds the child so the app can request its graceful stop before exiting.
pub struct ServerProcess {
    child: Mutex<Option<Child>>,
    /// Set when another frontend still owns the shared backend at exit.
    keep_alive: Mutex<bool>,
    instance_id: Mutex<Option<String>>,
    /// Ports bound to the sidecar started or reused by this process.
    active_ports: Mutex<Option<RuntimePorts>>,
    /// Data directory used by the sidecar started or reused by this process.
    data_dir: Mutex<Option<PathBuf>>,
}

impl Default for ServerProcess {
    fn default() -> Self {
        Self {
            child: Mutex::new(None),
            keep_alive: Mutex::new(false),
            instance_id: Mutex::new(None),
            active_ports: Mutex::new(None),
            data_dir: Mutex::new(None),
        }
    }
}

impl ServerProcess {
    /// Remember the ports and data directory of the running sidecar so shutdown
    /// and drop never read a mutated next-launch `runtime-ports.json`.
    fn record_active_runtime(&self, ports: &RuntimePorts, data_dir: &Path) {
        if let Ok(mut guard) = self.active_ports.lock() {
            *guard = Some(ports.clone());
        }
        if let Ok(mut guard) = self.data_dir.lock() {
            *guard = Some(data_dir.to_path_buf());
        }
    }

    /// Return the backend port currently owned or reused by this process.
    fn active_backend_port(&self) -> Option<u16> {
        self.active_ports
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|ports| ports.backend_port))
    }

    /// Return the data directory recorded when this process attached to the sidecar.
    fn active_data_dir(&self) -> Option<PathBuf> {
        self.data_dir.lock().ok().and_then(|guard| guard.clone())
    }
}

/// Stable id this frontend uses for backend instance registration.
#[tauri::command]
pub fn backend_instance_id(app: AppHandle) -> Result<String, String> {
    let state = app.state::<ServerProcess>();
    let mut guard = state.instance_id.lock().map_err(|e| e.to_string())?;
    if let Some(id) = guard.as_ref() {
        return Ok(id.clone());
    }
    let id = uuid::Uuid::new_v4().to_string();
    *guard = Some(id.clone());
    Ok(id)
}

/// Locate the sidecar: an explicit override, then the packaged resource, then
/// the source-tree copy used by local development.
fn binary_path(app: &AppHandle) -> Result<(PathBuf, bool), String> {
    if let Ok(explicit) = std::env::var("REDUX_SERVER_BIN") {
        let path = PathBuf::from(explicit);
        if path.is_file() {
            return Ok((path, false));
        }
    }

    let executable = std::env::current_exe()
        .map_err(|error| format!("Could not locate the application: {error}"))?;
    let executable_dir = executable
        .parent()
        .ok_or_else(|| "Could not locate the application directory.".to_owned())?;
    let names: &[&str] = if cfg!(windows) {
        &["redux-service.exe", "redux-service"]
    } else {
        &["redux-service"]
    };
    let mut candidates = Vec::new();
    for name in names {
        if let Ok(resource_dir) = app.path().resource_dir() {
            candidates.push(resource_dir.join("resources").join(name));
        }
        candidates.push(executable_dir.join("resources").join(name));
        candidates.push(executable_dir.join(name));
        candidates.push(
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("resources")
                .join(name),
        );
    }
    if let Some(path) = candidates.iter().find(|candidate| candidate.is_file()) {
        return Ok((path.clone(), false));
    }
    let searched = candidates
        .iter()
        .map(|candidate| candidate.display().to_string())
        .collect::<Vec<_>>()
        .join("；");
    Err(format!(
        "Backend helper not found. Checked: {searched}. Confirm the installer contains resources/redux-service."
    ))
}

/// Resolve the database path this process would use.
pub(crate) fn expected_db_path(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(explicit) = std::env::var_os("REDUX_SERVER_DB") {
        return Ok(PathBuf::from(explicit));
    }
    Ok(crate::storage::data_dir(app)?.join("redux.db"))
}

/// Resolve the directory containing the sidecar's endpoint files (such as
/// `preferences-endpoint.json`), which the Go service writes beside the active
/// SQLite database rather than always inside the default app data directory.
fn token_dir_for_db(expected_db: &Path, fallback_data_dir: &Path) -> PathBuf {
    let resolved_db = if expected_db.is_absolute() {
        expected_db.to_path_buf()
    } else if let Ok(cwd) = std::env::current_dir() {
        cwd.join(expected_db)
    } else {
        expected_db.to_path_buf()
    };
    resolved_db
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| fallback_data_dir.to_path_buf())
}

/// A documentation candidate is usable when it carries the SPA shell.
fn docs_site_dir(path: &Path) -> Option<PathBuf> {
    path.join("index.html")
        .is_file()
        .then(|| path.to_path_buf())
}

/// Select the documentation directory: the explicit override wins, then the
/// packaged resource, then the repository copy used by development launches.
/// An explicit override that is not a usable site disables /docs instead of
/// falling back silently.
fn choose_docs_dir(
    explicit: Option<&Path>,
    resource: Option<&Path>,
    development: Option<&Path>,
) -> Option<PathBuf> {
    if let Some(path) = explicit {
        return docs_site_dir(path);
    }
    resource
        .and_then(docs_site_dir)
        .or_else(|| development.and_then(docs_site_dir))
}

/// Candidate `<ancestor>/docs-site-dist` paths for a development executable.
fn ancestor_docs_candidates(start: &Path) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    let mut cursor = Some(start);
    for _ in 0..5 {
        let Some(directory) = cursor else {
            break;
        };
        candidates.push(directory.join(DOCS_RESOURCE_DIR));
        cursor = directory.parent();
    }
    candidates
}

/// Locate the repository documentation bundle for a development launch.
fn development_docs_dir() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(root) = Path::new(env!("CARGO_MANIFEST_DIR")).parent() {
        candidates.push(root.join(DOCS_RESOURCE_DIR));
    }
    if let Ok(executable) = std::env::current_exe() {
        if let Some(directory) = executable.parent() {
            candidates.extend(ancestor_docs_candidates(directory));
        }
    }
    candidates
        .into_iter()
        .find_map(|candidate| docs_site_dir(&candidate))
}

/// Resolve the documentation directory this launch should serve and record one
/// lifecycle line when the surface is unavailable.
fn resolve_docs_dir(app: &AppHandle, data_dir: &Path) -> Option<PathBuf> {
    let explicit = std::env::var_os(DOCS_DIR_ENV)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from);
    let resource = app
        .path()
        .resource_dir()
        .ok()
        .map(|directory| directory.join(DOCS_RESOURCE_DIR));
    let development = development_docs_dir();
    let resolved = choose_docs_dir(
        explicit.as_deref(),
        resource.as_deref(),
        development.as_deref(),
    );
    match (&resolved, &explicit) {
        (Some(directory), _) => append_log(
            data_dir,
            &format!("serving documentation from {}", directory.display()),
        ),
        (None, Some(directory)) => append_log(
            data_dir,
            &format!(
                "documentation site missing at {}; /docs stays disabled",
                directory.display()
            ),
        ),
        (None, None) => append_log(
            data_dir,
            "documentation site not found; /docs stays disabled",
        ),
    }
    resolved
}

/// Compare two paths after canonicalisation; Windows compares case-insensitively.
fn same_path(left: &std::path::Path, right: &std::path::Path) -> bool {
    let left = std::fs::canonicalize(left).unwrap_or_else(|_| left.to_path_buf());
    let right = std::fs::canonicalize(right).unwrap_or_else(|_| right.to_path_buf());
    if cfg!(windows) {
        left.to_string_lossy()
            .eq_ignore_ascii_case(&right.to_string_lossy())
    } else {
        left == right
    }
}

/// Whether a health payload names the database this process would use.
fn health_matches_db(health: &serde_json::Value, expected: &std::path::Path) -> bool {
    health["db"]
        .as_str()
        .is_some_and(|path| same_path(std::path::Path::new(path), expected))
}

/// Whether a health payload reports the version this frontend was built with.
fn health_matches_version(health: &serde_json::Value, expected: &str) -> bool {
    health["version"].as_str() == Some(expected)
}

/// Whether a running sidecar can serve the documentation surface this launch
/// needs. A launch without a usable docs directory accepts either state.
fn docs_reuse_matches(health: &serde_json::Value, docs_requested: bool) -> bool {
    !docs_requested || health["docs"].as_bool() == Some(true)
}

/// Version text for diagnostics; older payloads predate the field.
fn health_version(health: &serde_json::Value) -> &str {
    health["version"]
        .as_str()
        .filter(|version| !version.is_empty())
        .unwrap_or("unknown")
}

/// Bound AI / MCP port reported by a health payload.
fn health_ai_port(health: &serde_json::Value) -> Option<u16> {
    health["aiPort"]
        .as_u64()
        .and_then(|port| u16::try_from(port).ok())
}

/// Whether a health payload reports the AI / MCP port this host expects.
fn health_matches_ai_port(health: &serde_json::Value, expected: u16) -> bool {
    if expected == 0 {
        return true;
    }
    health_ai_port(health) == Some(expected)
}

/// Bound room port reported by a health payload, preferring the top-level field
/// and falling back to the nested collaboration object.
fn health_collab_port(health: &serde_json::Value) -> Option<u16> {
    health["collabPort"]
        .as_u64()
        .or_else(|| health["collab"]["port"].as_u64())
        .and_then(|port| u16::try_from(port).ok())
}

/// Whether a health payload reports the room port this host expects. A zero
/// port is accepted only when collaboration is explicitly enabled but degraded,
/// because an occupied room port must not stop the main service.
fn health_matches_collab_port(health: &serde_json::Value, expected: u16) -> bool {
    match health_collab_port(health) {
        Some(actual) if actual == expected => true,
        Some(0) => {
            expected != 0 && health["collab"]["enabled"] == true && health["collab"]["ok"] == false
        }
        _ => false,
    }
}

/// Whether a health payload reports the collaboration listener as degraded.
fn health_collab_degraded(health: &serde_json::Value) -> bool {
    health["collab"]["enabled"] == true && health["collab"]["ok"] == false
}

/// Check the single readiness line emitted by a freshly spawned sidecar.
///
/// Returns whether the room listener is degraded. A version or identity mismatch
/// is an error because the binary beside this app is not the one it was built
/// against.
fn readiness_matches(
    readiness: &serde_json::Value,
    expected_db: &Path,
    expected_version: &str,
    expected_port: u16,
    expected_ai_port: u16,
    expected_collab_port: u16,
) -> Result<bool, String> {
    if readiness["event"].as_str() != Some("listening") {
        return Err("Backend readiness line does not report a listening event.".into());
    }
    if readiness["name"].as_str() != Some(SERVICE_NAME)
        || readiness["api"].as_u64() != Some(SERVICE_API)
    {
        return Err("Backend readiness line names a different service or API version.".into());
    }
    if !health_matches_version(readiness, expected_version) {
        return Err(format!(
            "Backend reported version {} but this app is {expected_version}.",
            health_version(readiness)
        ));
    }
    if readiness["port"].as_u64() != Some(u64::from(expected_port)) {
        return Err(format!(
            "Backend bound port {} instead of {expected_port}.",
            readiness["port"]
        ));
    }
    if readiness["aiPort"].as_u64() != Some(u64::from(expected_ai_port)) {
        return Err(format!(
            "Backend bound AI port {} instead of {expected_ai_port}.",
            readiness["aiPort"]
        ));
    }
    match readiness["db"].as_str() {
        Some(path) if same_path(Path::new(path), expected_db) => {}
        _ => {
            return Err(format!(
                "Backend opened database {} instead of {}.",
                readiness["db"],
                expected_db.display()
            ))
        }
    }
    let actual_collab = health_collab_port(readiness).unwrap_or(0);
    if expected_collab_port != 0 && actual_collab != expected_collab_port {
        if actual_collab == 0 {
            return Ok(true);
        }
        return Err(format!(
            "Backend bound collaboration port {actual_collab} instead of {expected_collab_port}."
        ));
    }
    Ok(false)
}

/// Append a host-side lifecycle line to the sidecar log.
fn append_log(data_dir: &Path, message: &str) {
    let log_dir = data_dir.join("logs");
    if std::fs::create_dir_all(&log_dir).is_err() {
        return;
    }
    if let Ok(mut log) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_dir.join("backend.log"))
    {
        let _ = writeln!(log, "desktop: {message}");
    }
}

/// Read the sidecar's per-process write token and header from
/// `preferences-endpoint.json` inside `data_dir`.
fn read_internal_write_token(data_dir: &Path) -> Option<(String, String)> {
    let raw = std::fs::read_to_string(data_dir.join(PREFERENCES_ENDPOINT_FILE)).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let token = value["token"].as_str()?.trim();
    if token.is_empty() || token.contains('\r') || token.contains('\n') {
        return None;
    }
    let header = value["header"]
        .as_str()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or(DEFAULT_INTERNAL_WRITE_TOKEN_HEADER);
    if header.contains('\r') || header.contains('\n') || header.contains(':') {
        return None;
    }
    Some((header.to_owned(), token.to_owned()))
}

/// Ask the sidecar to run its graceful shutdown path through the loopback
/// control route. Returns false when the request was not accepted.
fn request_shutdown(addr: SocketAddr, data_dir: Option<&Path>) -> bool {
    let auth = data_dir.and_then(read_internal_write_token);
    let headers: Vec<(&str, &str)> = auth
        .as_ref()
        .map(|(header, token)| vec![(header.as_str(), token.as_str())])
        .unwrap_or_default();
    post_json_with_headers(addr, "/api/shutdown", &serde_json::json!({}), &headers)
        .is_some_and(|value| value["ok"] == true && value["shuttingDown"] == true)
}

/// Wait until nothing accepts connections on the service port.
fn wait_for_listener_close(addr: SocketAddr, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_err() {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(SHUTDOWN_POLL);
    }
}

/// Wait until the child exits without terminating it.
fn wait_for_child_exit(child: &mut Child, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Ok(None) => {}
            Err(_) => return false,
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(SHUTDOWN_POLL);
    }
}

/// Request a graceful stop, wait for it, and terminate only after a timeout.
fn stop_child(addr: SocketAddr, data_dir: Option<&Path>, child: &mut Child) {
    let requested = request_shutdown(addr, data_dir);
    if wait_for_child_exit(child, SHUTDOWN_TIMEOUT) {
        return;
    }
    if !requested {
        let _ = request_shutdown(addr, data_dir);
        if wait_for_child_exit(child, Duration::from_millis(500)) {
            return;
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Reuse a matching sidecar, or stop a stale version so the caller can spawn
/// the current one. Returns true when the existing process should be reused.
#[allow(clippy::too_many_arguments)]
fn reuse_existing_backend(
    health: &serde_json::Value,
    expected_db: &Path,
    expected_version: &str,
    expected_port: u16,
    expected_ai_port: u16,
    expected_collab_port: u16,
    docs_requested: bool,
    addr: SocketAddr,
    data_dir: &Path,
) -> Result<bool, String> {
    if !health_matches_db(health, expected_db) {
        return Err(format!(
            "Backend port {expected_port} is already in use by another Redux database profile. This launch will not switch ports automatically. Start the next copy with --backend-port=<different-port>, or change the Backend port setting, then retry."
        ));
    }
    let version_matches = health_matches_version(health, expected_version);
    let ai_matches = health_matches_ai_port(health, expected_ai_port);
    let collab_matches = health_matches_collab_port(health, expected_collab_port);
    let docs_matches = docs_reuse_matches(health, docs_requested);
    if version_matches && ai_matches && collab_matches && docs_matches {
        if health_collab_degraded(health) {
            append_log(
                data_dir,
                "reusing degraded backend: collaboration listener is unavailable",
            );
        }
        return Ok(true);
    }
    let actual_version = health_version(health);
    let actual_ai = health_ai_port(health)
        .map(|port| port.to_string())
        .unwrap_or_else(|| "unknown".to_owned());
    let actual_collab = health_collab_port(health)
        .map(|port| port.to_string())
        .unwrap_or_else(|| "unknown".to_owned());
    let reason = if !version_matches {
        format!("version {actual_version:?} does not match app {expected_version:?}")
    } else if !ai_matches {
        format!("AI port {actual_ai} does not match app {expected_ai_port}")
    } else if !collab_matches {
        format!("collaboration port {actual_collab} does not match app {expected_collab_port}")
    } else {
        "the running backend does not serve the documentation site".to_owned()
    };
    let token_dir = token_dir_for_db(expected_db, data_dir);
    append_log(data_dir, &format!("restarting backend: {reason}"));
    if !request_shutdown(addr, Some(&token_dir)) {
        return Err(format!(
            "Backend {actual_version} (AI port {actual_ai}, collaboration port {actual_collab}) cannot be reused by this app ({expected_version}, AI port {expected_ai_port}, collaboration port {expected_collab_port}): {reason}. It did not accept a shutdown request. Close every Redux window and retry."
        ));
    }
    if !wait_for_listener_close(addr, SHUTDOWN_TIMEOUT) {
        return Err(format!(
            "Backend {actual_version} did not stop within {} seconds. Close every Redux window and retry.",
            SHUTDOWN_TIMEOUT.as_secs()
        ));
    }
    Ok(false)
}

/// Configure the sidecar with its loopback ports, collaboration store, and the
/// optional documentation directory.
fn configure_sidecar(
    command: &mut Command,
    data_dir: &Path,
    docs_dir: Option<&Path>,
    ports: &RuntimePorts,
) {
    let backend_port = ports.backend_port.to_string();
    let ai_port = ports.ai_port.to_string();
    let collab_port = ports.collab_port.to_string();
    command
        .args([
            "--port",
            &backend_port,
            "--ai-port",
            &ai_port,
            "--host",
            "127.0.0.1",
        ])
        .args(["--collab-port", &collab_port, "--collab-host", "127.0.0.1"])
        .arg("--collab-data")
        .arg(data_dir.join("collaboration"));
    if let Some(directory) = docs_dir {
        command.arg("--docs-dir").arg(directory);
    }
}

/// Spawn the sidecar and record it on the app handle.
pub fn start(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<ServerProcess>();
    let mut guard = state.child.lock().map_err(|e| e.to_string())?;
    if let Some(child) = guard.as_mut() {
        if child.try_wait().map_err(|e| e.to_string())?.is_none() {
            return Ok(());
        }
        *guard = None;
    }
    let data_dir = crate::storage::data_dir(app)?;
    let ports = read_runtime_ports_file(app)?;
    let expected_db = expected_db_path(app)?;
    let token_dir = token_dir_for_db(&expected_db, &data_dir);
    let expected_version = app.package_info().version.to_string();
    let expected_port = ports.backend_port;
    let expected_ai_port = ports.ai_port;
    let expected_collab_port = ports.collab_port;
    let docs_dir = resolve_docs_dir(app, &data_dir);
    let docs_requested = docs_dir.is_some();
    let addr: SocketAddr = format!("127.0.0.1:{}", ports.backend_port).parse().unwrap();
    if let Some(health) = read_health(addr) {
        if reuse_existing_backend(
            &health,
            &expected_db,
            &expected_version,
            expected_port,
            expected_ai_port,
            expected_collab_port,
            docs_requested,
            addr,
            &data_dir,
        )? {
            state.record_active_runtime(&ports, &token_dir);
            return Ok(());
        }
    } else if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok() {
        // Wait briefly for a sidecar that is still starting.
        let mut settled = false;
        for _ in 0..10 {
            if let Some(health) = read_health(addr) {
                if reuse_existing_backend(
                    &health,
                    &expected_db,
                    &expected_version,
                    expected_port,
                    expected_ai_port,
                    expected_collab_port,
                    docs_requested,
                    addr,
                    &data_dir,
                )? {
                    state.record_active_runtime(&ports, &token_dir);
                    return Ok(());
                }
                settled = true;
                break;
            }
            if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_err() {
                settled = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        if !settled {
            return Err(format!(
                "Backend port {} is already in use by another program. This launch will not switch ports automatically. Start the next copy with --backend-port=<different-port>, or change the Backend port setting, then retry.",
                ports.backend_port
            ));
        }
    }
    let (path, _) = binary_path(app)?;
    crate::storage::ensure_executable(&path)
        .map_err(|error| format!("Backend is not executable: {error}"))?;
    let log_dir = data_dir.join("logs");
    std::fs::create_dir_all(&log_dir).map_err(|e| e.to_string())?;
    // Append so a restart reason written before this spawn stays in the log.
    let log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_dir.join("backend.log"))
        .map_err(|e| e.to_string())?;
    let mut command = Command::new(&path);
    if std::env::var_os("REDUX_SERVER_DB").is_none() {
        command.arg("--db").arg(data_dir.join("redux.db"));
    }
    configure_sidecar(&mut command, &data_dir, docs_dir.as_deref(), &ports);
    command
        .env("REDUX_PARENT_PID", std::process::id().to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::from(log));
    #[cfg(windows)]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW: no console flashes.
    let mut child = command
        .spawn()
        .map_err(|e| format!("Backend failed to start: {e}"))?;
    let readiness = match read_readiness(&mut child, READINESS_TIMEOUT) {
        Ok(readiness) => readiness,
        Err(error) => {
            append_log(&data_dir, &format!("backend startup failed: {error}"));
            stop_child(addr, Some(&token_dir), &mut child);
            return Err(error);
        }
    };
    let degraded = match readiness_matches(
        &readiness,
        &expected_db,
        &expected_version,
        expected_port,
        expected_ai_port,
        expected_collab_port,
    ) {
        Ok(degraded) => degraded,
        Err(error) => {
            append_log(&data_dir, &format!("backend startup rejected: {error}"));
            stop_child(addr, Some(&token_dir), &mut child);
            return Err(error);
        }
    };
    if degraded {
        append_log(
            &data_dir,
            "backend started with a degraded collaboration listener",
        );
    }
    state.record_active_runtime(&ports, &token_dir);
    *guard = Some(child);
    Ok(())
}

/// Read the single readiness line a freshly spawned sidecar prints before it
/// starts serving requests.
fn read_readiness(child: &mut Child, timeout: Duration) -> Result<serde_json::Value, String> {
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Backend did not expose a readiness pipe.".to_owned())?;
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let result = reader.read_line(&mut line).map(|_| line);
        let _ = sender.send(result);
    });
    let line = match receiver.recv_timeout(timeout) {
        Ok(Ok(line)) => line,
        Ok(Err(error)) => return Err(format!("Could not read backend readiness line: {error}")),
        Err(mpsc::RecvTimeoutError::Timeout) => {
            return Err(format!(
                "Backend did not report readiness within {} seconds.",
                timeout.as_secs()
            ))
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            return Err("Backend readiness reader stopped unexpectedly.".into())
        }
    };
    if line.trim().is_empty() {
        return Err("Backend exited before reporting readiness.".into());
    }
    serde_json::from_str(line.trim())
        .map_err(|error| format!("Backend readiness line is not valid JSON: {error}"))
}

/// Read `/api/health` and accept any payload from the expected service
/// identity, including one whose collaboration listener is degraded.
fn read_health(addr: SocketAddr) -> Option<serde_json::Value> {
    let Ok(mut socket) = TcpStream::connect_timeout(&addr, Duration::from_millis(200)) else {
        return None;
    };
    let _ = socket.set_read_timeout(Some(Duration::from_millis(300)));
    let _ = socket.set_write_timeout(Some(Duration::from_millis(300)));
    if socket
        .write_all(b"GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .is_err()
    {
        return None;
    }
    let mut response = String::new();
    if socket.take(16384).read_to_string(&mut response).is_err() {
        return None;
    }
    let (headers, body) = response.split_once("\r\n\r\n")?;
    if !headers.starts_with("HTTP/1.1 200 ") && !headers.starts_with("HTTP/1.0 200 ") {
        return None;
    }
    let value = serde_json::from_str::<serde_json::Value>(body).ok()?;
    (value["name"].as_str() == Some(SERVICE_NAME) && value["api"].as_u64() == Some(SERVICE_API))
        .then_some(value)
}

/// Whether the service identity answers a health probe.
fn healthy(addr: SocketAddr) -> bool {
    read_health(addr).is_some()
}

/// Number of frontends registered with the service, or zero when unknown.
fn active_instance_count(addr: SocketAddr) -> usize {
    read_health(addr)
        .and_then(|value| value["instances"].as_u64())
        .unwrap_or(0) as usize
}

/// Send one small JSON request over loopback with optional headers and decode a 200 response.
fn post_json_with_headers(
    addr: SocketAddr,
    path: &str,
    body: &serde_json::Value,
    extra_headers: &[(&str, &str)],
) -> Option<serde_json::Value> {
    let payload = body.to_string();
    let mut header_lines = String::new();
    for (name, value) in extra_headers {
        header_lines.push_str(name);
        header_lines.push_str(": ");
        header_lines.push_str(value);
        header_lines.push_str("\r\n");
    }
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nx-redux-client: 1\r\n{header_lines}Content-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    );
    let mut socket = TcpStream::connect_timeout(&addr, Duration::from_millis(500)).ok()?;
    let _ = socket.set_read_timeout(Some(Duration::from_millis(1_000)));
    let _ = socket.set_write_timeout(Some(Duration::from_millis(1_000)));
    socket.write_all(request.as_bytes()).ok()?;
    let mut response = String::new();
    socket.take(16384).read_to_string(&mut response).ok()?;
    let (headers, body) = response.split_once("\r\n\r\n")?;
    if !headers.starts_with("HTTP/1.1 200 ") && !headers.starts_with("HTTP/1.0 200 ") {
        return None;
    }
    serde_json::from_str(body).ok()
}

/// Send one small JSON request over loopback and decode a 200 response.
fn post_json(addr: SocketAddr, path: &str, body: &serde_json::Value) -> Option<serde_json::Value> {
    post_json_with_headers(addr, path, body, &[])
}

/// The loading screen awaits this command. Retrying restarts an exited sidecar.
#[tauri::command]
pub async fn start_backend(app: AppHandle) -> Result<(), BackendStartupFailure> {
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut last_error = None;
        for attempt in 0..STARTUP_ATTEMPTS {
            let launch = (|| {
                start(&app)?;
                let port = app
                    .state::<ServerProcess>()
                    .active_backend_port()
                    .unwrap_or_else(|| {
                        read_runtime_ports_file(&app)
                            .map(|ports| ports.backend_port)
                            .unwrap_or(DEFAULT_BACKEND_PORT)
                    });
                let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
                let deadline = Instant::now() + Duration::from_secs(15);
                loop {
                    if healthy(addr) {
                        return Ok(());
                    }
                    let state = app.state::<ServerProcess>();
                    let mut guard = state.child.lock().map_err(|e| e.to_string())?;
                    if let Some(child) = guard.as_mut() {
                        if let Some(code) = child.try_wait().map_err(|e| e.to_string())? {
                            return Err(format!(
                                "Backend exited early ({code}). See backend.log for details."
                            ));
                        }
                    }
                    drop(guard);
                    if Instant::now() >= deadline {
                        stop(&app);
                        return Err(
                            "Backend health check timed out after 15 seconds. See backend.log and retry."
                                .into(),
                        );
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
            })();
            match launch {
                Ok(()) => return Ok(()),
                Err(error) => {
                    let retryable = is_transient_startup_failure(&error);
                    last_error = Some(error);
                    if !retryable || attempt + 1 >= STARTUP_ATTEMPTS {
                        break;
                    }
                    if let Ok(data_dir) = crate::storage::data_dir(&app) {
                        append_log(
                            &data_dir,
                            &format!(
                                "backend startup attempt {} failed; retrying after {}ms",
                                attempt + 1,
                                startup_retry_delay(attempt).as_millis()
                            ),
                        );
                    }
                    std::thread::sleep(startup_retry_delay(attempt));
                }
            }
        }
        Err(last_error.unwrap_or_else(|| "Backend startup failed.".to_owned()))
    })
    .await
    .map_err(|error| classify_startup_error(error.to_string()))?;
    result.map_err(classify_startup_error)
}

/// Stop the sidecar on exit when no other frontend is still using it. The
/// shutdown request drains the HTTP server, collaboration flush, and SQLite
/// close before the host falls back to terminating the process.
pub fn stop(app: &AppHandle) {
    let state = app.try_state::<ServerProcess>();
    let port = state
        .as_ref()
        .and_then(|process| process.active_backend_port())
        .or_else(|| {
            read_runtime_ports_file(app)
                .ok()
                .map(|value| value.backend_port)
        })
        .unwrap_or(DEFAULT_BACKEND_PORT);
    let data_dir = state
        .as_ref()
        .and_then(|process| process.active_data_dir())
        .or_else(|| {
            let fallback = crate::storage::data_dir(app).ok();
            match (expected_db_path(app).ok(), fallback) {
                (Some(db), Some(dir)) => Some(token_dir_for_db(&db, &dir)),
                (Some(db), None) => token_dir_for_db(&db, Path::new(".")).into(),
                (None, dir) => dir,
            }
        });
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    let mut remaining = None;
    if let Some(state) = state.as_ref() {
        if let Ok(guard) = state.instance_id.lock() {
            if let Some(id) = guard.as_ref() {
                remaining = post_json(
                    addr,
                    "/api/instances/leave",
                    &serde_json::json!({ "id": id }),
                )
                .and_then(|value| value["remaining"].as_u64())
                .map(|value| value as usize);
            }
        }
    }
    let shared = remaining.unwrap_or_else(|| active_instance_count(addr)) > 0;
    if let Some(state) = state {
        if shared {
            if let Ok(mut keep) = state.keep_alive.lock() {
                *keep = true;
            }
            return;
        }
        if let Ok(mut guard) = state.child.lock() {
            if let Some(mut child) = guard.take() {
                stop_child(addr, data_dir.as_deref(), &mut child);
            }
        }
    }
}

impl Drop for ServerProcess {
    fn drop(&mut self) {
        if self.keep_alive.get_mut().map(|keep| *keep).unwrap_or(false) {
            return;
        }
        let port = self
            .active_ports
            .get_mut()
            .ok()
            .and_then(|guard| guard.as_ref().map(|ports| ports.backend_port))
            .unwrap_or(DEFAULT_BACKEND_PORT);
        let data_dir = self.data_dir.get_mut().ok().and_then(|guard| guard.clone());
        let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
        if let Ok(guard) = self.child.get_mut() {
            if let Some(mut child) = guard.take() {
                stop_child(addr, data_dir.as_deref(), &mut child);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transient_backend_startup_failures_are_retryable() {
        assert!(is_transient_startup_failure(
            "Backend health check timed out after 15 seconds."
        ));
        assert!(is_transient_startup_failure(
            "Backend exited early (exit status: 1)."
        ));
        assert!(is_transient_startup_failure(
            "Backend exited before reporting readiness."
        ));
        assert!(!is_transient_startup_failure(
            "Backend port 47821 is already in use by another program."
        ));
        assert!(!is_transient_startup_failure(
            "Backend reported version 1.0.0-old but this app is 1.0.0-new."
        ));
        assert!(!is_transient_startup_failure(
            "Could not open SQLite database."
        ));
    }

    #[test]
    fn startup_retry_backoff_doubles_for_each_retry() {
        assert_eq!(startup_retry_delay(0), Duration::from_millis(250));
        assert_eq!(startup_retry_delay(1), Duration::from_millis(500));
        assert_eq!(startup_retry_delay(2), Duration::from_millis(1_000));
    }

    #[test]
    fn startup_retry_policy_makes_three_total_attempts() {
        assert_eq!(STARTUP_ATTEMPTS, 3);
        assert_eq!(STARTUP_ATTEMPTS - 1, 2);
    }

    /// Build a minimal health payload for version matching tests.
    fn health(version: Option<&str>) -> serde_json::Value {
        match version {
            Some(version) => serde_json::json!({ "version": version }),
            None => serde_json::json!({}),
        }
    }

    #[test]
    fn health_version_requires_an_exact_match() {
        let expected = "1.0.0-a6";
        assert!(health_matches_version(&health(Some(expected)), expected));
        assert!(!health_matches_version(&health(Some("1.0.0-a5")), expected));
        assert!(!health_matches_version(&health(None), expected));
    }

    #[test]
    fn missing_health_version_reads_as_unknown() {
        assert_eq!(health_version(&health(None)), "unknown");
        assert_eq!(health_version(&health(Some(""))), "unknown");
        assert_eq!(health_version(&health(Some("1.0.0"))), "1.0.0");
    }

    #[test]
    fn desktop_launch_arguments_override_persisted_ports_without_persisting() {
        let overrides = parse_runtime_port_args([
            "rpe-redux.exe",
            "--backend-port",
            "48121",
            "--ai-port=48122",
            "--frontend-port",
            "4174",
            "--collab-port",
            "48130",
        ])
        .unwrap();
        assert_eq!(
            overrides,
            RuntimePortOverrides {
                frontend: Some(4174),
                backend: Some(48121),
                ai: Some(48122),
                collab: Some(48130),
            }
        );
    }

    #[test]
    fn desktop_launch_arguments_reject_invalid_ports() {
        assert!(parse_runtime_port_args(["--backend-port=0"]).is_err());
        assert!(parse_runtime_port_args(["--backend-port", "not-a-port"]).is_err());
        assert!(parse_runtime_port_args(["--backend-port"]).is_err());
        assert!(parse_runtime_port_args(["--collab-port=0"]).is_err());
    }

    #[test]
    fn legacy_runtime_ports_default_the_collab_port() {
        let parsed: RuntimePorts =
            serde_json::from_str(r#"{"frontendPort":4173,"backendPort":47821,"aiPort":47822}"#)
                .unwrap();
        assert_eq!(parsed.collab_port, DEFAULT_COLLAB_PORT);
    }

    /// Build a health payload with the top-level and nested room port fields.
    fn collab_health(port: u16, enabled: bool, ok: bool) -> serde_json::Value {
        serde_json::json!({
            "version": "1.0.0-a6",
            "collabPort": port,
            "collab": { "enabled": enabled, "ok": ok, "port": port },
        })
    }

    #[test]
    fn health_collab_port_requires_the_expected_binding() {
        assert!(health_matches_collab_port(
            &collab_health(47830, true, true),
            47830
        ));
        assert!(!health_matches_collab_port(
            &collab_health(47831, true, true),
            47830
        ));
        let mut nested = collab_health(47831, true, true);
        nested.as_object_mut().unwrap().remove("collabPort");
        nested["collab"]["port"] = serde_json::json!(47830);
        assert!(health_matches_collab_port(&nested, 47830));
    }

    #[test]
    fn degraded_collab_port_zero_is_reusable_only_when_marked() {
        assert!(health_matches_collab_port(
            &collab_health(0, true, false),
            47830
        ));
        assert!(!health_matches_collab_port(
            &collab_health(0, true, true),
            47830
        ));
        assert!(!health_matches_collab_port(
            &collab_health(0, false, false),
            47830
        ));
        assert!(!health_matches_collab_port(
            &serde_json::json!({ "version": "1.0.0-a6" }),
            47830
        ));
    }

    /// Build a minimal readiness line for the startup contract tests.
    fn readiness() -> serde_json::Value {
        serde_json::json!({
            "event": "listening",
            "name": SERVICE_NAME,
            "api": SERVICE_API,
            "port": 47821,
            "aiPort": 47822,
            "db": "redux.db",
            "version": "1.0.0-a6",
            "collabPort": 47830,
        })
    }

    #[test]
    fn readiness_requires_identity_version_database_and_ports() {
        let db = Path::new("redux.db");
        assert_eq!(
            readiness_matches(&readiness(), db, "1.0.0-a6", 47821, 47822, 47830),
            Ok(false)
        );

        let mut wrong_name = readiness();
        wrong_name["name"] = serde_json::json!("other-server");
        assert!(readiness_matches(&wrong_name, db, "1.0.0-a6", 47821, 47822, 47830).is_err());

        let mut wrong_version = readiness();
        wrong_version["version"] = serde_json::json!("1.0.0-a5");
        assert!(readiness_matches(&wrong_version, db, "1.0.0-a6", 47821, 47822, 47830).is_err());

        let mut wrong_port = readiness();
        wrong_port["port"] = serde_json::json!(47822);
        assert!(readiness_matches(&wrong_port, db, "1.0.0-a6", 47821, 47822, 47830).is_err());

        let mut wrong_collab = readiness();
        wrong_collab["collabPort"] = serde_json::json!(47831);
        assert!(readiness_matches(&wrong_collab, db, "1.0.0-a6", 47821, 47822, 47830).is_err());
    }

    #[test]
    fn readiness_accepts_a_degraded_collab_listener() {
        let mut degraded = readiness();
        degraded["collabPort"] = serde_json::json!(0);
        assert_eq!(
            readiness_matches(
                &degraded,
                Path::new("redux.db"),
                "1.0.0-a6",
                47821,
                47822,
                47830
            ),
            Ok(true)
        );
    }

    /// Create one documentation bundle with its SPA shell.
    fn docs_site(root: &Path, name: &str) -> PathBuf {
        let directory = root.join(name);
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(directory.join("index.html"), "<!doctype html>").unwrap();
        directory
    }

    #[test]
    fn docs_directory_requires_the_index_shell() {
        let temp = tempfile::tempdir().unwrap();
        let empty = temp.path().join("empty");
        std::fs::create_dir_all(&empty).unwrap();
        assert_eq!(docs_site_dir(&empty), None);
        std::fs::write(empty.join("index.html"), "<!doctype html>").unwrap();
        assert_eq!(docs_site_dir(&empty), Some(empty.clone()));
    }

    #[test]
    fn docs_directory_priority_prefers_override_then_resource_then_development() {
        let temp = tempfile::tempdir().unwrap();
        let explicit = docs_site(temp.path(), "explicit");
        let resource = docs_site(temp.path(), "resource");
        let development = docs_site(temp.path(), "development");

        assert_eq!(
            choose_docs_dir(Some(&explicit), Some(&resource), Some(&development)),
            Some(explicit.clone())
        );
        assert_eq!(
            choose_docs_dir(None, Some(&resource), Some(&development)),
            Some(resource.clone())
        );
        assert_eq!(
            choose_docs_dir(None, None, Some(&development)),
            Some(development.clone())
        );
        assert_eq!(choose_docs_dir(None, None, None), None);
    }

    #[test]
    fn explicit_docs_override_disables_docs_instead_of_falling_back() {
        let temp = tempfile::tempdir().unwrap();
        let missing = temp.path().join("missing");
        let resource = docs_site(temp.path(), "resource");
        assert_eq!(choose_docs_dir(Some(&missing), Some(&resource), None), None);
    }

    #[test]
    fn ancestor_docs_candidates_walk_up_from_the_executable() {
        let temp = tempfile::tempdir().unwrap();
        let executable_dir = temp.path().join("target").join("debug");
        std::fs::create_dir_all(&executable_dir).unwrap();
        let docs = docs_site(temp.path(), DOCS_RESOURCE_DIR);

        let candidates = ancestor_docs_candidates(&executable_dir);
        assert_eq!(candidates[0], executable_dir.join(DOCS_RESOURCE_DIR));
        assert!(candidates.contains(&docs));
    }

    #[test]
    fn sidecar_arguments_include_docs_only_when_resolved() {
        let data_dir = Path::new("user-data");
        let docs_dir = Path::new("bundle/docs-site-dist");
        let ports = RuntimePorts::default();
        let mut command = Command::new("sidecar");
        configure_sidecar(&mut command, data_dir, Some(docs_dir), &ports);
        let args = command
            .get_args()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect::<Vec<_>>();
        assert!(args
            .windows(2)
            .any(|pair| pair[0] == "--docs-dir" && pair[1] == "bundle/docs-site-dist"));
        assert!(args
            .windows(2)
            .any(|pair| pair[0] == "--port" && pair[1] == ports.backend_port.to_string()));
        assert!(args.windows(2).any(|pair| {
            pair[0] == "--collab-port" && pair[1] == ports.collab_port.to_string()
        }));

        let mut bare = Command::new("sidecar");
        configure_sidecar(&mut bare, data_dir, None, &ports);
        assert!(!bare.get_args().any(|arg| arg == "--docs-dir"));
    }

    #[test]
    fn docs_reuse_requires_health_confirmation() {
        let available = serde_json::json!({ "docs": true });
        let missing = serde_json::json!({});
        let disabled = serde_json::json!({ "docs": false });

        assert!(docs_reuse_matches(&available, true));
        assert!(!docs_reuse_matches(&missing, true));
        assert!(!docs_reuse_matches(&disabled, true));
        assert!(docs_reuse_matches(&missing, false));
        assert!(docs_reuse_matches(&available, false));
    }

    #[test]
    fn health_ai_port_requires_the_expected_binding() {
        let matching = serde_json::json!({ "aiPort": 47822 });
        let mismatched = serde_json::json!({ "aiPort": 47825 });
        let zero = serde_json::json!({ "aiPort": 0 });
        let missing = serde_json::json!({});

        assert_eq!(health_ai_port(&matching), Some(47822));
        assert_eq!(health_ai_port(&missing), None);
        assert!(health_matches_ai_port(&matching, 47822));
        assert!(!health_matches_ai_port(&mismatched, 47822));
        assert!(!health_matches_ai_port(&zero, 47822));
        assert!(!health_matches_ai_port(&missing, 47822));
        assert!(health_matches_ai_port(&missing, 0));
    }

    #[test]
    fn read_internal_write_token_reads_header_and_defaults() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::write(
            temp.path().join(PREFERENCES_ENDPOINT_FILE),
            r#"{"version":1,"token":"secret-token","header":"X-Custom-Token"}"#,
        )
        .unwrap();
        assert_eq!(
            read_internal_write_token(temp.path()),
            Some(("X-Custom-Token".to_owned(), "secret-token".to_owned()))
        );

        std::fs::write(
            temp.path().join(PREFERENCES_ENDPOINT_FILE),
            r#"{"version":1,"token":"  default-header-token  ","header":""}"#,
        )
        .unwrap();
        assert_eq!(
            read_internal_write_token(temp.path()),
            Some((
                DEFAULT_INTERNAL_WRITE_TOKEN_HEADER.to_owned(),
                "default-header-token".to_owned()
            ))
        );
    }

    #[test]
    fn read_internal_write_token_rejects_malformed_or_unsafe_files() {
        let temp = tempfile::tempdir().unwrap();
        assert_eq!(read_internal_write_token(temp.path()), None);

        std::fs::write(temp.path().join(PREFERENCES_ENDPOINT_FILE), "not json").unwrap();
        assert_eq!(read_internal_write_token(temp.path()), None);

        std::fs::write(
            temp.path().join(PREFERENCES_ENDPOINT_FILE),
            r#"{"version":1,"token":"   "}"#,
        )
        .unwrap();
        assert_eq!(read_internal_write_token(temp.path()), None);

        std::fs::write(
            temp.path().join(PREFERENCES_ENDPOINT_FILE),
            r#"{"version":1,"token":"bad\r\ntoken"}"#,
        )
        .unwrap();
        assert_eq!(read_internal_write_token(temp.path()), None);

        std::fs::write(
            temp.path().join(PREFERENCES_ENDPOINT_FILE),
            r#"{"version":1,"token":"ok","header":"Bad:Header"}"#,
        )
        .unwrap();
        assert_eq!(read_internal_write_token(temp.path()), None);
    }

    #[test]
    fn server_process_records_active_runtime_ports_and_data_dir() {
        let process = ServerProcess::default();
        assert_eq!(process.active_backend_port(), None);
        assert_eq!(process.active_data_dir(), None);

        let ports = RuntimePorts {
            frontend_port: 4180,
            backend_port: 48821,
            ai_port: 48822,
            collab_port: 48830,
        };
        let dir = PathBuf::from("custom-data-dir");
        process.record_active_runtime(&ports, &dir);
        assert_eq!(process.active_backend_port(), Some(48821));
        assert_eq!(process.active_data_dir(), Some(dir));
    }

    #[test]
    fn request_shutdown_sends_internal_write_token_header() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::write(
            temp.path().join(PREFERENCES_ENDPOINT_FILE),
            r#"{"version":1,"token":"shutdown-secret","header":"X-Redux-Preference-Token"}"#,
        )
        .unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let read = stream.read(&mut buf).unwrap();
            let request = String::from_utf8_lossy(&buf[..read]).into_owned();
            let body = r#"{"ok":true,"shuttingDown":true}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            request
        });

        assert!(request_shutdown(addr, Some(temp.path())));
        let captured = handle.join().unwrap();
        assert!(captured.starts_with("POST /api/shutdown HTTP/1.1\r\n"));
        assert!(captured.contains("X-Redux-Preference-Token: shutdown-secret\r\n"));
    }

    #[test]
    fn token_dir_for_db_prefers_external_db_parent_over_data_dir() {
        let temp = tempfile::tempdir().unwrap();
        let data_dir = temp.path().join("app-data");
        let external_dir = temp.path().join("external-profile");
        let external_db = external_dir.join("custom.db");

        assert_eq!(token_dir_for_db(&external_db, &data_dir), external_dir);
        assert_eq!(
            token_dir_for_db(&data_dir.join("redux.db"), &data_dir),
            data_dir
        );
    }

    #[test]
    fn reuse_existing_backend_reads_shutdown_token_beside_external_db() {
        let temp = tempfile::tempdir().unwrap();
        let data_dir = temp.path().join("app-data");
        let external_dir = temp.path().join("external-db");
        std::fs::create_dir_all(&data_dir).unwrap();
        std::fs::create_dir_all(&external_dir).unwrap();
        let expected_db = external_dir.join("redux.db");
        std::fs::write(&expected_db, b"").unwrap();

        // Put a stale/wrong token in data_dir and the real token beside expected_db.
        std::fs::write(
            data_dir.join(PREFERENCES_ENDPOINT_FILE),
            r#"{"version":1,"token":"wrong-data-dir-token","header":"X-Redux-Preference-Token"}"#,
        )
        .unwrap();
        std::fs::write(
            external_dir.join(PREFERENCES_ENDPOINT_FILE),
            r#"{"version":1,"token":"external-db-secret","header":"X-Redux-Preference-Token"}"#,
        )
        .unwrap();

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let read = stream.read(&mut buf).unwrap();
            let request = String::from_utf8_lossy(&buf[..read]).into_owned();
            let authorized = request.contains("X-Redux-Preference-Token: external-db-secret\r\n");
            let (status, body) = if authorized {
                ("200 OK", r#"{"ok":true,"shuttingDown":true}"#)
            } else {
                (
                    "401 Unauthorized",
                    r#"{"error":{"code":"token_required","message":"token required"}}"#,
                )
            };
            let response = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            // Drop the listener immediately so wait_for_listener_close succeeds.
            drop(stream);
            drop(listener);
            request
        });

        let stale_health = serde_json::json!({
            "db": expected_db.to_string_lossy(),
            "version": "1.0.0-old",
            "aiPort": 47822,
            "collabPort": 47830,
            "collab": { "enabled": true, "ok": true, "port": 47830 },
            "docs": true,
        });

        let reused = reuse_existing_backend(
            &stale_health,
            &expected_db,
            "1.0.0-new",
            addr.port(),
            47822,
            47830,
            false,
            addr,
            &data_dir,
        )
        .expect("stale sidecar with external DB should accept authenticated shutdown");
        assert!(!reused);
        let captured = handle.join().unwrap();
        assert!(captured.contains("X-Redux-Preference-Token: external-db-secret\r\n"));
    }
}
