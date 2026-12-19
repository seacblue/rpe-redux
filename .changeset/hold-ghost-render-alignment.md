---
"rpe-redux": patch
---

### 中文

**修复**

- 修复 Hold、剪贴板、曲线生成预览与 transaction 提交后的音符在 X 轴上出现亚像素错位的问题；所有预览路径现在优先复用与已提交音符相同的 note batch 坐标精度。

### English

**Fixes**

- Fixed sub-pixel X-axis drift between Hold, clipboard, curve-generation previews, and transaction-committed notes by routing preview notes through the same note-batch coordinate precision as committed notes.
