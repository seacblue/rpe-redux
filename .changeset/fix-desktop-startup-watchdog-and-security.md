---
"rpe-redux": patch
---

### 中文

**修复**

- 为桌面端主窗口增加原生 4 秒启动显示看门狗与前端启动失败兜底显示，避免启动阶段卡在隐藏状态，并在显示窗口时自动取消最小化与聚焦。
- 校验恢复的窗口位置是否在已连接显示器工作区内保有最小可见区域，防止窗口在切换屏幕或任务栏遮挡后恢复到不可见位置。
- 加固 Tauri IPC 与资源边界：为 `performance-hud` 独立授予最小化权限并注入宿主令牌、按 Webview 标签校验自定义命令白名单、扫描扩展目录时按规范路径去重、校验独立脚本目录防路径逃逸与符号链接/重解析点，并消除本地更新辅助进程等待期间的载荷 TOCTOU 窗口。

### English

**Fixes**

- Added a 4-second native startup reveal watchdog, bootstrap failure fallback reveal, and unminimize/focus handling so the desktop main window does not stay hidden if startup stalls.
- Validated restored window geometry against connected monitor work areas with a minimum reachable intersection so windows are not restored off-screen or behind taskbars.
- Hardened Tauri IPC and asset boundaries by scoping `performance-hud` capabilities and host token injection, enforcing a per-webview custom command allowlist, deduplicating canonical extension roots, guarding script folders against symlinks/reparse points and path escapes, and re-verifying staged update payloads after waiting on the editor process.
