# Extension Redux facade

Extension 激活函数只接收一个参数：按 owner 隔离的完整 `redux` facade。公共接口没有第二套 `context` 模型，也没有 `redux.api` 嵌套。能力检查和生命周期状态留在宿主内部；扩展只看到自己获准使用的命名空间。

```ts
export default {
  async activate(redux: ReduxApi) {
    const chart = await redux.chart.read({ projection: "full" });
    await redux.transaction.write.apply({ request: { label: "Inspect chart" } });
    redux.ui.notice(`Loaded ${chart.items.length} items`);
  },
};
```

## 命名空间

相关能力直接挂在 `redux` 下：

| 命名空间 | 用途 |
| --- | --- |
| `chart`、`selection`、`document`、`project`、`beats`、`schema` | 读取谱面和 Project 文档。 |
| `transaction` | 预览、提交、撤销和重做经过校验的谱面写入。 |
| `playback`、`preview`、`hitTest`、`theme` | 观察播放和视觉状态；媒体能力也在 `redux.preview`。 |
| `toolbar`、`sidebar`、`contextMenu`、`shortcuts`、`help` | 注册属于当前扩展的界面贡献。 |
| `values`、`settings`、`storage` | 声明值、注册设置项、保存扩展数据。 |
| `scripts`、`expressions`、`events`、`hooks`、`services` | 扩展宿主能力并与其他扩展协作。 |
| `ui`、`assets`、`timers`、`styles`、`i18n` | 使用沙箱安全的界面、资源、计时器、样式和文本。 |

所有命名空间都从 `redux` 直接访问，例如 `redux.values.define`、`redux.ui.registerPanel` 和 `redux.storage.setJSON`。

## 错误协议

返回宿主状态的调用使用 `ApiResult<T>`。失败时读取 `error.code`、`error.message`，以及可选的 `error.details`、`error.issues` 和 `error.retryable`。格式错误的参数可以抛出结构化异常；宿主不可用、能力拒绝、冲突和资源错误通过 `ApiResult.error` 表示。`details` 是只读且可安全序列化的诊断数据，只有重试有意义时才提供 `retryable`。

## 生命周期

宿主在加载完成后调用 `activate(redux)`。把注册返回的清理函数保存到扩展自己的生命周期中；停用或重载时 `redux.signal` 会终止，额外清理工作可通过 `redux.addCleanup` 注册。

脚本回调接收同一个 facade，并额外得到本次运行的 `redux.params`。不会再收到嵌套的脚本 context。

## 隔离

facade 不包含宿主 DOM、Tauri 对象、网络客户端、原始谱面对象或不受限制的宿主 singleton。跨沙箱调用是异步、克隆、有界且按 owner 隔离的；扩展之间的协作用 `redux.hooks` 或版本化的 `redux.extension.services`。

{{REDUX_METHODS_TABLE}}
