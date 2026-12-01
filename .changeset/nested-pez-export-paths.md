---
"rpe-redux": patch
---

### 中文

**修复**

- 修正 PEZ 资源导入与导出路径处理：项目内部保留真实的嵌套引用，普通项目导出和 PEZ 导出均在导出边界扁平化资源，并同步更新谱面引用，避免资源丢失、重复或覆盖源文件。

### English

**Fixes**

- Fix PEZ resource path handling by preserving real nested references internally, flattening resources only at export boundaries for both project and PEZ exports, and updating chart references without modifying the source package.
