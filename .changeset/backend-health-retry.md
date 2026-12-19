---
"rpe-redux": patch
---

### 中文

**修复**

- 修复桌面端后端进程在启动健康检查期间被意外终止后只能手动重试的问题；宿主现在会以短暂退避自动尝试最多三次，并立即报告端口冲突、数据库错误和版本不匹配等确定性故障。

### English

**Fixes**

- Fixed desktop startup requiring a manual retry when the backend sidecar is terminated during its health check; the host now retries up to three times with short backoff while reporting deterministic port, database, and version failures immediately.
