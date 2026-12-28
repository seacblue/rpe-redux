# Types and terminology

API pages use a small set of stable public types. These names describe cloned data at the sandbox boundary; they are not host object references.

## Handles and facade

A public Extension receives one flat, capability-gated `redux` facade. Handles such as `redux.chart` group related host operations; the package runtime helpers are namespaced as `redux.settings`, `redux.scripts`, `redux.events`, `redux.hooks`, `redux.timers`, and `redux.styles`. There is no public `redux.context` or `redux.api` wrapper.

## Results

`ApiResult<T>` is either `{ ok: true, value: T }` or `{ ok: false, error }`. Test `ok` before reading `value`. A transaction returns `ApiResult<ChartTransactionResult>`; the domain status is inside `value.status`.

## ApiError

`ApiError` is the stable failure envelope:

```ts
interface ApiError {
  code: string;
  message: string;
  details?: Readonly<Record<string, unknown>>;
  issues?: readonly string[];
  retryable?: boolean;
}
```

Core codes include `invalid_request`, `unavailable`, `unsupported`, `conflict`, `stale_read`, `not_found`, `aborted`, `limit_exceeded`, `capabilityDenied`, `methodNotRegistered`, and `failed`. Feature-owned codes such as `scriptTimeout` remain stable strings and are not silently replaced by `failed`. `details` contains safe, read-only diagnostic data and is not a mutable host object. `retryable` is present when the host can tell the caller whether retrying is appropriate.

Malformed arguments may be rejected with a structured exception at the call boundary. Host state, capability, conflict, and resource failures are returned as `ApiResult.error`; always branch on `ok` before using the value.

## ChartTransactionRequest

`ChartTransactionRequest` is the request accepted by `transaction.write.preview` and `transaction.write.apply`.

- `ChartObjectId` is a stable string id read from the chart.
- `Beat` is a reduced triple `[whole, numerator, denominator]`; `[0, 1, 2]` is beat `0.5`.

Transaction groups:

| Group      | Shape                                                         |
| ---------- | ------------------------------------------------------------- |
| `metadata` | Partial chart metadata.                                       |
| `timing`   | `{ bpmList }`; replaces the complete tempo map.               |
| `lines`    | `insert`, `update`, and `delete` by id.                       |
| `notes`    | `insert`, `update`, and `delete`.                             |
| `events`   | `insert`, `update`, and `delete`, grouped by track and layer. |

Deleting a line removes its notes and events, re-parents child lines to the root, and remaps shader line references. At least one line must remain. Deletion runs before `insert` and `update`, so any `lineIndex` in the same request refers to the post-delete order.

## Selection references

`selection.state()` returns note refs with a stable `id`, `lineIndex`, and `index`, and event refs with a stable `id`, `lineIndex`, `eventType`, `layer`, and `index`. Pass the id to `chart.note`/`chart.event` or to a transaction update/delete.

## ChartTransactionResult

`ChartTransactionResult` carries `status`, `affectedObjectIds`, `issues`, `history`, and `conflict`. `TransactionIssue` names a validation problem with a `code` and optional `path`.

## Chart read results

The `ChartRead*` types are immutable detached values used for inspection and id-addressed transaction planning.

`chart.read(collection, options?)` returns the complete collection. Filters and the optional `chartFingerprint` are accepted; cursor, offset, limit, total, and `hasMore` stay inside the host implementation.

`invalid_request` reports malformed filters or a stale chart revision through the returned `ApiResult.error`.

## Full collection reads

`chart.read` is the unified collection reader and always returns `ApiResult<readonly ChartReadItem<Collection>[]>`. The stable convenience methods `chart.metadata()`, `chart.lines()`, `chart.notes()`, and `chart.events()` remain available for the common collections. Use `chart.read("lines", { projection: "summary" })` for lightweight line summaries.

## Timing

`chart.read("timing")` returns the ordered tempo map as `readonly ChartReadTiming[]`. Each item is a `BpmEntry` with `bpm` and `startTime`; pass the array to `transaction.timing.bpmList` to replace the map.

## Theme and settings

`ExtensionThemeTokens` is the current theme snapshot. `SettingDefinition` is a Settings-page row schema; values are owned by the values handle.
