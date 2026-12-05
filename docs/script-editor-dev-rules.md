# Script Editor Development Rules

This branch uses the script-editor baseline as the minimum browser acceptance path. Keep the path deterministic and recoverable so a visual regression is reproducible instead of dependent on a manually prepared window.

## Required path

1. Start one development loop for the current worktree with `npm run dev -- --no-open`.
2. Use the URL and ports written for this worktree in `.scratch/dev/ports.json`; never copy ports from another worktree.
3. Open a chart when the document is empty. The baseline may create the canonical fixture when recovery returns to the home screen.
4. Click the Script Editor pane.
5. Click Expand and wait for `[data-mode-phase="expanded"]`.
6. Capture `script-editor-baseline-expanded.png` under `.scratch/e2e-smoke-quality/artifacts/`.

## Recovery rules

- Wait for a public readiness condition or visible DOM state; do not use a fixed delay as the only readiness check.
- If the page is stuck, refresh the WebView once and wait for `window.redux`, the timeline surfaces, and the document state again.
- If refresh returns to the home screen, force-open the canonical chart before retrying the Script Editor pane.
- Retry the user-visible click up to three times. After the final failure, preserve the screenshot artifacts and fail with the last readiness condition.
- Do not query React internals, private state, generated class names, or implementation-only component names.

## Commands

The packaged CDP baseline is the stable acceptance command:

```powershell
$env:VITE_ENABLE_DEV_FIXTURES = "true"
npm run build -- --debug
npm run test:script-editor-baseline
```

For the normal edit loop, leave the browser loop running and use hot reload:

```powershell
npm run dev -- --no-open
```

The baseline scenario can also be selected from the complete smoke entry point:

```powershell
npm run smoke -- --scenario=script-editor-baseline
```

Artifacts are written below `.scratch/`, which is ignored and must not be committed. The journey implementation lives in `src/test/e2e/scriptEditorBaselineJourney.mjs`; it is intentionally a thin user-path check and should not replace the focused script-editor unit tests.
