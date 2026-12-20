---
"rpe-redux": patch
---

### 中文

**修复**

- 修复设置窗口把当前分类写入 URL 并在重新打开时恢复旧分类的问题；设置窗口现在从首个设置项打开，同时避免异步加载期间的抖动。

### English

**Fixes**

- Fix the settings window persisting its active category in the URL and reopening on the old category; it now starts from the first setting and stays stable while asynchronous content hydrates.
