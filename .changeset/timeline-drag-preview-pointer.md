---
"rpe-redux": patch
---

### 中文

**修复**

- 播放或自动滚动期间按住 `Z` 拖动 Hold/事件的头尾时，边缘预览现在实时跟随鼠标所在行的 beat，并同步时间轴与检查器中的预览值；松手后才写入谱面。
- 拖拽中的音符和事件即使离开当前视口范围也会继续显示；预览变化会立即刷新，不再等待低频内容节流。
- `Z`（以及需要边缘编辑的 `Ctrl+右键`）边缘手势优先于时间轴 sweep，修复 Hold/事件头尾的边缘拖动被取消选择手势吞掉的问题；普通右键 sweep 保持原有行为。

### English

**Fixes**

- While playback or edge auto-scroll moves the timeline, Z-dragging a Hold or event head/tail keeps its preview on the beat under the pointer and updates the timeline and inspector previews live; the chart changes only on release.
- Keep dragged notes and events rendered after they leave the current viewport range and refresh dragged preview content immediately instead of waiting for the content refresh cadence.
- Give Z (and Ctrl+right edge editing) precedence over the timeline sweep router so Hold/event head and tail drags and clicks are no longer swallowed by sweep-deselect; ordinary right-drag sweeps keep their behavior.
