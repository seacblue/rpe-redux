/* eslint-disable max-lines -- settings labels and descriptions share one catalog contract and stay paired with the Chinese catalog. */
/**
 * The settings window: categories, every field label and description, its own
 * pages, plus the start-up view.
 *
 * The schema (`src/core/settings/types.ts`) stores *keys* here
 * rather than text, so `MessageKey` is what makes a typo in a label a compile
 * error instead of a key rendered on screen. Group headings and search are
 * resolved through the same catalog, because a user searches what they see.
 *
 * Keys follow one shape per kind of text:
 *   settings.category.<id>.label         one settings category
 *   settings.field.<id>.label|description  one settings row
 *   settings.group.<id>                 a row heading shared by several rows
 *   settings.option.<fieldId>.<value>   one option of a select row
 *   settings.*                          the pages that own their own markup
 *
 * A `description` is a full sentence, so it ends with the language's full stop;
 * `*.label` and option text stay fragmentary. The catalog test enforces it.
 */
export default {
  "settings.group.localAi": "AI-assisted development",
  "settings.group.runtimePorts": "Runtime ports",
  "settings.field.frontend-port.label": "Frontend port",
  "settings.field.frontend-port.description": "Port used by the local frontend development host.",
  "settings.field.backend-port.label": "Backend port",
  "settings.field.backend-port.description": "Port used by the local chart service.",
  "settings.field.ai-port.label": "AI service port",
  "settings.field.ai-port.description": "Loopback port used by the MCP server.",
  "settings.restartRequired": "Takes effect after restarting the application",
  "settings.field.mcp-enabled.label": "Allow MCP access",
  "settings.field.mcp-enabled.description":
    "Let connected MCP clients read or edit the current chart under the selected access mode. MCP cannot open, save, or delete documents.",
  "settings.field.mcp-access-mode.label": "AI access mode",
  "settings.field.mcp-access-mode.description":
    "Sets the highest permission tier available to MCP tools; switching to Off stops new MCP calls immediately.",
  "settings.option.mcp-access-mode.off": "Off",
  "settings.option.mcp-access-mode.read": "Read only",
  "settings.option.mcp-access-mode.write": "Read and write",
  "settings.field.mcp-proposal-accept-scope.label": "AI proposal acceptance scope",
  "settings.field.mcp-proposal-accept-scope.description":
    "Controls what pressing Accept grants: only this proposal, automatic acceptance within the reviewed AI session or chart, or globally. Session and chart trust is recorded on acceptance and cleared when you switch scope.",
  "settings.option.mcp-proposal-accept-scope.once": "Accept once",
  "settings.option.mcp-proposal-accept-scope.session": "Accept for this AI context",
  "settings.option.mcp-proposal-accept-scope.chart": "Accept for this chart",
  "settings.option.mcp-proposal-accept-scope.global": "Accept globally",
  "settings.field.mcp-allow-line-deletion.label": "Allow AI to delete chart content",
  "settings.field.mcp-allow-line-deletion.description":
    "Allow AI transactions to remove existing chart content; when off, chart-content deletions are rejected.",
  "settings.keywords.mcp-allow-line-deletion": "AI chart deletion, MCP deletion",
  "settings.field.mcp-allow-asset-mutation.label": "Allow AI to modify project assets",
  "settings.field.mcp-allow-asset-mutation.description":
    "Allow AI tooling to add or remove assets such as textures and audio files on the current project project.",
  "settings.mcp.enableWarning.title": "Allow MCP access",
  "settings.mcp.enableWarning.description":
    "Connected MCP clients can read or edit the current chart under your selected access mode and inspect previews and chart issues. Enable only for clients you trust.",
  "settings.mcp.enableWarning.confirm": "Allow MCP access",
  "settings.field.mcp-access.label": "AI access details",
  "settings.mcp.onboarding.title": "Connect an external AI Agent (2 steps)",
  "settings.mcp.onboarding.description":
    "This local bridge is for external AI Agents such as Claude Code and Codex. Once connected, an Agent can read and collaboratively edit the currently open chart under the permissions you grant.",
  "settings.mcp.onboarding.step1.title": "Keep RPE Redux running and open a chart",
  "settings.mcp.onboarding.step1.detail":
    "Enable “Allow MCP access” above, choose your access mode, and open the chart you want the Agent to edit.",
  "settings.mcp.onboarding.step2.title": "Paste the MCP config into your AI Agent",
  "settings.mcp.onboarding.step2.detail":
    "Click “Copy MCP config” below and paste it into your Agent’s MCP configuration file.",
  "settings.mcp.onboarding.step3.title": "Send the full prompt to your Agent",
  "settings.mcp.onboarding.step3.detail":
    "Click “Copy full prompt for Agent” and paste it into the conversation so the Agent knows the tools, limits, and safe edit workflow.",
  "settings.mcp.copyMcpConfig": "Copy MCP config",
  "settings.mcp.copyMcpConfigSuccess": "MCP config copied",
  "settings.mcp.copyMcpConfigFailed": "Could not copy the MCP config",
  "settings.mcp.mcpConfigPreviewLabel": "MCP JSON config (Streamable HTTP)",
  "settings.mcp.mcpAuthNote":
    "The copied config includes the MCP client credential as an Authorization: Bearer header. Keep it private; requests without a valid credential are rejected.",
  "settings.mcp.clientTokenLoading": "Reading the MCP client credential…",
  "settings.mcp.clientTokenUnavailable":
    "MCP client credential unavailable. Make sure the local service is running, then reopen this page.",
  "settings.mcp.stdioNote":
    "For stdio-only MCP clients, launch redux-service --mcp-stdio (discovers the active port and client credential beside the database).",
  "settings.mcp.advancedEndpoints.title": "Advanced / Manual endpoints",
  "settings.mcp.advancedEndpoints.count": "{count} local URLs",
  "settings.mcp.advancedEndpoints.description":
    "Only needed for scripts, curl, or clients without MCP JSON import. Do not open these URLs in a web browser.",
  "settings.mcp.cellGuide": "MCP guide",
  "settings.mcp.cellRun": "MCP chart route",
  "settings.mcp.cellFrame": "Preview frame",
  "settings.mcp.cellFrameData": "Preview frame data",
  "settings.mcp.mcpEndpoint": "MCP endpoint (Streamable HTTP)",
  "settings.mcp.copyEndpoint": "Copy {label}",
  "settings.mcp.copyEndpointSuccess": "Copied {label}",
  "settings.mcp.copyEndpointFailed": "Could not copy {label}",
  "settings.mcp.editingPermissionsSummary":
    "AI write access enabled for {enabled} / {total} advanced editing fields",
  "settings.mcp.openEditingPermissions": "Manage advanced editing AI permissions",
  "settings.mcp.nothingEnabled":
    "Enable “Allow MCP access” above to expose the local MCP endpoint and one-click setup.",
  "settings.mcp.copyPrompt": "Copy full prompt for Agent",
  "settings.mcp.copyPromptSuccess": "Prompt copied",
  "settings.mcp.copyPromptFailed": "Could not copy the prompt",
  "settings.mcp.promptEdit": "Customize prompt",
  "settings.mcp.promptTitle": "AI prompt",
  "settings.mcp.promptCopyDraft": "Copy draft",
  "settings.mcp.promptRequired": "Enter a prompt before copying the draft.",
  "settings.mcp.promptSaveRequired": "Enter a prompt before saving.",
  "settings.mcp.promptReset": "Restore default",
  "settings.mcp.promptSaved": "Custom AI prompt saved",
  "settings.mcp.promptResetSuccess": "Restored the default AI prompt",
  "settings.mcp.aiPrompt":
    'You are helping edit a chart in RPE Redux through the local MCP server at {mcp}.\nBefore editing, call redux_guide with {"section":"index"} and read the "How to work" section plus the Playbook matching the task. Only three tools exist: redux_guide, redux_read, and redux_edit.\n1. Connect with the copied MCP config. Call redux_read with no arguments (view context) to read document state, editor selection/history, and review (saved acceptance scope plus pending proposals).\n2. Read the chart with redux_read view:"summary" and view:"page" (metadata, timing, lines, notes, events). Use view:"inspect" for fixed structural chart issues and view:"frame" for evaluated frame data including visible/alpha state. Beat/seconds windows match overlapping spans, not only contained spans.\n3. For repeated reads or aggregation, use a local script or PTC that may call only redux_guide and redux_read; keep raw pages local and return a compact result. Assemble one atomic transaction and call redux_edit action:"apply" once outside the script; it validates automatically. If the access mode is read-only it does not commit and queues a reviewable proposal (fallback:"proposal", applied:false, proposalId, review). After the user accepts, call redux_edit action:"accept" with proposalId; to reject call action:"reject". Never loop apply/accept/reject inside a script. Chart-content deletion follows the Allow AI to delete chart content setting; Settings, shortcuts, saved scripts, extensions/plugins, and chart files are user assets outside the MCP editing surface. Notes and events use beat triples, not seconds; a conflict or stale fingerprint means re-read and rebuild.\n4. Use redux_edit action:"undo" when asked. Without a selector it rejects a pending proposal if one exists; otherwise it rolls back the newest applied AI edit without touching human edits. Explicit entryId, requestId, or clientId targets an applied AI edit.\n5. For "演出" (performance) or other style-heavy edits, confirm scope, intensity, symmetry, fades, and reference style; follow any supplied preference, otherwise use a restrained reversible proposal and state assumptions. Never claim to know the user\'s default taste. Re-read changed objects and sample redux_read view:"frame" at the start, middle, and end to verify visible/alpha state; report what was verified.\n6. Advanced field writes follow the Advanced Editing AI permissions. Judge-line deletion requires enabling Allow AI to delete judge lines. Never create, open, save, close, or delete documents.\n7. After every applied write, check status, affected objects, and issues; re-read the changed chart and summarize it.',
  "settings.mcp.desktopOnly": "AI-assisted development is available in the desktop application.",
  "settings.startup.reportTitle": "RPE Redux — startup failure",
  "settings.startup.reportTime": "Time: {time}",
  "settings.startup.reportRuntime": "Runtime: {runtime}",
  "settings.startup.logGuide":
    "The call stack was saved automatically. Please upload frontend.log with your bug report.",
  "settings.startup.logPath": "Log file: {path}",
  "settings.startup.logUnavailable":
    "The log file could not be written. Copy the report below for your bug report.",
  "settings.startup.copyReport": "Copy error report",
  "settings.startup.copySuccess": "Report copied",
  "settings.startup.copyFailed": "Copy failed",
  "settings.startup.openLogs": "Open log folder",
  // ------------------------------------------------------------- categories
  "settings.category.general.label": "General",
  "settings.category.appearance.label": "Appearance",
  "settings.category.editor.label": "Editor",
  "settings.category.audio.label": "Audio",
  "settings.category.extensions.label": "Extensions",
  "settings.category.shortcuts.label": "Shortcuts",
  "settings.category.help.label": "Help",
  "settings.category.about.label": "About",
  "settings.category.developer.label": "Developer",
  // ------------------------------------------------------- row group headings
  "settings.group.files": "Files & data",
  "settings.group.webStorage": "Browser storage",
  "settings.group.projectBackup": "Project backup",
  "settings.group.display": "Display",
  "settings.group.pointer": "Pointer & input",
  "settings.group.advancedEditing": "Advanced editing",
  "settings.group.interface": "Interface",
  "settings.group.noteSkin": "Note skin",
  "settings.group.timeline": "Timeline & input",
  "settings.group.events": "Events",
  "settings.group.preview": "Live preview",
  "settings.group.audioPlayback": "Playback & analysis",
  "settings.group.editingNoteFeatures": "Note properties",
  "settings.group.editingEventFeatures": "Event properties",
  "settings.group.editingLineFeatures": "Judge-line properties",
  "settings.field.editing-note-speed-enabled.label": "Note speed",
  "settings.field.editing-note-y-offset-enabled.label": "Y offset",
  "settings.field.editing-note-visible-time-enabled.label": "Visible time",
  "settings.field.editing-fake-notes-enabled.label": "Fake Note",
  "settings.field.editing-note-size-enabled.label": "Note size",
  "settings.field.editing-note-alpha-enabled.label": "Note alpha",
  "settings.field.editing-note-color-enabled.label": "Colour",
  "settings.field.editing-note-color-enabled.description":
    "Show the custom note colour field and batch colour channels.",
  "settings.field.editing-note-hitsound-enabled.label": "Hit sound",
  "settings.field.editing-note-hitsound-enabled.description":
    "Show the custom note hit-sound field and batch hit-sound action.",

  "settings.field.editing-event-layers-enabled.label": "Layers 1-3",
  "settings.field.editing-extended-events-enabled.label": "Extended events (special layer)",
  "settings.field.editing-linkgroup-enabled.label": "Linkgroup",
  "settings.field.editing-easing-range-enabled.label": "Easing range limits",
  "settings.field.editing-bezier-enabled.label": "Bézier curves",
  "settings.field.editing-line-extended-enabled.label": "Extended line properties",
  "settings.field.editing-parent-lines-enabled.label": "Parent and child lines",
  "settings.field.editing-line-bpmfactor-enabled.label": "Hold hit-effect rate",
  "settings.field.editing-line-anchor-enabled.label": "Anchor",
  "settings.editingAccess.aiUse": "AI access",
  "settings.editingAccess.visible": "Shown",
  "settings.editingAccess.aiUseCheckbox": "Allow AI to write: {field}",
  "settings.editingAccess.visibleCheckbox": "Show and allow editing: {field}",

  "settings.group.background": "Background",
  "settings.group.coverBackground": "Page backgrounds",
  "settings.group.beatLines": "Beat lines",
  "settings.group.judgeLines": "Judgement lines",
  "settings.group.timelineBeatLines": "Timeline beat lines",
  "settings.group.timelineEvents": "Event editing",
  "settings.group.notes": "Notes",
  "settings.group.wheel": "Wheel",
  "settings.group.timelineLayout": "Layout & batch editing",
  "settings.group.overview": "Timeline overview",
  "settings.group.noteOverlap": "Note overlap",
  "settings.field.render-fps.label": "Frame-rate cap",
  "settings.field.multi-line-window-width.label": "Multi-line window width",
  "settings.field.multi-line-window-width.description":
    "Relative width of each multi-line window (notes or events). At 0.5 the timeline holds three and a half windows; smaller values make windows narrower and fit more of them.",
  "settings.option.render-fps.30": "30 fps",
  "settings.option.render-fps.60": "60 fps",
  "settings.option.render-fps.90": "90 fps",
  "settings.option.render-fps.120": "120 fps",
  "settings.option.render-fps.144": "144 fps",
  "settings.field.window-display-mode.label": "Window mode",
  "settings.option.window-display-mode.windowed": "Windowed",
  "settings.option.window-display-mode.fullscreen": "Fullscreen",
  "settings.option.window-display-mode.exclusive": "Exclusive (compatibility mode)",
  "settings.field.window-resolution.label": "Window resolution",
  "settings.option.window-resolution.auto": "Automatic",
  "settings.option.window-resolution.1280x720": "1280 × 720",
  "settings.option.window-resolution.1600x900": "1600 × 900",
  "settings.option.window-resolution.1920x1080": "1920 × 1080",
  "settings.option.window-resolution.2560x1440": "2560 × 1440",
  "settings.option.window-resolution.3840x2160": "3840 × 2160",
  "settings.group.livePreviewLines": "Preview display",
  "settings.group.previewScope": "Preview scope",

  "settings.group.volume": "Volume and hit sounds",
  "settings.group.backup": "Application data",
  "settings.group.extensions": "Extensions",

  "settings.extensions.disclaimer": "Sandboxed runtime",
  "settings.extensions.disclaimer.label": "I understand that Extensions run in an isolated sandbox",
  "settings.extensions.disclaimer.description":
    "Extensions run sandboxed without host DOM, IPC, or network access. Enable only packages you trust.",
  "settings.extensions.disclaimer.required":
    "Confirm the sandbox notice above before enabling an Extension.",
  "settings.extensions.risk":
    "Extensions run in an isolated sandbox and can only reach the capability-gated bridge exposed to them.",
  "settings.extensions.empty": "No Extensions are loaded.",
  "settings.extensions.reorderHandle": "Drag {name} to change load order",
  "settings.extensions.error.unknown": "The Extension operation failed.",
  "settings.extensions.error.detail": "Extension error: {value}",
  "settings.extensions.error.entryActivateRequired":
    "The Extension entry must provide an activate function.",
  "settings.extensions.error.invalidTranslations":
    "The Extension i18n path or translations are invalid: {value}.",
  "settings.extensions.error.capabilityDenied":
    "The Extension tried to use a capability it did not declare.",
  "settings.extensions.error.invalidCapabilities":
    "The Extension declares an invalid capability list: {value}.",
  "settings.extensions.error.invalidCollaboration":
    "The Extension declares an invalid collaboration scope: {value}.",
  "settings.extensions.error.incompatibleHostVersion":
    "This Extension requires host version {required}, but this application is {version}.",
  "settings.extensions.error.invalidHostVersionRange":
    "This Extension declares an invalid host version range ({required}); this application is {version}.",
  "settings.extensions.error.invalidProvenance":
    "The Extension declares invalid provenance: {value}.",
  "settings.extensions.error.consentStale":
    "The Extension content changed since it was trusted. Review it and confirm again.",
  "settings.extensions.error.dependencyMissing": "A required Extension dependency is not loaded.",
  "settings.extensions.error.dependencyDisabled": "A required Extension dependency is not enabled.",
  "settings.extensions.error.dependencyCycle":
    "The Extension dependency graph contains a cycle: {value}.",
  "settings.extensions.error.conflictEnabled":
    "The Extension conflicts with enabled Extension: {value}.",
  "settings.extensions.error.dependentEnabled":
    "An enabled Extension depends on this Extension: {value}.",
  "settings.extensions.error.builtinProtected":
    "Built-in Extensions are read-only and stay enabled.",
  "settings.extensions.error.recentFailures": "Recent failures",
  "settings.extensions.installed.title": "Extensions",
  "settings.extensions.install.github": "Install from GitHub",
  "settings.extensions.install.extensionsDisabledHint":
    "All Extensions are disabled. Restart normally before installing a package.",
  "settings.extensions.install.safeModeHint":
    "All Extensions are disabled. Restart normally before installing a package.",
  "settings.extensions.install.localArchive": "Choose ZIP",
  "settings.extensions.install.localArchiveTitle": "Choose an Extension ZIP",
  "settings.extensions.install.source": "GitHub link",
  "settings.extensions.install.sourceRequired": "Enter a GitHub link or package source.",
  "settings.extensions.install.inspect": "Inspect package",
  "settings.extensions.install.inspecting": "Inspecting…",
  "settings.extensions.install.reviewTitle": "Install {name}?",
  "settings.extensions.install.reviewDescription": "Review the requests below, then click Add.",
  "settings.extensions.install.back": "Back",
  "settings.extensions.install.confirm": "Add",
  "settings.extensions.install.installing": "Installing…",
  "settings.extensions.install.successTitle": "Extension installed",
  "settings.extensions.install.success": "{id} is installed and enabled.",
  "settings.extensions.install.successDisabled":
    "{id} was updated and stays disabled because it was disabled before the update.",
  "settings.extensions.install.successHint":
    "The package is available immediately. Open its scripts, panels, or sidebar entries from the editor.",
  "settings.extensions.install.unknownAuthor": "Author not declared",
  "settings.extensions.install.noDescription":
    "The package does not declare an English description.",
  "settings.extensions.install.id": "Package id",
  "settings.extensions.install.engine": "Host version requirement",
  "settings.extensions.install.engineMissing": "not declared",
  "settings.extensions.install.repository": "Source",
  "settings.extensions.install.commit": "Commit",
  "settings.extensions.install.content": "Content",
  "settings.extensions.install.codeContent": "Code package",
  "settings.extensions.install.files": "{count} package files",
  "settings.extensions.install.bytes": "{count} bytes",
  "settings.extensions.install.error.code": "Error code",
  "settings.extensions.install.error.phase": "Failed phase",
  "settings.extensions.install.error.source": "Request",
  "settings.extensions.install.error.status": "HTTP status",
  "settings.extensions.install.error.detail": "Technical detail",
  "settings.extensions.install.error.cause": "Underlying cause",
  "settings.extensions.install.error.hint": "What to try",
  "settings.extensions.install.error.desktopOnly":
    "Extension installation is only available in the desktop application.",
  "settings.extensions.install.error.invalidUrl": "The GitHub link is not valid.",
  "settings.extensions.install.error.unsupportedSource":
    "Only GitHub repository and raw links are supported.",
  "settings.extensions.install.error.network": "The network request failed.",
  "settings.extensions.install.error.timeout": "The request timed out.",
  "settings.extensions.install.error.httpError": "The server returned an HTTP error.",
  "settings.extensions.install.error.rateLimited": "The GitHub API rate limit was reached.",
  "settings.extensions.install.error.manifestMissing": "No Extension manifest was found.",
  "settings.extensions.install.error.manifestMultiple":
    "The repository contains several Extension packages.",
  "settings.extensions.install.error.manifestParse": "The manifest is not valid JSON.",
  "settings.extensions.install.error.manifestInvalid":
    "The manifest did not pass the host validation rules.",
  "settings.extensions.install.error.packageFileMissing": "A declared package file is missing.",
  "settings.extensions.install.error.packageFileTooLarge": "A package file is too large.",
  "settings.extensions.install.error.packageFileInvalid": "A package file is invalid.",
  "settings.extensions.install.error.repoTooLarge":
    "The GitHub repository is too large to inspect.",
  "settings.extensions.install.error.packageLimit":
    "The package or marketplace exceeds a count limit.",
  "settings.extensions.install.error.writeFailed": "The host could not write the package folder.",
  "settings.extensions.install.error.loadFailed":
    "The package was written but the runtime did not register it.",
  "settings.extensions.install.error.shadowed":
    "Another root already provides an Extension with the same id.",
  "settings.extensions.install.error.enableFailed":
    "The package was installed but could not be enabled.",
  "settings.extensions.install.error.removeFailed":
    "The Extension is still in use and was not removed.",
  "settings.extensions.install.error.safeMode":
    "Extension installation is disabled while all Extensions are disabled.",
  "settings.extensions.install.error.notInstalled": "The Extension is not installed.",
  "settings.extensions.install.error.marketplaceInvalid":
    "The marketplace URL or JSON document is invalid.",
  "settings.extensions.install.error.catalogTooLarge": "The marketplace catalog is too large.",
  "settings.extensions.install.error.marketplaceSchema":
    "The marketplace document does not match the catalog schema.",
  "settings.extensions.install.error.marketplaceEntry": "A marketplace entry is invalid.",
  "settings.extensions.install.error.unknown": "The install failed for an unknown reason.",
  "settings.extensions.install.phase.input": "Input",
  "settings.extensions.install.phase.marketplace": "Marketplace",
  "settings.extensions.install.phase.resolve": "Repository resolution",
  "settings.extensions.install.phase.download": "File download",
  "settings.extensions.install.phase.validate": "Validation",
  "settings.extensions.install.phase.persist": "Writing the package",
  "settings.extensions.install.phase.load": "Runtime registration",
  "settings.extensions.install.phase.enable": "Activation",
  "settings.extensions.consent.title": "Requested access",
  "settings.extensions.consent.description": "This Extension requests the following access.",
  "settings.extensions.consent.empty": "This package declares no capabilities.",
  "settings.extensions.review.extensionsDisabled": "All Extensions are disabled.",
  "settings.extensions.review.safeMode": "All Extensions are disabled: {value}",
  "settings.extensions.safeMode.query": "the launch URL requested all Extensions to be disabled",
  "settings.extensions.safeMode.flag": "the desktop host requested all Extensions to be disabled",
  "settings.extensions.safeMode.request":
    "you requested all Extensions to be disabled from the startup failure screen",
  "settings.extensions.safeMode.interrupted":
    "the previous Extension startup did not finish, so all Extensions were disabled",
  "settings.extensions.safeMode.unknown": "all Extension code was disabled",
  "settings.extensions.action.enable": "Enable",
  "settings.extensions.action.retry": "Retry",
  "settings.extensions.action.reviewChanges": "Review changes",
  "settings.extensions.action.acceptAndEnable": "Accept and enable",
  "settings.extensions.action.exitSafeMode": "Exit safe mode and reload",
  "settings.extensions.action.disable": "Disable",
  "settings.extensions.action.reload": "Reload",
  "settings.extensions.action.remove": "Remove",
  "settings.extensions.dialog.confirmTitle": "{name} (Extension)",
  "settings.extensions.recovery.disabledCount":
    "Emergency recovery disabled {count} third-party Extension(s); built-in tools remain active.",
  "settings.extensions.recovery.noneActive":
    "Emergency recovery checked running Extensions; no third-party Extensions were active.",
  "settings.extensions.remove.title": "Remove Extension?",
  "settings.extensions.remove.description":
    "Remove {name} from the loaded Extensions? The package files stay on disk; the Extension reappears if its manifest changes or you install it again.",
  "settings.extensions.remove.installedDescription":
    "Remove {name} from the loaded Extensions and delete its managed package folder? This cannot be undone.",

  "settings.backup.description":
    "Export settings and the chart project, imported theme packages, external note skins, and extensions.",
  "settings.backup.action": "Export application-data backup",
  "settings.backup.busy": "Preparing backup…",
  "settings.backup.success": "Backup exported to {path}.",
  "settings.backup.error": "Backup export failed: {message}",
  "settings.backup.preferenceWarning": "Some preferences are not durable yet: {message}",
  "settings.backup.part.database": "Settings and chart project",
  "settings.backup.part.themes": "Imported themes",
  "settings.backup.part.skins": "External note skins",
  "settings.backup.part.extensions": "External extensions",
  "settings.backup.noParts": "Select at least one item to include.",
  "settings.backup.import": "Import backup…",
  "settings.backup.importConfirmTitle": "Replace selected app data?",
  "settings.backup.importConfirmDescription":
    "The selected parts are overwritten from the backup file.",
  "settings.backup.importSuccess": "Restored {count} item(s).",
  "settings.backup.importRestart":
    "Restored {count} item(s). Settings and project take effect the next time the app starts.",
  "settings.backup.resourceConflict":
    "The external resource cannot be restored because the destination is occupied or unsafe: {path}",
  "settings.backup.importError": "Backup import failed: {message}",

  // ------------------------------------------------------- appearance (8 rows)
  "settings.field.appearance-skin.label": "Interface theme",
  "settings.field.realtime-alpha.label": "Overlay preview opacity",
  // RPE migration writes these keys; the review list labels them even when the
  // current settings page presents the value through a newer key.
  "settings.field.background-blur.label": "Background blur",
  "settings.field.hitsound-tap.label": "Tap / Hold hit-sound volume",
  "settings.field.hitsound-drag.label": "Drag hit-sound volume",
  "settings.field.hitsound-flick.label": "Flick hit-sound volume",
  "settings.field.hitsound-custom.label": "Custom hit-sound volume",
  "settings.field.hitsound-limit-enabled.label": "Limit simultaneous hit sounds",
  "settings.field.hitsound-limit.label": "Simultaneous hit-sound limit",
  "settings.field.preview-ratio-width.label": "Preview aspect width",
  "settings.field.preview-ratio-height.label": "Preview aspect height",
  "settings.field.timeline-grid-count.label": "Timeline grid count",
  "settings.field.history-limit.label": "History limit",

  // --------------------------------------------------------- editing (14 rows)
  "settings.field.editor-preview-background-enabled.label": "Editor preview background",
  "settings.field.editor-preview-background-enabled.description":
    "Shows the chart or custom image behind the editor preview.",
  "settings.field.editor-preview-background-blur.label": "Editor preview background blur",
  "settings.field.editor-preview-background-brightness.label":
    "Editor preview background brightness",
  "settings.field.custom-background.label": "Custom background image",
  "settings.field.custom-background.error": "The custom background could not be loaded.",
  "settings.field.welcome-cover-background-enabled.label": "Welcome page background",
  "settings.field.welcome-cover-background-enabled.description":
    "Shows the selected chart's cover behind the home page.",
  "settings.field.welcome-cover-background-blur.label": "Welcome page background blur",
  "settings.field.welcome-cover-background-brightness.label": "Welcome page background brightness",
  "settings.field.editor-cover-background-enabled.label": "Editor window background",
  "settings.field.editor-cover-background-enabled.description":
    "Shows the chart cover behind the editor window; the custom background overrides it.",
  "settings.field.editor-cover-background-blur.label": "Editor window background blur",
  "settings.field.editor-cover-background-brightness.label": "Editor window background brightness",
  "settings.field.bar-width.label": "Beat line width",
  "settings.field.bar-alpha.label": "Beat line brightness",
  "settings.field.timeline-playhead-height.label": "Playhead line distance from bottom",
  "settings.field.timeline-playhead-width.label": "Playhead line thickness",
  "settings.field.timeline-playhead-color.label": "Playhead line color",
  "settings.field.default-line-thickness.label": "Default judgement-line width",
  "settings.field.default-line-color.label": "Default judgement-line colour",
  "settings.field.timeline-event-marquee-color.label": "Event marquee colour",
  "settings.field.timeline-note-marquee-color.label": "Note marquee colour",
  "settings.field.timeline-sweep-add-color.label": "Left-button sweep colour",
  "settings.field.timeline-sweep-add-color.description":
    "Colour used while left-button sweep selection adds timeline objects.",
  "settings.field.timeline-sweep-remove-color.label": "Right-button sweep colour",
  "settings.field.timeline-sweep-remove-color.description":
    "Colour used while right-button sweep selection removes timeline objects.",
  "settings.field.selected-note-color.label": "Selected note colour",
  "settings.field.selected-event-color.label": "Selected event colour",
  "settings.field.collaboration-selected-note-color.label": "Collaboration selected note colour",
  "settings.field.collaboration-selected-event-color.label": "Collaboration selected event colour",
  "settings.field.default-particle-color.label": "Default particle colour",
  "settings.field.particle-effects-enabled.label": "Render hit particles",
  "settings.field.particle-effects-enabled.description":
    "Draws the skin hit animation and its square burst at every hit during preview playback.",
  "settings.field.procedural-particle-effects-enabled.label": "Render procedural hit particles",
  "settings.field.procedural-particle-effects-enabled.description":
    "Keeps the skin animation but hides the programmatically generated square burst.",
  "settings.field.note-size.label": "Preview note scale",
  "settings.field.timeline-note-size.label": "Timeline note size",
  "settings.field.hit-effect-size.label": "Hit effect size",
  "settings.field.note-opacity.label": "Note opacity",
  "settings.field.highlight-notes.label": "Highlight simultaneous notes",
  "settings.field.highlight-notes.description": "Highlights notes that share the same hit time.",
  "settings.field.event-cut-density.label": "Event cut density",
  "settings.field.event-cut-density.description":
    "Multiplies the current beat-line count when cutting events.",
  "settings.field.xy-binding.label": "Global X/Y binding",
  "settings.field.xy-binding.description":
    "Creating, deleting, or pasting an X/Y event also syncs the matching time span on the other axis.",
  "settings.field.event-value-threshold.label": "Minimum width for event values",
  "settings.field.event-value-threshold.description":
    "Hides event values when the bar is narrower than this many pixels.",
  "settings.field.event-curve-threshold.label": "Minimum width for event curves",
  "settings.field.event-curve-threshold.description":
    "Hides easing curves when the event bar is narrower than this many pixels.",
  "settings.field.event-curves-enabled.label": "Show event curves",
  "settings.field.event-curves-enabled.description":
    "Draws easing curves once the event bar reaches the width threshold.",
  "settings.field.event-opacity.label": "Event bar opacity",
  "settings.field.event-bar-width.label": "Event bar width ratio",
  "settings.field.event-hooked-color.label": "Hooked event colour",
  "settings.field.event-hooked-color.description":
    "Paints the bar of a hooked event whose start and end values are locked together.",
  // -------------------------------------------------------- timeline (5 rows)
  "settings.field.scroll-speed.label": "Wheel seek speed",
  "settings.field.timeline-exclusive-width.label": "Exclusive timeline width",
  "settings.field.timeline-stretch-bar-enabled.label": "Show vertical stretch bar",
  "settings.field.timeline-stretch-bar-enabled.description":
    "Shows a vertical stretch bar below the progress bar; drag it to change how much vertical space each beat takes.",
  "settings.field.timeline-scrubber-waveform-enabled.label": "Show progress-bar waveform",
  "settings.field.timeline-scrubber-waveform-enabled.description":
    "Draws the analysed audio waveform behind the top-right progress scrubber. Off by default; while it is off, the scrubber and vertical stretch track share one height.",
  "settings.field.multi-edit-history-limit.label": "Batch edit history entries",
  "settings.field.multi-edit-history-limit.description":
    "Applied parameter sets kept for reuse; newest last.",
  "settings.field.multi-line-merge-notes.label": "Merge notes",
  "settings.field.multi-line-merge-notes.description":
    "Show notes from selected judge lines in one multi-line editing field.",
  "settings.field.multi-line-note-line-numbers.label":
    "Show judge-line numbers while merging notes",
  "settings.field.scroll-acceleration.label": "Accelerate wheel scrolling",
  "settings.field.scroll-acceleration.description":
    "Makes repeated wheel edits use larger value steps.",
  "settings.field.key-press-label-enabled.label": "Show key-press label",
  "settings.field.mouse-trail-enabled.label": "Show mouse trail",
  "settings.field.hover-guides-enabled.label": "Highlight nearest grid lines",
  "settings.field.nearby-guides-only-enabled.label": "Show only guides near the pointer",
  "settings.field.nearby-guides-only-enabled.description":
    "Keep opacity only on guides near the pointer and make all other guides transparent.",
  "settings.field.timeline-density-bars-enabled.label": "Show timeline overview bars",
  "settings.field.timeline-density-bars-enabled.description":
    "Shows the overview bars on both sides of the timeline.",
  "settings.field.timeline-overview-strip-width.label": "Overview bar width",
  "settings.field.timeline-overview-strip-width.description":
    "Width of the overview bars on both sides of the timeline.",
  "settings.field.timeline-hover-preview-enabled.label": "Show overview hover preview",
  "settings.field.note-nearby-merge-enabled.label": "Merge nearby notes",
  "settings.field.note-merge-distance.label": "Note merge distance",
  "settings.field.note-merge-distance.description":
    "Merge same-beat notes closer than this many units into one visual overlap stack.",
  "settings.field.timeline-grid-color-preset.label": "Grid color preset",
  "settings.keywords.timeline-grid-color-preset": "grid colors palette preset classic RPE Classic",
  "settings.option.timeline-grid-color-preset.classic": "Classic",
  "settings.option.timeline-grid-color-preset.rpeClassic": "RPE Classic",
  "settings.field.timeline-grid-color-1.label": "1/1 beat-line color",
  "settings.field.timeline-grid-color-2.label": "1/2 beat-line color",
  "settings.field.timeline-grid-color-3.label": "1/3 beat-line color",
  "settings.field.timeline-grid-color-4.label": "1/4 beat-line color",
  "settings.field.timeline-grid-color-6.label": "1/6 beat-line color",
  "settings.field.timeline-grid-color-8.label": "1/8 beat-line color",
  "settings.field.timeline-grid-color-12.label": "1/12 beat-line color",
  "settings.field.timeline-grid-color-16.label": "1/16 beat-line color",
  "settings.field.timeline-grid-color-default.label": "Default beat-line color",
  "settings.field.timeline-vertical-grid-color.label": "Vertical grid line color",
  "settings.field.timeline-vertical-grid-color.description":
    "Shared by the note and event timelines when a vertical grid line is not highlighted.",
  "settings.field.timeline-vertical-grid-center-color.label": "Center vertical grid line color",
  "settings.field.timeline-vertical-grid-center-color.description":
    "Used by the note timeline's center line when the configured grid includes one.",
  "settings.field.timeline-grid-highlight-color.label": "Highlighted grid line color",
  "settings.field.timeline-grid-highlight-color.description":
    "Semi-transparent color painted over the horizontal and vertical grid lines nearest the pointer.",

  // -------------------------------------------------------- playback
  "settings.field.preview-show-game-ui.label": "Show in-game UI in preview",
  "settings.field.preview-show-game-ui.description":
    "Overlay score, combo, judgement and other game UI elements in the preview.",
  "settings.field.preview-game-ui-corner-compression.label": "Compress long GameUI corner text",
  "settings.field.preview-game-ui-corner-compression.description":
    "Horizontally fit long song names and levels between the preview edges and the center HUD.",
  "settings.field.line-numbers.label": "Show judgement-line numbers",
  "settings.field.line-arrows.label": "Show direction arrows",
  "settings.field.current-line-color.label": "Current judgement-line colour",
  "settings.field.multi-select-line-color.label": "Multi-select judgement-line colour",
  "settings.field.multi-select-line-color.description":
    "Colour used for the other selected judgement lines; the current line keeps its own colour.",
  "settings.field.merge-line-numbers.label": "Merge nearby numbers pointing the same way",
  "settings.field.merge-line-numbers.description":
    "Draws overlapping same-direction line numbers once to reduce dense-preview clutter.",
  "settings.field.pick-preview-lines.label": "Click a preview line to switch the edited line",
  "settings.field.preview-non-current-opacity.label": "Non-current line opacity",

  "settings.field.preserve-pitch.label": "Playback speed",
  "settings.field.audio-compensation.label": "Audio compensation",
  "settings.field.audio-compensation.description":
    "Milliseconds subtracted from audio timing internally; the chart and playhead keep showing authored time.",
  "settings.unit.milliseconds": "ms",
  "settings.unit.seconds": "s",
  "settings.unit.issues": "issues",

  // ------------------------------------------------------- chart issues (3 groups)
  "settings.group.issues": "Chart issues",
  "settings.group.issuesScan": "Background check",
  "settings.group.issuesKinds": "Checked kinds",
  "settings.group.issuesDensity": "On-screen density",
  "settings.field.chart-issues-enabled.label": "Check chart issues",
  "settings.field.chart-issues-density-caution.label": "On-screen note limit",
  "settings.field.chart-issues-density-caution.description":
    "The check reports a passage when more notes share the screen at once than this. Adjust it to what the target simulator can afford.",

  // ----------------------------------------------------------- audio (3 rows)
  "settings.field.volume.label": "Music volume",
  "settings.field.background-volume.label": "Background volume",
  "settings.field.background-volume.description":
    "Volume relative to the current level while the window is in the background.",
  "settings.hitsound.slot.tap": "Tap / Hold volume",
  "settings.hitsound.slot.drag": "Drag volume",
  "settings.hitsound.slot.flick": "Flick volume",
  "settings.hitsound.slot.custom": "Custom hit sound volume",
  "settings.hitsound.offset.tap": "Tap / Hold hit-sound offset (ms)",
  "settings.hitsound.offset.drag": "Drag hit-sound offset (ms)",
  "settings.hitsound.offset.flick": "Flick hit-sound offset (ms)",
  "settings.hitsound.offset.custom": "Custom hit-sound offset (ms)",
  "settings.field.audio-analysis-enabled.label": "Show waveform in the note area",
  "settings.field.audio-analysis-alpha.label": "Waveform opacity",
  "settings.field.audio-analysis-width.label": "Waveform width",
  "settings.field.audio-analysis-curve.label": "Waveform emphasis",

  // ----------------------------------------------------- files & saving (4 rows)
  "settings.field.autosave-enabled.label": "Enable autosave",
  "settings.field.autosave-seconds.label": "Autosave interval",
  "settings.field.autosave-limit.label": "Backups kept per chart",
  "settings.field.open-data-folder.label": "Open application data folder",
  "settings.field.open-data-folder.description":
    "Open the folder that contains the database, logs, and cached resources.",
  "settings.field.project-backup-auto.label": "Automatic snapshots",
  "settings.field.project-backup-auto.description":
    "Write whole-project snapshots while you work. Turning this off stops the background timer completely; manual snapshots still work.",
  "settings.field.project-backup-interval-seconds.label": "Snapshot interval (seconds)",
  "settings.field.project-backup-interval-seconds.description":
    "The longest wait between automatic snapshots while editing. Shorter intervals use more disk space.",
  // -------------------------------------------------------- select options
  // ------------------------------------------------------ skins & appearance

  // ------------------------------------------------------ the settings window

  "settings.reset.label": "Reset {name} to its default",
  "settings.reset.tooltip": "Reset to default",
  "settings.webStorage.description":
    "Charts, assets, revisions, and preferences are stored in this browser's private file system. Clearing site data or using a private window removes them.",
  "settings.webStorage.mode": "Storage mode",
  "settings.webStorage.persistent": "Persistent",
  "settings.webStorage.bestEffort": "Best-effort",
  "settings.webStorage.usage": "Usage",
  "settings.webStorage.request": "Request persistent storage",
  "settings.webStorage.requestGranted":
    "Persistent storage granted. The browser will keep this data unless you clear it.",
  "settings.webStorage.requestDenied":
    "The browser kept best-effort storage. Download a backup regularly.",
  "settings.webStorage.download": "Download backup",
  "settings.webStorage.downloaded": "Backup downloaded.",
  "settings.webStorage.restore": "Restore backup",
  "settings.webStorage.restoreConfirmTitle": "Replace the browser project?",
  "settings.webStorage.restoreConfirmDescription":
    "This replaces every chart, asset, revision, and preference in this browser with the selected backup.",
  "settings.webStorage.restoreDone": "Backup restored. Reloading…",
  "settings.webStorage.refresh": "Refresh",
  "settings.webStorage.backupNote":
    "The backup is a standalone .sqlite file. It opens in the desktop app or any SQLite browser.",
  "settings.webStorage.unsupported": "The browser project is not available in this window.",
  "settings.search.webStorageKeywords":
    "browser storage persist persistent backup sqlite opfs quota",
  "settings.search.heading": "Search “{query}”",
  "settings.search.emptyTitle": "No matching settings",
  "settings.search.emptyDescription": "Try a different word or clear the search.",
  "settings.search.skinKeywords": "note skin texture png zip",
  "settings.search.backupKeywords": "backup export database preferences project",
  "settings.search.extensionKeywords":
    "extension plugin script import sandbox isolated github marketplace install",
  "settings.search.helpKeywords":
    "help update survey changelog release onboarding guide walkthrough",
  "settings.search.aboutKeywords": "about version author rights licence license credits",
  "settings.search.developerKeywords":
    "developer environment runtime version channel system GPU path performance HUD note borders detector findings F4 diagnostic bundle logs",
  "settings.search.shortcutsKeywords": "shortcut key binding hotkey keyboard mouse wheel",

  "settings.action.close": "Close settings",
  "settings.action.openLinkFailed": "Could not open the link: {message}",
  "settings.action.openDataFolderFailed": "Could not open the application data folder: {message}",
  "settings.control.file.choose": "Choose image",
  "settings.control.file.replace": "Replace image",
  "settings.control.file.none": "No image selected",

  // ------------------------------------------------------------- note skins
  "settings.skin.action.importTheme": "Import theme…",
  "settings.skin.action.importPhira": "Import skin pack…",
  "settings.skin.action.exportPhira": "Export skin pack…",
  "settings.skin.action.edit": "Edit",
  "settings.skin.action.newPhira": "Add a skin…",
  "settings.theme.preview.label": "Theme preview",
  "settings.theme.preview.primary": "Confirm",
  "settings.theme.preview.secondary": "Play",
  "settings.theme.preview.iconButton": "Theme settings",
  "settings.theme.preview.select": "Theme preview sample",
  "settings.theme.preview.option": "Sample control",
  "settings.theme.preview.workspace": "Workspace",
  "settings.theme.preview.inspector": "Inspector",
  "settings.theme.preview.status": "Status",
  "settings.nativeControls.searchKeywords":
    "native controls radix solid dark windows rpe classic component spike",
  "settings.nativeControls.title": "Native control direction",
  "settings.nativeControls.description":
    "A shared solid control adapter can serve both the neutral Dark theme and the RPE Classic accent without glass, acrylic, or gradient surfaces.",
  "settings.nativeControls.kicker": "RADIX THEMES SPIKE",
  "settings.nativeControls.dark.label": "Dark",
  "settings.nativeControls.dark.description":
    "Slate surfaces with a restrained blue accent for the everyday editor chrome.",
  "settings.nativeControls.rpe-classic.label": "RPE Classic",
  "settings.nativeControls.rpe-classic.description":
    "The RPE accent remains warm, while the controls keep the same solid geometry and interaction model.",
  "settings.nativeControls.active": "Active",
  "settings.nativeControls.available": "Available",
  "settings.nativeControls.primary": "Apply",
  "settings.nativeControls.secondary": "Queue",
  "settings.nativeControls.tooltip": "More actions",
  "settings.nativeControls.menu": "Menu",
  "settings.nativeControls.menuCopy": "Copy settings",
  "settings.nativeControls.menuExport": "Export preset",
  "settings.nativeControls.field": "Project name",
  "settings.nativeControls.placeholder": "Type a project name",
  "settings.nativeControls.fieldValue": "Aurora chart",
  "settings.nativeControls.select": "Open surface",
  "settings.nativeControls.selectWorkspace": "Workspace",
  "settings.nativeControls.selectInspector": "Inspector",
  "settings.nativeControls.selectTimeline": "Timeline",
  "settings.nativeControls.toggle": "Enable preview",
  "settings.nativeControls.toggleDescription":
    "A compact stateful control with the same surface language.",
  "settings.nativeControls.status": "Status: {value}",
  "settings.nativeControls.status.ready": "ready",
  "settings.nativeControls.status.saved": "saved",
  "settings.nativeControls.status.queued": "queued",
  "settings.nativeControls.status.copied": "copied",
  "settings.nativeControls.status.exported": "exported",
  "settings.nativeControls.dialogOpen": "Open dialog",
  "settings.nativeControls.dialogTitle": "Solid dialog surface",
  "settings.nativeControls.dialogDescription":
    "The dialog stays opaque and bounded; no acrylic layer or backdrop blur is involved.",
  "settings.nativeControls.dialogClose": "Cancel",
  "settings.nativeControls.useTheme": "Use this theme",
  "settings.theme.group.window": "Window",

  "settings.theme.group.surface": "Surface",
  "settings.theme.group.motion": "Motion",
  "settings.theme.trait.windowControls.system": "System caption buttons",
  "settings.theme.trait.windowControls.compact": "Compact caption buttons",
  "settings.theme.trait.windowControls.capsule": "Capsule caption buttons",
  "settings.theme.trait.menu.hamburger": "Hamburger application menu",
  "settings.theme.trait.menu.expanded": "Expanded menu bar",
  "settings.theme.trait.customEmpty": "Custom empty inspector",
  "settings.theme.trait.customRail": "Custom rail anatomy",
  "settings.theme.trait.customMenu": "Custom menu trigger",
  "settings.theme.trait.customWindow": "Custom window controls",
  "settings.theme.trait.customStatusInfo": "Custom status info",
  "settings.theme.trait.customStatusActions": "Custom status actions",
  "settings.theme.trait.customToolbar": "Custom toolbar buttons",
  "settings.theme.trait.customHeader": "Custom inspector header",
  "settings.theme.trait.customFonts": "Custom interface fonts",
  "settings.theme.trait.customRegions": "Custom shell region layers",
  "settings.theme.customUi.badge": "custom UI",
  "settings.theme.customUi.title": "Install this theme's custom UI?",
  "settings.theme.customUi.description":
    "This theme replaces: {surfaces}. Themes are data-only frontend packages: they cannot access the SDK, files, network, or host DOM. Custom anatomy changes what a host button shows; the action still belongs to the host.",
  "settings.theme.customUi.confirm": "Install theme",
  "settings.theme.customUi.separator": ", ",
  "settings.theme.customUi.inspectorEmpty": "empty inspector",
  "settings.theme.customUi.railItem": "rail item anatomy",
  "settings.theme.customUi.menuTrigger": "menu trigger anatomy",
  "settings.theme.customUi.windowControl": "window control anatomy",
  "settings.theme.trait.shape.square": "Square corners",
  "settings.theme.trait.shape.soft": "Soft corners",
  "settings.theme.trait.shape.round": "Round corners",
  "settings.theme.trait.material.solid": "Solid surfaces",
  "settings.theme.trait.material.raised": "Raised surfaces",
  "settings.theme.trait.material.glass": "Glass surfaces",
  "settings.theme.trait.material.flat": "Flush surfaces",
  "settings.theme.trait.pattern.none": "Plain backdrop",
  "settings.theme.trait.pattern.grid": "Grid backdrop",
  "settings.theme.trait.pattern.dots": "Dot backdrop",
  "settings.theme.trait.pattern.scanlines": "Scanline backdrop",
  "settings.theme.trait.ambient.none": "No ambient light",
  "settings.theme.trait.ambient.aurora": "Aurora ambient",
  "settings.theme.trait.ambient.pulse": "Pulse ambient",
  "settings.theme.trait.motion.none": "No motion",
  "settings.theme.trait.motion.subtle": "Subtle motion",
  "settings.theme.trait.motion.expressive": "Expressive motion",
  "settings.theme.trait.hover.none": "No hover feedback",
  "settings.theme.trait.hover.lift": "Hover lift",
  "settings.theme.trait.hover.glow": "Hover glow",
  "settings.theme.trait.entrance.none": "No entrance",
  "settings.theme.trait.entrance.fade": "Fade entrance",
  "settings.theme.trait.entrance.rise": "Rise entrance",
  "settings.theme.trait.entrance.slide": "Slide entrance",
  "settings.skin.error.invalidTheme":
    "That file is not a valid theme package. Layout and motion values must use the documented presets.",
  "settings.skin.notice.themeImported": "Imported theme: {name}",
  "settings.skin.field.label": "Note skin",
  "settings.skin.option.missing": "Missing: {id}",
  "settings.skin.warning.missingActive":
    "The active note skin could not be found: {id}. Choose another skin.",
  "settings.skin.error.list": "Could not read the skin project: {message}",
  "settings.skin.error.action": "Skin package action failed: {message}",
  "settings.skin.error.browserStorage": "Browser storage is unavailable for skin packages.",
  "settings.skin.error.bundledUnavailable": "The bundled note skin is unavailable.",
  "settings.skin.error.bundledAssetUnavailable": "A bundled note skin asset is unavailable: {name}",
  // ------------------------------------------------------------ help / about
  "settings.help.version": "Version {version}",
  "settings.version.test": "Beta",
  "settings.help.upstreamBy": "Upstream by cmdysj",
  "settings.help.poweredBy": "Powered by SOLST-II",
  "settings.help.rightsLine": "All rights remain with their respective holders.",
  "settings.help.licenseLine": "PolyForm Noncommercial License 1.0.0",
  "settings.help.solstLabel": "SOLST-II logo",
  "settings.field.survey.label": "Survey",
  "settings.field.docs.label": "Extension development docs",
  "settings.field.docs.openFailed": "Could not open the extension development docs: {message}",
  "settings.field.onboarding-guide.label": "Open this panel's tutorial",
  "settings.help.developer.title": "Developer options",
  "settings.help.developer.environment.title": "Runtime environment",
  "settings.help.developer.environment.version": "Version",
  "settings.help.developer.environment.channel": "Channel",
  "settings.help.developer.environment.channel.stable": "Stable",
  "settings.help.developer.environment.channel.beta": "Beta",
  "settings.help.developer.environment.channel.development": "Development",
  "settings.help.developer.environment.tauri": "Tauri",
  "settings.help.developer.environment.webview": "WebView2",
  "settings.help.developer.environment.chromium": "Chromium",
  "settings.help.developer.environment.system": "System",
  "settings.help.developer.environment.gpu": "GPU / WebGL",
  "settings.help.developer.environment.theme": "Theme",
  "settings.help.developer.environment.language": "Language",
  "settings.help.developer.environment.dataDirectory": "Data directory",
  "settings.help.developer.environment.developerMode": "Developer mode",
  "settings.help.developer.environment.mode.host": "Desktop developer mode",
  "settings.help.developer.environment.mode.browser": "Browser development mode",
  "settings.help.developer.environment.mode.reveal": "About-page reveal",
  "settings.help.developer.environment.mode.standard": "Standard build",
  "settings.help.developer.environment.notDetected": "Not detected",
  "settings.help.developer.environment.noBrowserData": "No data directory in a browser build",
  "settings.help.developer.copySummary": "Copy summary",
  "settings.help.developer.copySucceeded": "Copied to the clipboard",
  "settings.help.developer.copyFailed": "Copy failed; check clipboard permission",
  "settings.help.developer.performanceHud": "Enable performance monitor",
  "settings.help.developer.performanceHudHint":
    "Show FPS, draw time, memory and render-load graphs.",
  "settings.help.developer.detector": "Enable developer detector",
  "settings.help.developer.detectorHint":
    "Collect deprecated, out-of-range, invalid and error findings. F4 opens the panel.",
  "settings.help.developer.noteBorders": "Enable note borders",
  "settings.help.developer.noteBordersHint":
    "Draw a red border around every preview note; a Hold shows head, body, and tail borders. Click a border to turn it green and show its parameters.",
  "settings.help.developer.exportBundle": "Export diagnostic bundle",
  "settings.help.developer.exportBundleHint":
    "Package the sanitized environment, input-free action sequence, frontend/backend warnings and errors, runtime diagnostics, redacted logs, extension inventory, chart health, playback textures, preview geometry, and renderer health counters into one zip without chart pixels.",
  "settings.help.developer.exportBundleBusy": "Exporting…",
  "settings.help.developer.exportBundleSuccess": "Diagnostic bundle exported to {path}.",
  "settings.help.developer.exportBundleFailed": "Could not export the diagnostic bundle: {message}",
  "settings.help.developer.exportBundleDesktopOnly":
    "The diagnostic bundle can only be exported from the desktop app.",

  // ------------------------------------------------------- the chart project

  // The intro and the offline hint are split around inline `<code>` elements, so
  // the surrounding spaces are part of the strings: Chinese needs none of them.

  // --------------------------------------------------------------- start-up
  "settings.startup.failed": "Start-up did not finish",
  "settings.startup.preparing": "Preparing the workspace",
  "settings.startup.retry": "Start again",
  "settings.startup.progress": "Starting the editor…",
  "settings.startup.downloading": "Downloading {downloaded} / {total}",
  "settings.startup.downloadingSpeed": "Downloading {downloaded} / {total} · {speed}",
  "settings.startup.downloaded": "Downloaded {downloaded}",
  "settings.startup.downloadedSpeed": "Downloaded {downloaded} · {speed}",
  "settings.startup.testWarning.title": "Test feature notice",
  "settings.startup.testWarning.description":
    "RPE Redux is still in testing; you may see visual glitches or occasional instability. Report problems from Help > Survey.",
  "settings.startup.testWarning.dontShow": "Do not show again",
  // --------------------------------------------------------------- updates
  "settings.updates.autoDownload.label": "Automatically download updates",
  "settings.updates.task.label": "Update package",
  "settings.updates.downloadPolicy.label": "Update package download policy",
  "settings.updates.downloadPolicy.description":
    "Download a found update package in the background; installation still requires your action.",
  "settings.updates.downloadPolicy.all": "Wi-Fi and metered networks",
  "settings.updates.downloadPolicy.wifi": "Wi-Fi only",
  "settings.updates.downloadPolicy.never": "Never download automatically",
  "settings.updates.prereleases.label": "Beta channel (pre-releases)",
  "settings.updates.verify.label": "Check for updates",
  "settings.updates.verify.action": "Check for updates",
  "settings.updates.localHandoffFailed":
    "The background update stopped: {message}. Your update backup was retained.",
  "settings.updates.localInvalid":
    "The installer or its adjacent .sig file could not be verified as a newer Windows update.",
  "settings.updates.check": "Check now",
  "settings.updates.updateNow": "Update now",
  "settings.updates.current": "Current version: {version}",
  "settings.updates.checking": "Checking for updates…",
  "settings.updates.available": "Version {version} is available.",
  "settings.updates.downloaded": "Version {version} is downloaded and ready to install.",
  "settings.updates.scheduled":
    "Version {version} will be installed silently after you close the app.",
  "settings.updates.restartPrompt.title": "Update package downloaded",
  "settings.updates.restartPrompt.description":
    "Restart now to install version {version}? If you choose not to restart, the update will be installed silently after you close the app.",
  "settings.updates.restartPrompt.defer": "Do not restart",
  "settings.updates.restartPrompt.restartNow": "Restart now",
  "settings.updates.upToDate": "You are up to date.",
  "settings.updates.unconfigured": "Set a GitHub repository to enable update checks.",
  "settings.updates.installUnconfigured":
    "Automatic installation also needs the updater public key.",
  "settings.updates.error.generic": "The update could not be completed.",
  "settings.updates.error.not-found": "The repository has no releases.",
  "settings.updates.error.rate-limit": "GitHub rate limit reached. Try again later.",
  "settings.updates.error.network": "Could not reach GitHub.",
  "settings.updates.error.timeout": "The update check timed out. Check the network and try again.",
  "settings.updates.error.invalid-repo": "Enter a GitHub owner/repository pair.",
  "settings.updates.error.invalid-response": "GitHub returned an invalid release list.",
  "settings.updates.error.public-key": "Configure the updater public key before installing.",
  "settings.updates.error.portable":
    "Portable builds cannot install updates in place. Download the new version and replace this folder.",
  "settings.updates.error.resource-conflict":
    "Resources are being changed or could not be read: {message}. Close the program using them and retry.",
  "settings.updates.error.tasks-active":
    "Wait for background tasks to finish or cancel them before installing an update.",
  "settings.updates.error.save-first": "Save the current chart before installing an update.",
  "settings.updates.error.install": "The update could not be installed: {message}",
  "settings.updates.verifying": "Verifying the local installer…",
  "settings.updates.preparing": "Preparing a data backup…",
  "settings.updates.downloading": "Downloading update… {downloaded} / {total}",
  "settings.updates.downloadingUnknown": "Downloading update… {downloaded}",
  "settings.updates.installing": "Installing… the app will restart.",
  "settings.updates.installed": "Installed. Restart the app to use the new version.",
  "settings.updates.updated": "Updated from {from} to {to}.",
  "settings.updates.backup": "Pre-update backup: {path}",
  "settings.updates.noNotes": "No release notes.",
  "settings.updates.prerelease": "Pre-release",
  "settings.updates.releaseLink": "View on GitHub",
  "settings.updates.updatedBanner": "Update complete",
  "settings.updates.date": "Published {date}",
  "settings.group.timingDetection": "New chart timing",
  "settings.field.timing-detection-on-new-chart.label": "Auto-detect BPM & offset on new charts",
  "settings.option.timing-detection-on-new-chart.ask": "Ask each time",
  "settings.option.timing-detection-on-new-chart.always": "Always detect",
  "settings.option.timing-detection-on-new-chart.never": "Never detect",
  "settings.field.timeline-undo-jump.label": "Jump to the changed time after undo or redo",
  "settings.field.timeline-undo-jump.description":
    "Moves the playhead and view to the edited time when an undo or redo step completes.",
  "settings.field.timeline-clipboard-ghost-enabled.label": "Show clipboard ghost preview",
  "settings.field.timeline-clipboard-ghost-opacity.label": "Clipboard ghost opacity",
} as const;
