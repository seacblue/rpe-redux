---
"rpe-redux": patch
---

### 中文

**修复**

- 启动时同步打包的扩展和音符皮肤目录，清理已退休的旧主题/内置资源，同时保留用户覆盖；主题 JSON 与独立内置脚本继续遵循各自的现有构建契约，不写入错误的外部目录。

### English

**Fixes**

- Reconcile bundled Extensions and note skins at startup, remove retired legacy theme/built-in resources, and preserve user overrides; theme JSON and standalone built-in scripts keep their existing build contracts instead of being written to the wrong external folders.
