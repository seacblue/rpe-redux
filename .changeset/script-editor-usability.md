---
"rpe-redux": patch
---

### 中文

**改进**

- 优化脚本编辑体验：脚本国际化名称与多行翻译描述不再截断，支持按语言逐项编辑；表达式引用面板可直接搜索并在扁平结果中选择引用，同时整理了引用区滚动条。
- 统一脚本流程外观：主流程、Procedure 横幅和堆叠节点使用左侧直角；编辑卡片虚线连接会从节点端向卡片端展开与收回。
- 改进脚本拖拽反馈：拖动时源节点保持原位并变为半透明，落点只用暖橙色短虚线标出，并给拖拽阴影加入过渡。

**修复**

- 修正脚本流程选中高亮与连接线归属：`如果`、`否则` 与循环只高亮所属层的连接段，普通节点不再带亮父层或整条竖线。

### English

**Improvements**

- Improved script authoring: script i18n names and multiline translated descriptions no longer truncate, languages can be edited individually, and expression references can be searched and inserted from a flat result list with a cleaner scrollbar.
- Unified script flow styling: main-flow and procedure banners and stacked nodes use square left corners, and the editor-card connector draws and retracts from the node end to the card end.
- Improved script drag feedback: the original node stays in place and turns translucent while only a thin amber dashed line marks the destination, and drag shadows now transition smoothly.

**Fixes**

- Fixed script-flow selection highlights and connector ownership so `if`, `else`, and loop scopes only highlight their own layer while ordinary nodes no longer light parent rails or full vertical lines.
