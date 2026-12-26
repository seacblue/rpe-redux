---
"rpe-redux": patch
---

### 中文

**修复**

- 修复部分 Linux WebKitGTK 环境启动编辑器时因不支持 ES2023 数组 API 而失败的问题，并加强启动错误报告。
- 将前端语法目标和 ESLint 兼容门禁对齐到 Tauri WebKitGTK 可用的运行时基线。

### English

**Fixes**

- Fix editor startup failures on some Linux WebKitGTK environments that do not support ES2023 array APIs, and preserve the underlying error in startup reports.
- Align the frontend syntax target and ESLint compatibility gate with the runtime baseline supported by Tauri WebKitGTK.
