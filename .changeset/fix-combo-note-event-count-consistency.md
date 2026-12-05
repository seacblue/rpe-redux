---
"rpe-redux": patch
---

### 中文

**修复**

- 修复预览连击/分数统计与谱面音符数不一致的问题：解除 `CompletionTimesCache` 对可变场景数组的别名引用、同步分帧预算编译与拓扑排序，并修复暂停状态下延迟编译中途停滞导致总数过期的问题。
- 统一跨层音符判定口径：将伪音符（`isFake`）、有效 v2 噪点线（`_reduxNoiseLine`）残留音符、非长条倒置/过期 `endTime` 点音符及倒置长条规则统一至预览、时间轴、打击音效/特效、密度扫描、概览与导出链路，同时保留 `JudgeLine.numOfNotes` 的 RPE 兼容序列化语义。
- 修复判定线卡片（`LineCard`）沿用 `line.numOfNotes` 导致漏算长条及分页占位/加载切换跳变的问题，并对齐浏览器 OPFS 曲库与 Go 后端在空 `judgeLineList` 下的 `META.numOfNotes` 回退口径。
- 修复状态栏实时事件/音符统计在流式 `ChartDocument` 编辑后不更新的问题：改为读取实时 `document.summary(index)`，补全 `replaceLine`/`applyLineSnapshot`/`insertLine`/`removeLine`/`setHeader` 摘要与字段维护，修复 `shaderEvents` `WeakMap` 缓存过期，并统一流式与非流式路径的着色器事件统计。

### English

**Fixes**

- Fix preview combo and score counts drifting from chart notes by removing mutable scene array aliasing in `CompletionTimesCache`, synchronizing budgeted multi-frame compilation and pass ordering, and keeping paused deferred compilation advancing until settled.
- Unify cross-layer note predicates for fake notes (`isFake`), valid v2 noise lines (`_reduxNoiseLine`), non-Hold inverted/stale `endTime` point notes, and reversed Holds across preview, timeline, hit sounds/effects, density scan, overview, and export while preserving the legacy RPE `JudgeLine.numOfNotes` contract.
- Decouple judge-line cards (`LineCard`) from legacy `line.numOfNotes` so Holds are counted without placeholder/load jumps, and align browser library `META.numOfNotes` fallback with the Go store when no line carries a `notes` array.
- Fix status bar note and event counters staying stale on streamed `ChartDocument` edits by reading live `document.summary(index)`, updating summaries and header deletions across `replaceLine`/`applyLineSnapshot`/`insertLine`/`removeLine`/`setHeader`, validating `shaderEvents` cache snapshots, and aligning root shader event counting across both paths.
