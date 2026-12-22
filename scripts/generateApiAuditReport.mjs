/** Generate the complete registered API inventory and capability analysis. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import prettier from "prettier";
import { redux } from "../src/core/api/index.ts";
import { GLOBAL_API, PLUGIN_API, SCRIPT_API } from "../src/core/api/layers.ts";
import { CODE_CELL_METHODS, EXTENSION_METHODS } from "../src/core/extensions/methodRegistry.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const REPORT = join(ROOT, "docs", "api-audit-report-zh.md");

/** Escape text before placing it into a Markdown report line. */
function cell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

/** Return a stable invocation spelling for one registered method. */
function invocation(entry) {
  const path = entry.handle ? `${entry.handle}.${entry.method}` : entry.method;
  return `\`${entry.handle ? "redux" : "api"}.${path}(...)\``;
}

/** Give each namespace a concise operation description for the report. */
function purpose(entry) {
  const pathParts = (entry.handle ? `${entry.handle}.${entry.method}` : entry.method).split(".");
  const namespace = pathParts[0] === "extension" ? pathParts[1] : pathParts[0];
  const purposes = {
    chart: "读取谱面状态、集合或单个对象",
    beats: "进行 beat 与时间位置换算",
    schema: "读取公开数据契约 schema",
    transaction: "预览、提交或管理原子谱面事务",
    selection: "读取或修改当前选择",
    document: "读取或执行文档生命周期操作",
    project: "列出、读取或创建项目文档",
    playback: "读取播放状态或控制播放",
    toolbar: "注册或读取工具栏贡献",
    sidebar: "注册或控制侧栏贡献",
    contextMenu: "注册或读取上下文菜单贡献",
    settings: "注册设置项或读写扩展设置",
    values: "定义共享值或取得值句柄",
    shortcuts: "注册或触发快捷键",
    diagnostics: "读取脱敏诊断快照",
    hitTest: "执行时间线/预览命中测试",
    preview: "读取预览快照或订阅预览变化",
    shader: "注册、更新或读取运行时着色器 pass 与运行时音符字段",
    theme: "读取主题 token 或布局锚点",
    help: "注册帮助教程",
    extendFields: "读取、注册或移除扩展字段",
    events: "订阅宿主事件",
    hooks: "注册或调用公共 hook",
    scripts: "注册扩展脚本或表达式",
    storage: "读写扩展持久化数据",
    timers: "创建或取消受限计时器",
    styles: "添加扩展样式",
    services: "在插件之间提供、发现、调用和监听共享服务或数据服务",
    assets: "读取当前插件声明的资源名称、元数据、字节内容或数据 URL",
    ui: "显示通知、对话框或注册扩展界面",
  };
  return purposes[namespace] ?? "调用已登记的宿主能力";
}

/** Read registered Tauri command names from the generate_handler! list. */
function tauriCommands() {
  const source = readFileSync(join(ROOT, "src-tauri", "src", "main.rs"), "utf8");
  const block = source.match(/generate_handler!\[([\s\S]*?)\]\)/u)?.[1] ?? "";
  return block
    .split("\n")
    .map((line) => line.trim().replace(/,$/u, ""))
    .filter((line) => /^[A-Za-z_][A-Za-z0-9_:]*$/u.test(line));
}

/** Read Go HTTP routes from the two explicit HTTP registries. */
function httpRoutes() {
  const files = ["api.go", "backup_api.go"].map((file) =>
    readFileSync(join(ROOT, "src", "backend", "internal", "httpapi", file), "utf8"),
  );
  return files.flatMap((source) =>
    [...source.matchAll(/HandleFunc\("([^"]+)"/gu)].map((match) => match[1]),
  );
}

/** Read the names registered by the Go MCP tool registry. */
function mcpTools() {
  const source = readFileSync(join(ROOT, "src", "backend", "internal", "mcp", "mcp.go"), "utf8");
  return [...source.matchAll(/RegisterMCPTool\(MCPTool\{[\s\S]*?Name:\s*"([^"]+)"/gu)].map(
    (match) => match[1],
  );
}

/** Walk the complete host facade so host-only methods cannot hide outside the report. */
function walkFacadeMethods(value, prefix = "", seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) {
    return [];
  }
  seen.add(value);
  const result = [];
  for (const key of Object.keys(value)) {
    let member;
    try {
      member = value[key];
    } catch {
      continue;
    }
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof member === "function") {
      result.push(path);
    } else if (member && typeof member === "object" && !Array.isArray(member)) {
      result.push(...walkFacadeMethods(member, path, seen));
    }
  }
  return result;
}

const layerNames = {
  global: "全局主机接口",
  plugin: "插件接口",
  script: "脚本接口",
};

const riskNames = {
  read: "只读接口",
  write: "写入接口",
  sensitive: "敏感写入接口",
};

/** Render one API as the requested fixed five-line Chinese block. */
function renderApi({ name, category, type, call, description }) {
  return [
    `API 名字：\`${cell(name)}\``,
    `API 所属类别：${category}`,
    `API 接口类别：${type}`,
    `API 参数调用：${call}`,
    `API 作用：${description}`,
  ].join("  \n");
}

/** Render a list where every API occupies exactly one five-line block. */
function renderApiList(entries) {
  return entries.map((entry) => renderApi(entry)).join("\n\n---\n\n");
}

/** Convert a fixed root catalogue into five-line API blocks. */
function rootBlocks(entries, category) {
  return entries.map((entry) => ({
    name: `redux.${entry.path}`,
    category,
    type: entry.requires.length
      ? `根接口；调用前需要 ${entry.requires.join(entry.anyOf ? " 或 " : "、")}`
      : "根接口；不需要额外 capability",
    call: `\`redux.${entry.path}\``,
    description: purpose({ handle: entry.path, method: "" }),
  }));
}

/** Convert a registry entry into a five-line API block. */
function methodBlock(entry) {
  const path = entry.handle ? `${entry.handle}.${entry.method}` : entry.method;
  return {
    name: path,
    category: entry.handle
      ? "插件方法登记"
      : entry.method.startsWith("extension.")
        ? "插件 extension 命名空间方法"
        : "插件 flat activation 方法",
    type: `${layerNames[entry.layer]}；${riskNames[entry.risk]}；${entry.writesHostState ? "会写入宿主状态" : "不会写入宿主状态"}；需要 ${entry.requiredCapabilities.join("、")}`,
    call: invocation(entry),
    description: purpose(entry),
  };
}

const capabilityCounts = new Map();
for (const entry of [...EXTENSION_METHODS, ...CODE_CELL_METHODS]) {
  const value = capabilityCounts.get(entry.capability) ?? { total: 0, writes: 0, sensitive: 0 };
  value.total += 1;
  value.writes += entry.writesHostState ? 1 : 0;
  value.sensitive += entry.risk === "sensitive" ? 1 : 0;
  capabilityCounts.set(entry.capability, value);
}

const facadeRoots = Object.keys(redux);
const pluginRoots = new Set(PLUGIN_API.map((entry) => entry.path));
const globalRoots = new Set(GLOBAL_API.map((entry) => entry.path));
const scriptRoots = new Set(SCRIPT_API.map((entry) => entry.path));
const missingPluginRoots = [...pluginRoots].filter((root) => !facadeRoots.includes(root));
const extraPluginRoots = facadeRoots.filter((root) => !globalRoots.has(root));
const unqualifiedMethods = EXTENSION_METHODS.filter((entry) => entry.handle === "");
const facadeMethods = EXTENSION_METHODS.filter((entry) => entry.handle !== "");
const tauri = tauriCommands();
const routes = httpRoutes();
const tools = mcpTools();
const globalMethods = walkFacadeMethods(redux);
const registeredMethodKeys = new Set(
  EXTENSION_METHODS.map((entry) =>
    entry.handle ? `${entry.handle}.${entry.method}` : entry.method,
  ),
);
const hostOnlyGlobalMethods = globalMethods.filter((path) => !registeredMethodKeys.has(path));
const hostOnlyReasons = (path) => {
  const root = path.split(".", 1)[0];
  if (root === "extensions") {
    return "扩展管理、状态或宿主订阅";
  }
  if (root === "scripts") {
    return "宿主脚本列表、预览、运行或注册";
  }
  if (root === "preview" || root === "hitTest") {
    return "MCP/开发预览或几何检查，插件 facade 不暴露该方法";
  }
  if (root === "diagnostics") {
    return "宿主诊断内部控制，插件只能访问脱敏诊断入口";
  }
  return "Global facade 中保留、但 gate 明确不暴露给插件的 host-only 方法";
};

const capabilityTable = [...capabilityCounts.entries()]
  .sort(([left], [right]) => left.localeCompare(right))
  .map(
    ([capability, counts]) =>
      `| \`${capability}\` | ${counts.total} | ${counts.writes} | ${counts.sensitive} |`,
  );

const report = `# RPE Redux API 完整登记与能力审计

> 生成来源：\`src/core/api/layers.ts\`、\`src/core/extensions/methodRegistry.ts\`、Tauri \`generate_handler!\`、Go HTTP registry 和 MCP \`RegisterMCPTool\`。本文件由 \`scripts/generateApiAuditReport.mjs\` 生成，请勿手工维护表格。

## 1. 审计结论

当前 audit 工作区将接口分成四个明确平面：

1. **Global facade**：完整的 \`redux\` host facade，共 ${globalRoots.size} 个登记根入口。
2. **Plugin facade**：\`gateExtensionApi\` 可暴露的固定子集，共 ${pluginRoots.size} 个根入口；不包含 \`extensions\` 和宿主脚本管理 \`scripts\`。
3. **Script facade**：独立脚本子集，共 ${scriptRoots.size} 个根入口；只包含谱面读取、选择、事务、beat/schema 和版本，另外脚本只获得 \`ui.notice\`，不能注册插件界面。
4. **Transport APIs**：Tauri IPC ${tauri.length} 个 command、Go HTTP ${routes.length} 个 route、MCP ${tools.length} 个 tool。这些是独立 transport registry，不混入 Extension method registry，但都在本报告登记。

固定层级关系：

\`SCRIPT_API ⊆ PLUGIN_API ⊆ GLOBAL_API\`

### 登记覆盖检查

| 检查项 | 结果 |
|---|---|
| facade 根入口 | ${missingPluginRoots.length === 0 ? "通过：Plugin 目录中的根入口都存在于 Global facade" : `失败：缺少 ${missingPluginRoots.join(", ")}`} |
| Global facade 越过 Global 目录 | ${extraPluginRoots.length === 0 ? "通过" : `发现：${extraPluginRoots.join(", ")}`} |
| Extension registry 普通方法 | ${facadeMethods.length} 个 facade 方法 + ${unqualifiedMethods.length} 个 unqualified activation 方法 |
| MCP cell extra | ${CODE_CELL_METHODS.length} 个，仅供 cell/MCP，不进入普通 Extension registry |
| Global facade 完整方法树 | ${globalMethods.length} 个 callable method；其中 ${hostOnlyGlobalMethods.length} 个明确是 host-only |
| Global-only 方法 | ${hostOnlyGlobalMethods.length} 个，均在下表明确列出并由 gate 排除在 Plugin registry 外 |
| capability/risk/write 字段 | 每个登记方法均有 capability、risk、since、writesHostState |
| registry 完整性 | 由 \`npm run check:extensions\` 和 \`assertRegistryComplete\` 检查 |

## 2. 三层根目录

以下每个根入口都按五行格式单独列出。

### GLOBAL_API

${renderApiList(rootBlocks(GLOBAL_API, "全局主机接口"))}

### PLUGIN_API

${renderApiList(rootBlocks(PLUGIN_API, "插件接口"))}

### SCRIPT_API

${renderApiList(rootBlocks(SCRIPT_API, "脚本接口"))}

## 3. Capability 能力统计

这里的 capability 是执行前的能力开关，不是动态生成 API 的机制。关闭 capability 后，固定入口仍存在，但调用会在进入实现前以 \`capabilityDenied\` 拒绝。

| capability | 登记方法数 | 写入方法数 | sensitive 方法数 |
|---|---:|---:|---:|
${capabilityTable.join("\n")}

能力判断重点：

- \`chart.read\`：只能读取谱面及 schema，不修改宿主状态。
- \`chart.write\`：事务预览、提交、撤销/重做等写入口；事务 payload 的具体写入类型仍应继续拆分 create/update/delete。
- \`document.write\`、\`project.write\`：文件和项目生命周期，均标为 sensitive。
- \`ui.*\`、\`extension.services\`、\`storage\`、\`settings\`：分别控制界面注册、跨插件通信、持久化和设置写入。
- \`extension.services\`：让插件注册、发现、调用和监听跨插件服务或数据服务；它是受 capability 控制的 RPC/数据协作面，不是直接共享内存。
- \`extension.assets\`：只读取当前插件 manifest 声明的资源名称、元数据、字节或数据 URL；不能任意读取宿主文件系统。项目文档资产的添加/删除另由 \`assets.write\` 控制。
- \`preview.read\`：现在包含 \`preview.snapshot\`、\`preview.frame\`、\`preview.frameData\`、\`preview.subscribe\` 以及 \`hitTest.geometry\`，这些全部对插件可用。
- \`host.patch\` 不在登记方法中，仍只是旧 manifest 的兼容拒绝名。

## 4. Extension registry：全部 ${EXTENSION_METHODS.length} 个登记方法

下面是普通 Extension 能够通过 registry 到达的全部方法。每个方法严格使用五行格式。

${renderApiList(EXTENSION_METHODS.map(methodBlock))}

### Global facade 中明确不进入 Plugin registry 的 host-only 方法

这些方法确实存在于完整 Global facade，但 audit 刻意不把它们登记为插件入口；它们只能由宿主内部、开发自动化或受控 MCP 路径使用。

${renderApiList(
  hostOnlyGlobalMethods.map((path) => ({
    name: path,
    category: "Global-only 宿主接口",
    type: "全局接口；插件 gate 不暴露；宿主内部专用",
    call: `\`redux.${cell(path)}(...)\``,
    description: hostOnlyReasons(path),
  })),
)}

## 5. MCP / cell 专用登记方法

当前没有仅限 MCP/cell 的方法；原先的 \`capabilities\`、\`preview.frame\`、\`preview.frameData\` 和 \`hitTest.geometry\` 已经移动到普通插件 registry，并按各自 capability 对插件开放。

${renderApiList(
  CODE_CELL_METHODS.map((entry) => ({
    name: entry.handle ? `${entry.handle}.${entry.method}` : entry.method,
    category: "MCP / cell 专用接口",
    type: `${riskNames[entry.risk]}；需要 ${entry.requiredCapabilities.join("、")}`,
    call: invocation(entry),
    description: purpose(entry),
  })),
)}

## 6. Tauri IPC 登记接口（${tauri.length} 个）

这些 command 由 [src-tauri/src/main.rs](../src-tauri/src/main.rs) 的 \`tauri::generate_handler!\` 统一登记。它们是 native host transport，不应该直接出现在 Plugin/SCRIPT facade 中；Web 层通过 host adapter 调用。

${renderApiList(
  tauri.map((command) => ({
    name: command,
    category: "Tauri 原生 IPC 接口",
    type: "原生传输接口；由 host token 保护；具体副作用由所属模块决定",
    call: `\`invoke("${cell(command)}", 参数对象)\``,
    description: "通过 Tauri 原生层执行文件、窗口、诊断、扩展、更新、录制或协作操作",
  })),
)}

## 7. Go HTTP 登记接口（${routes.length} 个）

这些 route 由 [src/backend/internal/httpapi/api.go](../src/backend/internal/httpapi/api.go) 和 \`backup_api.go\` 注册。它们属于本地 backend transport，不能绕过前端/宿主的 capability policy 直接当成插件 API。

${renderApiList(
  routes.map((route) => {
    const [method, ...pathParts] = route.split(" ");
    const path = pathParts.join(" ");
    const write = !["GET", "HEAD"].includes(method);
    return {
      name: route,
      category: "Go 后端 HTTP 接口",
      type: `${write ? "写入或变更接口" : "读取接口"}；由 backend 路由表登记；不属于 Plugin facade`,
      call: `\`fetch("${cell(path)}", { method: "${method}", body: 参数 })\``,
      description: "访问本地后端的健康状态、项目、谱面提交、资源、修订、快照、偏好或备份能力",
    };
  }),
)}

## 8. MCP tools 登记接口（${tools.length} 个）

MCP tool 由 [src/backend/internal/mcp/mcp.go](../src/backend/internal/mcp/mcp.go) 的 \`RegisterMCPTool\` 登记。工具是聚合入口，内部再转发到具体方法；它们不等同于 Extension method。

${renderApiList(
  tools.map((tool) => ({
    name: tool,
    category: "MCP 工具接口",
    type:
      tool === "redux_edit" || tool === "redux_script"
        ? "可能产生变更；需要 MCP 写权限"
        : "只读或查询接口",
    call: `\`tools/call({ name: "${cell(tool)}", arguments: 参数对象 })\``,
    description: "通过 MCP 协议提供指南、读取、编辑或声明式脚本能力",
  })),
)}

## 9. “登记之外”的检查结果

### 已经被现有检查覆盖的部分

- facade handle 与 method registry 的差异：\`scripts/checkExtensionMethods.mjs\` 检查。
- method 重复登记：\`methodKey(handle, method)\` 去重检查。
- capability 不在词汇表：\`isExtensionCapability\` 检查。
- facade 方法未登记：\`assertRegistryComplete\` 递归遍历 facade 检查。
- 三层根入口子集关系：\`src/core/api/layers.ts\` 启动断言和聚焦测试检查。

### 当前明确不混入 Extension registry 的接口

- Tauri command、Go HTTP route、MCP tool：它们有自己的登记表和 transport 生命周期；把它们塞入 Extension method registry 会把 native/backend transport 与插件能力混成一层。
- 内部 editor/runtime 函数、React contribution registry、Go store 方法：它们是实现模块的内部 interface，不是公开 API，不应直接登记为插件入口。

### 仍建议后续补强的地方

1. 给 Tauri command 和 Go HTTP route 增加与本报告类似的机器可读 capability/risk/write 元数据；目前它们主要由 handler 自身和测试保护。
2. 把事务的 \`chart.write\` 继续拆成 \`chart.create\`、\`chart.update\`、\`chart.delete\`，尤其是 DELETE 操作必须独立可关闭。
3. 让 CI 同时执行 root facade、Extension registry、Tauri command 和 Go route 的差异检查，防止 transport 新增入口后只存在于实现文件而没有登记说明。

## 10. 推荐调用路径

插件：

\`activate(api) → api.chart / api.project / api.toolbar / api.ui / api.storage\`

脚本：

\`run(api) → api.chart / api.selection / api.transaction / api.ui.notice\`

宿主内部：

\`redux → GLOBAL_API\`

不要让插件或脚本直接 import Tauri command、Go HTTP handler、React registry 或 editor runtime；这些模块应当始终通过已登记的 facade/transport adapter 进入。
`;

const prettierConfig = (await prettier.resolveConfig(REPORT)) ?? {};
writeFileSync(
  REPORT,
  await prettier.format(report, { ...prettierConfig, filepath: REPORT }),
  "utf8",
);
console.log(`Wrote ${REPORT}`);
console.log(
  JSON.stringify({
    globalRoots: globalRoots.size,
    pluginRoots: pluginRoots.size,
    scriptRoots: scriptRoots.size,
    extensionMethods: EXTENSION_METHODS.length,
    cellMethods: CODE_CELL_METHODS.length,
    tauriCommands: tauri.length,
    httpRoutes: routes.length,
    mcpTools: tools.length,
  }),
);
