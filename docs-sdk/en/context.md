# Extension Redux facade

An Extension receives one argument: the owner-scoped `redux` facade. There is no second `context` API model and no `redux.api` nesting. The host keeps capability checks and lifecycle state behind this object; package code only learns the namespaces it is allowed to use.

```ts
export default {
  async activate(redux: ReduxApi) {
    const chart = await redux.chart.read({ projection: "full" });
    await redux.transaction.write.apply({ request: { label: "Inspect chart" } });
    redux.ui.notice(`Loaded ${chart.items.length} items`);
  },
};
```

## Namespaces

The facade keeps related capabilities under their natural Redux namespace:

| Namespace | Purpose |
| --- | --- |
| `chart`, `selection`, `document`, `project`, `beats`, `schema` | Read chart state and project documents. |
| `transaction` | Preview, apply, undo, and redo validated chart writes. |
| `playback`, `preview`, `hitTest`, `theme` | Observe playback and visual state. |
| `toolbar`, `sidebar`, `contextMenu`, `shortcuts`, `help` | Register owner-scoped UI contributions. |
| `values`, `settings`, `storage` | Declare values, register settings, and persist package data. |
| `scripts`, `expressions`, `events`, `hooks`, `services` | Extend the host and cooperate with other packages. |
| `ui`, `assets`, `timers`, `styles`, `i18n` | Use sandbox-safe presentation, package resources, time, styling, and text. |

Every namespace is reached directly from `redux`; for example, use `redux.values.define`, `redux.ui.registerPanel`, or `redux.storage.setJSON`. Media capabilities remain under `redux.preview` and package assets under `redux.extension.assets`.

## Error protocol

Calls that return host state use `ApiResult<T>`. On failure, inspect `error.code`, `error.message`, and optional `error.details`, `error.issues`, and `error.retryable`. Malformed arguments may throw a structured error; unavailable host state, denied capabilities, conflicts, and resource failures are represented as `ApiResult.error`. `details` is read-only, safe-to-serialize diagnostic data, and `retryable` is only present when retrying is meaningful.

## Lifecycle

The host calls `activate(redux)` after loading the package. Keep registration and cleanup handles in the package-owned scope. `redux.signal` is aborted when the package is disabled or reloaded, and `redux.addCleanup` registers additional teardown work.

Script callbacks receive the same facade with one extra `redux.params` value for that invocation. They do not receive a nested script context.

## Isolation

The facade contains no host DOM, Tauri object, network client, raw chart object, or unrestricted host singleton. Calls crossing the sandbox bridge are asynchronous, cloned, bounded, and owner-scoped. Use `redux.hooks` or a versioned `redux.extension.services` contract for package-to-package cooperation.

{{REDUX_METHODS_TABLE}}
