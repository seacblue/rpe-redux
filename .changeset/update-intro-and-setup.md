---
"rpe-redux": minor
---

### 中文

**新增**

- 首次启动的偏好设置改为名为「快速设置」的两步引导：第一步标题为「基本参数」，保留原有音符大小、音量与宽高比设置；第二步标题为「常用主题」，可选择「经典」或「RPE 经典」主题，两个选项都带主题预览并作为最终选择持久化。底部改为左右两个大号矩形导航按钮，分别带左/右方向箭头。
- 更新后的首次启动改为显示可选的「新版本内容」：版本在 `updates/whatsNew.ts` 中有精选条目时展示该版本的主要内容（当前 `1.0.23` 展示全新的 RPE 经典皮肤大预览，并提供「使用 RPE 经典」/「保留当前主题」选择）。没有精选条目的版本只显示「更新完成」和当前版本号。两种模式的「完整更新日志」跳转按钮都放在标题栏关闭按钮左侧，点击后才打开原有的更新日志模态框。

### English

**Added**

- Turn the first-run preference setup into a two-step guide titled Quick setup: step one is Basic parameters and keeps the existing note size, volume, and aspect-ratio controls; step two is Usual theme and chooses between the Dark and RPE Classic themes with preview cards, persisted as the final selection. The footer becomes two large rectangular navigation buttons with left/right arrows.
- Replace the direct post-update changelog with an optional What's in this version surface: when `updates/whatsNew.ts` has a curated entry for the installed version (the bundled `1.0.23` entry is the example), show that release's featured content — `1.0.23` shows a large new RPE Classic skin preview with Use RPE Classic and Keep current theme choices. Versions without a curated entry show only Update complete and the installed version. In both modes the Full changelog jump button sits in the title row left of the close button and opens the existing changelog modal only when clicked.
