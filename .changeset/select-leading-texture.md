---
"rpe-redux": minor
---

### 中文

**改进**

- 设计系统的 `Select` 下拉框新增可选 `leading` 插槽：传入图标、符号或缩略图后，会在收起状态下紧贴选中文字的前面显示；同时支持 `popupFooter` 作为下拉列表底部的固定操作区，并继续使用统一的弹层动画与键盘处理。
- 判定线面板的「贴图」字段改用标准 `Select`：主题图标或贴图缩略图作为 `leading`，选项通过 `data-preview` 显示预览图，「添加贴图…」作为 `popupFooter` 操作保留；删除专用的 `TexturePicker` 自定义组件及其样式。
- 扩展声明式 UI 的 `<select>` 同步支持 `attrs.leadingIcon`、`attrs.leadingImage` 与选项的 `data-preview`，插件作者也可以用官方下拉框实现带图标或图片的选择器；图片地址限于 `data:` 或 `blob:`。

### English

**Improvements**

- Add an optional `leading` slot to the design-system `Select`: an icon, symbol, or thumbnail passed here renders before the selected label in the closed control. It also accepts `popupFooter` for a fixed action area below the option list while keeping the shared popup motion and keyboard handling.
- Use the standard `Select` for the judge-line Texture field: the theme icon or texture thumbnail is its `leading`, options carry `data-preview` thumbnails, and Add texture… remains available through `popupFooter`. Remove the dedicated `TexturePicker` component and its styles.
- Extension declarative `<select>` controls now support `attrs.leadingIcon`, `attrs.leadingImage`, and option `data-preview`, so package authors can build icon- or image-led selects with the official dropdown. Image sources are limited to `data:` or `blob:` URLs.
