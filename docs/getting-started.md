# Getting started

RPE Redux is a desktop editor for Phigros custom charts. This page takes you from installation to a saved first chart. It is the user guide; the codebase guides live in [Development](development.md) and [Architecture](architecture.md).

## Contents

- [Install](#install)
- [First launch: the Project document list](#first-launch-the-Project list)
- [Open, import, or migrate a chart](#open-import-or-migrate-a-chart)
- [Create a chart](#create-a-chart)
- [The editor workspace](#the-editor-workspace)
- [Save, export, and render](#save-export-and-render)
- [Settings, help, and updates](#settings-help-and-updates)
- [Where your data lives](#where-your-data-lives)

## Install

RPE Redux ships as a desktop application for Windows and Linux. Windows 10/11 needs the WebView2 runtime; the installer downloads it when it is missing, so the first install needs internet access. Linux needs WebKitGTK 4.1 and an x64 distribution.

- **Windows:** download the NSIS installer for your architecture (x64, x86, or ARM64) from the repository's Releases page and run it.
- **Linux:** download the `.deb`, `.rpm`, or `.AppImage` package. AppImage is the only format the in-app updater can replace; `.deb` and `.rpm` installs upgrade through the package manager.
- **Portable:** a portable folder keeps every path beside the executable and updates by replacing that folder.

Every build published so far is an alpha pre-release. The repository home page only shows the newest stable release, so an alpha series is listed on the Releases page rather than in the repository sidebar.

Building from source instead is described in the [README](../README.md#build). The first development launch requires Node.js 22.18+, Go 1.26.12+, Rust stable, and the platform C++ toolchain.

## First launch: the Project document list

The application opens on the Project document list. The list on the right holds one card per Project document; the left column shows the selected chart's details and its Open, Export, and Delete actions. Selecting a card does not start preview audio; that waits for an explicit play. Right-click a card for the same actions, plus Rename, which edits the name, composer, charter, and difficulty shown on the detail card. `Q` and `E` move the selection through the visible rows; a just-imported chart keeps a short **NEW** marker, and a confirmed delete replaces its card with a skeleton until the service answers.

The Project document list is empty on a fresh install, so start with one of:

- **New chart** — create a blank chart.
- **Import a chart** — pick a JSON, PEZ, official Phigros, or PhiEdit chart.
- Drag a chart file or folder onto the window.
- **More → Import from RPE…** — migrate an existing RPE installation.

On the first run a three-step **Quick setup** asks for your usual editor preferences, then lets you choose between the **Dark** and **RPE Classic** themes and, finally, between the **Classic** and **RPE Classic** timeline grid color presets. The grid preset is independent of the interface theme. After that the anchored walkthrough covers the workspace. Reopen it from **Help → Open tutorial** or the tutorial row on **Settings → Help**.

## Open, import, or migrate a chart

| Source | Where | Notes |
| --- | --- | --- |
| RPE installation | More → Import from RPE…, or drag and drop | A folder with `PhiEdit.exe` and a `Resources` folder opens a review listing every parsed setting and chart. Settings with an editor counterpart carry a checkbox; source fields without one are skipped. Check what to overwrite and the charts to import; each chart shows its song title, composer, and charter. Custom beat-line colours from `division_color.txt` are carried over where the editor has a fixed subdivision colour. |
| PhiEditer installation | Import dialog → Choose PhiEditer folder, or drag and drop | A folder with `PhiEditer.exe` and a `Resources` folder opens the same review shape. `Settings.txt` supplies the chart index (song, cover, level, composer, charter) and four mapped preferences: music volume, hit-sound volume, wheel scroll speed, and timeline grid count. Selected PEC charts are converted and imported with the media from `Resources`. |
| Official Phigros JSON | Import a chart, or drag and drop | Converts to the RPE chart model and reports conversion differences. |
| PhiEdit PEC package | File → Import chart, or drag and drop | Pairs the chart with its media and reports conversion differences. |
| RPE JSON / PEZ file | File → Import chart, or drag and drop | Opens the file and adds it to the Project document store on save. |

Imports that lose or approximate data show a **compatibility report** listing the differences. The report is informational; the imported chart is already usable.

A dropped path is classified before an importer runs: a native RPE installation (`PhiEdit.exe` plus `Resources`) or an old PhiEditer installation (`PhiEditer.exe` plus `Resources`) opens its import review, other RPE, official, and PhiEdit charts go to the matching chart flow, an Extension package offers the Extensions settings page, and a Phira note-skin package offers the note-skin settings page.

**File → Return to Project document list** closes the current document and returns to the Project document store. **Ctrl+Shift+H** (Show Project document list) opens the Project document store without closing the chart, so the chart stays open behind it.

## Create a chart

`Ctrl+N` creates a blank chart. Fill it in through the sidebar and inspector:

1. **Chart information** — name, composer, charter, illustration, and level.
2. **Asset library** — music, background, cover images, and GLSL shader files. Select any asset for an inline preview; on a loose desktop chart, **Open externally** launches the associated editor and saved changes are reflected in the preview. Select a project GLSL asset to choose which detected uniforms are exposed and optionally give them user-facing names; shader events then use that asset-library configuration in the inspector. Assets are stored with the chart and travel inside a PEZ package.
3. **Timing** — the BPM list that all beat positions refer to.
4. **Judge line** — the playfield lines; notes and events attach to them.
5. **Note editing** and **Event editing** — the chart contents.

New-chart behaviour (for example, whether the editor asks before adding the first judge line) is configurable in **Settings → Editor**.

## The editor workspace

The window has one authoring surface:

- **Stage** — the centred preview of the chart, with in-game UI and hit effects. Judge lines can be moved and rotated directly on it.
- **Timeline** — notes and events on the current judge line; scroll to move, drag to edit, and use the region switches to change what it shows.
- **Inspector** — the fields of the selected object, or the inspector page chosen in the sidebar.
- **Sidebar** — one ordered list of destinations: chart information, timing, judge line, note and event editing, asset library, waveform/spectrum, curve note fill, curve trajectory generation, multi-line editing, multi editing, chart issues, collaboration, and render chart.
- **Status bar and transport** — playback position, chart readouts, and transport controls.

The most useful view shortcuts:

| Action                                      | Default                    |
| ------------------------------------------- | -------------------------- |
| Preview only / previous complete layout     | `Ctrl+Space`               |
| Note region / event region / preview region | `Ctrl+Shift+Q` / `W` / `E` |
| Notes and events together                   | `Ctrl+Shift+R`             |
| Reset the view                              | `Ctrl+Shift+F`             |
| In-game UI                                  | `Ctrl+Shift+G`             |
| Play / pause                                | `Space`                    |
| Settings                                    | `Ctrl+K`                   |

Placement and editing defaults are in [Keyboard](keyboard.md). Every binding is editable in **Settings → Shortcuts**.

The window address names the destination: `#/` is the Project document list, `#/chart/<id>` is one Project document, `#/editor` is a native or untitled document, and `#/?settings` opens the settings window above the current destination on its first page. Reloading a chart address reopens that project; Back returns to the Project document store or closes settings, and an unsaved chart asks before it leaves.

## Save, export, and render

Saving and exporting are different operations:

- **Save** (`Ctrl+S`) writes a named revision into the Project document list: the chart plus its assets, in `user-data/redux.db` and the content-addressed asset store. The window title marks unsaved changes with `*`. The Project document list keeps revision history; the home Project list is the place to reopen it.
- **Export** (**File → Export chart**, or the toolbar export button) writes a file to disk. Choose **RPE package (PEZ)** for the native RPE format, **Phigros official JSON** for an official-format chart, or **PhiEdit PEC** for PhiEdit. Formats that cannot represent every RPE feature report loss warnings before writing.
- **Render chart** (sidebar → Render chart) renders video or audio: MP4, MKV, MOV, WebM, GIF, APNG, and WebP video, or MP3, FLAC, WAV, and OGG audio. It renders a snapshot taken when the export starts, continues while you keep editing, and reports progress through the sidebar task control. Video export needs a decodable music track.

Crash recovery writes drafts to the Project document store database automatically. **Settings → General → Files** controls autosave and how many drafts are kept per chart. The draft store keeps writing; this build does not expose a draft-restore list, so save the chart revision you want to keep.

## Settings, help, and updates

`Ctrl+K` opens settings. Categories are General, Appearance, Editor, Audio, Shortcuts, Extensions, Help, and About. The General page owns behaviour and data, Appearance owns visuals, and Editor owns editing interaction.

- **Help → Open tutorial** starts the anchored walkthrough for the current workspace; the onboarding card explains each surface the first time.
- **Help → Changelog** opens the published release notes in the interface language and the update status. The first launch after an update shows the curated **What's in this version** content when one exists as ordered highlight slides with the same large Back/Next footer as first-run setup, or a brief **Update complete** notice naming the installed version; both have a **Full changelog** button beside the close button that opens this modal.
- **Help → Developer docs** opens the Extension SDK site in the browser.
- **Help → About** shows the version, acknowledgements, and licence.

Update checking only exists in builds compiled with an update source. Release builds configure the `seacblue/rpe-redux` repository and its signing key; a build without either reports that updates are not configured, so upgrade by installing a newer package from the Releases page. A configured build checks GitHub Releases, supports a **Beta channel** for pre-releases, replaces a Windows install in place with a rollback copy until the new build starts healthy, and on Linux replaces only the AppImage.

In **Settings → Help**, **Update package download policy** can stage a detected package automatically on Wi-Fi and metered networks, on Wi-Fi only, or never. Staging does not install or restart the application.

Extensions are installed and enabled from **Settings → Extensions**. Start with the [Extension quickstart](extensions-quickstart.md) if you want to write one.

## If something fails

- **The window fails to start:** the startup failure page offers Retry and an option to start with all Extensions disabled. This is the quickest way to identify a package that breaks startup.
- **The Project document list is unavailable:** the Project document store page shows a retry action. The local service may still be starting; retry once before closing the app.
- **An import or export reports warnings:** the compatibility report lists the differences and the operation already completed; nothing is lost silently.

Logs are written to `user-data/logs/`. **Settings → General → Files → Open app data folder** reveals the directory and the SQLite database.

## Where your data lives

The deployment root holds the executable, bundled resources, and a writable `user-data/` folder:

```text
user-data/     Project document store SQLite, preferences, backups, logs, extensions/
webview-data/  WebView2 or WebKitGTK profile
themes/ skins/ extensions/   resources read beside the executable
```

The Windows installer and portable folder keep these beside the executable; a packaged Linux build uses `$XDG_DATA_HOME/io.rperedux.editor`. A portable build adds `portable.marker`, which keeps every path relative to the executable. **Settings → General → Files → Open app data folder** reveals the directory, and `REDUX_PROFILE_DIR` overrides the profile root for isolated runs.

The Project document list is the SQLite database, so deleting `user-data/` resets the application. Pre-update backups land in `user-data/backups/`.

## Next steps

- [Keyboard](keyboard.md) — every default binding.
- [Compatibility](compatibility.md) — chart formats, PEZ packages, resources.
- [Desktop runtime](desktop.md) — packaging, updates, recovery, and limits.
- [Extensions](extensions.md) — the Extension platform and SDK.
