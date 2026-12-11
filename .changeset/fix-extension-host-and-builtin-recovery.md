---
"rpe-redux": patch
---

### 中文

**修复**

- 在核心运行时阻止禁用或紧急恢复 `disableAll()` 停用已验证内置扩展，启动时自动修复陈旧的内置禁用持久化状态，并补全数字分母 `beatOffset` 往返与聚合方法 `field` 参数转发。
- 修复扩展沙箱入站消息单链串行化导致的模态表单与跨扩展调用死锁、非复选框输入提交值被误覆写为 `false`，以及 `activate()` 期间被扩展自行捕获的 RPC 错误强制销毁沙箱的问题。
- 修复 GitHub 子目录扩展携带 `i18n.json` 在桌面端安装路径被拒收、失败或字节变更扩展永久锁死无法重审重试、安全模式缺少会话内退出按钮及无第三方扩展时误触发看门狗的问题。
- 修复无 `ui.notice` 权限脚本报错静默丢失、工具栏扩展选择器过滤掉只读脚本、脚本引导框默认选项提交为空与按键穿透，以及扩展 UI 表单被全局快捷键抢焦的问题。

### English

**Fixes**

- Protect verified built-ins at runtime from `disable()` and emergency `disableAll()`, auto-recover stale persisted disable flags on startup, and support numeric-denominator `beatOffset` round-trips plus legacy aggregation `field` forwarding.
- Fix Extension sandbox inbound message serialization deadlocks during blocking dialogs or re-entrant calls, non-checkbox `openModalSurface` inputs overwriting submitted values with `false`, `activate()` RPC rejections tearing down loading before package `try/catch`, and `ui.progress` cancellation/total-step forwarding.
- Fix GitHub monorepo Extensions with `i18n.json` failing desktop staging due to prefixed paths, restore inline stale-byte review and failure retry controls in Settings, add in-session safe-mode exit, and scope the native watchdog heartbeat to enabled third-party Extensions.
- Fix host script failure notices silently dropping without package `ui.notice`, toolbar Extension picker hiding read-only scripts, `ScriptGuideHost` default select values and keyboard handling, and global shortcuts blurring focused Extension UI inputs.
