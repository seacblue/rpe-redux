---
"rpe-redux": patch
---

### 中文

**修复**

- 修复从谱面库打开谱面时编辑界面先空白、再闪现出骨架的观感：加载完成后的进度卡会保留到编辑器入场动画播放完毕再关闭，不再在动画还是全透明时先消失。主题的入场动画（默认 220ms 淡入）因此完整地藏在进度卡后面，关掉进度卡时看到的已经是画好的编辑器。

### English

**Fixes**

- Fixed the blank-then-flash editor entry when a chart opens from the library: the completed loading card now stays up until the workspace entrance animation finishes instead of closing while that animation is still fully transparent. The theme entrance (a 220 ms fade by default) therefore plays behind the card, and dismissing the card reveals an editor that is already painted.
