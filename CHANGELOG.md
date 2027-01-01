# Changelog

User-visible changes for the current release. Chinese first, English second. The release workflow publishes this section as the GitHub release body, and the desktop changelog shows the section that matches the interface language.

Inside either language section the notes may use inline annotations: `@name` credits a GitHub user (rendered bold and underlined), `<red>text</red>` colours a run of text, and backticks render inline code. Triple-backtick fences render multiline code blocks with an optional language label; code content is shown literally. The colour tag name may be `accent`, `red`, `yellow`, `green`, `blue`, `purple`, or `gray`. Each resolves through the active theme, so write the name rather than a hex value. GitHub drops the unknown colour tag, so the release page still reads as plain words.

Contributor credits are generated from the Changesets. A Changeset names them in a language-neutral `### Contributors` block, and one without that block credits the human author of the pull request that added it; bots, maintainers, and logins the note already names are left out. The release closes the change's last bullet with the names and ends each language section with a contributor category (`贡献者` / `Contributors`).

## 1.1.0-rc.1

### 中文

**新增**

- 原生噪域（`blockAreaList`）成为统一编辑数据源：支持 Phigros v4 导入、稳定 ID、预闪换算、协作锁、舞台变换、6 轨事件时间轴、激活区间、`#` 选择、多线编辑、曲线轨迹、脚本/工作台操作、预览试运行，以及 SDK、MCP、API 和 Schema。
- 新增媒体元素编辑链路：可从素材和欢迎页创建或拖放媒体，支持谱面元素面板、工具栏/多线选择、文件夹归属、媒体事件轨道、权限控制，并在导出时转换为带贴图和变换轨道的判定线。
- 时值工作区新增随播放位置的音频波形、绿色播放头、分拍提示和节拍器资源，并支持全局 BPM 与时间偏移的列表/详情编辑。

**改进**

- Inspector 和编辑器交互统一为可钻取的列表/详情结构，完善判定线、噪域、素材、BPM、曲线、批量编辑和浮动工具 Dock；改进选择、焦点、键盘导航、框选、曲线自由视角、端点吸附和事件工具。
- 统一编辑器视觉基础：共享页脚、浮动面板、空状态和设置分组，字体与 elevation token，25%–200% 布局缩放，侧栏/工具栏边缘渐隐，线性滑块，以及深色主题、减少动态效果和窄面板布局。
- 将音乐、背景音效和一般音效拆成独立音量通道，并让侧栏音量台与音频设置保持一致。
- 强化录屏和媒体导出：MP4/MOV faststart、准确 H.264 时间戳与等级、音轨、无声动画格式、GIF 调色板、WebM/APNG/WebP 处理、取消和错误诊断。
- 改善脚本、扩展和协作 authoring：保留导出检查期间的选择，支持噪域脚本和试运行预览，补齐 SDK/MCP 发现与权限，提升备份、迁移、协作分片和流式占位数据稳定性。

**修复**

- 修复 `bpmfactor`、BPM/偏移、拍号高精度输入和时间轴预览/缓存边界问题，保证时间线、播放、节拍器和事件编辑使用一致的时间语义。
- 修复 WebGL/NoiseField 上下文丢失、离屏渲染器释放、旧文档异步 shader、2D 兜底和上下文资源上限问题。
- 加固桌面启动看门狗、窗口恢复、Tauri IPC、扩展/脚本路径边界、AI/Extension 沙盒、剪贴板权限提示和安全扫描。
- 改善 Linux WebKitGTK 兼容性、打包扩展/皮肤同步、字体分片和基础资源加载。

### English

**Added**

- Make native noise areas (`blockAreaList`) the shared authoring source: add Phigros v4 import, stable IDs, ready-flash conversion, collaboration locks, stage transforms, a six-track event timeline, active intervals, `#` selection, multi-line editing, curve trajectories, script/workbench actions, dry-run previews, and SDK, MCP, API, and schema support.
- Add the media-element authoring path: create or drop media from the asset library and welcome page, edit it in the chart-element panel, select it from the toolbar and multi-line Inspector, organize it into chart folders, edit its event tracks, enforce its permissions, and export it as a textured judge line with transform tracks.
- Add a playback-aligned audio waveform, green playhead, fractional beat guides, and metronome assets to the timing workspace, with list/detail editing for global BPM and offset entries.

**Improvements**

- Unify Inspector and editor interactions around drill-down list/detail pages, with stronger judge-line, noise-area, asset, BPM, curve, batch-edit, and floating-tool workflows; improve selection, focus, keyboard navigation, marquees, curve free-camera editing, endpoint snapping, and event tools.
- Consolidate the editor's visual foundations: shared footers, floating panels, empty states, and settings sections; font and elevation tokens; 25%–200% layout scaling; sidebar and toolbar edge fades; a reusable line slider; and tighter dark-theme, reduced-motion, and narrow-pane behavior.
- Split music, background sound effects, and general sound effects into independent volume buses, and keep the sidebar volume console aligned with the audio settings.
- Harden recording and media export with faststart MP4/MOV containers, accurate H.264 timestamps and levels, audio tracks, silent animation formats, GIF palette generation, WebM/APNG/WebP handling, cancellation, and diagnostic errors.
- Improve script, Extension, and collaboration authoring by preserving selection through export checks, adding noise-area scripts and dry-run previews, completing SDK/MCP discovery and permission contracts, and stabilizing backups, migrations, chunked collaboration transfer, and streaming placeholders.

**Fixes**

- Fix `bpmfactor`, BPM/offset editing, high-precision beat fields, and timeline preview/cache bounds so timeline, playback, metronome, and event editing share one consistent time model.
- Recover from WebGL/NoiseField context loss, release offscreen renderer contexts, cancel stale shader loads from closed documents, keep the 2D fallback available, and respect WebGL context limits.
- Harden the desktop startup watchdog, window restoration, Tauri IPC, Extension/script path boundaries, AI/Extension sandbox, clipboard permission prompts, and security scanning.
- Improve Linux WebKitGTK compatibility, bundled Extension/skin reconciliation, font slicing, and core resource loading.
