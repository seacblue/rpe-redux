# Handoff：统一 Empty State、Tab 强调线与设置页清理

> 交接分支：`feat/empty-state-ui-polish`
>
> 本次代码提交：`61eed563720b5c501863b422ee895451fca58747`（`feat(ui): unify empty states and polish tab indicators`）
>
> 分支基线：`023957b9`（`polish/materials-line-and-progress`）
>
> 交接日期：2026-12-30
>
> 后续状态：第 3 节相关 UI 修复已在提交 `71062687` 与 `a9d9390f` 完成；顶部横向导航的左右滚动箭头也已按同一原则替换为边缘渐隐。下方保留原始需求与实现记录，供审计。

## 0. 先读：AI 协作与共享工作树纪律（重要）

这个仓库**很可能同时有多个 AI 会话或多个开发者**在同一个工作树里工作。当前分支虽然已经提交了本会话的 34 个文件改动，但工作树里仍保留着其他并行会话的未提交修改。接手时不要把 `git status` 当成干净状态，更不要用 `git add -A`、`git reset --hard`、`git checkout -- .`、`git stash -u` 或任何批量回退命令。

必须遵守：

1. 修改前先运行 `git status --short --branch` 和 `git diff -- <目标文件>`，确认哪些 hunk 是自己的。
2. 只暂存自己实际修改的文件或 hunk；混合文件使用 `git diff` 定位后用部分暂存，不要整文件提交。
3. 保留他人并行改动。遇到冲突先阅读双方差异，不要覆盖、合并或重置别人的工作。
4. 如果多位 AI 同时处理同一文件，优先按文件拆分任务；共享文件（特别是 `sidebar.less`、`toast.less`、`ToastHost.tsx`、i18n catalog 和工具栏样式）修改前必须重新读取当前内容。
5. 本分支是从当前脏工作树的 HEAD 切出的，不是从最新 `origin/main` 重新开的分支。未经确认不要擅自 rebase、force-push 或重写历史。

本会话提交后仍留在工作树中的混合文件包括：

- `src/frontend/screens/global/sections/lines/linePanel.less`
- `src/i18n/messages/en/chrome.ts`
- `src/i18n/messages/zh/chrome.ts`
- `src/i18n/messages/en/workspace.ts`
- `src/i18n/messages/zh/workspace.ts`

这些文件的本次 hunk 已提交，但文件内仍有其他并行 hunk 未提交。其他未提交文件（例如曲线音符、多选编辑、分段控件、工具栏样式等）不属于本次提交，不要顺手提交。

## 1. 本次分支已完成

### 1.1 共享 Empty State 原语

修改：

- `src/design/components/empty-state/EmptyState.tsx`
- `src/design/components/empty-state/emptyState.less`

行为：

- full 和 inline 两种变体都新增 `.redux-empty-state-content` 包装层，让图标、标题、说明和操作按钮作为一个整体居中。
- full 变体整体向上偏移 `var(--space-3)`；inline 变体整体向上偏移 `var(--space-1)`。
- `EmptyState` 增加可选 `hidden` 属性，供需要保留 DOM 但按状态隐藏的调用方使用。
- 旧的 `EmptyState` 调用方自动获得新布局，不需要逐页重复改 CSS。

### 1.2 AI 面板 Tab 强调线

修改：

- `src/frontend/screens/editor/inspector/ai/aiSessions.less`

行为：

- `.redux-ai-switch .redux-segmented-option.is-selected::after` 从 `scaleX(1)` 改为 `scaleX(0.5)`，选中态强调线宽度缩短 50%。

### 1.3 空状态调用方迁移

以下真正的“无内容 / 无结果”已改用共享 `EmptyState`，同时保留 loading、error、缺少输入和控件内部占位等原有语义：

- 项目库为空：`src/frontend/screens/welcome/projects/ProjectPanel.tsx`
- 项目分组筛选无匹配（新增文案与 EmptyState）：`ProjectPanel.tsx`、`src/i18n/messages/{en,zh}/workspace.ts`
- 判定线分组为空：`src/frontend/screens/global/sections/lines/LineTreeRows.tsx`
- Marker 管理器空列表：`src/frontend/chrome/transport/MarkerManagerDialog.tsx`
- Layout Editor 无可用命令：`src/frontend/overlays/layoutEditor/LayoutEditor.tsx`
- Line Switcher 空结果：`src/frontend/screens/editor/workspace/timeline/lineSwitcher/LineSwitcherViewport.tsx`
- Inspector 无入口 fallback：`src/frontend/screens/editor/inspector/InspectorNavigation.tsx`、`InspectorPanel.tsx`
- Dev Detector 空结果 / 筛选无匹配：`src/frontend/overlays/devDetector/DevDetector.tsx`、`src/i18n/messages/{en,zh}/chrome.ts`
- Restore Backup 已加载但无快照：`src/frontend/screens/editor/workspace/document/restore/RestoreBackupDialog.tsx`
- RPE 导入审查的两组空列表：`src/frontend/screens/welcome/RpeImportReviewDialog.tsx`
- 脚本动作 / 表达式搜索无匹配：`src/frontend/screens/editor/inspector/scripts/ScriptActionLibrary.tsx`、`ExpressionPalette.tsx`
- 协作房间邀请的成员列表为空：`src/frontend/screens/editor/workspace/collaboration/roomInvitePrompt.tsx`

同时：

- 清理了历史空状态样式对共享字体、颜色和斜体的覆盖。
- 修复 Line Switcher 中旧样式与 `emptyState.less` 先后顺序冲突导致的垂直居中级联问题。
- 项目加载错误状态改用 `redux-project-error`，不再与真正的空库状态共用 class。
- 恢复备份读取失败时只显示错误 InlineAlert，不再同时显示“没有备份”的 EmptyState。
- Inspector 未选对象时的单句 pane hint 仍保留本地紧凑实现，不做过度迁移。

### 1.4 设置页清理（同分支包含的前序工作）

修改：

- `src/frontend/screens/settings/settingsCatalog.ts`
- `src/frontend/screens/settings/settingsFields.less`
- `src/core/settings/features/timeline.ts`

行为：

- 设置目录隐藏 `general.projectBackup`、`project-backup-auto`、`project-backup-interval-seconds`，但保留注册定义和持久化值，旧配置和 Go 服务自动快照逻辑不受影响。
- Web 开发窗口隐藏不可用的 `web.storage`；Web 宿主隐藏原生的 `files.open-data-folder`。
- 7 个时间轴设置项去掉 description，只保留标题。
- 移除设置页对 number input spinner 的反向 CSS 覆盖，恢复共享控件样式。

## 2. 已验证内容

- `npm run verify` 通过：
  - TypeScript、ESLint、样式门禁、格式检查、文档/图标/SDK/扩展/测试边界/变更集/发布说明检查通过。
  - 1875 个单元测试通过；Go 服务测试通过。
- `git diff --check` 通过。
- 真实浏览器回归（当前开发循环页面）通过：
  - AI 空状态 `.redux-empty-state-content` 的 computed transform 约为 `translateY(-11.952px)`。
  - AI Tab 选中态 `::after` 的 computed transform 为 `matrix(0.5, 0, 0, 1, 0, 0)`，线宽约 `56.8625px`。
  - 设置搜索空状态的 transform 为 `translateY(-12px)`。
  - 设置导航不再出现“谱面库备份”“浏览器存储”，页面不出现“打开应用数据文件夹”。
  - 设置页 number input 的 `appearance` 为 `none`。

注意：以上浏览器和 `npm run verify` 是在分支切分前的共享工作树上执行的，验证结果包含当时的并行改动；提交本身已被检查为只含本会话 hunk。

## 3. 后续 UI 修复记录（已在 `71062687` 完成）

### 3.1 移除侧边栏上下滚动箭头和工具栏左右滚动箭头（已完成）

用户明确不喜欢滚动边缘的箭头按钮：它们影响视觉观感、没有人会点击，鼠标滚轮、拖动或触摸滚动已经足够。用户接受边缘用颜色或渐隐遮罩提示，但不要按钮。

当前实现定位：

- 侧边栏顶部/底部上下箭头：`src/frontend/chrome/sidebar/SidebarScrollArea.tsx` 第 118–144 行通过 portal 渲染两个 `IconButton`（`chevronUp` / `chevronDown`，`redux-sidebar-scroll-affordance`）。
- 对应样式：`src/frontend/chrome/sidebar/sidebar.less` 第 149–234 行的 `.redux-sidebar-scroll-affordance` 及其 hover/focus/渐变规则，以及为了让底部箭头让位的 `.sidebar:has(... .is-end.is-visible) .sidebar-audio-volume { visibility: hidden; }`。
- 现在的渐隐逻辑：`sidebar.less` 第 101–147 行根据 `.sidebar-scroll-area` 的 `data-sidebar-scroll-start/end` 对 `.sidebar-content` 使用 `mask-image` 渐变。
- 工具栏左右箭头：当前源码中已没有 `chrome.toolbar.scrollStart` / `chrome.toolbar.scrollEnd` 的 TSX 使用，之前工作树已移除或已不存在工具栏滚动箭头；本次已清理残留 i18n key。`SidebarTopBar.tsx` 在横向顶部导航滚动模式下的左右滚动按钮也已在提交 `a9d9390f` 移除，改为对 `.surface-topbar-list` 使用 `mask-image` 边缘渐隐，并清理 `chrome.sidebar.scrollLeft/Right`。

建议方向：

1. 删除 `SidebarScrollArea.tsx` 中两个 `IconButton` portal 及点击 `step()` 逻辑；根据最终是否仍需边缘渐隐决定是否保留/简化 overflow 测量。
2. 保留或重做纯视觉的边缘渐隐（`mask-image` / 渐变），不要让任何箭头按钮或可点击热区进入 DOM。
3. 清理 `sidebar.less` 中 `.redux-sidebar-scroll-affordance` 相关样式和底部音频 footer 的隐藏规则。
4. 清理确认已无引用的 `chrome.toolbar.scrollStart/End`、`chrome.sidebar.scrollStart/End` i18n key（清理前检查其他引用，尤其是 `SidebarTopBar.tsx` 的横向滚动）。
5. 回归：侧栏顶部/中间/底部、工具栏左端/中间/右端、长列表和短列表；轮播/滚轮/拖动/触摸滚动均正常；边缘只保留视觉渐隐或没有控件；检查音频音量 footer 不再因滚动状态被隐藏。

### 3.2 放大 Toast 关闭按钮的可点击区域（已完成）

用户提供截图：首页的“喜欢 RPE Redux 吗？”提示条右上角关闭按钮太小，难以用鼠标或触摸点击。要求按钮本身变大，不一定要把图标同比放大；至少应与其他关闭按钮一致。

当前实现定位：

- `src/design/patterns/ToastHost.tsx` 第 602–612 行：Toast 关闭按钮使用 `<IconButton icon="close" size="small" ... />`。
- `src/design/components/button/IconButton.tsx` 第 20–23、44–46 行：`small` box 为 24px，默认/`md` box 为 32px；`Modal.tsx` 的关闭按钮使用默认 `IconButton`（32px）作为现有同类参照。
- `src/design/patterns/toast.less` 第 94–127 行：Toast 是 grid 容器且 `overflow: hidden`，`.toast-close` 目前只做对齐；要确保放大后的按钮不被裁切、不挤压文案或工具栏。

建议方向：

1. 将 Toast 关闭按钮的盒尺寸提升到与其他关闭按钮一致（至少 32×32；结合设计系统/触控场景评估 36–44px 热区），图标本身可保持较小尺寸。
2. 若通过 `IconButton size="md"` 实现，确认视觉、focus ring、tooltip 和无障碍 label 均正常；如果需要更大的透明命中区，可考虑按钮自身 padding/伪元素扩展，但不要改变元素可访问名称。
3. 浏览器回归：中文/英文提示条、有操作按钮和无操作按钮的提示条、长文案、不同 `--ui-scale` 缩放、移动/窄窗口；关闭按钮仍能点击关闭并阻止冒泡；无溢出裁切。

## 4. 结束前必须做

- 仅提交本次自己的文件或 hunk，保留其他 AI 的并行修改。
- 运行 `npm run verify`（至少类型、ESLint、样式门禁）；若被其他并行改动阻塞，要记录具体文件和错误，不要覆盖他们的改动。
- 运行 `git diff --check`。
- 在真实浏览器循环中验证两个用户反馈，并记录关键 computed 尺寸/DOM 结果。
- 在提交说明和回复中明确本轮改动的文件与验证结果。
