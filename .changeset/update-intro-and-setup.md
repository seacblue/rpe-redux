---
"rpe-redux": minor
---

### 中文

**新增**

- 首次启动的偏好设置改为名为「快速设置」的三步引导：第一步「基本参数」保留原有音符大小、音量与宽高比设置；第二步「常用主题」可选择「经典」或「RPE 经典」主题；第三步「网格颜色」独立选择「经典」或「RPE 经典」网格配色。主题和网格颜色选项都带预览卡片并作为最终选择持久化。底部使用共享 `WizardNav`：左右两个大号矩形按钮，分别带左/右方向箭头。
- 更新后的首次启动改为显示可选的「新版本内容」：版本在 `updates/whatsNew.ts` 中有精选条目时按有序幻灯片展示该版本内容，底部沿用首次引导的 `WizardNav` 只有「上一步」/「下一步」（最后一页为「开始使用」），不再在底部放其他操作按钮；当前 `1.0.23` 第一项为全新 RPE 经典皮肤，第二项为网格颜色预设，选项卡片直接放在各自内容页中。没有精选条目的版本只显示「更新完成」和当前版本号。两种模式的「完整更新日志」跳转按钮仍在标题栏关闭按钮左侧，点击后才打开原有的更新日志模态框。

### English

**Added**

- Turn first-run setup into a three-step guide titled Quick setup: Basic parameters keeps the note size, volume, and aspect-ratio controls; Usual theme chooses Dark or RPE Classic; Grid colors independently chooses the Classic or RPE Classic grid palette. Both choice steps use preview cards and persist their selection. The footer is the shared `WizardNav`: two large rectangular buttons with left/right arrows.
- Replace the direct post-update changelog with optional What's in this version slides: a curated entry in `updates/whatsNew.ts` renders ordered highlight pages with the same `WizardNav` footer as first-run setup (Back and Next, with Get started on the last page) and no extra footer decisions. The `1.0.23` entry has two slides: the new RPE Classic theme first and grid color presets second, with selectable cards in the slide body. Versions without an entry show only Update complete and the installed version. Both modes keep the Full changelog jump button left of Close in the title row, opening the existing changelog modal only when clicked.
