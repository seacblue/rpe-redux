# Persistence

Extensions have separate storage surfaces for package-private settings, JSON data, and user-visible Settings rows. Choose the narrowest surface that matches the data. Chart-side projections are a different boundary; use the generated `persistence` API pages instead of putting chart data in package storage.

## Purpose

Use `context.settings` for simple package-local strings, `context.storage` for structured JSON, and `context.api.values` when a value should be observable or bound to a Settings control.

## Signature

```js
const raw = await context.settings.get("quality");
const config = await context.storage.getJSON("config");
await context.storage.setJSON("config", { version: 1, quality: 80 });
const draft = await context.api.values.define({ id: "session-draft", initial: { query: "" } });
```

## Minimal example

```js
const config = (await context.storage.getJSON("config")) ?? { version: 1 };
config.quality ??= 80;
await context.storage.setJSON("config", config);
```

## Advanced use

Include a schema version in JSON values. Migrate one version at a time, write the migrated value only after validation, and keep package storage separate from chart transactions.

`context.api.values.define` is asynchronous and returns a bridged handle; it accepts `{ id, initial }` only and always writes to the `values` preference section. `context.api.values.byId` exposes `has`, `ownerOf`, `get`, `set`, `update`, and `subscribe` (bulk enumeration is not exposed to packages).

Store large media and binary files outside `context.storage`: declare package-bundled media under `assets` in `manifest.json` and read it through `context.assets` (`assets.read`), or manage current-project assets through `context.api.library.current` / `await context.api.library.scope(id)` (`assets.write`).

## Permissions and limits

Package storage is owner-scoped and cannot read another package's keys. Values are capability-gated and reject attempts to claim host preference keys.

## Errors and recovery

Handle quota, malformed JSON, unavailable storage, and permission errors as separate cases. Keep a valid default in memory and retry only after correcting the input or waiting for the host to become available.

## Related APIs

See `context.storage.getJSON`, `context.storage.setJSON`, `context.api.values.define`, the generated `persistence` API pages, and [Types](types.md).
