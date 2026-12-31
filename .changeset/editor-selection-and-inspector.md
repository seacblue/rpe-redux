---
"rpe-redux": patch
---

### 中文

**新增**

- 在编辑器工具栏选择器中加入媒体元素目标，并让高级编辑中的“媒体素材”开关控制媒体入口与新建能力。
- 已存在的媒体元素在开关关闭时仍保持可见、可选择和可编辑；同时为 AI 媒体事务补充独立权限校验。

**改进**

- 修正 Inspector 路由焦点直接进入内部真实控件；页面壳不再成为焦点目标，判定线、素材和 BPM 列表优先聚焦列表表面。
- 统一编号列根据当前列表中最长的可见编号计算宽度，避免小列表保留固定的三字符空白。

### English

**Added**

- Add a media-element target to the editor toolbar selector and let the Advanced Editing “Media elements” switch control its entry point and creation ability.
- Keep existing media elements visible, selectable, and editable when the switch is off, with an independent AI permission gate for media transactions.

**Improvements**

- Enter Inspector routes on their first real inner control; page shells are no longer focus targets, and judge-line, asset, and BPM lists focus their list surface first.
- Size index columns from the longest visible label in the current list so small lists no longer reserve a fixed three-character gutter.
