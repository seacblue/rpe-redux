---
"rpe-redux": patch
---

### 中文

**修复**

- 为时间线网格缓存键补充 `nearbyGuidesOnly`、设备像素比、`tempo` 实例与 `palette.alignHighlight` 依赖，并在切换模式或重置文档时清理网格批次，避免开启或关闭「仅显示鼠标附近辅助线」或切换预设/缩放后残留过期网格。
- 修复音符车道缓存键未包含 `notesMode`、以及 `hoverGuidesEnabled` 关闭且 `nearbyGuidesOnly` 未显式开启时仍触发悬停引导线的问题，并取消悬停引导与网格色调覆盖时的句柄泄漏。
- 为独占时间轴宽度（`timeline-exclusive-width`）、概览条宽度（`timeline-overview-strip-width`）、音符时间轴横向偏移（`cameraX`）以及隐藏概览条下的分栏多线布局（`.multi-fill`）增加有限值与最小宽度保护，防止画布塌陷或视角偏移越界。

### English

**Fixes**

- Include `nearbyGuidesOnly`, device pixel ratio, `tempo` identity, and `palette.alignHighlight` in `gridBatchKey`, clear retained grid batches on document/mode resets, and track grid colour override changes in `bindEditorSettings`.
- Include `notesMode` in the cached note-lane key, require an explicit `nearbyGuidesOnly === true` when `hoverGuidesEnabled` is off, and cancel pending note-camera animation frames on dispose or interruption.
- Clamp `timeline-exclusive-width`, `timeline-overview-strip-width`, `cameraX`, and split multi-line `.density-bars-hidden` CSS grid tracks so exclusive or narrow timelines cannot collapse to zero width or retain non-finite camera offsets.
