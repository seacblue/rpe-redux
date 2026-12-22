# RPE Redux API 完整登记与能力审计

> 生成来源：`src/core/api/layers.ts`、`src/core/extensions/methodRegistry.ts`、Tauri `generate_handler!`、Go HTTP registry 和 MCP `RegisterMCPTool`。本文件由 `scripts/generateApiAuditReport.mjs` 生成，请勿手工维护表格。

## 1. 审计结论

当前 audit 工作区将接口分成四个明确平面：

1. **Global facade**：完整的 `redux` host facade，共 25 个登记根入口。
2. **Plugin facade**：`gateExtensionApi` 可暴露的固定子集，共 23 个根入口；不包含 `extensions` 和宿主脚本管理 `scripts`。
3. **Script facade**：独立脚本子集，共 6 个根入口；只包含谱面读取、选择、事务、beat/schema 和版本，另外脚本只获得 `ui.notice`，不能注册插件界面。
4. **Transport APIs**：Tauri IPC 93 个 command、Go HTTP 49 个 route、MCP 4 个 tool。这些是独立 transport registry，不混入 Extension method registry，但都在本报告登记。

固定层级关系：

`SCRIPT_API ⊆ PLUGIN_API ⊆ GLOBAL_API`

### 登记覆盖检查

| 检查项                         | 结果                                                           |
| ------------------------------ | -------------------------------------------------------------- |
| facade 根入口                  | 通过：Plugin 目录中的根入口都存在于 Global facade              |
| Global facade 越过 Global 目录 | 通过                                                           |
| Extension registry 普通方法    | 106 个 facade 方法 + 53 个 unqualified activation 方法         |
| MCP cell extra                 | 0 个，仅供 cell/MCP，不进入普通 Extension registry             |
| Global facade 完整方法树       | 125 个 callable method；其中 18 个明确是 host-only             |
| Global-only 方法               | 18 个，均在下表明确列出并由 gate 排除在 Plugin registry 外     |
| capability/risk/write 字段     | 每个登记方法均有 capability、risk、since、writesHostState      |
| registry 完整性                | 由 `npm run check:extensions` 和 `assertRegistryComplete` 检查 |

## 2. 三层根目录

以下每个根入口都按五行格式单独列出。

### GLOBAL_API

API 名字：`redux.version`  
API 所属类别：全局主机接口  
API 接口类别：根接口；不需要额外 capability  
API 参数调用：`redux.version`  
API 作用：调用已登记的宿主能力

---

API 名字：`redux.chart`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 chart.read  
API 参数调用：`redux.chart`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`redux.beats`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 chart.read  
API 参数调用：`redux.beats`  
API 作用：进行 beat 与时间位置换算

---

API 名字：`redux.schema`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 chart.read  
API 参数调用：`redux.schema`  
API 作用：读取公开数据契约 schema

---

API 名字：`redux.selection`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 selection.read  
API 参数调用：`redux.selection`  
API 作用：读取或修改当前选择

---

API 名字：`redux.transaction`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 chart.write  
API 参数调用：`redux.transaction`  
API 作用：预览、提交或管理原子谱面事务

---

API 名字：`redux.document`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 document.read  
API 参数调用：`redux.document`  
API 作用：读取或执行文档生命周期操作

---

API 名字：`redux.project`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 project.read  
API 参数调用：`redux.project`  
API 作用：列出、读取或创建项目文档

---

API 名字：`redux.playback`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 playback.read  
API 参数调用：`redux.playback`  
API 作用：读取播放状态或控制播放

---

API 名字：`redux.toolbar`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 ui.toolbar  
API 参数调用：`redux.toolbar`  
API 作用：注册或读取工具栏贡献

---

API 名字：`redux.sidebar`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 ui.sidebar  
API 参数调用：`redux.sidebar`  
API 作用：注册或控制侧栏贡献

---

API 名字：`redux.contextMenu`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 ui.contextMenu  
API 参数调用：`redux.contextMenu`  
API 作用：注册或读取上下文菜单贡献

---

API 名字：`redux.settings`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 settings  
API 参数调用：`redux.settings`  
API 作用：注册设置项或读写扩展设置

---

API 名字：`redux.values`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 values  
API 参数调用：`redux.values`  
API 作用：定义共享值或取得值句柄

---

API 名字：`redux.shortcuts`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 shortcuts  
API 参数调用：`redux.shortcuts`  
API 作用：注册或触发快捷键

---

API 名字：`redux.diagnostics`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 diagnostics  
API 参数调用：`redux.diagnostics`  
API 作用：读取脱敏诊断快照

---

API 名字：`redux.hitTest`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 hitTest.read  
API 参数调用：`redux.hitTest`  
API 作用：执行时间线/预览命中测试

---

API 名字：`redux.preview`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 preview.read  
API 参数调用：`redux.preview`  
API 作用：读取预览快照或订阅预览变化

---

API 名字：`redux.shader`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 preview.shader  
API 参数调用：`redux.shader`  
API 作用：注册、更新或读取运行时着色器 pass 与运行时音符字段

---

API 名字：`redux.theme`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 styles 或 ui.theme  
API 参数调用：`redux.theme`  
API 作用：读取主题 token 或布局锚点

---

API 名字：`redux.layout`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 ui.layout  
API 参数调用：`redux.layout`  
API 作用：调用已登记的宿主能力

---

API 名字：`redux.help`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 ui.guide  
API 参数调用：`redux.help`  
API 作用：注册帮助教程

---

API 名字：`redux.extendFields`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 chart.extend-fields  
API 参数调用：`redux.extendFields`  
API 作用：读取、注册或移除扩展字段

---

API 名字：`redux.extensions`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 services  
API 参数调用：`redux.extensions`  
API 作用：调用已登记的宿主能力

---

API 名字：`redux.scripts`  
API 所属类别：全局主机接口  
API 接口类别：根接口；调用前需要 scripts  
API 参数调用：`redux.scripts`  
API 作用：注册扩展脚本或表达式

### PLUGIN_API

API 名字：`redux.version`  
API 所属类别：插件接口  
API 接口类别：根接口；不需要额外 capability  
API 参数调用：`redux.version`  
API 作用：调用已登记的宿主能力

---

API 名字：`redux.chart`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 chart.read  
API 参数调用：`redux.chart`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`redux.beats`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 chart.read  
API 参数调用：`redux.beats`  
API 作用：进行 beat 与时间位置换算

---

API 名字：`redux.schema`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 chart.read  
API 参数调用：`redux.schema`  
API 作用：读取公开数据契约 schema

---

API 名字：`redux.selection`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 selection.read  
API 参数调用：`redux.selection`  
API 作用：读取或修改当前选择

---

API 名字：`redux.transaction`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 chart.write  
API 参数调用：`redux.transaction`  
API 作用：预览、提交或管理原子谱面事务

---

API 名字：`redux.document`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 document.read  
API 参数调用：`redux.document`  
API 作用：读取或执行文档生命周期操作

---

API 名字：`redux.project`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 project.read  
API 参数调用：`redux.project`  
API 作用：列出、读取或创建项目文档

---

API 名字：`redux.playback`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 playback.read  
API 参数调用：`redux.playback`  
API 作用：读取播放状态或控制播放

---

API 名字：`redux.toolbar`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 ui.toolbar  
API 参数调用：`redux.toolbar`  
API 作用：注册或读取工具栏贡献

---

API 名字：`redux.sidebar`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 ui.sidebar  
API 参数调用：`redux.sidebar`  
API 作用：注册或控制侧栏贡献

---

API 名字：`redux.contextMenu`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 ui.contextMenu  
API 参数调用：`redux.contextMenu`  
API 作用：注册或读取上下文菜单贡献

---

API 名字：`redux.settings`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 settings  
API 参数调用：`redux.settings`  
API 作用：注册设置项或读写扩展设置

---

API 名字：`redux.values`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 values  
API 参数调用：`redux.values`  
API 作用：定义共享值或取得值句柄

---

API 名字：`redux.shortcuts`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 shortcuts  
API 参数调用：`redux.shortcuts`  
API 作用：注册或触发快捷键

---

API 名字：`redux.diagnostics`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 diagnostics  
API 参数调用：`redux.diagnostics`  
API 作用：读取脱敏诊断快照

---

API 名字：`redux.hitTest`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 hitTest.read  
API 参数调用：`redux.hitTest`  
API 作用：执行时间线/预览命中测试

---

API 名字：`redux.preview`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 preview.read  
API 参数调用：`redux.preview`  
API 作用：读取预览快照或订阅预览变化

---

API 名字：`redux.shader`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 preview.shader  
API 参数调用：`redux.shader`  
API 作用：注册、更新或读取运行时着色器 pass 与运行时音符字段

---

API 名字：`redux.theme`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 styles 或 ui.theme  
API 参数调用：`redux.theme`  
API 作用：读取主题 token 或布局锚点

---

API 名字：`redux.layout`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 ui.layout  
API 参数调用：`redux.layout`  
API 作用：调用已登记的宿主能力

---

API 名字：`redux.help`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 ui.guide  
API 参数调用：`redux.help`  
API 作用：注册帮助教程

---

API 名字：`redux.extendFields`  
API 所属类别：插件接口  
API 接口类别：根接口；调用前需要 chart.extend-fields  
API 参数调用：`redux.extendFields`  
API 作用：读取、注册或移除扩展字段

### SCRIPT_API

API 名字：`redux.version`  
API 所属类别：脚本接口  
API 接口类别：根接口；不需要额外 capability  
API 参数调用：`redux.version`  
API 作用：调用已登记的宿主能力

---

API 名字：`redux.chart`  
API 所属类别：脚本接口  
API 接口类别：根接口；调用前需要 chart.read  
API 参数调用：`redux.chart`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`redux.beats`  
API 所属类别：脚本接口  
API 接口类别：根接口；调用前需要 chart.read  
API 参数调用：`redux.beats`  
API 作用：进行 beat 与时间位置换算

---

API 名字：`redux.schema`  
API 所属类别：脚本接口  
API 接口类别：根接口；调用前需要 chart.read  
API 参数调用：`redux.schema`  
API 作用：读取公开数据契约 schema

---

API 名字：`redux.selection`  
API 所属类别：脚本接口  
API 接口类别：根接口；调用前需要 selection.read  
API 参数调用：`redux.selection`  
API 作用：读取或修改当前选择

---

API 名字：`redux.transaction`  
API 所属类别：脚本接口  
API 接口类别：根接口；调用前需要 chart.write  
API 参数调用：`redux.transaction`  
API 作用：预览、提交或管理原子谱面事务

## 3. Capability 能力统计

这里的 capability 是执行前的能力开关，不是动态生成 API 的机制。关闭 capability 后，固定入口仍存在，但调用会在进入实现前以 `capabilityDenied` 拒绝。

| capability            | 登记方法数 | 写入方法数 | sensitive 方法数 |
| --------------------- | ---------: | ---------: | ---------------: |
| `assets.read`         |          4 |          0 |                0 |
| `audio.play`          |          1 |          0 |                0 |
| `chart.extend-fields` |          3 |          2 |                0 |
| `chart.read`          |         18 |          0 |                0 |
| `chart.write`         |          5 |          3 |                0 |
| `diagnostics`         |          1 |          0 |                0 |
| `document.read`       |          2 |          0 |                0 |
| `document.write`      |          5 |          5 |                5 |
| `events`              |          1 |          0 |                0 |
| `hitTest.read`        |          1 |          0 |                0 |
| `hooks`               |          2 |          1 |                0 |
| `playback.control`    |          3 |          0 |                0 |
| `playback.read`       |          2 |          0 |                0 |
| `preview.read`        |          6 |          0 |                0 |
| `preview.shader`      |          9 |          7 |                0 |
| `project.read`        |          2 |          0 |                0 |
| `project.write`       |          2 |          2 |                2 |
| `scripts`             |          2 |          2 |                0 |
| `selection.read`      |          2 |          0 |                0 |
| `selection.write`     |          9 |          9 |                0 |
| `services`            |          8 |          3 |                0 |
| `settings`            |          6 |          5 |                0 |
| `shortcuts`           |          3 |          2 |                0 |
| `storage`             |          6 |          4 |                0 |
| `styles`              |          4 |          1 |                0 |
| `timers`              |          6 |          0 |                0 |
| `ui.contextMenu`      |          6 |          3 |                0 |
| `ui.dialog`           |          8 |          1 |                8 |
| `ui.guide`            |          1 |          1 |                0 |
| `ui.layout`           |          5 |          2 |                0 |
| `ui.notice`           |          2 |          0 |                0 |
| `ui.overlay`          |          3 |          3 |                0 |
| `ui.panel`            |          3 |          2 |                0 |
| `ui.sidebar`          |          8 |          3 |                0 |
| `ui.theme`            |          3 |          2 |                0 |
| `ui.toolbar`          |          5 |          2 |                0 |
| `values`              |          2 |          1 |                0 |

能力判断重点：

- `chart.read`：只能读取谱面及 schema，不修改宿主状态。
- `chart.write`：事务预览、提交、撤销/重做等写入口；事务 payload 的具体写入类型仍应继续拆分 create/update/delete。
- `document.write`、`project.write`：文件和项目生命周期，均标为 sensitive。
- `ui.*`、`extension.services`、`storage`、`settings`：分别控制界面注册、跨插件通信、持久化和设置写入。
- `extension.services`：让插件注册、发现、调用和监听跨插件服务或数据服务；它是受 capability 控制的 RPC/数据协作面，不是直接共享内存。
- `extension.assets`：只读取当前插件 manifest 声明的资源名称、元数据、字节或数据 URL；不能任意读取宿主文件系统。项目文档资产的添加/删除另由 `assets.write` 控制。
- `preview.read`：现在包含 `preview.snapshot`、`preview.frame`、`preview.frameData`、`preview.subscribe` 以及 `hitTest.geometry`，这些全部对插件可用。
- `host.patch` 不在登记方法中，仍只是旧 manifest 的兼容拒绝名。

## 4. Extension registry：全部 159 个登记方法

下面是普通 Extension 能够通过 registry 到达的全部方法。每个方法严格使用五行格式。

API 名字：`chart.state`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.state(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.range`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.range(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.read`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.read(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.metadata`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.metadata(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.lines`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.lines(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.notes`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.notes(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.events`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.events(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.resources`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.resources(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.lineGroups`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.lineGroups(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.line`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.line(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.parentId`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.parentId(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.note`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.note(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`chart.event`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.chart.event(...)`  
API 作用：读取谱面状态、集合或单个对象

---

API 名字：`beats.add`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.beats.add(...)`  
API 作用：进行 beat 与时间位置换算

---

API 名字：`beats.addFraction`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.beats.addFraction(...)`  
API 作用：进行 beat 与时间位置换算

---

API 名字：`beats.subtract`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.beats.subtract(...)`  
API 作用：进行 beat 与时间位置换算

---

API 名字：`schema.get`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.schema.get(...)`  
API 作用：读取公开数据契约 schema

---

API 名字：`transaction.read.history`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.read  
API 参数调用：`redux.transaction.read.history(...)`  
API 作用：预览、提交或管理原子谱面事务

---

API 名字：`transaction.write.preview`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 chart.write  
API 参数调用：`redux.transaction.write.preview(...)`  
API 作用：预览、提交或管理原子谱面事务

---

API 名字：`transaction.write.apply`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 chart.write  
API 参数调用：`redux.transaction.write.apply(...)`  
API 作用：预览、提交或管理原子谱面事务

---

API 名字：`transaction.write.cancel`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；不会写入宿主状态；需要 chart.write  
API 参数调用：`redux.transaction.write.cancel(...)`  
API 作用：预览、提交或管理原子谱面事务

---

API 名字：`transaction.write.undo`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 chart.write  
API 参数调用：`redux.transaction.write.undo(...)`  
API 作用：预览、提交或管理原子谱面事务

---

API 名字：`transaction.write.redo`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 chart.write  
API 参数调用：`redux.transaction.write.redo(...)`  
API 作用：预览、提交或管理原子谱面事务

---

API 名字：`selection.state`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 selection.read  
API 参数调用：`redux.selection.state(...)`  
API 作用：读取或修改当前选择

---

API 名字：`selection.subscribe`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；只读接口；不会写入宿主状态；需要 selection.read  
API 参数调用：`redux.selection.subscribe(...)`  
API 作用：读取或修改当前选择

---

API 名字：`selection.clear`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 selection.write  
API 参数调用：`redux.selection.clear(...)`  
API 作用：读取或修改当前选择

---

API 名字：`selection.copy`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 selection.write  
API 参数调用：`redux.selection.copy(...)`  
API 作用：读取或修改当前选择

---

API 名字：`selection.cut`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 selection.write  
API 参数调用：`redux.selection.cut(...)`  
API 作用：读取或修改当前选择

---

API 名字：`selection.delete`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 selection.write  
API 参数调用：`redux.selection.delete(...)`  
API 作用：读取或修改当前选择

---

API 名字：`selection.paste`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 selection.write  
API 参数调用：`redux.selection.paste(...)`  
API 作用：读取或修改当前选择

---

API 名字：`selection.notes.select`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 selection.write  
API 参数调用：`redux.selection.notes.select(...)`  
API 作用：读取或修改当前选择

---

API 名字：`selection.notes.range`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 selection.write  
API 参数调用：`redux.selection.notes.range(...)`  
API 作用：读取或修改当前选择

---

API 名字：`selection.events.select`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 selection.write  
API 参数调用：`redux.selection.events.select(...)`  
API 作用：读取或修改当前选择

---

API 名字：`selection.events.range`  
API 所属类别：插件方法登记  
API 接口类别：脚本接口；写入接口；会写入宿主状态；需要 selection.write  
API 参数调用：`redux.selection.events.range(...)`  
API 作用：读取或修改当前选择

---

API 名字：`document.state`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 document.read  
API 参数调用：`redux.document.state(...)`  
API 作用：读取或执行文档生命周期操作

---

API 名字：`document.create`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；敏感写入接口；会写入宿主状态；需要 document.write  
API 参数调用：`redux.document.create(...)`  
API 作用：读取或执行文档生命周期操作

---

API 名字：`document.openPath`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；敏感写入接口；会写入宿主状态；需要 document.write  
API 参数调用：`redux.document.openPath(...)`  
API 作用：读取或执行文档生命周期操作

---

API 名字：`document.openBytes`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；敏感写入接口；会写入宿主状态；需要 document.write  
API 参数调用：`redux.document.openBytes(...)`  
API 作用：读取或执行文档生命周期操作

---

API 名字：`document.save`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；敏感写入接口；会写入宿主状态；需要 document.write  
API 参数调用：`redux.document.save(...)`  
API 作用：读取或执行文档生命周期操作

---

API 名字：`document.close`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；敏感写入接口；会写入宿主状态；需要 document.write  
API 参数调用：`redux.document.close(...)`  
API 作用：读取或执行文档生命周期操作

---

API 名字：`project.list`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 project.read  
API 参数调用：`redux.project.list(...)`  
API 作用：列出、读取或创建项目文档

---

API 名字：`project.document`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 project.read  
API 参数调用：`redux.project.document(...)`  
API 作用：列出、读取或创建项目文档

---

API 名字：`project.create`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；敏感写入接口；会写入宿主状态；需要 project.write  
API 参数调用：`redux.project.create(...)`  
API 作用：列出、读取或创建项目文档

---

API 名字：`project.createRaw`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；敏感写入接口；会写入宿主状态；需要 project.write  
API 参数调用：`redux.project.createRaw(...)`  
API 作用：列出、读取或创建项目文档

---

API 名字：`playback.state`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 playback.read  
API 参数调用：`redux.playback.state(...)`  
API 作用：读取播放状态或控制播放

---

API 名字：`playback.subscribe`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 playback.read  
API 参数调用：`redux.playback.subscribe(...)`  
API 作用：读取播放状态或控制播放

---

API 名字：`playback.play`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 playback.control  
API 参数调用：`redux.playback.play(...)`  
API 作用：读取播放状态或控制播放

---

API 名字：`playback.pause`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 playback.control  
API 参数调用：`redux.playback.pause(...)`  
API 作用：读取播放状态或控制播放

---

API 名字：`playback.setRate`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 playback.control  
API 参数调用：`redux.playback.setRate(...)`  
API 作用：读取播放状态或控制播放

---

API 名字：`toolbar.register`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.toolbar  
API 参数调用：`redux.toolbar.register(...)`  
API 作用：注册或读取工具栏贡献

---

API 名字：`toolbar.unregister`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.toolbar  
API 参数调用：`redux.toolbar.unregister(...)`  
API 作用：注册或读取工具栏贡献

---

API 名字：`toolbar.get`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.toolbar  
API 参数调用：`redux.toolbar.get(...)`  
API 作用：注册或读取工具栏贡献

---

API 名字：`toolbar.subscribe`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.toolbar  
API 参数调用：`redux.toolbar.subscribe(...)`  
API 作用：注册或读取工具栏贡献

---

API 名字：`toolbar.entry`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.toolbar  
API 参数调用：`redux.toolbar.entry(...)`  
API 作用：注册或读取工具栏贡献

---

API 名字：`sidebar.register`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.sidebar  
API 参数调用：`redux.sidebar.register(...)`  
API 作用：注册或控制侧栏贡献

---

API 名字：`sidebar.unregister`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.sidebar  
API 参数调用：`redux.sidebar.unregister(...)`  
API 作用：注册或控制侧栏贡献

---

API 名字：`sidebar.open`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 ui.sidebar  
API 参数调用：`redux.sidebar.open(...)`  
API 作用：注册或控制侧栏贡献

---

API 名字：`sidebar.close`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 ui.sidebar  
API 参数调用：`redux.sidebar.close(...)`  
API 作用：注册或控制侧栏贡献

---

API 名字：`sidebar.get`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.sidebar  
API 参数调用：`redux.sidebar.get(...)`  
API 作用：注册或控制侧栏贡献

---

API 名字：`sidebar.subscribe`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.sidebar  
API 参数调用：`redux.sidebar.subscribe(...)`  
API 作用：注册或控制侧栏贡献

---

API 名字：`sidebar.entry`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.sidebar  
API 参数调用：`redux.sidebar.entry(...)`  
API 作用：注册或控制侧栏贡献

---

API 名字：`contextMenu.register`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.contextMenu  
API 参数调用：`redux.contextMenu.register(...)`  
API 作用：注册或读取上下文菜单贡献

---

API 名字：`contextMenu.update`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.contextMenu  
API 参数调用：`redux.contextMenu.update(...)`  
API 作用：注册或读取上下文菜单贡献

---

API 名字：`contextMenu.unregister`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.contextMenu  
API 参数调用：`redux.contextMenu.unregister(...)`  
API 作用：注册或读取上下文菜单贡献

---

API 名字：`contextMenu.get`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.contextMenu  
API 参数调用：`redux.contextMenu.get(...)`  
API 作用：注册或读取上下文菜单贡献

---

API 名字：`contextMenu.subscribe`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.contextMenu  
API 参数调用：`redux.contextMenu.subscribe(...)`  
API 作用：注册或读取上下文菜单贡献

---

API 名字：`contextMenu.entry`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.contextMenu  
API 参数调用：`redux.contextMenu.entry(...)`  
API 作用：注册或读取上下文菜单贡献

---

API 名字：`settings.registerNavigation`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 settings  
API 参数调用：`redux.settings.registerNavigation(...)`  
API 作用：注册设置项或读写扩展设置

---

API 名字：`settings.registerSetting`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 settings  
API 参数调用：`redux.settings.registerSetting(...)`  
API 作用：注册设置项或读写扩展设置

---

API 名字：`values.define`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 values  
API 参数调用：`redux.values.define(...)`  
API 作用：定义共享值或取得值句柄

---

API 名字：`values.getHandle`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 values  
API 参数调用：`redux.values.getHandle(...)`  
API 作用：定义共享值或取得值句柄

---

API 名字：`shortcuts.registerCategory`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 shortcuts  
API 参数调用：`redux.shortcuts.registerCategory(...)`  
API 作用：注册或触发快捷键

---

API 名字：`shortcuts.registerShortcut`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 shortcuts  
API 参数调用：`redux.shortcuts.registerShortcut(...)`  
API 作用：注册或触发快捷键

---

API 名字：`shortcuts.trigger`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 shortcuts  
API 参数调用：`redux.shortcuts.trigger(...)`  
API 作用：注册或触发快捷键

---

API 名字：`diagnostics.snapshot`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 diagnostics  
API 参数调用：`redux.diagnostics.snapshot(...)`  
API 作用：读取脱敏诊断快照

---

API 名字：`hitTest.pick`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 preview.read  
API 参数调用：`redux.hitTest.pick(...)`  
API 作用：执行时间线/预览命中测试

---

API 名字：`hitTest.queryAt`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 hitTest.read  
API 参数调用：`redux.hitTest.queryAt(...)`  
API 作用：执行时间线/预览命中测试

---

API 名字：`hitTest.geometry`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 preview.read  
API 参数调用：`redux.hitTest.geometry(...)`  
API 作用：执行时间线/预览命中测试

---

API 名字：`preview.snapshot`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 preview.read  
API 参数调用：`redux.preview.snapshot(...)`  
API 作用：读取预览快照或订阅预览变化

---

API 名字：`preview.frame`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 preview.read  
API 参数调用：`redux.preview.frame(...)`  
API 作用：读取预览快照或订阅预览变化

---

API 名字：`preview.frameData`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 preview.read  
API 参数调用：`redux.preview.frameData(...)`  
API 作用：读取预览快照或订阅预览变化

---

API 名字：`preview.subscribe`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 preview.read  
API 参数调用：`redux.preview.subscribe(...)`  
API 作用：读取预览快照或订阅预览变化

---

API 名字：`shader.list`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 preview.shader  
API 参数调用：`redux.shader.list(...)`  
API 作用：注册、更新或读取运行时着色器 pass 与运行时音符字段

---

API 名字：`shader.register`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 preview.shader  
API 参数调用：`redux.shader.register(...)`  
API 作用：注册、更新或读取运行时着色器 pass 与运行时音符字段

---

API 名字：`shader.update`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 preview.shader  
API 参数调用：`redux.shader.update(...)`  
API 作用：注册、更新或读取运行时着色器 pass 与运行时音符字段

---

API 名字：`shader.unregister`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 preview.shader  
API 参数调用：`redux.shader.unregister(...)`  
API 作用：注册、更新或读取运行时着色器 pass 与运行时音符字段

---

API 名字：`shader.enable`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 preview.shader  
API 参数调用：`redux.shader.enable(...)`  
API 作用：注册、更新或读取运行时着色器 pass 与运行时音符字段

---

API 名字：`shader.disable`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 preview.shader  
API 参数调用：`redux.shader.disable(...)`  
API 作用：注册、更新或读取运行时着色器 pass 与运行时音符字段

---

API 名字：`shader.setNoteField`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 preview.shader  
API 参数调用：`redux.shader.setNoteField(...)`  
API 作用：注册、更新或读取运行时着色器 pass 与运行时音符字段

---

API 名字：`shader.clearNoteField`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 preview.shader  
API 参数调用：`redux.shader.clearNoteField(...)`  
API 作用：注册、更新或读取运行时着色器 pass 与运行时音符字段

---

API 名字：`shader.getNoteField`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 preview.shader  
API 参数调用：`redux.shader.getNoteField(...)`  
API 作用：注册、更新或读取运行时着色器 pass 与运行时音符字段

---

API 名字：`theme.tokens`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 styles  
API 参数调用：`redux.theme.tokens(...)`  
API 作用：读取主题 token 或布局锚点

---

API 名字：`theme.subscribe`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 styles  
API 参数调用：`redux.theme.subscribe(...)`  
API 作用：读取主题 token 或布局锚点

---

API 名字：`theme.layout.anchors`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 styles  
API 参数调用：`redux.theme.layout.anchors(...)`  
API 作用：读取主题 token 或布局锚点

---

API 名字：`theme.register`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.theme  
API 参数调用：`redux.theme.register(...)`  
API 作用：读取主题 token 或布局锚点

---

API 名字：`theme.apply`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.theme  
API 参数调用：`redux.theme.apply(...)`  
API 作用：读取主题 token 或布局锚点

---

API 名字：`theme.list`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.theme  
API 参数调用：`redux.theme.list(...)`  
API 作用：读取主题 token 或布局锚点

---

API 名字：`layout.anchors`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.layout  
API 参数调用：`redux.layout.anchors(...)`  
API 作用：调用已登记的宿主能力

---

API 名字：`layout.presets`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.layout  
API 参数调用：`redux.layout.presets(...)`  
API 作用：调用已登记的宿主能力

---

API 名字：`layout.register`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.layout  
API 参数调用：`redux.layout.register(...)`  
API 作用：调用已登记的宿主能力

---

API 名字：`layout.apply`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.layout  
API 参数调用：`redux.layout.apply(...)`  
API 作用：调用已登记的宿主能力

---

API 名字：`layout.active`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.layout  
API 参数调用：`redux.layout.active(...)`  
API 作用：调用已登记的宿主能力

---

API 名字：`help.registerTutorial`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.guide  
API 参数调用：`redux.help.registerTutorial(...)`  
API 作用：注册帮助教程

---

API 名字：`extendFields.list`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 chart.extend-fields  
API 参数调用：`redux.extendFields.list(...)`  
API 作用：读取、注册或移除扩展字段

---

API 名字：`extendFields.register`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 chart.extend-fields  
API 参数调用：`redux.extendFields.register(...)`  
API 作用：读取、注册或移除扩展字段

---

API 名字：`extendFields.unregister`  
API 所属类别：插件方法登记  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 chart.extend-fields  
API 参数调用：`redux.extendFields.unregister(...)`  
API 作用：读取、注册或移除扩展字段

---

API 名字：`capabilities`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 document.read  
API 参数调用：`api.capabilities(...)`  
API 作用：调用已登记的宿主能力

---

API 名字：`extension.assets.read`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 assets.read  
API 参数调用：`api.extension.assets.read(...)`  
API 作用：读取当前插件声明的资源名称、元数据、字节内容或数据 URL

---

API 名字：`extension.assets.names`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 assets.read  
API 参数调用：`api.extension.assets.names(...)`  
API 作用：读取当前插件声明的资源名称、元数据、字节内容或数据 URL

---

API 名字：`extension.assets.url`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 assets.read  
API 参数调用：`api.extension.assets.url(...)`  
API 作用：读取当前插件声明的资源名称、元数据、字节内容或数据 URL

---

API 名字：`extension.assets.info`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 assets.read  
API 参数调用：`api.extension.assets.info(...)`  
API 作用：读取当前插件声明的资源名称、元数据、字节内容或数据 URL

---

API 名字：`extension.services.provide`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 services  
API 参数调用：`api.extension.services.provide(...)`  
API 作用：在插件之间提供、发现、调用和监听共享服务或数据服务

---

API 名字：`extension.services.resolve`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 services  
API 参数调用：`api.extension.services.resolve(...)`  
API 作用：在插件之间提供、发现、调用和监听共享服务或数据服务

---

API 名字：`extension.services.call`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 services  
API 参数调用：`api.extension.services.call(...)`  
API 作用：在插件之间提供、发现、调用和监听共享服务或数据服务

---

API 名字：`extension.services.onChange`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 services  
API 参数调用：`api.extension.services.onChange(...)`  
API 作用：在插件之间提供、发现、调用和监听共享服务或数据服务

---

API 名字：`extension.services.provideData`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 services  
API 参数调用：`api.extension.services.provideData(...)`  
API 作用：在插件之间提供、发现、调用和监听共享服务或数据服务

---

API 名字：`extension.services.readData`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 services  
API 参数调用：`api.extension.services.readData(...)`  
API 作用：在插件之间提供、发现、调用和监听共享服务或数据服务

---

API 名字：`extension.services.updateData`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 services  
API 参数调用：`api.extension.services.updateData(...)`  
API 作用：在插件之间提供、发现、调用和监听共享服务或数据服务

---

API 名字：`extension.services.onDataChange`  
API 所属类别：插件 extension 命名空间方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 services  
API 参数调用：`api.extension.services.onDataChange(...)`  
API 作用：在插件之间提供、发现、调用和监听共享服务或数据服务

---

API 名字：`events.on`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 events  
API 参数调用：`api.events.on(...)`  
API 作用：订阅宿主事件

---

API 名字：`hooks.register`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 hooks  
API 参数调用：`api.hooks.register(...)`  
API 作用：注册或调用公共 hook

---

API 名字：`hooks.invoke`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 hooks  
API 参数调用：`api.hooks.invoke(...)`  
API 作用：注册或调用公共 hook

---

API 名字：`scripts.register`  
API 所属类别：插件 flat activation 方法  
API 接口类别：全局主机接口；写入接口；会写入宿主状态；需要 scripts  
API 参数调用：`api.scripts.register(...)`  
API 作用：注册扩展脚本或表达式

---

API 名字：`expressions.register`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 scripts  
API 参数调用：`api.expressions.register(...)`  
API 作用：调用已登记的宿主能力

---

API 名字：`settings.get`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 settings  
API 参数调用：`api.settings.get(...)`  
API 作用：注册设置项或读写扩展设置

---

API 名字：`settings.set`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 settings  
API 参数调用：`api.settings.set(...)`  
API 作用：注册设置项或读写扩展设置

---

API 名字：`settings.delete`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 settings  
API 参数调用：`api.settings.delete(...)`  
API 作用：注册设置项或读写扩展设置

---

API 名字：`settings.clear`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 settings  
API 参数调用：`api.settings.clear(...)`  
API 作用：注册设置项或读写扩展设置

---

API 名字：`storage.get`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 storage  
API 参数调用：`api.storage.get(...)`  
API 作用：读写扩展持久化数据

---

API 名字：`storage.set`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 storage  
API 参数调用：`api.storage.set(...)`  
API 作用：读写扩展持久化数据

---

API 名字：`storage.delete`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 storage  
API 参数调用：`api.storage.delete(...)`  
API 作用：读写扩展持久化数据

---

API 名字：`storage.clear`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 storage  
API 参数调用：`api.storage.clear(...)`  
API 作用：读写扩展持久化数据

---

API 名字：`storage.getJSON`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 storage  
API 参数调用：`api.storage.getJSON(...)`  
API 作用：读写扩展持久化数据

---

API 名字：`storage.setJSON`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 storage  
API 参数调用：`api.storage.setJSON(...)`  
API 作用：读写扩展持久化数据

---

API 名字：`timers.setTimeout`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 timers  
API 参数调用：`api.timers.setTimeout(...)`  
API 作用：创建或取消受限计时器

---

API 名字：`timers.setInterval`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 timers  
API 参数调用：`api.timers.setInterval(...)`  
API 作用：创建或取消受限计时器

---

API 名字：`timers.requestAnimationFrame`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 timers  
API 参数调用：`api.timers.requestAnimationFrame(...)`  
API 作用：创建或取消受限计时器

---

API 名字：`timers.clearTimeout`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 timers  
API 参数调用：`api.timers.clearTimeout(...)`  
API 作用：创建或取消受限计时器

---

API 名字：`timers.clearInterval`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 timers  
API 参数调用：`api.timers.clearInterval(...)`  
API 作用：创建或取消受限计时器

---

API 名字：`timers.cancelAnimationFrame`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 timers  
API 参数调用：`api.timers.cancelAnimationFrame(...)`  
API 作用：创建或取消受限计时器

---

API 名字：`styles.add`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 styles  
API 参数调用：`api.styles.add(...)`  
API 作用：添加扩展样式

---

API 名字：`ui.notice`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 ui.notice  
API 参数调用：`api.ui.notice(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.playSound`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 audio.play  
API 参数调用：`api.ui.playSound(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.progress`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；不会写入宿主状态；需要 ui.notice  
API 参数调用：`api.ui.progress(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.confirm`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；敏感写入接口；不会写入宿主状态；需要 ui.dialog  
API 参数调用：`api.ui.confirm(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.input`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；敏感写入接口；不会写入宿主状态；需要 ui.dialog  
API 参数调用：`api.ui.input(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.select`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；敏感写入接口；不会写入宿主状态；需要 ui.dialog  
API 参数调用：`api.ui.select(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.guide`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；敏感写入接口；不会写入宿主状态；需要 ui.dialog  
API 参数调用：`api.ui.guide(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.pickImage`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；敏感写入接口；不会写入宿主状态；需要 ui.dialog  
API 参数调用：`api.ui.pickImage(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.pickFile`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；敏感写入接口；不会写入宿主状态；需要 ui.dialog  
API 参数调用：`api.ui.pickFile(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.saveFile`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；敏感写入接口；会写入宿主状态；需要 ui.dialog  
API 参数调用：`api.ui.saveFile(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.designCatalog`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；只读接口；不会写入宿主状态；需要 ui.panel  
API 参数调用：`api.ui.designCatalog(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.registerDesignPanel`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.panel  
API 参数调用：`api.ui.registerDesignPanel(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.registerPanel`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.panel  
API 参数调用：`api.ui.registerPanel(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.registerSidebar`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.sidebar  
API 参数调用：`api.ui.registerSidebar(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.registerOverlay`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.overlay  
API 参数调用：`api.ui.registerOverlay(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.registerSurface`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.overlay  
API 参数调用：`api.ui.registerSurface(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.openAnchoredSurface`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；写入接口；会写入宿主状态；需要 ui.overlay  
API 参数调用：`api.ui.openAnchoredSurface(...)`  
API 作用：显示通知、对话框或注册扩展界面

---

API 名字：`ui.openModalSurface`  
API 所属类别：插件 flat activation 方法  
API 接口类别：插件接口；敏感写入接口；不会写入宿主状态；需要 ui.dialog  
API 参数调用：`api.ui.openModalSurface(...)`  
API 作用：显示通知、对话框或注册扩展界面

### Global facade 中明确不进入 Plugin registry 的 host-only 方法

这些方法确实存在于完整 Global facade，但 audit 刻意不把它们登记为插件入口；它们只能由宿主内部、开发自动化或受控 MCP 路径使用。

API 名字：`settings.open`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.settings.open(...)`  
API 作用：Global facade 中保留、但 gate 明确不暴露给插件的 host-only 方法

---

API 名字：`chart.inspect`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.chart.inspect(...)`  
API 作用：Global facade 中保留、但 gate 明确不暴露给插件的 host-only 方法

---

API 名字：`diagnostics.trace.enabled`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.diagnostics.trace.enabled(...)`  
API 作用：宿主诊断内部控制，插件只能访问脱敏诊断入口

---

API 名字：`diagnostics.trace.setEnabled`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.diagnostics.trace.setEnabled(...)`  
API 作用：宿主诊断内部控制，插件只能访问脱敏诊断入口

---

API 名字：`diagnostics.trace.clear`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.diagnostics.trace.clear(...)`  
API 作用：宿主诊断内部控制，插件只能访问脱敏诊断入口

---

API 名字：`extensions.list`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.extensions.list(...)`  
API 作用：扩展管理、状态或宿主订阅

---

API 名字：`extensions.subscribe`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.extensions.subscribe(...)`  
API 作用：扩展管理、状态或宿主订阅

---

API 名字：`preview.render`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.preview.render(...)`  
API 作用：MCP/开发预览或几何检查，插件 facade 不暴露该方法

---

API 名字：`preview.job`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.preview.job(...)`  
API 作用：MCP/开发预览或几何检查，插件 facade 不暴露该方法

---

API 名字：`preview.cancel`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.preview.cancel(...)`  
API 作用：MCP/开发预览或几何检查，插件 facade 不暴露该方法

---

API 名字：`preview.artifact`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.preview.artifact(...)`  
API 作用：MCP/开发预览或几何检查，插件 facade 不暴露该方法

---

API 名字：`help.openChangelog`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.help.openChangelog(...)`  
API 作用：Global facade 中保留、但 gate 明确不暴露给插件的 host-only 方法

---

API 名字：`help.openGuide`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.help.openGuide(...)`  
API 作用：Global facade 中保留、但 gate 明确不暴露给插件的 host-only 方法

---

API 名字：`scripts.unregister`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.scripts.unregister(...)`  
API 作用：宿主脚本列表、预览、运行或注册

---

API 名字：`scripts.list`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.scripts.list(...)`  
API 作用：宿主脚本列表、预览、运行或注册

---

API 名字：`scripts.run`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.scripts.run(...)`  
API 作用：宿主脚本列表、预览、运行或注册

---

API 名字：`scripts.preview`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.scripts.preview(...)`  
API 作用：宿主脚本列表、预览、运行或注册

---

API 名字：`scripts.subscribe`  
API 所属类别：Global-only 宿主接口  
API 接口类别：全局接口；插件 gate 不暴露；宿主内部专用  
API 参数调用：`redux.scripts.subscribe(...)`  
API 作用：宿主脚本列表、预览、运行或注册

## 5. MCP / cell 专用登记方法

当前没有仅限 MCP/cell 的方法；原先的 `capabilities`、`preview.frame`、`preview.frameData` 和 `hitTest.geometry` 已经移动到普通插件 registry，并按各自 capability 对插件开放。

## 6. Tauri IPC 登记接口（93 个）

这些 command 由 [src-tauri/src/main.rs](../src-tauri/src/main.rs) 的 `tauri::generate_handler!` 统一登记。它们是 native host transport，不应该直接出现在 Plugin/SCRIPT facade 中；Web 层通过 host adapter 调用。

API 名字：`services::server::start_backend`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("services::server::start_backend", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`services::server::backend_instance_id`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("services::server::backend_instance_id", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`services::server::read_runtime_ports`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("services::server::read_runtime_ports", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`services::server::write_runtime_port`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("services::server::write_runtime_port", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`services::tunnel::start_collab_tunnel`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("services::tunnel::start_collab_tunnel", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`services::tunnel::stop_collab_tunnel`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("services::tunnel::stop_collab_tunnel", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`app::bundled_tools::bundled_tool_status`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("app::bundled_tools::bundled_tool_status", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`services::lan::start_lan_bridge`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("services::lan::start_lan_bridge", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`services::lan::stop_lan_bridge`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("services::lan::stop_lan_bridge", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`services::session::claim_collab_session`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("services::session::claim_collab_session", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`services::session::release_collab_session`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("services::session::release_collab_session", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`app::deep_link::take_deep_link`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("app::deep_link::take_deep_link", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`diagnostics::bundle::export_diagnostic_bundle`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("diagnostics::bundle::export_diagnostic_bundle", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`diagnostics::developer::developer_mode`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("diagnostics::developer::developer_mode", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`diagnostics::developer::developer_toggle_devtools`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("diagnostics::developer::developer_toggle_devtools", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`diagnostics::developer::host_platform`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("diagnostics::developer::host_platform", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`network::network_connection_status`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("network::network_connection_status", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`diagnostics::performance_hud::open_performance_hud_window`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("diagnostics::performance_hud::open_performance_hud_window", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`diagnostics::performance_hud::close_performance_hud_window`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("diagnostics::performance_hud::close_performance_hud_window", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`diagnostics::performance_hud::performance_hud_window_state`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("diagnostics::performance_hud::performance_hud_window_state", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`io::recording::recording_begin`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("io::recording::recording_begin", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`io::recording::recording_audio`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("io::recording::recording_audio", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`io::recording::recording_start`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("io::recording::recording_start", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`io::recording::recording_frame`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("io::recording::recording_frame", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`io::recording::recording_finish`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("io::recording::recording_finish", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`io::recording::recording_cancel`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("io::recording::recording_cancel", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`io::external::scan_external_chart`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("io::external::scan_external_chart", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`open_document`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("open_document", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`open_asset_external`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("open_asset_external", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`open_asset_external_bytes`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("open_asset_external_bytes", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`read_asset`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("read_asset", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`read_dropped_asset_files`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("read_dropped_asset_files", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`read_picked_file`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("read_picked_file", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`write_export_bytes`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("write_export_bytes", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`write_export_text`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("write_export_text", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`document_disk_snapshot`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("document_disk_snapshot", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`begin_save_document`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("begin_save_document", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`write_save_chart`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("write_save_chart", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`write_save_asset`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("write_save_asset", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`finish_save_document`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("finish_save_document", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`cancel_save_document`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("cancel_save_document", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`begin_recovery`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("begin_recovery", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`write_recovery_chart`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("write_recovery_chart", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`write_recovery_asset`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("write_recovery_asset", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`finish_recovery`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("finish_recovery", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`cancel_recovery`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("cancel_recovery", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`close_document`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("close_document", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`write_recovery`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("write_recovery", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`list_recovery`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("list_recovery", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`read_recovery`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("read_recovery", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`delete_recovery`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("delete_recovery", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`storage::backup::export_app_backup`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("storage::backup::export_app_backup", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`storage::backup::import_app_backup`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("storage::backup::import_app_backup", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`inspect_project`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("inspect_project", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`import_project_document`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("import_project_document", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`startup_files`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("startup_files", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::extensions::list_extensions`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::extensions::list_extensions", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::extensions::read_extension_entry`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::extensions::read_extension_entry", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::extensions::read_extension_asset`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::extensions::read_extension_asset", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::extensions::read_extension_package`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::extensions::read_extension_package", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::extensions::install_extension`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::extensions::install_extension", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::extensions::remove_extension`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::extensions::remove_extension", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::extensions::extension_watchdog_heartbeat`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::extensions::extension_watchdog_heartbeat", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::extensions::extension_safe_mode`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::extensions::extension_safe_mode", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::themes::list_theme_packages`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::themes::list_theme_packages", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::themes::install_theme_package`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::themes::install_theme_package", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::themes::remove_theme_package`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::themes::remove_theme_package", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::skins::list_note_skins`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::skins::list_note_skins", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::skins::read_note_skin`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::skins::read_note_skin", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::skins::install_note_skin`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::skins::install_note_skin", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::skins::remove_note_skin`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::skins::remove_note_skin", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`assets::skins::builtin_note_skin_id`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("assets::skins::builtin_note_skin_id", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`storage::open_app_data_folder`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("storage::open_app_data_folder", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`storage::app_data_dir`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("storage::app_data_dir", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`storage::write_diagnostic_log`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("storage::write_diagnostic_log", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`storage::open_diagnostic_logs`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("storage::open_diagnostic_logs", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`storage::save_custom_background`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("storage::save_custom_background", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`storage::delete_custom_background`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("storage::delete_custom_background", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`storage::cleanup_custom_backgrounds`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("storage::cleanup_custom_backgrounds", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`storage::read_custom_background`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("storage::read_custom_background", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::local_update::verify_local_update`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::local_update::verify_local_update", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::local_update_worker::local_update_failure`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::local_update_worker::local_update_failure", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::updater::update_prepare`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::updater::update_prepare", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::updater::update_download`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::updater::update_download", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::updater::update_restore_cached`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::updater::update_restore_cached", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::updater::update_cached_remove`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::updater::update_cached_remove", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::updater::update_load_local`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::updater::update_load_local", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::updater::update_discard`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::updater::update_discard", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::updater::update_download_pause`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::updater::update_download_pause", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::updater::update_download_stop`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::updater::update_download_stop", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::updater::update_install`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::updater::update_install", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::updater::update_result`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::updater::update_result", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

---

API 名字：`update::updater::install_kind`  
API 所属类别：Tauri 原生 IPC 接口  
API 接口类别：原生传输接口；由 host token 保护；具体副作用由所属模块决定  
API 参数调用：`invoke("update::updater::install_kind", 参数对象)`  
API 作用：通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作

## 7. Go HTTP 登记接口（49 个）

这些 route 由 [src/backend/internal/httpapi/api.go](../src/backend/internal/httpapi/api.go) 和 `backup_api.go` 注册。它们属于本地 backend transport，不能绕过前端/宿主的 capability policy 直接当成插件 API。

API 名字：`GET /api/health`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/health", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/intake/classify`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/intake/classify", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/mcp/endpoint`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/mcp/endpoint", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/shutdown`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/shutdown", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/instances`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/instances", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/instances/register`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/instances/register", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/instances/heartbeat`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/instances/heartbeat", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/instances/leave`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/instances/leave", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/instances/clear`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/instances/clear", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/occupancy/acquire`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/occupancy/acquire", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/occupancy/release`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/occupancy/release", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/occupancy/clear-backend`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/occupancy/clear-backend", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/occupancy/reconcile`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/occupancy/reconcile", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/projects`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/projects`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/projects/{id}`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/projects/{id}/summary`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/summary", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`PATCH /api/projects/{id}`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}", { method: "PATCH", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`DELETE /api/projects/{id}`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}", { method: "DELETE", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/projects/{id}/commit`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/commit", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/projects/{id}/commit/begin`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/commit/begin", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`PUT /api/projects/{id}/commit/{sessionId}/chart`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/commit/{sessionId}/chart", { method: "PUT", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/projects/{id}/commit/{sessionId}/finish`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/commit/{sessionId}/finish", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/projects/{id}/chart/stream`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/chart/stream", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/projects/{id}/chart/lines`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/chart/lines", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/projects/{id}/duplicate`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/duplicate", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/assets/{hash}`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/assets/{hash}", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/projects/{id}/assets`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/assets", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/projects/{id}/assets`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/assets", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/projects/{id}/assets/{name...}`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/assets/{name...}", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/projects/{id}/revisions`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/revisions", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/projects/{id}/revisions`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/revisions", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/revisions/{id}`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/revisions/{id}", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`DELETE /api/revisions/{id}`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/revisions/{id}", { method: "DELETE", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/projects/{id}/snapshots`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/snapshots", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/projects/{id}/snapshots`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/projects/{id}/snapshots", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/snapshots/{id}`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/snapshots/{id}", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`DELETE /api/snapshots/{id}`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/snapshots/{id}", { method: "DELETE", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/snapshots/{id}/restore`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/snapshots/{id}/restore", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/preferences`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/preferences", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /api/preferences/endpoint`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/preferences/endpoint", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`PUT /api/preferences`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/preferences", { method: "PUT", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /api/maintenance/checkpoint`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/api/maintenance/checkpoint", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /status`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/status", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /snapshots`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/snapshots", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`GET /commits`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：读取接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/commits", { method: "GET", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /restore`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/restore", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /verify`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/verify", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

---

API 名字：`POST /compact`  
API 所属类别：Go 后端 HTTP 接口  
API 接口类别：写入或变更接口；由 backend 路由表登记；不属于 Plugin facade  
API 参数调用：`fetch("/compact", { method: "POST", body: 参数 })`  
API 作用：访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力

## 8. MCP tools 登记接口（4 个）

MCP tool 由 [src/backend/internal/mcp/mcp.go](../src/backend/internal/mcp/mcp.go) 的 `RegisterMCPTool` 登记。工具是聚合入口，内部再转发到具体方法；它们不等同于 Extension method。

API 名字：`redux_guide`  
API 所属类别：MCP 工具接口  
API 接口类别：只读或查询接口  
API 参数调用：`tools/call({ name: "redux_guide", arguments: 参数对象 })`  
API 作用：通过 MCP 协议提供指南、读取、编辑或声明式脚本能力

---

API 名字：`redux_read`  
API 所属类别：MCP 工具接口  
API 接口类别：只读或查询接口  
API 参数调用：`tools/call({ name: "redux_read", arguments: 参数对象 })`  
API 作用：通过 MCP 协议提供指南、读取、编辑或声明式脚本能力

---

API 名字：`redux_edit`  
API 所属类别：MCP 工具接口  
API 接口类别：可能产生变更；需要 MCP 写权限  
API 参数调用：`tools/call({ name: "redux_edit", arguments: 参数对象 })`  
API 作用：通过 MCP 协议提供指南、读取、编辑或声明式脚本能力

---

API 名字：`redux_script`  
API 所属类别：MCP 工具接口  
API 接口类别：可能产生变更；需要 MCP 写权限  
API 参数调用：`tools/call({ name: "redux_script", arguments: 参数对象 })`  
API 作用：通过 MCP 协议提供指南、读取、编辑或声明式脚本能力

## 9. “登记之外”的检查结果

### 已经被现有检查覆盖的部分

- facade handle 与 method registry 的差异：`scripts/checkExtensionMethods.mjs` 检查。
- method 重复登记：`methodKey(handle, method)` 去重检查。
- capability 不在词汇表：`isExtensionCapability` 检查。
- facade 方法未登记：`assertRegistryComplete` 递归遍历 facade 检查。
- 三层根入口子集关系：`src/core/api/layers.ts` 启动断言和聚焦测试检查。

### 当前明确不混入 Extension registry 的接口

- Tauri command、Go HTTP route、MCP tool：它们有自己的登记表和 transport 生命周期；把它们塞入 Extension method registry 会把 native/backend transport 与插件能力混成一层。
- 内部 editor/runtime 函数、React contribution registry、Go store 方法：它们是实现模块的内部 interface，不是公开 API，不应直接登记为插件入口。

### 仍建议后续补强的地方

1. 给 Tauri command 和 Go HTTP route 增加与本报告类似的机器可读 capability/risk/write 元数据；目前它们主要由 handler 自身和测试保护。
2. 把事务的 `chart.write` 继续拆成 `chart.create`、`chart.update`、`chart.delete`，尤其是 DELETE 操作必须独立可关闭。
3. 让 CI 同时执行 root facade、Extension registry、Tauri command 和 Go route 的差异检查，防止 transport 新增入口后只存在于实现文件而没有登记说明。

## 10. 推荐调用路径

插件：

`activate(api) → api.chart / api.project / api.toolbar / api.ui / api.storage`

脚本：

`run(api) → api.chart / api.selection / api.transaction / api.ui.notice`

宿主内部：

`redux → GLOBAL_API`

不要让插件或脚本直接 import Tauri command、Go HTTP handler、React registry 或 editor runtime；这些模块应当始终通过已登记的 facade/transport adapter 进入。
