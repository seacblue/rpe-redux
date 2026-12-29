---
"rpe-redux": patch
---

### 中文

**修复**

- 修复 CodeQL 报告的动态方法调用、原型污染写入、不安全随机数和 E2E 动态代码拼接问题。
- 为事务图表记录增加安全 own-property 写入，并保持非法原型控制键被拒绝。

### English

**Fixes**

- Fix the CodeQL findings for dynamic method calls, prototype-polluting writes, insecure randomness, and dynamic E2E code construction.
- Use safe own-property writes for transaction chart records while continuing to reject prototype-control keys.
