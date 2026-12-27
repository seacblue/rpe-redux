---
"rpe-redux": patch
---

### 中文

**修复**

- 修复判定线 `bpmfactor` 只影响 Hold 打击特效、却不影响该线音符和事件时间轴的问题。
- 修复官方谱面导入/导出时每条判定线 BPM 与 RPE `bpmfactor` 的换算，并让时间线、命中音效和运行时使用一致的时间语义。

### English

**Fixes**

- Make a judge line's `bpmfactor` affect its note and event timeline in addition to Hold hit-effect pulses.
- Keep official-chart line BPM and RPE `bpmfactor` conversions consistent across import, export, timeline editing, hit sounds, and runtime playback.
