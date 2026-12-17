---
"rpe-redux": patch
---

### 中文

**改进**

- 简化遍历（forEach）步骤的编辑卡片：只提供六个内置数组集合（当前选择 / 整张谱面的判定线、音符、事件），移除「自定义列表或子集合」模式、变量来源与集合子项选项，选择集合后自动派生循环变量名；旧的自定义来源若无法匹配会提示重新选择常用集合。

### English

**Improvements**

- Simplified the forEach step card to the six built-in array collections (selection or whole-chart lines, notes, and events). Removed the custom/variable/sub-collection mode and manual loop binding input; choosing a collection now derives the loop variable automatically, and unmatched legacy sources prompt for a common collection.
