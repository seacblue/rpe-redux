# Script Editor Handoff

## Current checkout

- Worktree: `D:\\project\\WIP\\RPE-Redux`
- Branch: `feat/script-editor-macro-recorder`
- Latest commit: `82ac29ed test script editor baseline journey`
- Previous commit: `274a63ca refactor script editor modules`
- Base script-editor commit: `da0915f3 refactor script editor flow and styles`
- Working tree: clean at handoff time

Do not reset, checkout, clean, or overwrite this worktree without explicit approval. The repository has a large history of script-editor, compiler, and UI changes; preserve the existing commits and inspect `git status --short` before editing.

## What is complete

The script editor frontend has been split by responsibility instead of continuing to grow one stylesheet or one TSX file.

Important modules include:

- `src/frontend/screens/editor/inspector/scripts/ScriptWorkbenchCanvas.tsx`
- `src/frontend/screens/editor/inspector/scripts/ExpressionReferences.tsx`
- `src/frontend/screens/editor/inspector/scripts/expressionPopupPlacement.ts`
- `src/frontend/screens/editor/inspector/scripts/scriptStepTreeModel.ts`
- `src/frontend/screens/editor/inspector/scripts/scriptNodeEditorFields.tsx`
- `src/frontend/screens/editor/inspector/scripts/scriptObjectOperationEditor.tsx`
- `src/frontend/screens/editor/inspector/scripts/scriptsActions.less`
- `src/frontend/screens/editor/inspector/scripts/scriptsEditor.less`
- `src/frontend/screens/editor/inspector/scripts/scriptsFlow.less`
- `src/frontend/screens/editor/inspector/scripts/scriptsLayout.less`
- `src/frontend/screens/editor/inspector/scripts/scriptsLibrary.less`
- `src/frontend/screens/editor/inspector/scripts/scriptsResponsive.less`

The old `scriptFlow.less` was removed and its responsibility moved to `scriptsFlow.less`. The former large `scripts.less` was reduced to an import/compatibility entry point.

The node editor split is:

- `scriptNodeEditorFields.tsx`: condition, notice, note type, and read-only expression preview fields.
- `scriptObjectOperationEditor.tsx`: chart-object create/update/delete editing, schemas, Beat fields, event tracks, and note types.
- `scriptNodeEditors.tsx`: assignment, variables, loops, control flow, and top-level editor orchestration.

## Baseline test

The stable baseline is registered as `script-editor-baseline` in the existing CDP smoke runner.

It performs this user path:

1. Start from the home screen.
2. If the document is unavailable, open a blank chart through the real Ctrl+N/new-chart path.
3. Open the Script Editor pane.
4. Select the development AST fixture script.
5. Expand the script workbench.
6. If the page is stuck during navigation, refresh the WebView and retry up to three times.
7. Capture the expanded state screenshot.

Run it on Windows with a debug build that includes development fixtures:

```powershell
$env:VITE_ENABLE_DEV_FIXTURES = "true"
npm run build -- --debug
npm run test:script-editor-baseline
```

The test command itself is:

```powershell
npm run smoke -- --scenario=script-editor-baseline
```

The journey implementation is [scriptEditorBaselineJourney.mjs](D:/project/WIP/RPE-Redux/src/test/e2e/scriptEditorBaselineJourney.mjs). The runner refresh operation is in [runner.mjs](D:/project/WIP/RPE-Redux/src/test/e2e/runner.mjs).

The latest verified result was three passing assertions. The screenshot is:

```text
D:\\project\\WIP\\RPE-Redux\\.scratch\\e2e-smoke-quality\\artifacts\\script-editor-baseline-expanded.png
```

The test rules are documented in [script-editor-dev-rules.md](D:/project/WIP/RPE-Redux/docs/script-editor-dev-rules.md).

## Verification already completed

- `npm run check:types`
- `npm run check:lint`
- `npm run check:style`
- `npm run check:docs`
- Prettier check
- `git diff --check`
- 47 script-editor unit/regression tests
- `npm run test:script-editor-baseline`

## Working rules for the next agent

- Read `AGENTS.md`, this handoff, and `docs/script-editor-dev-rules.md` before editing.
- Use the browser/dev loop for everyday UI work; use the packaged baseline only for final acceptance.
- Keep the test at public seams: visible DOM state, `window.redux`, real pointer/keyboard input, and screenshot artifacts.
- Do not couple tests to React internals or generated implementation-only class names.
- Keep CSS ownership local. Use design tokens, existing design primitives, and the owning selector; never add `!important`.
- Keep all user-visible strings in both English and Chinese catalogs through `src/i18n/`.
- Do not mix this checkout with another Macro Recorder worktree. Preserve unrelated work if it appears.
- Before reporting completion, run the focused baseline and the source gates relevant to the changed files.

## Suggested next step

Run the baseline first and inspect its screenshot. If continuing UI work, make one coherent change at a time, rerun the baseline after each visual change, and compare the resulting screenshot against the intended script-editor layout. Keep further refactors responsibility-based; do not recreate a single large `scripts.less` or a single all-purpose editor component.
