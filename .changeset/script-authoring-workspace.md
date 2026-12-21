---
"rpe-redux": patch
---

### 中文

**新增**

- 脚本工作台新增「定义参数」，支持数值、文本、布尔、颜色、选项、表达式语境、判定线和拍数参数；参数定义随本地脚本保存，步骤可通过参数名引用。
- 新增本地谱面编辑的宏录制、步骤查看、JSON 导入导出与回放流程。

**改进**

- 改进脚本画布：按作用域显示子步骤列表，参数定义固定在流程开头，拖拽插入目标保持稳定，脚本文件夹支持整行展开。
- 步骤编辑器和表达式编辑器随画布平移与缩放；拖拽浮窗保持跟手，一级浮窗移动不再改变二级表达式窗口的尺寸。
- 表达式面板按三角、取整、数值、随机、节拍、常量和变量分组，方法和引用提供简洁的内部悬停提示。
- 下拉弹层随画布缩放，按选项内容展开或收缩，并与触发控件右侧对齐；脚本作用域连线高亮可平滑淡出，流动虚线不再被卡片遮挡。

**修复**

- 修复脚本步骤拖拽插入位置不一致、文件夹只能点击箭头展开，以及表达式浮窗拖拽跳动、层级和宽度异常的问题。

### English

**Added**

- Added Define parameter to the script workbench for number, text, boolean, color, option, expression scope, judge line, and beat parameters. Declarations persist with local scripts and steps reference them by parameter name.
- Added local chart-edit macro recording, step inspection, JSON import/export, and replay.

**Improvements**

- Improved the script flow canvas with scope-aware child lists, parameter definitions pinned before steps, reliable drag-and-drop insertion, and full-row folder expansion.
- Step and expression editors now pan and zoom with the canvas; floating-window dragging stays under the pointer, and moving the primary editor no longer changes the expression window size.
- Grouped the expression palette into Trig, Rounding, Numeric, Random, Beat, Constants, and Variables with concise internal hover help.
- Dropdowns scale with the canvas, size to their option content, and right-align to the trigger. Script scope connector highlights fade smoothly, and flowing dashes stay behind cards.

**Fixes**

- Fixed inconsistent script step drop insertion, arrows-only folder expansion, and expression-window drag jumps, layering, and width changes.
