/**
 * Startup failure text: the plain-language cause, Extension evidence, the
 * technical report, and the one-shot all-Extensions-disabled confirmation.
 */
export default {
  "startup.failure.render":
    "The interface failed while rendering. Start again; if it keeps happening, disable all Extensions to rule out an extension surface.",
  "startup.failure.backend":
    "The local service or database did not start. Check the log folder for the service error, then start again.",
  "startup.failure.extension":
    "An extension failed during startup. Disable all Extensions to open the editor without them, then disable the failing package in Settings > Extensions.",
  "startup.failure.extensionSafeMode":
    "An extension failed while its metadata was registered. All Extensions are disabled; disable or remove the failing package in Settings > Extensions, then restart normally.",
  "startup.failure.unknown":
    "The editor stopped for an unexpected reason during startup. The technical details below may identify the cause.",
  "startup.backendPortConflict.title": "The backend port is already in use",
  "startup.backendPortConflict.description":
    "Start the next copy with --backend-port=<different-port>, or change Settings > General > Interface > Backend port, then retry.",

  "startup.extensions.title": "Possible source",
  "startup.extensions.failures.title": "These extensions failed during startup",
  "startup.extensions.failures.description":
    "One of these packages is the most likely cause. Disable all Extensions, then disable or remove it in Settings > Extensions.",
  "startup.extensions.failures.safeModeDescription":
    "All Extensions are disabled. Disable or remove the failing package in Settings > Extensions.",
  "startup.extensions.activations.title": "These extensions loaded during startup",
  "startup.extensions.activations.description":
    "No extension reported an error, so the cause may be one of these packages.",
  "startup.extensions.activations.safeModeTitle": "These extensions were registered during startup",
  "startup.extensions.activations.safeModeDescription":
    "All Extensions are disabled, so these packages did not run during this launch.",
  "startup.extensions.none": "No extension error was recorded during startup.",
  "startup.extensions.more": "And {count} more.",

  "startup.safeMode.open": "Start with all Extensions disabled",
  "startup.safeMode.title": "Start with all Extensions disabled?",
  "startup.safeMode.description":
    "This launch skips and disables every extension so the editor can open. Disable or remove the problem extension in Settings > Extensions; the next normal start loads extensions again.",
  "startup.safeMode.confirm": "Disable all Extensions and start",
  "startup.safeMode.requested":
    "you requested all Extensions to be disabled from the startup failure screen",
};
