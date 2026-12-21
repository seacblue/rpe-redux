---
"rpe-redux": minor
---

### 中文

**新增**

- 首次启动的偏好设置改为两步引导：第一步保留原有音符大小、音量与宽高比设置，第二步可选择「经典」或「RPE 经典」主题，两个选项都带主题预览并作为最终选择持久化。
- 更新后的首次启动改为显示可选的「新版本新东西」介绍：版本在 `updates/whatsNew.ts` 中有精选条目时展示图标卡片（当前 `1.0.23` 为示例），并在末尾提供「点击查看完整更新日志」链接。没有精选条目的版本只显示「更新完成」、当前版本号和同一个完整更新日志链接；点击链接才打开原有的更新日志模态框。

### English

**Added**

- Turn the first-run preference setup into a two-step guide: the first step keeps the existing note size, volume, and aspect-ratio controls; the second step chooses between the 经典 and RPE 经典 themes with preview cards, persisted as the final selection.
- Replace the direct post-update changelog with an optional What's new introduction: when `updates/whatsNew.ts` has a curated entry for the installed version (the bundled `1.0.23` entry is the example), show its icon cards and end with an Open full changelog link. Versions without a curated entry show only Update complete, the installed version, and the same link; clicking the link opens the existing changelog modal.
