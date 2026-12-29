# Extensions

Extensions are sandboxed JavaScript packages that contribute toolbar and sidebar entries, declarative panels and overlays, notices, settings, and expression helpers. Scripts are a separate standalone domain: the reusable script language, steps, compiler, projections, templates, parameter semantics, and `scriptRegistry` live in `src/core/scripts/` and do not depend on Extension packages. `src/core/extensions/` owns manifest validation, capability gating, owner-scoped registration, sandbox adapters, and package-facing types; `sandbox.ts` defines the package contract and `capabilityGate.ts` builds the API a package may call. Built-in Extension packages live in `src/assets/extensions/`, and `sdk/index.d.ts` is the types-only author surface. The Extensions settings page can install a package from a GitHub repository or browse a JSON marketplace catalog; the Help page opens the generated Extension development docs site. The public Extension pages and their Chinese locale live in `docs-sdk/`.

Start with the [minimal extension guide](extensions-quickstart.md), then use this page as the reference for each capability.

## Package layout

```text
<extension>/
  manifest.json     required
  i18n.json         optional translation catalog
  index.js          required only when the manifest declares `entry`
```

Each directory is one package, and its directory name must equal the manifest `id`. Every Extension is a code package with an `entry` module; Extension manifests no longer embed scripts. Paths inside a package stay relative, and every declared file must exist. Built-ins are compiled from `src/assets/extensions/`; packaged and portable packages are discovered from the host's `extensions/` roots, where a portable package cannot shadow a shipped root or claim a `builtin.*` id. GitHub and marketplace installs are written to `user-data/extensions/` and reported as the `installed` source; removing one deletes that folder. Standalone scripts live in `src/assets/scripts/<id>/` or `user-data/scripts/<id>/` instead.

## Manifest

| Field | Contract |
| --- | --- |
| `id` | Lowercase letter followed by lowercase letters, digits, `.`, `_`, or `-`; 2–64 characters; matches the folder. |
| `name` | Display name, or the English name supplied by the translation catalog. |
| `version` | Non-empty package version string. |
| `kind` | Optional. `"extension"` and the deprecated `"mod"` alias name a code package; `"script"` also requires an `entry`. |
| `engines` | `{ "rpe-redux": <major> }` for the legacy major check, or a semver range string over the full host version. |
| `entry` | Package-relative JavaScript module loaded in the sandbox. |
| `i18n` | Optional package-relative JSON catalog; `i18n.json` is read when present and undeclared. |
| `assets` | Optional name-to-relative-path map for package media. Only bounded image extensions are accepted; reading requires `assets.read`, and `redux.extension.assets` returns bytes, metadata, or data URLs. |
| `assetMetadata` | Optional atlas metadata keyed by an asset name: `frameWidth`, `frameHeight`, and optional `columns`, `rows`, `frameCount`, `margin`, and `spacing`. `redux.extension.assets.info()` returns the declared atlas beside the detected intrinsic size. |
| `capabilities` | Optional capability names; unknown names and duplicates are rejected. |
| `pagedChartSafe` | Built-in-only compatibility declaration for dense paged chart facades; external packages cannot use it to bypass eager loading. |
| `collaboration` | Optional scope: `local` (default), `chart` for changes carried by normal chart transactions, or `shared-service` when peers using the feature must install the same package. The room never transfers or executes Extension code. |
| `dependencies` | Optional package ids that must be enabled first. |
| `conflicts` | Optional package ids that may not be enabled at the same time. |
| `author`, `license`, `sourceUrl`, `homepage`, `repository` | Provenance metadata; shape is validated and trust is never granted. |

The host validates the manifest before registration and reports a structured `ExtensionOperationResult` failure for a bad id, missing name/version, an incompatible or malformed host version declaration, malformed capabilities, invalid translations, self-dependency, self-conflict, an unknown `kind` (`invalidKind`), or a `kind` that does not match the package shape (`kindMismatch`). A translation catalog, when present, must contain an `en` entry and bare keys. Script definitions, default script shortcuts, and data-only packages are no longer Extension concepts.

### Collaboration scope

Extensions are local packages. The `collaboration` field documents whether a package's local behaviour has a room-level consequence:

- `local` is the default. The package may render UI, register shortcuts, or use local services; a peer does not need the package.
- `chart` is for features whose result is ordinary chart state or chart assets. The result reaches peers through the existing transaction and room-asset protocols; peers do not need the package to observe the result.
- `shared-service` is for a feature that needs the package's service contract on each client. Every client using that feature must install and enable the same package and version. The service registry remains process-local, and the room does not distribute package files or run package code on the server.

The existing chunked upload path is intentionally limited to validated chart assets. Extension installation keeps its separate source, fingerprint, consent, and sandbox checks. This field is a package contract; the current room join path does not auto-install packages or reject a client solely from this declaration.

`engines["rpe-redux"]` accepts the legacy integer major or a semver range over the full host version. Ranges support exact and partial versions, `x`/`*` wildcards, `^`, `~`, comparison operators, hyphen ranges, whitespace AND, and `||` OR:

```json
{ "engines": { "rpe-redux": ">=1.0.0-a1 <2.0.0" } }
```

A range is checked before registration. An invalid range reports `invalidHostVersionRange`; a valid range the host does not satisfy reports `incompatibleHostVersion` with both the declared range and the running version.

## Installing packages

The Extensions settings page accepts a repository URL, a raw link, or `owner/repo` shorthand. A `/tree/<ref>/<path>` link selects one package inside a monorepo. A repository link with one manifest is resolved at its default branch; several manifests produce a `manifestMultiple` failure that lists the candidates.

**Install from GitHub** accepts a repository link, while **Choose ZIP** sits to its left and uses the same review. The install dialog keeps only the GitHub link field and no longer offers a folder picker. The native host reads only the manifest, its declared entry and i18n files, and declared assets; a ZIP is never extracted to disk. Local packages use the managed install root, so later updates still need the same review and fingerprint. A folder placed directly in the portable extensions root remains discoverable without the install step.

Inspecting a link downloads only `manifest.json`, the declared `entry`, and the declared or conventional `i18n.json`. The review dialog shows the package name, author, description, version, engine range, capabilities, source commit, and files. Confirming writes those exact bytes to `user-data/extensions/<id>` on desktop, or to the browser's Extension package store on the Web host, and enables the package without a restart. A failed install reports a stable code and the phase that failed (`input`, `marketplace`, `resolve`, `download`, `validate`, `persist`, `load`, or `enable`), plus the request URL, HTTP status, detail, cause, and recovery hint. GitHub packages can be inspected and installed in both hosts; local folder access remains desktop-only, while the browser accepts a ZIP file through its file picker.

## Marketplace catalog

Set **Extensions → Marketplace catalog URL** to a raw HTTPS JSON document. The page loads it on open and lists matching packages; installing an entry opens the same GitHub review as a pasted link. The catalog is data only: it cannot execute code, and the manifest still determines compatibility and capabilities.

```json
{
  "schemaVersion": 1,
  "name": "Example marketplace",
  "updatedAt": "2026-11-02",
  "extensions": [
    {
      "id": "example.distribute",
      "name": "Distribute",
      "author": "Example author",
      "description": "Distribute selected notes across lines.",
      "source": "https://github.com/owner/repo/tree/main/extensions/distribute",
      "version": "1.2.0",
      "ref": "main",
      "path": "extensions/distribute",
      "homepage": "https://example.com/distribute",
      "license": "MIT",
      "tags": ["notes", "distribution"]
    }
  ]
}
```

`source` (or `repository`/`repo`) is a GitHub link or `owner/repo`; `ref` and `path` override its selection. `id`, `name`, and `description` are required, ids are unique, and at most 500 entries are accepted. Invalid catalogs report `marketplaceInvalid`, `marketplaceSchema`, or `marketplaceEntry` with the offending JSON path.

## Capabilities

A manifest declaration is a request. The runtime grants only these names, and every bridge entry checks the grant before delegating:

| Area | Capabilities |
| --- | --- |
| Expression helpers | `scripts` |
| Chart | `chart.read`, `chart.write` |
| Selection | `selection.read`, `selection.write` |
| Document | `document.read`, `document.write` |
| Project | `project.read`, `project.write`, `assets.write` |
| Playback | `playback.read`, `playback.control` |
| UI | `ui.notice`, `audio.play`, `ui.dialog`, `ui.panel`, `ui.sidebar`, `ui.overlay`, `ui.toolbar`, `ui.layout`, `ui.theme`, `ui.contextMenu` |
| Host services | `shortcuts`, `shortcuts.read`, `settings`, `hooks`, `values`, `storage`, `events`, `services`, `styles`, `timers`, `diagnostics` |
| Temporal hit-testing | `hitTest.read` |
| Preview geometry and layout | `preview.read` |
| Runtime preview shaders | `preview.shader` |
| Host-only gate | `host.patch` (deprecated; grants nothing) |

The vocabulary has 39 grantable names plus the deprecated `host.patch` compatibility name. The consent catalog in `src/core/extensions/capabilityCatalog.ts` covers all 40, while `CAPABILITY_CONSENT_ROWS` omits `host.patch` because it never reaches an install dialog. `audio.play` exposes only short named host cues and follows the custom effects volume; it does not accept package URLs or arbitrary Web Audio. `hitTest.read` grants temporal `queryAt`; geometric picking, preview geometry, and layout remain under `preview.read`.

Runtime-backed handles expose their operations directly; every fallible call returns an `ApiResult`, with `unavailable` for an unmounted runtime and `capabilityDenied` for missing consent. The sandbox has an opaque origin and cannot reach the host DOM, Tauri IPC, `window.redux`, network, workers, or child frames. Its only channel is a transferred `MessagePort`, and every result is plain cloned data.

### Capability and payload rules

- Values are handle-only on the package surface. `values.getHandle(id)` resolves an owner-qualified or package-local id; reads of published host values stay available, while writes to host or sibling values are refused with `capabilityDenied`. The package surface does not enumerate the registry.
- `events` delivers lifecycle facts from a fixed allowlist: `extension:callback-error`, `document:opened`, `document:created`, `document:restored`, `document:saved`, `document:closed`, and `selection:after-paste`. Any other name is refused with the stable `eventNotAllowed` code before a subscriber is registered, so a new host event stays invisible until it is added to `EXTENSION_EVENT_NAMES` and documented. `document:*` payloads carry `chart: null` unless the subscriber also declares `chart.read`. `selection:after-paste` omits its request/selection references without `selection.read`, and its chart fingerprints without `chart.read`.
- `ui.contextMenu` and `ui.toolbar` action runners receive a projected `ContextMenuTarget`. `noteIds` and event `refs` require `selection.read`; `beat`, `chartSeconds`, and a notes target's `lineIndex` require `chart.read`. Without either grant the runner still receives `surface` so the action can run.
- Toolbar contributions do not expose binding-display helpers. Use `shortcuts.trigger(id)` for an explicit command invocation; keyboard binding inspection remains host-owned.
- `host.patch` is a deprecated host-only gate name kept for installed manifests. The host strips it while materializing the manifest, so it declares no handle and grants nothing.
- `shortcuts.trigger` is part of the `shortcuts` capability and invokes only an enabled registered command; it does not expose keyboard matching details.

These rules affect the payload and enumeration surfaces only. Existing registrations, menu rows, toolbar actions, and UI rendering keep their current behavior. The host keeps a per-owner capability ledger exposed to tests and audits as `extensionCapabilityUsage()` in `src/core/extensions/extensionApi.ts`; it is not part of the package API.

`document.save` always uses the host save flow. The capability gate drops a caller-supplied `path`, so a package cannot create or overwrite a file in a directory it chooses; the host saves to the Project document store or to its own current/native target. There is no Extension export-to-path operation. Development and automation through `window.redux`, and the internal document API, keep the explicit target.

## Method registry

Every method reachable through `redux` is listed in `src/core/extensions/methodRegistry.ts` with its granting capability, consent risk tier, and whether it writes host state. The sandbox resolves an `api.call` path to a facade handle and member, then looks the pair up before invoking it. An unregistered path is rejected with the stable `methodNotRegistered` code and the dotted path; it is separate from `capabilityDenied`, so a host registration gap is not charged to the package's failure budget. `context.*` methods such as `ui.notice` and `events.on` do not pass through this check; their runner keeps the capability check.

`npm run check:extensions` (also part of `npm run check`) verifies that the registry's handle set matches the handles `capabilityGate.ts` allows. The consent catalog reads the same table for its method examples.

## Settings and values

`settings.registerSetting` and `settings.registerNavigation` take package-local keys. An owner registration is stored as `extension.<owner>.<key>`, and an already qualified key in that namespace is accepted unchanged. Another `extension.*` or `mod.*` key is rejected, so a package cannot claim a host or another package's setting. Register a navigation page for package settings with `settings.registerNavigation`; a row may also point at an existing host page such as `help` by naming that registered navigation key.

`values.define` accepts only `{ id, initial }` on the package surface. Package values always persist in the `values` preference section; `persist`, `storageKey`, and `legacyStorageKey` are ignored. A package therefore cannot select a preference section, adopt a host value, or migrate or delete a host preference key. Use `redux.storage` or a settings row for package configuration.

`values.getHandle` accepts either the owner-qualified id or the package-local id. A local id resolves to `extension.<owner>.<id>` when that value is registered, and otherwise keeps the original id. The returned handle keeps the owner write check for every `set` and `update`.

## Toolbar entries

A toolbar registration is a structural descriptor. `kind` must be `action`, `control`, `field`, `divider`, or `spacer`; a `field` needs a non-empty `value` id, and a `control` must name a host-rendered control id (`playback`, `audition`, `extensions`, or `noiseRendering`). A malformed entry is rejected with `invalid_request` before it enters the registry, so it cannot fail the toolbar renderer or displace another contribution.

## Extension activation and the Redux facade

Extensions are standalone code packages and never register scripts. The activation argument is one owner-scoped facade: `redux.manifest`, `redux.signal`, `redux.i18n`, `redux.ui`, `redux.extension.assets`, `redux.events`, `redux.settings`, `redux.storage`, `redux.timers`, `redux.styles`, and the editor/domain handles exposed by the capability layers. Every sandbox API call is asynchronous and returns a promise. Package event subscriptions are read-only host events; mutating hooks and host DOM listeners are not part of the sandbox contract. The facade never exposes the editor session, timeline, canvas, React state, or file handles. Event creation can set `startValue` and `endValue` independently of `startTime` and `endTime`. Use numeric values on numeric tracks and `#RRGGBB` on the color track. For movement, opacity and color, `startFromTrack: true` samples the addressed track at the new event's start time. `endValueIsOffset: true` adds a numeric end offset to the starting value. The expression model supports numeric lists, zero-based list indexing and `count()` on a list. Script formulas support `min(a, b)`, `max(a, b)`, `clamp(value, lower, upper)` and `lerp(from, to, amount)`.

Standalone scripts live in `src/assets/scripts/<id>/` or `user-data/scripts/<id>/`. Each script folder contains `script.json` (label, description, parameters, steps, and optional default shortcuts) plus an optional `index.js` whole-script source. The script registry validates the steps, compiles one whole program, and automatically registers the script as a command under the `scripts` shortcut category (`scripts.<id>`); triggering that shortcut runs the entire script. Script editing, local persistence, execution, and shortcut ownership no longer pass through Extension activation or owner capabilities.

### `redux.extension.services`

Extensions with the `services` capability can publish a namespaced, versioned service or consume one from another Extension. A service exposes JSON-safe operation arguments and results through the asynchronous bridge.

```ts
const stop = redux.extension.services.provide({
  id: "example.summary",
  version: "1.0.0",
  methods: { summarize: (value) => ({ value }) },
});

const available = await redux.extension.services.resolve("example.summary", "1.0.0");
const result = await redux.extension.services.call("example.summary", "summarize", [42]);
const off = redux.extension.services.onChange("example.summary", (next) => {
  console.log(next?.provider ?? "unavailable");
});
```

Service ids are lowercase namespaced identifiers. Only the provider Extension may replace its registration; disabling or unloading it makes consumers observe an unavailable state and releases every registered callback.

### Provider-backed data and epochs

Use `provideData` when the value itself is the contract between packages. The provider owns the snapshot and advances its epoch whenever the value changes:

```ts
const stop = redux.extension.services.provideData({
  id: "example.summary",
  version: "1.0.0",
  initial: { count: 0 },
});

await redux.extension.services.updateData("example.summary", { count: 1 });
```

A consumer reads the latest bounded JSON snapshot and can subscribe to the same stream:

```ts
const current = await redux.extension.services.readData<{ count: number }>(
  "example.summary",
  "1.0.0",
);
const off = redux.extension.services.onDataChange("example.summary", (next) => {
  if (!next) return; // The provider is unavailable.
  console.log(next.epoch, next.value.count);
});
```

The first snapshot starts at epoch `0`; every update increments it. Replacing, disabling, unloading, or reloading a provider advances the epoch and sends `null` to subscribers until a compatible provider becomes available. Consumers should discard a computation when its captured epoch differs from the latest snapshot. Values are JSON-cloned and stay within the bridge's depth, node, and byte limits.

`redux.values.define` and `getHandle` return bridged handles. Every handle method returns a promise, `subscribe` resolves to a disposer, and `subscribeKey` is an alias for `subscribe`. `define` takes the public `{ id, initial }` shape; `persist`, `storageKey`, and `legacyStorageKey` are ignored, and `validate`, `merge`, and `equals` cannot cross the asynchronous bridge and must be omitted from a definition. A package still writes only its own declared values, and a local id resolves to its owner-qualified value when that value is registered.

### Public hooks

Packages that declare the `hooks` capability can publish and invoke namespaced hooks through `redux.hooks`:

```ts
redux.hooks.register(
  "example.provider:decorate",
  (payload) => ({ label: `${payload.label} ✓` }),
  { fields: { label: { type: "string", required: true } } },
  10,
);

const result = await redux.hooks.invoke("example.provider:decorate", { label: "Note" });
```

Hook names use the provider package id as their namespace. Each hook publishes a field schema; required fields and primitive types are checked before invocation and after every handler result. Handlers run from highest priority to lowest, then registration order. Each handler may return a JSON object whose fields are shallow-merged into the payload; returning `{ cancel: true }` stops the remaining handlers and sets `result.cancelled`. Unknown names, invalid JSON payloads, cancellation, timeout, and handler failures use stable `PublicHookError` codes. Registrations belong to the activation scope and disappear when the package is disabled or unloaded.

## Parameters and shortcuts

A script may declare an `ExtensionParameterSchema` with these parameter kinds: `number`, `boolean`, `text`, `select`, `color`, `beat`, `judgeLine`, and `expression`. The shared parameter dialog renders the schema before a parameterized script runs.

A `judgeLine` parameter passes an integer line index, or an ordered array when `count` is greater than one or `multiple` is set. `count` fixes the expected number of lines; `multiple` without `count` accepts an exact list of any length. When the count is known, the field offers exact, range, and global modes: exact keeps the written lines and order, range draws the required count from the written candidates, and global draws from every line in the chart. An unbounded list offers exact only. A script may set `modes` to an explicit subset such as `["exact"]` when a single-line action must not accept range or global input. Lists use the toolbar syntax (`1,3:5`). The free-line action reuses a line with no notes, events, child lines, or parent, and appends a scratch line only when every candidate is occupied. A scratch line is removed when the dialog is cancelled and reused by later dialogs while it stays empty.

Standalone scripts declare their own `defaultShortcuts`; the script registry registers each script command as `scripts.<id>` with its default bindings and user overrides stored in the shared shortcut preference section. `shortcutScope` is `app`, `instrument`, `workspace`, or `editor`, and defaults to `editor`. The scripts pane and the shortcut editor are the listing surfaces. Extension packages no longer declare script shortcuts.

An Extension with the `scripts` capability may call `context.expressions.register`. It can contribute namespaced chart fields, collection methods, and inline variables with a declarative value schema; methods and inline variables receive a bounded evaluator context and may return a Promise. Persisted references contain the owner and registration id, so two Extensions may use the same display name. Unloading the owner removes the live registration while leaving the AST reference intact; affected scripts remain visibly invalid and cannot be applied or executed until the owner is loaded again.

## Declarative steps

Standalone script definitions and Extension expression helpers share these step expressions:

| Operation | Contract |
| --- | --- |
| `notice` | Emits one localized notice. Requires `ui.notice`. |
| `if` | Branches on whether the detached chart or current selection has notes or events. Requires `chart.read` or `selection.read` for its condition, plus the capabilities of its branches. |
| `repeat` | Repeats a nested step list within the host execution bounds. Requires the capabilities of its nested steps. |
| `forEach` | Iterates a stable `lines`, `notes`, or `events` selection array and binds each item to a safe DSL identifier. Requires `chart.read` and `selection.read`, plus the capabilities of its body. |
| `assign` | Assigns a public note or event field from a host-evaluated expression through the transaction kernel. Requires `chart.read`, `chart.write`, and `selection.read`. |
| `define` | Defines a named DSL variable from a literal, parameter, or host-evaluated expression. |
| `set` | Updates a previously defined DSL variable. Requires `chart.read` when its value reads chart state. |
| `for` | Runs a numeric loop with a named variable and a finite host-enforced iteration limit. |
| `while` | Runs a condition loop with a finite host-enforced iteration limit; the body must update state through Steps. |
| `procedure` | Declares a top-level yellow named procedure with a stable `id`, editable display `name`, and its own `steps`. It is not executed inline; only `goto` enters it. |
| `goto` | Enters a yellow procedure by stable `id`, runs its steps to the end, then resumes after the `goto`. Only yellow procedures are valid targets, nested calls are supported, and recursive cycles stop at the runtime control-flow depth limit. |
| `create` | Adds one note or event from a filled record and binds the id the host assigns to a named handle. Requires `chart.write`, plus `chart.read` when a field reads chart state. |
| `update` | Patches one note or event addressed by its id handle. Requires `chart.write`, plus `chart.read` when the handle or a field reads chart state. |
| `delete` | Removes one note or event addressed by its id handle. Requires `chart.write`. |
| `batchEdit` | Applies one structured `BatchEditRecipe` to the note or event ids produced by its `target` expression. The target may be one id or an id array; its static/runtime type infers the object family, so the step has no separate notes/events selector. Requires `chart.write` and the read capability used by `target` (`chart.read` or `selection.read`); the step does not persist a random seed. |
| `cloneEvents` | Clones the event ids produced by its `target` expression to an authored target-line sequence with structured per-channel distributions and a persisted `division`. Requires `chart.write` and the read capability used by `target`; each run creates its own random seed. |

A step value may be a literal, a validated parameter reference (`{ "parameter": "name" }` or `{ "expression": "..." }`), an array, or a record. There is no arbitrary code step.

In the script workbench the red Main Flow is the execution entry; yellow procedures are editable drafts and callable units below it. Recording ends by creating a new yellow procedure instead of changing Main Flow. Recorded steps are reviewed for selection-scoped loops, hard-coded judge-line indices, and batch numeric values that may be worth extracting as parameters; single scalar fields remain literals without parameter prompts.

`notice.message` is a runtime template. `{name}` reads a variable, loop binding, or parameter in scope; a dotted path reads a field on a bound chart object (`{note.positionX}`), and `.count()` returns a collection length (`{selection.notes.count()}`). Write `{{` and `}}` for literal braces. Unresolved placeholders stay visible rather than becoming empty text. The script editor's `fx` button next to the message field lists these references and inserts the selected placeholder at the caret. For example, after counting updated rows in a variable, the final notice can read `"Updated {updated} notes; {unchanged} need no changes."` Notice text is evaluated while the run is planned, so a refused step aborts the whole run and leaves the chart unchanged.

`value.isNumber()` is a built-in typed predicate: it returns a boolean and only succeeds for finite numeric runtime values. Use it before numeric arithmetic on a field whose event track may carry a number, a color, or text, such as `event.start`.

The FX expression editor uses two columns: the formula on the left and its palette on the right, stacking the two panes only on narrow viewports. The left column also keeps the recently used insertions at its bottom; the inline reference bar shows that same group first. It uses the ordinary collapsible-group and chip styling. Available references are collapsed into `Variables & parameters` and `Context constants`, and methods nest under `Numbers`, `Collections & text`, and `Beat` with their smaller groups (`Trigonometric`, `Collection`, `String`, and so on) inside. Collection helpers such as `count()`, `sum()`, `filter()`, and `map()`, string methods, and `isNumber()` are selectable there, so authors do not need to know their names in advance.

In the FX editor, typing `.` after an expression suggests that receiver's fields and methods, while typing any bare identifier from three characters suggests in-scope variables, parameters, loop bindings, constants, and callable helpers. Continue typing to filter the list; `ArrowUp` / `ArrowDown` move through the choices, `Enter` or `Tab` inserts the selected field or `name()` call with the caret in the right place, and `Escape` dismisses the list. Each candidate uses a compact kind icon whose tooltip names its type (method, function, field, variable, parameter, loop variable, or constant). The detail line under the list shows the active candidate's signature or type plus its localized description. A dynamic track such as `event.start` offers every method that some runtime track value can accept.

A run is already one batch, one transaction, and one selection change, so a script cannot ask for them separately. A step that asks for one of those is refused by name when the script is registered rather than approximated; use the public `api.transaction` request from a `run(context)` script when a workflow needs it.

An object is addressed by its id, and the id is the handle: reading `id` off a note, event, or judge line yields it, and `create` binds the id it receives. A `create` record must name the judge line it belongs to (`lineId`) and, for an event, its track (`eventType`, with an optional `layer`); it must also fill the fields the host requires — `type`, `startTime`, `endTime`, and `positionX` for a note, `startTime` and `endTime` for an event. `update` may fill any field a patch can change but no addressing field. A field name outside that family is reported, not silently written.

Chart metadata is a record with typed fields, not a step: `metadata.composer` reads it and assigning to `metadata.composer` writes it through the same transaction. Judge lines are read-only to a script. Metadata keys outside the documented set are reported, so a misspelt key cannot become a new chart property.

Field expressions always name their source explicitly. A `forEach` step exposes a stable selection array (`lines`, `notes`, or `events`) through its declared `binding`; field reads and writes in its body reference that binding. There is no implicit `self` object and array indexes are never persisted. Use an `if` condition with `test: "count"` and a comparison operator to guard on selection size. The editor renders the loop body below its header with indentation, but execution remains the same bounded Step program.

The declarative vocabulary is intentionally finite and host-owned. Standalone scripts are authored as folder manifests containing one whole program of Steps; their default shortcuts are registered automatically under `scripts.<id>`. Extensions no longer register script definitions or script shortcuts. `batchEdit` applies one existing multi-edit distribution to the homogeneous note or event ids returned by its `target` expression; `cloneEvents` clones homogeneous event ids returned by its `target` expression to its authored target-line sequence and applies its per-channel distributions. Both use fresh runtime randomness and keep no seed in the authored Step; `cloneEvents.division` is persisted as part of the recipe. The multi-edit panel remains the lenient surface — it applies the objects it can and names the rest in a notice.

## Panels, overlays, and sidebar entries

`ui.registerPanel` and `ui.registerOverlay` take a declarative element/text tree and return `{ update(tree, options?), dispose() }`. The host renders the tree; nodes never receive host DOM, React components, or file handles. Interactive nodes carry stable ids and report click, input, change, or file events through the bridge.

Stage overlays are the default: they sit above the authoring canvases and below shell notices. `scope: "window"` fills the application window and can cover the toolbar or inspector; window overlays render below modal scrims. The host layer ignores pointer input, so set `pointer-events: auto` in the tree when an overlay needs direct interaction.

Sidebar separators are independent entries: register a divider and the adjacent icon with separate `ui.registerSidebar` calls. Every registration returns a disposer and is removed when the package unloads.

## Design tokens, sidebar navigation, and JSON storage

These interfaces form the Extension design kit: a package reads the active design system, then reuses the host navigation and storage paths from menus, toolbar actions, and panels.

### `api.theme.tokens()` and `api.theme.subscribe(listener)`

Read the design tokens the host currently applies, and receive a callback when the theme changes.

```ts
api.theme.tokens(): Promise<ExtensionThemeTokens>;
api.theme.subscribe(listener: () => void): Promise<void>;
```

```js
// Read the active tokens once, then build the tree from them.
const tokens = await api.theme.tokens();
const card = redux.ui.registerPanel({
  id: "theme-card",
  tree: {
    kind: "element",
    tag: "div",
    style: {
      color: tokens.colors.foreground,
      background: tokens.colors.panel,
      border: `1px solid ${tokens.colors.border}`,
      borderRadius: tokens.radii.control,
      padding: tokens.spacing["3"],
      fontFamily: tokens.fonts.family,
    },
    text: `${tokens.theme.name}, ${tokens.theme.appearance}`,
  },
});

// Re-read tokens after a theme change and redraw once.
redux.theme.subscribe(() => {
  void redux.theme.tokens().then((next) => {
    card.update({
      kind: "element",
      tag: "div",
      style: { color: next.colors.foreground, padding: next.spacing["2"] },
      text: `${next.theme.name}, ${next.theme.appearance}`,
    });
  });
});
```

The snapshot contains `theme` (`id`, `name`, `appearance`), semantic `colors` (`foreground`, `background`, `panel`, `border`, `accent`, `danger`, `warning`, `success`, `muted`), `radii`, `spacing`, `fonts` (`family`, `monoFamily`, `sizes`), `shadows` (`raised`, `overlay`), and `motion` (`durations`, `easings`). Every leaf is a string read from the document's applied tokens. Use these fields for extension-owned trees and styles so the surface follows the active theme.

**Permission and limits:** `styles`, shared with `redux.styles`. Theme listeners share the 128 event-subscription budget and are released with the activation; `subscribe` has no cancellation hook. A listener that throws is charged to the package failure budget and does not interrupt other listeners.

**Failures:** calling `tokens()`, `subscribe()`, or `layout.anchors()` without `styles` throws `capabilityDenied`. `tokens()` rejects when the host token surface is unavailable. There is no separate theme error code.

**Related:** `redux.styles.add`, declarative panel and overlay trees, `ui.registerPanel` / `ui.registerOverlay`.

### Contributing and applying themes

`api.theme.register`, `api.theme.apply`, and `api.theme.list` require `ui.theme`. A package registers a normal theme document under a local id; the gate qualifies it to `extension.<owner>.<local-id>` before the host validates and stores it.

```ts
const dispose = await api.theme.register({
  id: "compact",
  name: "Compact",
  appearance: "dark",
  colors: { "--accent": "#ff9900", "--surface": "#101318" },
  fonts: { sans: { source: fontDataUrl, weight: "normal" } },
  layoutPreset: { id: "compact", name: "Compact", scales: { toolbar: 0.72, inspector: 0.9 } },
  ui: {
    slots: {
      "statusbar.info": {
        kind: "repeat",
        items: "statusItems",
        template: { kind: "badge", bind: "label" },
      },
    },
  },
});
await api.theme.apply("compact"); // maps the package-local id to its qualified theme
const themes = await api.theme.list(); // includes Extension contributions with source: "extension"
dispose(); // removes the contribution; an active removed theme falls back to dark
```

- The host parses the contribution with the same theme schema as bundled and dropped-in packages: token palette, fonts, icon/background data URLs, chrome, inline layout preset, and published declarative UI slots/components. Unknown fields or unsafe sources reject the contribution with `invalid_request`.
- The same contribution can carry `ui.regions` layers over `titlebar`, `toolbar`, `transport`, `workspace`, `inspector`, `sidebar`, and `statusbar`, plus bounded placement props on every node (`left`/`top`/`right`/`bottom`, `width`/`height`, `rotate`, `opacity`, `layer`). Region layers are decorative, pointer-transparent, and leave host controls as the interactive fallback; `action` and `repeat` are rejected there.
- Inside a region, a `floating` node lays out its children as a stack (row, column, wrap, grid) and accepts a `handle` child that drags the floating surface within the parent region. Children keep individual styles and placement. Only the floating surface's visual offset changes; host controls, hit areas, and layout stay fixed.
- Add `ui.policies` to arrange original host parts with the `part` primitive across all seven regions. Available parts: `titlebar` (`brand`, `menu`, `drag`, `badges`; critical `brand`/`menu`), `toolbar` (`rows`, `transport`; both critical), `transport` (`scrubber`, `readouts`, `stretch`; all critical), `workspace` (`stage`), `inspector` (`inspector`), `sidebar` (`rail`, `audio`), and `statusbar` (`info`, `actions`). A part can be reordered in a stack or positioned directly without `floating`; floating is only for draggable handles. Unknown parts, duplicates, or a missing critical part make the host fall back to its original region markup; without a policy the original path is untouched.
- Add `ui.surfaces` to select host-implemented shell variants: `toolbar` (`top` or `left-rail`), `sidebar` (`right-rail` or `top-bar`), and `inspector` (`docked` or `floating`). A surface's `display` accepts `labels` (`show`, `hidden`, `tooltip`), `fields` (`inline`, `popover`), `dividers` (`horizontal`, `vertical`), `overflow` (`scroll`, `more-menu`), and `transport` (`inline`, `separate`) only where the selected variant implements them. `items` maps registered toolbar action or sidebar navigation ids to `icon`, `label`, `icon-label`, or `auto` (up to 64 entries), and a floating `inspector` `frame` accepts `handle`, `resizable`, and `bounds` (`viewport` or `workspace`). Options outside the selected variant's capability set reject the contribution with `invalid_request`; an omitted variant or field keeps the authored surface, and invalid recipes fail closed to the default layout. The host rebinds its DOM surfaces when a theme's layout contribution changes so the workspace canvas, transport, and inspector stay live.
- The new theme appears in Appearance with the generated preview. Applying it persists the qualified id as the active theme; the panel also re-applies when a registered theme with that id is replaced or finishes loading after startup.
- The returned disposer is owned by the activation and called on unload. Disposing an older registration does not remove a newer replacement with the same id; removing the last active copy restores `dark`.
- Reads and writes are separate grants: reading tokens or subscribing still needs `styles`, while registration and application need `ui.theme`.

### `api.sidebar.open(id)` and `api.sidebar.close(id)`

Open or close one sidebar route owned by this package.

```ts
api.sidebar.open(id: string): Promise<boolean>;
api.sidebar.close(id: string): Promise<boolean>;
```

```js
// The route was registered earlier:
// redux.ui.registerSidebar({ id: "inspector", panelId: "panel", icon: {...} });
const opened = await api.sidebar.open("inspector");
if (!opened) {
  redux.ui.notice({ key: "notice.sidebarMissing" }, { level: "warning" });
}

// Closing is a no-op when another panel is active.
const closed = await api.sidebar.close("inspector");
```

A bare local id resolves to this package's `api.sidebar` registration or its `redux.ui.registerSidebar` route. Both methods return `false` for a missing item or a separator. `open` runs the route's normal activation path; `close` asks the mounted inspector to close only while that route's panel is the active pane.

**Permission and limits:** `ui.sidebar`, with an owner check. An id registered by another package or a host entry is refused with `capabilityDenied`; opening or closing another route never changes that route's state.

**Failures:** `capabilityDenied` for another owner; `false` for an unknown id or a non-item entry.

**Related:** `api.sidebar.register`, `redux.ui.registerSidebar`, `api.contextMenu` and `api.toolbar` action runners.

### `redux.storage.getJSON(key)` and `redux.storage.setJSON(key, value)`

Store and read plain JSON through the package's owner-scoped storage entries.

```ts
redux.storage.getJSON<T = unknown>(key: string): Promise<T | null>;
redux.storage.setJSON(key: string, value: unknown): Promise<void>;
```

```js
// Missing or unparseable entries read as null, so a default keeps working.
const previous = (await redux.storage.getJSON("recent-opens")) ?? [];
await redux.storage.setJSON(
  "recent-opens",
  [Date.now(), ...(Array.isArray(previous) ? previous : [])].slice(0, 10),
);

const history = await redux.storage.getJSON("recent-opens");
console.log(history);
```

`setJSON` accepts objects, arrays, strings, finite numbers, booleans, and null. It serializes once and writes the same owner-scoped string entry used by `redux.storage.set`; `getJSON` parses that entry.

**Permission and limits:** `storage`; keys are 1-128 characters and the encoded value is limited to 256,000 bytes. The key is scoped to the calling package, so another package's entry is not addressable. Disabling or unloading preserves these entries; uninstalling the package removes them.

**Failures:** `getJSON` returns `null` for a missing key, malformed JSON, or an entry over the size bound. `setJSON` with a non-JSON value throws `storageValueNotJson`; an encoded value over 256,000 bytes throws `storageValueTooLarge`. The owner-scoped string entry is unchanged when either check fails.

**Related:** `redux.storage.get`, `set`, `delete`, and `clear`.

## Right-click menu rows

`ui.contextMenu` adds rows to a surface's right-click menu. A row names the surfaces it belongs to, its label, and a runner; `shortcut` is display text, while `shortcutId` borrows a registered shortcut's live binding. The host strips `shortcutId` from package registrations, so a package cannot claim a host binding. Ids are owner-qualified as `extension.<owner>.<local>`, and `get` and `entry` return only this package's rows. `update` replaces a row in place and `unregister` removes it; both accept the local id or the owner-qualified id and reject an id owned by another package.

```js
const row = {
  id: "trim",
  order: 100,
  contexts: ["notes", "events"],
  label: "Trim selection",
  shortcut: "Ctrl+T",
  run: (target) => console.log(target?.surface),
};
const dispose = await api.contextMenu.register(row);
await api.contextMenu.update({ ...row, label: "Trim notes" });
const rows = await api.contextMenu.get();
const stop = await api.contextMenu.subscribe(() => {});
await api.contextMenu.unregister("trim");
stop();
dispose();
```

A row's `contexts` names the menu surfaces that draw it. The timeline renders `notes` and `events`; the remaining names are reserved for the menu sites that own them. Every sandbox call is asynchronous, so the handle returns promises even when the host operation itself is synchronous.

Extension UI owns its own panels, overlays, sidebar routes, and toolbar entries. Host-wide appearance is contributed through `ui.theme`: an Extension can bundle its theme data and declarative UI slots with its layout presets and commands, then register and apply it through the theme handle above. It still cannot inject unscoped CSS or arbitrary host markup; the published theme schema and UI ids remain the host contract for replacing those regions. Layout changes use the named preset API below rather than host-chrome selectors. The `styles` capability is scoped to the package's own panel and overlay mounts; selectors cannot reach host chrome. A style sheet is wrapped in an owner-scoped `@scope` against the mount attribute, so a rule such as `.redux-titlebar` matches nothing outside that package's surfaces. Document-global at-rules (`@keyframes`, `@font-face`, `@property`, `@counter-style`, and `@page`) are rejected because their names are not scoped to the mount; `@import`, `@namespace`, and nested `@scope` are rejected as well.

## Versioned design components

The sandbox exposes a host-owned design catalog through `redux.ui`. The catalog lists supported slots and versioned primitives; the first export contains `text`, `button`, and `stack` for the `inspector.panel` and `editor.drawer` slots.

```ts
const catalog = await redux.ui.designCatalog();
const dispose = redux.ui.registerDesignPanel({
  id: "summary",
  slot: "inspector.panel",
  component: {
    type: "button",
    version: 1,
    props: { id: "refresh", label: "Refresh", variant: "solid" },
  },
  onEvent(event) {
    if (event.nodeId === "refresh" && event.kind === "click") {
      // Refresh the Extension's own state.
    }
  },
});
```

The host validates the slot, component version, closed props schema, tree depth, child count, and node count before rendering. Components resolve to host-owned design primitives; package code cannot pass React elements, DOM nodes, CSS, URLs, or product-domain objects through this contract. A returned disposer removes the registration, and the activation scope removes it again when the package is disabled or unloaded.

The complete provider/consumer, hook, and design-slot example is in [`sdk/examples/composition.ts`](../sdk/examples/composition.ts). It is type-checked with the published SDK surface.

## Chart operations

Chart writes are one atomic `transaction` request and require `chart.write`. Read with `api.chart` or `api.selection`, build a request, then call `api.transaction.preview` or `api.transaction.apply`. Do not mutate a read snapshot; use the ids and values it returns.

All `api.chart` read methods are asynchronous and always return a Promise; callers must await them, including small lookups such as `state()`, `metadata()`, `line()`, and `inspect()`. `api.chart.range()` returns the authored content boundary as `startBeat`, `endBeat`, `startSeconds`, and `endSeconds`. It covers notes, ordinary event tracks, and Shader events; it is not the duration of the referenced audio file. The stable convenience reads `api.chart.metadata()`, `api.chart.lines()`, `api.chart.notes()`, and `api.chart.events()` remain available; `api.chart.read()` is the unified filtered reader. The host resolves chart reads through its revision-scoped analysis worker, so a result is accepted only when the chart revision is still current.

`api.beats` provides exact arithmetic for reduced beat triples without converting through floating point. `add` and `subtract` combine two triples; `addFraction` adds a numerator/denominator fraction. Each helper returns an `ApiResult` and is available with `chart.read`.

```js
const end = await api.beats.addFraction([2, 0, 1], 1, 2);
if (end.ok) {
  console.log(end.value); // [2, 1, 2]
}
```

`api.chart.lineGroups()` returns the flat judge-line folders as `{ index, name, lineIndices }` without materializing the complete chart snapshot. Use the returned name with `lineGroups.assign` when a script should keep working after folder indices change.

```js
const lines = await api.chart.read("lines");
if (lines.ok && lines.value.length > 0) {
  const result = await api.transaction.write.apply({
    request: {
      label: "Add tap",
      notes: {
        insert: [
          {
            lineIndex: 0,
            note: { type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1], positionX: 0, above: 1 },
          },
        ],
      },
    },
  });
  if (result.ok && result.value.status === "committed") {
    ui.notice("Tap inserted.", { level: "success" });
  }
}
```

A request may update chart `metadata`, replace the tempo map under `timing.bpmList`, insert or update judge lines, create named line folders, assign lines to a folder, and insert, update, or delete notes and events by id. Notes and events use reduced beat triples, not seconds. `lineGroups.create` appends a folder and `lineGroups.assign` accepts a folder name or index plus `lineIndices` or `lineIds`; the two operations can be combined in one transaction. A folder name is trimmed and stripped of commas and parentheses so it remains usable as a line-selection token.

`preview(request)` validates a dry run and returns a preview id only when the status is `previewed`; pass that id to `apply(previewId)` or discard it with `cancel(previewId)`. `apply` status is `committed`, `unchanged`, `rejected`, `conflict`, or `unavailable`, with issues, affected object ids, and history metadata inside `value`. A read page with an old cursor returns `stale_read`; a request with an old `expectedGeneration` is rejected with issue code `stale_read`; a commit after the chart changed returns `conflict`. Re-read and rebuild instead of retrying blindly.

The public [Chart operations](../docs-sdk/en/place-note.md) guide walks through a complete plugin, selected-note updates, events, and result handling.

### Extend fields

Extensions can request `chart.extend-fields` and register schemas for properties on chart objects. Set `objectKind` to `note`, `event`, or `judgeLine`; the host keeps field names isolated per object kind and exposes note fields in the native inspector and batch editor today, leaving the same contract available for event and judge-line editors.

```js
await api.extendFields.register({
  id: "hand",
  objectKind: "note",
  field: "hand",
  label: "Hand",
  kind: "select",
  options: [
    ["", "Unmarked"],
    ["left", "Left hand"],
    ["right", "Right hand"],
  ],
  clearValue: "",
});
```

The field registry is owner-scoped and is cleared when the Extension is disabled or unloaded. Field values remain ordinary chart properties and are written through the normal transaction path; the registry only supplies editor controls and validation metadata.

Registered fields whose names are valid script identifiers are also live script fields: `note.hand`, `event.eventTag`, and `line.rollWeight` can be read and written in assignment, create, and update steps while the owner is loaded, and they appear in the assignment field picker and formula completion. Macro recording keeps these scalar fields in note/event/judge-line snapshots, patches, inferred diffs, replay, and macro-to-script conversion. Removing the registration immediately makes existing references invalid again. Dotted or hyphenated field names remain native chart properties but are not addressable as dot member identifiers in scripts.

When a contributed field is visible in the note Inspector or batch editor, its label has a dashed underline. Hovering or focusing that label opens the shared tooltip with the owning Extension id; native fields have no provenance marker. This presentation metadata is derived from the owner-scoped registry entry and does not change the field value or transaction contract.

## Trust

`author`, `license`, and provenance URLs are metadata. Trust is host-computed from the package bytes and a user confirmation bound to the current fingerprint. The states are `builtin`, `local-trusted`, `external-pending`, and `blocked`; consent is `none`, `current`, or `stale`. Changed bytes require confirmation again.

Only a package whose id, version, manifest, translations, and entry bytes match the canonical digest of the shipped package is marked built-in. An unverified package cannot claim a `builtin.*` id, and a portable package never shadows a shipped root. Built-in entries use a deferred loader and are not evaluated until enabled. Shipped standalone scripts live in `src/assets/scripts/<id>/`; they are always available as scripts rather than as an enabled Extension package.

Mutation hooks (`session:before-commit`, `chart:parse`, `chart:parsed`, `chart:validate`, `chart:serialize`, and document lifecycle hooks) are not available in the sandbox. Use an explicit transaction or the public document and chart APIs. Owner-scoped ids keep package resources separate: script-default shortcuts use `extension.<owner>.script.*`, while explicit shortcut, toolbar, and value registrations use `extension.<owner>.*`; a package may write only its own declared values. Legacy `mod.<owner>.script.*` bindings are migrated once.

## Start with all Extensions disabled

Starting with all Extensions disabled skips Extension code for one launch. The host still registers manifests and reads package text, but it never evaluates an entry or enables a default built-in, so Settings → Extensions remains available for disabling or removing the package that broke the previous launch.

All Extensions are disabled when the launch URL sets `extensions=off` (or the legacy `mods=off`), when the desktop host starts with `--extensions-off` or its watchdog marks the previous activation pass as unfinished, or when the user chooses **Start with all Extensions disabled** on the startup failure screen. That last request is stored once and cleared as soon as the next launch consumes it, so the following normal start loads Extensions again.

## Preview geometry

`api.preview` reads the objects visible in the last painted live-preview frame: notes, holds, and judgement lines. `snapshot()` reads the current frame once; `frame(request)` renders an offscreen frame selected by chart seconds or beat and resolves to an encoded data URL; `subscribe(listener)` follows painted frames and resolves to a disposer. A listener receives `null` when the document is cleared or the preview is hidden. Frame rendering never seeks playback or changes the live preview; each edge defaults to a 960×540 frame, accepts 16–1920 pixels, and the total area is capped at 1,000,000 pixels. Supported encodings are `png`, `jpeg`, and `webp`.

```js
const result = await api.preview.snapshot();
if (result.ok) {
  const { bounds, viewport, objects } = result.value;
  for (const object of objects) console.log(object.id, object.client.head);
}
const stop = await api.preview.subscribe((snapshot) => {
  if (snapshot) drawFromSnapshot(snapshot);
});
```

Each object carries a stable chart id (or an index fallback) and two coordinate spaces: `client` is relative to the application viewport and `surface` is relative to the preview canvas's top-left corner. `bounds` is the canvas in client space, `viewport` is the painted frame inside it, and `rotation` is clockwise degrees. Use `api.hitTest.geometry()` for the collision geometry used by picking. A consumer that animates runs its own clock through `timers` and reuses the latest snapshot between paints.

## Runtime shaders and note fields

`redux.shader` registers transient runtime shader passes and transient note fields for the live preview and requires `preview.shader`. It is a generic rendering seam: the host exposes layered masks, frame state, and package-owned note fields, but no domain rules such as “next note”, playhead scheduling, or chart-derived selection. A package that wants a next-note highlight computes that rule itself from `chart.read("notes")`, `chart.read("timing")`, and `playback.subscribe(tick)` (or the package's own clock), then marks the note through its runtime field.

Passes are full-screen GLSL fragment passes, ordered by `position` (`before-chart` or `after-chart`, default `after-chart`) then `order`, then registration sequence. `register(definition)` returns the stored status and replaces a pass with the same owner-scoped id; `update(id, patch)` changes `label`, `source`, `values`, `position`, `order`, `enabled`, `global`, or `mask` (`null` removes the selector); `enable(id)`, `disable(id)`, `unregister(id)`, and `list()` manage the rest. A package receives local ids; the host qualifies them as `extension.<owner>.<local>`. At most 8 passes exist per owner and 32 overall; source is at most 32 KiB and values hold at most 16 custom uniforms of a finite scalar or 1–4 component vector. Passes and runtime fields persist only for the activation that registered them and are removed when the package is disabled or unloaded. They never modify chart data, undo history, save output, or export metadata.

### Mask selectors

A pass may declare one `mask` selector. The renderer paints matching visible notes into a shared mask atlas and the shader samples the selected channels with the helper for that atlas:

- **Semantic note layers** — `{ layers: ["chart.note.tap", "chart.note.flick"] }` (or `kind: "layers"`). The semantic render-layer ids currently painted by the preview are `chart.note.hold`, `chart.note.drag`, `chart.note.tap`, and `chart.note.flick`; each occupies one channel of the RGBA layer atlas. Use `rpeLayerMask(uv)` to read the union selected by this pass. Other layer ids in the semantic hierarchy (`chart.judge-line`, HUD bands) are reserved until their renderer mask adapters exist; declaring one now is rejected instead of silently returning an empty mask.
- **Runtime note fields** — `{ kind: "note-field", field: "next", value: true }`. A runtime note field is a transient, owner-scoped value attached by stable note id. Only the owning package can set, clear, or read its own fields through `setNoteField(noteId, field, value)`, `clearNoteField(noteId, field)`, and `getNoteField(noteId, field)`; values are a string (at most 128 characters), finite number, or boolean. Fields are not chart properties: chart transactions, inspectors, undo, save, export, other packages, and users cannot see or modify them, and disabling or unloading the package clears them. The field atlas yields the union of notes whose value strictly equals the pass's selector value; use `rpeNoteFieldMask(uv)` to read it. Up to 16 field names and 4,096 note entries exist per owner, and at most four distinct note-field selectors share the global RGBA field atlas; extra selectors are rejected rather than silently sharing a channel. Fields are matched by note id, so a note without an id never matches and deleted notes simply stop painting.

```js
await redux.shader.register({
  id: "next-note-tint",
  label: "Next note multiply tint",
  mask: { kind: "note-field", field: "next", value: true },
  source: `uniform sampler2D screenTexture;
uniform vec3 tintColor;
void main() {
  vec4 base = texture2D(screenTexture, uv);
  float mask = rpeNoteFieldMask(uv);
  gl_FragColor = vec4(mix(base.rgb, base.rgb * tintColor, mask), base.a);
}`,
  values: { tintColor: [1.0, 0.8, 0.4] },
  order: 10,
});

// Mark the note chosen by the package's own rule; clear the previous one.
await redux.shader.setNoteField(nextNoteId, "next", true);
await redux.shader.clearNoteField(previousNoteId, "next");

// Change a uniform in place; the live preview repaints.
await redux.shader.update("next-note-tint", { values: { tintColor: [0.4, 0.9, 1.0] } });
```

Layer masks use the same register shape with `mask: { layers: ["chart.note.hold"] }` and `rpeLayerMask(uv)` in place of `rpeNoteFieldMask(uv)`. The two helpers return a coverage float from `0` to `1`; sample a helper only when the pass declares the matching mask, because both atlases share the pass's selection vector.

```js
await redux.shader.register({
  id: "hold-outline",
  label: "Hold layer tint",
  mask: { layers: ["chart.note.hold"] },
  source: `uniform sampler2D screenTexture;
void main() {
  vec4 base = texture2D(screenTexture, uv);
  float mask = rpeLayerMask(uv);
  gl_FragColor = vec4(mix(base.rgb, base.rgb * vec3(1.0, 0.55, 0.35), mask), base.a);
}`,
});
```

The source accepts the existing RPE/portable preview dialect: `uniform sampler2D screenTexture;`, `texture2D(screenTexture, uv)`, `uv` and `gl_FragColor` are adapted for both WebGL dialects. Set `global: true` (the default) to composite the game HUD before the pass; set `false` to affect only the playfield. The host supplies these generic uniforms when the shader declares them:

| Uniform | Meaning |
| --- | --- |
| `u_time` / `time`, `u_chartSeconds` | Rendered frame time in chart seconds. |
| `u_beat` | Current beat at the rendered frame time. |
| `u_playing`, `u_playbackRate` | `1` while transport plays (otherwise `0`) and the active playback rate. |
| `u_layerMask`, `u_noteFieldMask` | Built-in sampler units; prefer the mask helpers above. |

The host-owned names listed above cannot be overridden through `values`. A package computes and maintains its own runtime fields; field mutations invalidate the mounted preview so a paused editor repaints on the next frame. Runtime passes also run in offscreen preview-frame capture, whose cached renderer synchronously links changed pass sources before painting. A pass whose GLSL fails to compile is skipped in the live preview like any other shader compile failure; registration validation checks shape, limits, field selectors, and mask layers.

## Time-aware hit testing

`api.hitTest.queryAt(request)` is the asynchronous temporal object query, not a geometric picker. It always returns a Promise and reads chart objects active at one explicit chart time. The request must contain exactly one of `time.seconds` or `time.beat`; the response contains `chartFingerprint`, `generation`, `totalHits`, `truncated`, a stable `ordering`, and a `hits` array from one read-consistent chart revision. `limit` bounds the returned list (default 100, maximum 1000); `eventTypes` filters event tracks without changing order. A preview request may omit `lineIndex` or use stable `lineId` to inspect every or one judge line, but any query that includes events must explicitly provide `eventLayer`; note/line-only preview queries may omit it. A timeline request must include `lineIndex` or `lineId`, `eventLayer`, and `coordinateSpace: "chart-time"`. Each hit includes `lineId`; note hits include `noteType`, while event hits include their numeric layer or `"extended"`, current `eventValue`, endpoints, and easing parameters. Synthetic `noiseActiveEvents` are included when present. Results are ordered by line index, notes, judge line, event-track order, and event index. The query returns detached object references and beat ranges; it does not select an object, move focus, seek playback, scroll, change the viewport, or write editor history. Requests are superseded when a newer analysis request is issued for the mounted host.

```js
const result = await api.hitTest.queryAt({
  surface: "timeline",
  time: { beat: [32, 0, 1] },
  lineId: "line-1",
  eventLayer: 0,
  coordinateSpace: "chart-time",
  include: ["note", "event"],
});
if (result.ok) {
  console.log(result.value.chartFingerprint, result.value.generation);
  for (const hit of result.value.hits) console.log(hit.kind, hit.lineId, hit.time);
}
```

The existing `api.hitTest.pick()` remains the geometric screen-coordinate picker. Use it when a caller already has a point in the mounted preview or timeline surface; use `queryAt()` when the caller has a chart time and must leave the human editing surface untouched. `coordinateSpace: "chart-time"` identifies the temporal chart reference used by timeline callers; it is not a CSS or canvas coordinate system.

## Layout anchors

`api.layout.anchors()` returns the visible host regions (`workspace`, `toolbar`, `inspector`, `sidebar`) and visible form controls. Each entry has an id, kind, host label, and client-space rectangle. Values, input text, and DOM nodes are never exposed. Sample it on demand from the consumer's own animation loop.

```js
const layout = await api.layout.anchors();
if (layout.ok) {
  for (const anchor of layout.value) console.log(anchor.kind, anchor.label, anchor.client);
}
```

## Layout presets

`redux.layout` exposes read-only anchors plus named layout presets. A preset is data: an optional arrangement for the toolbar or rail and bounded scale values for the shell regions. Registering requires `ui.layout`. A package's local preset ids are qualified as `extension.<owner>.<id>`; `apply` accepts the local id for the calling package and any package with the capability can apply a full registered id.

```js
const dispose = await redux.layout.register({
  id: "dense",
  name: "Dense editing",
  arrangement: {
    toolbar: {
      slots: [
        {
          slot: 1,
          items: [{ id: "toolbar.playback" }, { id: "toolbar.line" }, { id: "toolbar.division" }],
        },
      ],
      hidden: ["editor.free-camera"],
    },
  },
  scales: { toolbar: 0.68, inspector: 0.9 },
});
await redux.layout.apply("dense");
console.log(await redux.layout.active()); // "extension.<owner>.dense"
dispose();
```

- `arrangement.toolbar` and `arrangement.sidebar` accept `{ slots: [{ slot, items: [{ id }] }], hidden: [id] }`. The toolbar has slots `1` and `2`; the rail has slot `1`. An omitted surface keeps its saved layout.
- Ids must name registered toolbar or rail entries. Unknown ids are ignored at apply time, and registered entries the preset does not name keep their authored row or column unless listed in `hidden`.
- `scales` accepts `toolbar`, `statusbar`, `inspector`, `sidebar`, and `progress`, within the same bounds as General → Interface and the panel seams. Invalid keys, duplicate placements, unknown fields, and out-of-range scales reject the registration with `invalid_request`.
- `redux.layout.presets()` lists `{ id, name, description?, owner? }`; `redux.layout.active()` returns the last applied preset id or `null`.
- Applying writes the same saved arrangement and region scale values the interactive layout editor owns. It is not a live overlay: it stays applied after the package unloads, and applying another preset replaces only the surfaces and scales it defines.

A theme package can name a registered preset in its `layoutPreset` field or carry an inline preset object validated by the same schema. The registry registers an inline preset as `theme:<theme-id>:<preset-id>`. When the theme becomes active, its preset is applied once and the id is recorded; later layout edits remain the user's. See [Theme packages](../src/assets/themes/README.md).

## SDK

`sdk/index.d.ts` is the types-only author surface. It forwards the curated `src/core/api/sdk.ts` barrel, which re-exports manifest, context, script, parameter, step, i18n, and trust types from the runtime modules. `npm run check` type-checks the entry and examples. The SDK has no runtime.
