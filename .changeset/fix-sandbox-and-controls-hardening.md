---
"rpe-redux": patch
---

### 中文

**修复**

- 收紧扩展沙盒能力边界：为文档句柄的 `chart` 视图补充所属扩展隔离，限制 `shortcuts.trigger` 仅可触发本扩展注册的快捷键，规范 `extension.assets` / `extension.services` / `projectDocument` 桥接命名空间，补全安全模式提示文案与 CSS 转义/图像函数校验，并清理已退役内置扩展的遗留偏好键。
- 修复点击颜色控件关联标签（含内部图标）时的自定义调色板触发逻辑，避免误劫持嵌套交互元素或禁用态控件；补齐禁用态分体按钮、静音色调下拉框与设置侧栏搜索框的主题 Token 表现。
- 适配 E2E 冒烟脚本与浏览器预览基准脚本中的异步 `window.redux` API 调用，并更新打包扩展激活断言。

### English

**Fixes**

- Harden Extension sandbox boundaries: expose the owner-scoped chart view on document handles, restrict `shortcuts.trigger` to shortcuts owned by the calling Extension, route `extension.assets`, `extension.services`, and `projectDocument` calls through their canonical bridge namespaces, reject CSS escape sequences and image-function URLs in Extension stylesheets, surface localized safe-mode reasons in Settings, and idempotently prune retired built-in Extension preference keys.
- Fix colour control label activation (including nested non-interactive icons) while excluding nested interactive controls and disabled/inert targets; align disabled split-action surfaces, muted select tones, and the settings search field with the active theme field tokens.
- Update E2E smoke journeys and the browser preview benchmark script for asynchronous `window.redux` APIs and retired built-in Extension expectations.
