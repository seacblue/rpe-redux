---
"rpe-redux": patch
---

### 中文

**修复**

- 修复网页和桌面导入器在所有路径都无法识别文件时静默结束的问题；现在会弹出 Toast，明确提示文件类型不受支持，同时保留普通 RPE ZIP 的后备导入路径。

### English

**Fixes**

- Fixed browser and desktop importers silently ending when no importer recognizes a file. They now show a Toast explaining that the file type is unsupported while preserving the fallback path for regular RPE ZIP charts.
