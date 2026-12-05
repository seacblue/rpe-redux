---
"rpe-redux": patch
---

### 中文

**修复**

- 修复欢迎页「写谱总时长」把谱面自带的时长计入本地时长的问题。该数值现在只统计在本机 RPE Redux 前台实际编辑的时间，从其他制谱器导入的谱面不会再把自带时长带进来。
- 升级后旧的本地时长会重置一次为 0，避免继续显示已污染的总数；已摆放音符与事件计数保留。

### English

**Fixes**

- Fix the welcome page's total charting time including the duration a chart arrived with. The total now counts only foreground editing performed in this RPE Redux installation, so charts imported from other editors no longer contribute their own time.
- The old local total resets to zero once on upgrade instead of continuing to show the polluted value; placement counters are preserved.
