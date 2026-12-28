---
"rpe-redux": patch
---

### 中文

**修复**

- 将网页端 CJK 字体分片改为按实际 WOFF2 体积控制在约 200 KiB，并为每个分片生成精确的码位范围，避免 UI 字符误触发懒加载字体。
- 增加字体产物检查，确保分片文件、CSS 范围和体积预算保持同步。

### English

**Fixes**

- Split the web CJK face by measured WOFF2 size around 200 KiB and emit exact codepoint ranges so UI characters do not preload lazy slices.
- Add a font-asset gate that keeps slice files, CSS ranges, and transfer budgets in sync.
