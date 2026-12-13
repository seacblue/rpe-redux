---
"rpe-redux": patch
---

### 中文

**修复**

- 在核心运行时阻止禁用、失败预算停用或紧急恢复停用已验证内置扩展，启动时自动修复桌面端与浏览器端遗留的内置禁用及移除持久化状态，并补全数字分母 `beatOffset` 往返与聚合方法 `field` 参数转发。
- 修复扩展沙箱入站消息单链串行化导致的模态表单与跨扩展调用死锁并增加入站并发上限与销毁守卫，修复进度条取消转发与早中止泄漏、非复选框输入提交值被误覆写为 `false`，以及激活期间被扩展自行捕获的 RPC 错误强制销毁沙箱的问题。
- 修复 GitHub 子目录扩展携带 `i18n.json` 在桌面端安装路径被拒收、并发轮询导致强制重载提前完成、失败或字节变更扩展无法安全重审重试并守住未审查文件与阻断态启用边界、安全模式缺少会话内退出按钮及无第三方扩展时误触发看门狗的问题。
- 修复无 `ui.notice` 权限脚本报错静默丢失、工具栏扩展选择器过滤掉只读脚本、脚本引导框默认选项提交为空与按键穿透，以及扩展 UI 表单与 ARIA 列表/组合框控件被全局快捷键抢焦或穿透的问题。

### English

**Fixes**

- Protect verified built-ins at runtime from `disable()`, failure-budget teardown, and emergency `disableAll()`, auto-recover stale persisted disable and removal markers on both desktop and browser startup, and support numeric-denominator `beatOffset` round-trips plus legacy aggregation `field` forwarding.
- Fix Extension sandbox inbound message serialization deadlocks during blocking dialogs or re-entrant calls with bounded inbound request concurrency and disposal guards, fix `ui.progress` cancellation forwarding and early-abort map leaks, prevent non-checkbox modal inputs from overwriting submitted values with `false`, and stop caught `activate()` RPC rejections from tearing down loading.
- Fix GitHub monorepo Extensions with `i18n.json` failing desktop staging due to prefixed paths, keep forced package reloads waiting until their queued refresh pass finishes, restore inline stale-byte review and failure retry controls while keeping unreviewed files and non-failed blocked rows disabled, add in-session safe-mode exit, and scope the native watchdog heartbeat to enabled third-party Extensions.
- Fix host script failure notices silently dropping without package `ui.notice`, toolbar Extension picker hiding read-only scripts, script guide default select values and keyboard handling, and global shortcuts blurring or leaking through Extension UI form, listbox, and combobox controls.
