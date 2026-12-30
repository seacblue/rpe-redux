# Chart compatibility and resources

RPE Redux reads and writes RPE charts and PEZ packages, and imports/exports Phigros official JSON and PhiEdit PEC charts through a conversion layer. Native RPE/PEZ remains the lossless working format; external formats keep the playable chart and report the editor-only features they cannot carry. Export writes use the model-to-RPE intermediate pipeline in [`exportPipeline.ts`](../src/core/global/document/exportPipeline.ts), so a future editor-oriented model can add an adapter without changing the target container writers.

## Contents

- [Chart representation](#chart-representation)
- [External charts](#external-charts)
- [PEZ package layout](#pez-package-layout)
- [Version conversion](#version-conversion)
- [Noise areas](#noise-areas)
- [Resource resolution](#resource-resolution)
- [Assets and licensing](#assets-and-licensing)
- [Compatibility corpus](#compatibility-corpus)

## Chart representation

Keep unknown fields, empty event layers, array ordering, and untouched beat strings. Derived indexes and editor-only metadata belong outside the serialized source object. JSON and PEZ round trips compare semantic content and leave the reference input unchanged.

Browser and off-thread paged document paths use a framed chart stream. The on-disk format is still the same JSON/PEZ document: frames carry a header, a line index, and raw line JSON, and the index is a rebuildable cache rather than a second chart format. In those paged paths, a streamed line is parsed only when the document materializes it, so opening a large chart does not require one whole-file `JSON.parse` on the UI thread. Native desktop file opens use the whole-chart opener and construct the complete chart before returning; they do not use paged native-file streaming. The chart stream's line digests ignore editor-only object ids; `META.id` and all authored chart fields remain part of the fingerprint.

Chart math and serialization changes need coverage of exact beat boundaries, defaults, event-layer stacking, parent-line behavior, note counts, resource references, and Next trajectory extensions.

RPE's `multiLineString` field accepts `all` as a selection of every judge line. Redux preserves that keyword while editing; judge-line folder names therefore reserve `all` case-insensitively and sanitize collisions as `all1`, `all2`, and so on, using the first available suffix.

Speed events integrate the eased speed value. Events are sorted by time before integration, and accumulated distance uses RPE's 120 px per speed unit per second.

A hooked event (`inst: 1`) renders its head on both anchors, so its stored `end` always equals `start` and every sampler reads the pinned pair. The tail the hook replaced lives in the editor-only `_reduxHookTailEnd` field, which keeps the authored value for the unhook that restores it. File export strips that field and records its value in `META.ReduxExportDefaults.hookTails`; other tools therefore read the pinned pair, while this editor restores the tail when it reopens the export. A chart exported by another tool has no cache, and unhooking keeps the pinned value it already stores.

## External charts

`core/global/chart/formats/` owns the conversion layer. Detection is by content, not extension: an official chart has `formatVersion` and `judgeLineList`, while PEC is command text and may be stored under a `.json` name by PhiEdit.

- **Phigros official JSON** uses one BPM per line, 1/32-beat time units, normalized move coordinates and linear-only events. Import writes a global RPE tempo map and RPE events; export samples the live runtime at 1/32-beat boundaries, bakes easing and parent transforms, and computes the official floor positions. `formatVersion` 1 and 3 are read; export always writes 3.
- **PhiEdit PEC** is line-oriented text with one BPM list, paired XY movement, 30 judge lines and no metadata. Import maps `cp`/`cm`, `cd`/`cr`, `ca`/`cf`, `cv`, and `n1`–`n4` commands plus the `#`/`&` note continuations. Export samples the runtime into linear PEC commands. PEC cannot carry textures, event layers, parent lines, note-level alpha/size/y-offset/visible time or metadata, and is refused when the chart needs more than 30 lines.
- External imports are converted into an RPE chart and written through the Project document store importer, so the original official/PEC file is never registered as the live document. Folder/archive media and `info.txt` / `info.csv` / `info.yml` sidecars supply metadata and the song/cover references.
- An archive opened as a chart file goes through the native RPE/PEZ reader first. When that reader finds no RPE chart and the archive is a supported external package, the same file is converted, imported, and opened, so a PE package (`info.csv` plus a PEC chart) does not fail as a chart-less PEZ; an archive that is neither still reports the native error.
- RPE migration reads `Settings.json`, `Hotkey.txt`, and the optional `UI.txt` / `UI.json` and `division_color.txt` appearance sidecars. It writes a setting only when the editor has a counterpart and writes a colour only when the source actually names it, so the editor keeps its current timeline palette otherwise. Beat-line colours come from the older UI aliases or the dedicated `division_color.txt`; divisions without a fixed editor colour are skipped. Detected fields without a counterpart are skipped rather than listed in the review.
- An old PhiEditer installation (`PhiEditer.exe` plus `Resources`) is classified before any chart file inside it. `Settings.txt` indexes each PEC chart with its song, cover, level, composer, and charter; the review lists those charts beside the mapped preferences (`BGMVolume`, `SEVolume`, `MouseScrollSpeed`, `AnchorLineAmount`). Selected charts are converted through the PEC converter and imported with the indexed `Resources` media. `AutoSave_*.pec` files are ignored, and loose PEC files the index does not name are offered with media guessed from their stem. The import runs as one retained task with a progress dialog that names the current chart and the completed count; dismissing the dialog keeps the task in the title-bar task list.
- `Hotkey.txt` bindings replace the matching editor command when this build registers it; RPE actions with no editor command stay on the migration's unapplied list instead of inventing a binding. Playback start/stop/replay, keep-time mirror paste, and the horizontal/vertical grid-snap toggles exist so the RPE keys for them have a destination.
- The import/export warnings are part of the contract: a converter must not silently drop a feature it cannot represent.
- Export conversion warnings are collected before the browser or native writer commits bytes. The shared export prompt asks whether to continue; hard packaging failures remain blocking errors.

## PEZ package layout

PEZ is a flat ZIP: the chart entry, media, `Info.txt`, and optional `extra.json` share the archive root. A new Redux export writes the chart as `<id>.json`, sets `META.id` to the same id, and writes `Path: <id>` in `Info.txt`; re-saving an opened package keeps its existing chart entry. An author-supplied `META.id` is preserved; a chart without one receives a stable numeric id, because RPE 1.5 and later scan only numeric folders under `Resources`. Exports also fill the neutral `alphaControl`/`posControl`/`sizeControl`/`skewControl`/`yControl` tracks and an empty `extended.inclineEvents` when a line lacks them. Notes receive the complete record native RPE writes (`above`, `alpha`, `isFake`, `speed`, `size`, `yOffset`, `visibleTime`), non-speed events receive their bezier, easing-range and link-group fields, and speed events receive their easing and link-group fields. RPE reads those records directly, so an imported chart that omitted them can otherwise open with invisible or unmoving notes. The projection lives in [`exportProjection.ts`](../src/core/global/chart/exportProjection.ts) and [`package.ts`](../src/core/global/document/package.ts).

## Version conversion

Charts created by RPE Redux declare `META.RPEVersion` 170. Opening a chart whose version is missing or lower requires conversion: the editor sets the version to 170 and materializes line defaults, notably `rotateWithFather`, whose absent value means false. A child line keeps its own angle unless an explicit flag opts into the parent's rotation. Conversion preserves unknown fields and explicit values.

File exports also write `META.ReduxVersion`, the semantic application version that produced the file. Opening compares that string with the running version and warns when the export comes from a newer Redux release. Chart writers always set both `RPEVersion` and `ReduxVersion`; the Project document store copy keeps only the working chart without the export marker.

A converted chart is serialized in the current layout and may not open correctly in the software that originally authored it. The conversion prompt states this before the chart replaces the current document. Confirming the prompt writes the converted chart to the local document store immediately, so the project keeps one current representation.

## Noise areas

`blockAreaList` holds noise areas in RPE coordinates and beats. Each area keeps `moveXEvents`, `moveYEvents`, `scaleXEvents`, `scaleYEvents`, and `rotateEvents`, plus `activeIntervals` with an optional ready flash. The preview renders those areas with the bundled NoiseField effect, or as a flat translucent fill when the editor toolbar's actual-noise switch is off. Chart serialization preserves the stored area objects.

Charts saved with the former editor-only `_reduxNoiseLine` marker are converted automatically when opened. Each valid legacy line becomes a native `blockAreaList` entry, its marker is removed from the working chart, standalone source lines are dropped, and lines still referenced by children or shaders stay as inert zero-alpha lines so indices remain stable. Invalid markers or incompatible playable content stop the open with a diagnostic instead of silently dropping data. The migration is owned by [`legacyNoiseMigration.ts`](../src/core/global/chart/noise/legacyNoiseMigration.ts): it reuses [`noiseLine.ts`](../src/core/global/chart/noise/noiseLine.ts) for exact unit-square projection and [`bakeNoiseLine.ts`](../src/core/global/chart/noise/bakeNoiseLine.ts) for complex parent motion. Runtime, preview, export, and editing code operate on native noise areas only.

A noise area has no judge-line parent relation, so ancestor translation and rotation are flattened into the area's own tracks; static or linear ancestors project exactly. Anchors offset only the hidden line texture around the same transform origin the area uses, so the area rectangle follows the line origin. Trajectories, animated parent chains, and multi-layer stacks use sampled events; see [`bakeNoiseLine.ts`](../src/core/global/chart/noise/bakeNoiseLine.ts).

## Resource resolution

`META.song` and `META.background` name the music and background; a sibling `Info.txt` may name the same resources as `Song` and `Picture`. `META.illustration` and `Info.txt` `Illustration` are the illustrator credit text, not image paths. `resourceReferences()` resolves a declared archive entry, then a same-kind file in the chart directory, then a declared name without bytes, then nothing.

Music extensions are `mp3`, `ogg`, `wav`, `flac`, `m4a`, `aac`, `opus`, and `webm`. Background extensions are `png`, `jpg`/`jpeg`, `webp`, `gif`, `bmp`, and `avif`.

Asset references stay chart-relative. The native host resolves a relative name against the chart's folder and admits it only when the canonical target remains inside that folder; `..`, symlink escapes, drive letters, and UNC paths cannot silently widen the document. An in-folder name whose target does not exist stays out of the resource map as well: it is a dangling chart reference, not a request for outside access, so opening and Project document import continue and the editor reports the missing resource. RPE's `attachUI` UI bindings (`pause`, `combo`, `score`, and the like) are not files and follow the same rule. Absolute references are external: they are read only after an explicit per-document grant, recorded in `user-data/document-external-resources.json`. Without a grant they stay out of the document's resource map, so opening, media serving, and disk watching never touch them. The editor shows a missing-resource warning that names the default deny policy, and an open failure adds the same explanation. After a successful open, the editor lists the rejected references, offers a per-document grant for absolute ones, and reopens that document once after confirmation. Relative paths that escape the folder stay unloaded even after a grant because no grant can make them valid; the editor reports that remainder without offering another reopen. Declining the prompt keeps the default-deny result and writes no grant.

A PEZ save rejects any out-of-bounds reference with `unsafe_save_asset_path`; an authorized external resource can be displayed but must be copied into the project before it can be packaged. The editor reports that the chart cannot be packaged until the external resources are copied into the chart folder. PEZ entry names remain package-relative. Project document import treats resources under the selected RPE `Resources` folder as project resources, copies external ones under `external/`, and rejects targets outside that tree. Exported resources are written beside the chart. The optional `reduxAssetFolders` array carries the asset Project's organization view; charts without it round-trip unchanged.

## Assets and licensing

Preserve `LICENSE`, `NOTICE`, and resource manifests. Built-in themes, note skins, and Extensions are build-time packages under `src/assets/`; application-owned runtime assets live under `src/public/assets/` and are served at `assets/`.

Theme packages use folder manifests with relative paths. Referenced files are validated and loaded on demand. The icon component uses PNG alpha as a mask and paints it with the active theme ink; authored SVG is reserved for decorative artwork.

Note skins are Phira respacks and nothing else: `info.yml`, the fixed `click`/`drag`/`flick`/`hold`/`hit_fx` files, and optional audio files. The former `skin.json`/`manifest.json` note-skin format is neither read nor distributed, and no converter for it ships. Preview note width uses Phira's `note_scale`: `1` spans 13.175% of the stage, and the setting range is `0.8`–`1.2`. A simultaneous note multiplies that width by `click_mh` / `click`. Phira's vertical `hold.png` and `hold_mh.png` atlases are split into the runtime head/body/end slots using `holdAtlas` and `holdAtlasMH`; a zero-height cap is valid. `holdKeepHead`, `holdRepeat`, and `holdCompact` are honoured, as are `hitFxDuration`, `hitFxScale`, `hitFxRotate`, `hitFxTinted`, and `hideParticles`. Redux adds two optional extensions inside the same package, both fixed-name files with no `info.yml` entry: `event_hold.png` for event bars, falling back to the Hold body texture, and a judge-line texture at the package root named `line.png`.

The built-in skins ship as `src/assets/skins/builtin_reducer_cells/` and `src/assets/skins/builtin_phiskin/`. Their manifest ids are `builtin_reducer_cells` and `builtin_phiskin`; `Reducer Cells` is the default and first fallback, while `Phiskin` is selectable without becoming the default. The writable user skin root is read before the shipped root, so a same-id override shadows the shipped copy; the workbench's Delete skin action removes only that override and lets the shipped package show again.

The skin workbench authors that layout one slot at a time, including the Redux event and judge-line textures and the optional hit sounds. A slot can copy its field from another installed package. The Hold slots record their cut boundaries through the workbench cutter, and the hit-effect slot records its frame grid. A ZIP or a folder containing `info.yml` can be dropped onto the board, and saving overwrites the package the workbench opened while carrying through files the board does not edit. Incomplete boards save as partial packages: the runtime fills a missing slot from the built-in pack, then from the first installed skin that provides it. When no package provides a slot, the note-skin setting marks the active skin with a warning dot and export stops after listing the unresolved parts.

Phira export writes the canonical respack again: it copies the source package, always writes `event_hold.png` (cropping the Hold body when the source package has no event texture), and normalizes the judge-line texture to the package-root `line.png`. Exporting a package that is not a respack fails; there is no synthetic conversion path. The exported ZIP therefore re-imports with the same event bar and judge line.

## Compatibility corpus

`src/test/fixtures/corpus/` lists chart compatibility samples and their provenance. The committed corpus contains the generated smoke fixture; real-chart coverage is added deliberately with redistribution rights and kept small. The catalogue records what has been tested.
