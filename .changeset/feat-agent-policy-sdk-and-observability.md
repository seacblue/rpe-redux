---
"rpe-redux": minor
---

### 中文

**新增**

- 为 AI Code Cell 新增三级访问模式（`off` / `read` / `write`）及两项默认关闭的独立高危开关（`allowLineDeletion` 与 `allowAssetMutation`），并在标题栏与 AI 活动面板新增实时运行态指示与一键急停按钮。
- 升级 AI 活动面板与历史面板：流式日志、可读事务 Diff 摘要、一键按条回滚 AI 提交，解除只读谱面与协作观察者模式下的面板锁定；单人模式支持 `transaction.undoSelf()` 仅回滚 AI 提交而不误撤人类编辑。
- 扩展 Agent 制谱只读与写入 SDK：支持 `chart.lineSummaries()`、带过滤条件的 `chart.read`/`readAll`（含沙箱侧自动分页）、`chart.range()` 的音频时长、`playback.read` 只读播放状态、`preview.frame({ previewId })` 预提交离屏截帧、无头结构化多模态帧数据采样 `preview.frameData`（支持单点与时间/拍号区间采样、RPE 世界坐标与 1350×900 归一化屏幕坐标、活跃事件、BPM 与 `previewId`）、`transaction.preview` 结构化 Diff、`hitTest.queryAt` 全层查询以及 `shaderEvents`/`effects`/`blockAreas`/`markers`/`curveNotes`/`workspaceShaders` 事务写入。
- 重构设置页「AI 辅助开发」接入引导：改为面向初学者的「接入外部 AI Agent（3 步上手）」引导卡片，提供一键「复制 MCP 配置（JSON）」与「复制给 Agent 的完整提示词」，将 5 条原始本机地址收纳到默认折叠的「高级 / 手动地址」并彻底修复窄屏 URL 断词与剪贴板回退。

**修复**

- 修复 `redux.recipe.plan`/`apply` 绕过 AI 字段策略、修订锁与审计来源的问题，修复单次 Code Cell 串行多事务触发 `stale_read` 自锁、事件层 `layer >= 4` 越界写孤儿层、`library.scope(id)` 跨桥句柄失效，以及 5 个文档核心 Code Cell API 在沙箱中被拦截的问题。
- 修复人机并发编辑期间选区下标错位与多人协作无锁本地提交分叉的问题，并在协作广播中保留 AI 提交来源标记与素材变更同步。
- 全面清理并校对 `sdk/llm-guide.md`、`sdk/README.md`、`sdk/examples/code-cell.ts`、`docs-sdk/*` 与 `docs/extensions*.md`，统一能力计数（37 可授 / 38 总计）、移除中文内部备忘与过期接口，并新增自动化文档契约漂移门禁测试。

### English

**Added**

- Added three AI Code Cell access modes (`off` / `read` / `write`) and two independent opt-in high-risk toggles (`allowLineDeletion` and `allowAssetMutation`), along with a title-bar live status indicator and one-click emergency stop.
- Upgraded the AI Activity and History panels with streamed logs, readable transaction diff summaries, one-click selective AI rollback, read-only/viewer panel access, and `transaction.undoSelf()` to revert only AI-authored commits without undoing human edits.
- Expanded the Agent charting SDK with `chart.lineSummaries()`, filtered `chart.read`/`readAll` with client-side bridge pagination, `audioDuration` in `chart.range()`, read-only `playback.read` state, uncommitted `preview.frame({ previewId })` rendering, headless structured multimodal `preview.frameData` sampling (single-point and time/beat range queries with RPE world + normalized 1350×900 screen coordinates, active events, BPM, and `previewId`), structured preview `diff`, multi-layer `hitTest.queryAt`, and transaction writes for `shaderEvents`, `effects`, `blockAreas`, `markers`, `curveNotes`, and `workspaceShaders`.
- Overhauled the AI Settings access section into a beginner-friendly 3-step external AI Agent onboarding card with one-click "Copy MCP config (JSON)" and "Copy full prompt for Agent" actions, moving raw loopback endpoints (including `/api/cell/frame-data`) into a collapsed-by-default Advanced disclosure with responsive non-wrapping URL rows and clipboard fallback.

**Fixes**

- Closed the `redux.recipe.plan`/`apply` AI policy and audit bypass, fixed serial multi-transaction `stale_read` self-locks inside one Code Cell, enforced base event layer bounds (`0..3`), restored bridged `library.scope(id)` handles and chunked binary transfer, and exposed the five core Code Cell sandbox methods through the registry.
- Fixed selection index remapping during concurrent human/AI edits, added collaboration lock preflight checks to reject locked writes before local commit, and preserved AI origin markers and asset mutation sync across collaboration rooms.
- Cleaned and aligned `sdk/llm-guide.md`, `sdk/README.md`, `sdk/examples/code-cell.ts`, `docs-sdk/*`, and `docs/extensions*.md` (unifying capability counts at 37 grantable / 38 total, removing leaked internal notes and deleted APIs) and added an automated documentation-contract drift test.
