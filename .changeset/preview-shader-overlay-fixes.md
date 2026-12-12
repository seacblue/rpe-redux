---
"rpe-redux": patch
---

### 中文

**修复**

- 修复音符、事件与预览三个区域开关全部关闭后，重新打开谱面或调整设置时兜底预览被误判隐藏导致舞台空白的问题。
- 修复离屏截帧与视频导出绘制叠层时按 DOM 布局尺寸（`0×0` 钳制为 `1×1`）准备画布导致画面被纯色遮盖的问题。
- 修复 `global: true` 着色器跳过游戏 HUD 的问题：现会在首个全局着色器前将游戏界面合入管线，同时让编辑器判定线编号与箭头保持在独立叠层上清晰显示。
- 修复着色器管线上传独立音符叠层 `overlayCanvas` 时未开启预乘 Alpha 导致多押外发光与半透明音符过曝成实心亮块的问题，并在共享缩放中转画布复用前清屏。

### English

**Fixes**

- Preserved the fallback preview visibility in `applyEditorSettings` when all three stage region toggles (notes, events, and preview) are off, preventing a blank preview after reopening a chart or changing settings.
- Sized detached preview overlay canvases from `frame.width` and `frame.height` instead of collapsed `1×1` DOM layout bounds during offscreen frame capture and video export.
- Composited the game HUD into `ShaderPipeline` right before the first `global: true` shader pass while keeping editor judge-line numbers and arrows crisp on the separate overlay canvas.
- Enabled premultiplied alpha when uploading `overlayCanvas` to `ShaderPipeline`'s premultiplied composite pass and cleared the shared staging canvas before scaled uploads, fixing over-bright multi-press halos and translucent notes under active shaders.
