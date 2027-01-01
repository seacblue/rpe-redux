---
"rpe-redux": patch
---

### 中文

**改进**

- 为媒体元素增加与噪域一致的谱面文件夹归属，并在工具栏选择器和多线检查器中按文件夹展示。
- 保留没有媒体元素的空文件夹，并在文件夹内部显示空状态提示；多线媒体事件轨道继续可用。
- 导出时将媒体元素转换为带贴图与变换轨道的判定线，不向只支持判定线和 noise field 的文件格式写入独立媒体列表。

### English

**Improvements**

- Give media elements the same chart-folder ownership model as noise areas, and show those folders in the toolbar picker and multi-line Inspector.
- Preserve folders with no media elements and show their empty state inside the folder while keeping the multi-line media event tracks available.
- Convert media elements to texture judge lines during export so formats that support only judge lines and noise fields never receive a standalone media collection.
