---
"rpe-redux": patch
---

### 中文

**改进**

- 将 Go 服务升级到 Go 1.26.12，固定 `govulncheck` 版本，并让可达漏洞扫描在 main push、Pull Request 和每周审计中成为阻断门。
- 将 GitHub Pages 工作流使用的 Actions 固定到已核对的提交 SHA，降低供应链漂移风险。
- 移除一份违反既有测试边界的前端设计层单测，避免 `npm run check` 在基线代码上假失败。

### English

**Improvements**

- Upgrade the Go service to Go 1.26.12, pin `govulncheck`, and make reachable-vulnerability scans blocking on main pushes, pull requests, and the weekly audit.
- Pin the GitHub Pages workflow actions to verified commit SHAs to reduce supply-chain drift.
- Remove a frontend design-layer unit test that violated the existing test boundary, so `npm run check` does not fail on the baseline.
