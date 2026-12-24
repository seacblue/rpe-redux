# Your first Extension

Create a folder named `example.hello` in an Extension root with these two files. The folder name must match the manifest id.

`manifest.json`:

```json
{
  "kind": "extension",
  "id": "example.hello",
  "name": "Hello",
  "version": "1.0.0",
  "engines": { "rpe-redux": 1 },
  "entry": "index.js",
  "capabilities": ["events"]
}
```

`index.js`:

```js
export default {
  activate(redux) {
    redux.events.on("document:opened", () => {
      // Host-owned event callback; nothing here outlives the Extension scope.
    });
  },
};
```

Open Extensions in settings and enable the package. Extensions are standalone plugins and do not register scripts; standalone scripts live in their own `user-data/scripts/<id>/` folders (or shipped folders under `src/assets/scripts/<id>/`) and register their own commands in the shortcut editor. The chart example below needs `chart.read` and `chart.write`. Code runs in an isolated iframe; host operations use the asynchronous owner-scoped Redux facade. Disable or remove the Extension from settings when finished.

## Change the chart

Chart writes use one atomic `transaction` request. Add `chart.read` and `chart.write` to the manifest capabilities first, then read the chart and submit note, event, line, BPM, or metadata changes:

```js
const lines = await redux.chart.read("lines");
if (lines.ok && lines.value.length > 0) {
  await redux.transaction.write.apply({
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
}
```

The public [Chart operations](../docs-sdk/en/place-note.md) guide covers the full read → transaction → result loop, selected-note updates, events, and common mistakes. For package roots, installation, permissions, storage, and the full context contract, see the [Extension reference](extensions.md). The [SDK examples](../sdk/examples/) show TypeScript Extension packages. The [composition example](../sdk/examples/composition.ts) shows a provider, consumer, hook, and design slot working together.

When a provider disappears, the consumer keeps its own activation and handles the unavailable callback; it does not need to stop the whole dependency graph.
