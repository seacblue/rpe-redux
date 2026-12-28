---
"rpe-redux": patch
---

### 中文

**修复**

- 在 Tauri 构建前校验 `extension-sandbox.html` 与 `src/assets/extensions/` 下的内置扩展资源是否与源码一致；资源缺失或过期时直接中止构建并提示先运行 `npm run build:web`，避免打包应用继续使用旧的扩展资源。

### English

**Fixes**

- Verify that the packaged `extension-sandbox.html` and built-in Extension files under `src/assets/extensions/` match their sources before a Tauri build; fail the build with an `npm run build:web` hint when they are missing or stale so packaged apps cannot keep shipping stale Extension assets.
