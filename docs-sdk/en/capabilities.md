# Capabilities

Capabilities are the package's permission requests. A manifest declares the capabilities it needs, and the user must consent before the host exposes the corresponding handle.

## Purpose

Request the smallest set of capabilities that covers the package. The bridge checks every call again, so a manifest is a request rather than a bypass.

## Signature

```json
{ "capabilities": ["scripts", "chart.read", "ui.notice"] }
```

## Minimal example

```js
const result = await redux.chart.read("lines");
if (!result.ok) {
  redux.ui.notice(result.error.message, { level: "warning" });
}
```

## Advanced use

Separate read and write features in the package. Explain sensitive permissions in the manifest and degrade to a read-only view when consent is withheld.

Package media requires `assets.read`; `assets.write` is separate and only applies to Project assets. Interactive overlays require `ui.overlay`, and modal surfaces require `ui.dialog`.

Runtime preview shaders require `preview.shader`. Pass registration, uniform updates, and owner-scoped runtime note fields are transient: they never edit the chart, enter undo history, or export with it. Custom selection rules such as "the next playable note" belong in the package, which reads `chart.read` and `playback.read` itself.

Short interface feedback can request host-owned named cues with `audio.play`:

```js
redux.ui.playSound({ cue: "boop", volume: 0.8 });
```

Supported cues are `boop`, `sparkle`, `pop`, and `whoosh`. The host applies the custom effects volume and rate-limits requests; packages cannot provide arbitrary audio files or Web Audio graphs.

## Permissions and limits

{{CAPABILITY_TABLE}}

## Errors and recovery

`capabilityDenied` is stable and should not be retried until the user changes consent. `unavailable` means the host surface is not mounted; wait for the document lifecycle or show a local fallback.

## Related APIs

See the generated API method pages for each handle, [Extension context](context.md), and [Getting started](getting-started.md).
