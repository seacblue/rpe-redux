---
"rpe-redux": patch
---

### 中文

**修复**

- 修复暂停播放后滚轮或拖拽滚动时间轴时，播放头起始位置因音频输出延迟而产生偏差的问题。
- 修复播放头与波形的时间对齐问题，确保播放过程中、暂停后和滚动时使用同一时间基准。

### English

**Fixes**

- Fixed playhead and waveform timing alignment so playback, pause, and timeline scrolling share one canonical time basis.
