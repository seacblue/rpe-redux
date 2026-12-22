# Getting started

This guide builds the smallest installable Extension. It assumes the desktop application is running and that the package is placed under the user Extension root, `user-data/extensions/`.

## Create the package

Create `example.hello/` with a manifest and an entry module. The directory name must match the manifest id. During local development, place it under `user-data/extensions/`; the desktop installer can also review and install a ZIP from **Settings → Extensions → Choose ZIP**.

```json
{
  "kind": "extension",
  "id": "example.hello",
  "name": "Hello",
  "version": "1.0.0",
  "engines": { "rpe-redux": 1 },
  "entry": "index.js",
  "capabilities": ["scripts", "ui.notice"]
}
```

| Field | Contract |
| --- | --- |
| `id` | Lowercase package identity; must match the folder name. |
| `name` | Display name, optionally supplied by `i18n.json`. |
| `version` | Non-empty package version string. |
| `kind` | Use `extension` for a JavaScript package; use `data-only` when the manifest contains declarative scripts and no entry file. |
| `engines` | Host major, or a semver range over the full host version. |
| `entry` | Package-relative entry file. Omit it for a data-only package. |
| `i18n` | Optional package-relative translation catalog; it must contain an `en` entry. |
| `capabilities` | Requested capabilities; the user grants them during install. |
| `author` | Optional provenance metadata shown during review. |
| `license` | Optional license metadata; it does not grant trust. |
| `description` | Optional package description; it may also come from `i18n.json`. |

The [capability reference](capabilities.md) explains what each permission grants. The [Extension context](context.md) explains the `activate(redux)` entry and the runtime boundary. A data-only package must declare its declarative steps in `scripts` and cannot request `ui.*`; it may request `shortcuts` to declare default bindings for those scripts.

`i18n.json` is optional. When you add it, declare it with `"i18n": "i18n.json"` and provide an `en` catalog with flat keys. Other locales should keep the same keys. A localized script label is a reference, not another object wrapper:

```json
{
  "en": {
    "name": "Hello",
    "description": "A minimal example.",
    "script.hello.label": "Say hello"
  },
  "zh": {
    "name": "Hello",
    "description": "A minimal example.",
    "script.hello.label": "Say hello"
  }
}
```

```js
label: {
  key: "script.hello.label";
}
```

```js
export default {
  activate(redux) {
    const disposeScript = redux.scripts.register({
      id: "hello",
      label: "Say hello",
      description: "Show one notice; change no chart data.",
      icon: "info",
      run({ ui }) {
        ui.notice("Hello from RPE Redux", { level: "success" });
      },
    });

    redux.addCleanup(disposeScript);
  },
};
```

`activate(redux)` runs once when the package is enabled. The single argument is the owner-scoped Redux facade:

| Member | Purpose |
| --- | --- |
| `manifest`, `signal` | Package identity and lifecycle signal. |
| `chart`, `selection`, `document`, `project`, `transaction` | Read and validate chart or document operations. |
| `values`, `settings`, `storage` | Owner-scoped values, settings, and persistence. |
| `ui`, `toolbar`, `sidebar`, `contextMenu`, `shortcuts` | Declarative UI and contribution registration. |
| `scripts`, `events`, `hooks`, `services` | Scripts and package-to-package cooperation. |
| `timers`, `styles`, `assets`, `i18n`, `preview`, `shader` | Safe runtime, package resources, text, media, and runtime preview shaders. |

All namespaces are direct members of `redux`; there is no `redux.api` or second context object.

1. Open **Settings → Extensions**.
2. Enable `Hello` and accept the requested capabilities.
3. Run **Say hello** from the script surface; a success notice is the first end-to-end check.
4. After editing `index.js`, use the reload action on the Extension card. If the package is not listed, check the folder name, manifest id, and entry path before debugging the code.

Use `redux.ui.notice(JSON.stringify(value))` for small debugging values, and `redux.diagnostics.snapshot()` to check whether the host runtime is ready. The Extension card shows recent errors; five callback failures inside 30 seconds trip the failure budget and disable the package. Keep `activate` to registration only and run heavier work from a user action.

## Limits

| Item                | Limit                                   |
| ------------------- | --------------------------------------- |
| Entry source        | 2 MB                                    |
| Active scripts      | 64                                      |
| Event subscriptions | 128                                     |
| Timers              | 64, with a 16 ms minimum interval       |
| Style sheets        | 32, 100 KB each                         |
| Storage             | 128-character keys, 256 KB UTF-8 values |

## Continue

- Add a native chart-object field: use the generated `extendFields` API page, set `objectKind` to `note`, `event`, or `judgeLine`, then read the combined host contract in `docs/extensions.md` inside the repository.
- Add a live preview effect: request `preview.shader`, register a pass through `redux.shader` with a semantic layer mask or a runtime note-field mask, and sample it with `rpeLayerMask(uv)` or `rpeNoteFieldMask(uv)`. Packages compute their own rules from `chart.read`, `playback.subscribe`, and their own clock, then mark notes with `redux.shader.setNoteField(noteId, field, value)`; those transient fields are owner-scoped and are never user-editable chart data.
- Change the chart: read [Chart operations](place-note.md) for the read → transaction → result loop, with a complete note-insert example.
- Learn the runtime object: read [Redux facade](context.md).
- Check what you can request: read [Capabilities](capabilities.md).
- Build a surface: read [Declarative UI](ui-reference.md).
- Understand results and errors on the generated method page for the handle you are calling.
