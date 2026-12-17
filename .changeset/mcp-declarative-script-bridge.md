---
"rpe-redux": minor
---

### 中文

**新增**

- MCP 新增 `redux_script` 工具与 `redux://schema/script` 资源：支持列出和预览 Extension 脚本、在写入权限下运行脚本、注册并清理会话内的声明式临时脚本。临时脚本只接受经校验的 `steps`，不接受作者提供 `program`、AST 或 `run` 代码。
- 拓宽 Extension SDK 的脚本步骤与表达式类型导出；移除 `ExtensionScriptDefinition` 的作者侧 `program` 字段，宿主编译后的程序仅保留为内部状态，脚本快照不再暴露 AST。

**改进**

- 临时脚本在注册前校验步骤结构、作用域和类型，并按步骤需要授予最小能力集；MCP 的预览、注册和执行继续受访问模式、权限与协作房间门禁约束。

### English

**Added**

- Added the `redux_script` MCP tool and `redux://schema/script` resource: list and preview Extension scripts, run them under write access, and register or clear session-local declarative temporary scripts. Temporary scripts accept only validated `steps`, never author-provided `program` ASTs or `run` callbacks.
- Widened the Extension SDK's exported script step and expression types. Removed the author-facing `program` field from `ExtensionScriptDefinition`; host-compiled programs stay internal and script snapshots no longer expose an AST.

**Improvements**

- Temporary scripts validate structure, scope, and types before registration and receive only the capabilities required by their steps. MCP preview, registration, and execution remain gated by access mode, permissions, and collaboration rooms.
