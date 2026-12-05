# Script editor handoff

日期：2026-12-01

## 当前提交

本 handoff 与本轮脚本编辑器/compiler/UI 改动一起提交。对应 commit：`10777202`。

## 本轮完成

- 统一脚本编辑器的 Step/Slot 渲染路径，移除旧的表达式插入菜单和旧公式编辑器。
- 收拢脚本表达式到 compiler/editor-program 链路，前端消费统一的编译与作用域结果。
- `forEach` 只枚举数组；条件判断由 `if` 负责。
- 移除用户动作库中的 query 入口及旧查询编辑表面；当前用户模型是 `forEach + if`。
- `update` 限制为一次只修改一个字段，并通过对象绑定对原对象原地修改。
- `create` 返回句柄，字段通过后续单字段 `update` 写入。
- `hasAny` / `isEmpty` 统一为数组 `count()` 方法。
- 重做脚本工作台的容器、嵌套列表、Step surface、拖拽 ghost 和编辑卡片样式，删除阶段性 CSS 注释。
- 画布恢复可滚动区域；长表达式允许换行；运行按钮保持低对比度可见；编辑卡片按视口响应式收缩。
- 保留编辑卡片 pulse 动画以及拖拽插槽无障碍样式不变，符合本轮明确范围。
- 更新中英文工作区文案及相关编译器、控制流、工作台和 e2e 回归测试。

## 主要文件

- `src/core/extensions/compiler/`
- `src/core/extensions/editorProgram.ts`
- `src/core/extensions/steps.ts`
- `src/core/extensions/stepProgram.ts`
- `src/core/extensions/scriptNodeRegistry.ts`
- `src/frontend/screens/editor/inspector/scripts/`
- `src/i18n/messages/{en,zh}/workspace.ts`
- `src/test/extensions/compiler/`
- `src/test/extensions/ui/`
- `src/test/e2e/experienceJourneys.mjs`

## 验证

本轮应至少通过：

- `npm run check:types`
- `npm run check:style`
- `git diff --check`

如需完整门禁，再运行 `npm run check` 和 `npm run verify`；它们覆盖全仓测试、服务端测试、文档和格式检查，耗时会明显更长。

## 已知边界

- 本轮没有提交 `.aoci/` 下的治理运行产物，也没有提交未跟踪的 `GLOSSARY.md`。
- 真实浏览器中的完整拖拽边界、无效拖拽取消、查询嵌套后的视觉验收仍应在后续交互验收中确认。
- 编辑卡片持续 pulse 动画和拖拽插槽无障碍语义按用户要求暂未修改。

## 接手建议

先查看脚本编辑器工作台和 `src/core/extensions/compiler/` 的 diff，再运行定向脚本测试；若继续改 UI，优先保持 `scripts.less` 的选择器归属清晰，避免重新引入重复覆盖规则。
