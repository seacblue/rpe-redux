---
"rpe-redux": minor
---

### 中文

**修复**

- 下拉选择器以及颜色、步进控制弹层补上关闭过渡：关闭时保持挂载一个 `--design-dur-overlay` 周期并淡出收缩，展开与收起使用和多重选择列表、其他浮层一致的缓动与时长；再次打开会取消退出，减少动态效果偏好仍会禁用动画。

### English

**Fixes**

- Add closing motion to the select dropdown and colour/stepper control popups: they stay mounted for one `--design-dur-overlay` pass and fade/scale out, matching multi-select and other overlays for both enter and exit. Reopening cancels the exit, and the reduced-motion preference still disables the animation.
