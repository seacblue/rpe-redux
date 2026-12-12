---
"rpe-redux": patch
---

### 中文

**改进**

- 在 `src-tauri/` 发生变更时新增 Windows Rust 持续集成检查，并在 Linux 与 Windows 流水线中统一运行 `cargo fmt --check`、`cargo check` 与 `cargo test`。
- 强化发布说明 Changeset 校验：限制单个拉取请求最多新增一个 `.changeset/*.md` 文件，并对中英文分类标题（`新增`/`改进`/`修复` 与 `Added`/`Improvements`/`Fixes`）实施白名单校验。

**修复**

- 修复 Rust 诊断包与本地签名更新单元测试的编译问题，补齐测试用一次性签名公钥夹具，并修复 Linux 下外部绝对路径资源校验与目录保存回滚的跨平台兼容问题，确保桌面端 Rust 单元测试可在 Windows 与 Linux 上完整运行。

### English

**Improvements**

- Add conditional Windows Rust CI checks whenever `src-tauri/` changes, and run `cargo fmt --check`, `cargo check`, and `cargo test` on both Linux and Windows runners.
- Tighten Changeset validation by rejecting pull requests that add more than one `.changeset/*.md` file and enforcing the bilingual category heading whitelist (`新增`/`改进`/`修复` and `Added`/`Improvements`/`Fixes`).

**Fixes**

- Fix compilation errors in the Rust diagnostic bundle and local-update signature unit tests, restore the disposable test public key fixture, and fix Linux compatibility in external absolute resource path validation and directory save rollback so the Rust test suite passes on Windows and Linux.
