---
"rpe-redux": patch
---

### 中文

**修复**

- 修复时间线单选、多选或空白清除后 Inspector 内容偶尔停留在旧选择的问题。
- 补齐丢失 pointer capture 时的选择通知收尾，并让多行 note 选择正确刷新批量 Inspector。

### English

**Fixes**

- Fix the Inspector sometimes retaining the previous selection after timeline single-select, multi-select, or blank clearing.
- Finalize selection notifications when pointer capture is lost and refresh the batch Inspector for multi-line note selections.
