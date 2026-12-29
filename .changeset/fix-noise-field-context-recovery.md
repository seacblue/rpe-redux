---
"rpe-redux": patch
---

### 中文

**修复**

- 修复实时预览中噪域渲染器在 `webglcontextlost` 后永久锁死、既不恢复也不回退 2D 遮罩的问题：为 `NoiseFieldPipeline` 补充 `webglcontextrestored` 重建路径、在途纹理请求取消、大尺寸钳制与目标分配回滚，并由 `NoiseAreaRenderer` 在宽限期后按退避上限自动重建管线、稳定运行后重置重试预算、过渡期间保留 2D 噪域兜底绘制。
- 修复离屏渲染器（帧捕获与视频导出）销毁时未主动释放 WebGL 上下文的问题：`WebGlRenderBackend.dispose({ releaseContext: true })` 现会在卸除事件监听后调用 `WEBGL_lose_context.loseContext()` 归还上下文槽位，并由 `OffscreenPreviewRenderer` 与 `NoiseFieldPipeline` 启用，避免 WebView2 达到上下文上限后逐出实时预览的 WebGL 上下文。
- 修复切换或关闭文档时未取消旧文档异步着色器加载、以及 `ShaderPipeline` 与离屏帧捕获在上下文丢失/销毁后可能残留过期程序或失效缓存渲染器的问题：为 `ShaderRuntime` 新增带 `loadEpoch` 隔离的 `clear()`，并加固 `ShaderPipeline`、`PreviewFrameCapture` 与 `OffscreenPreviewRenderer` 的销毁与上下文恢复生命周期。

### English

**Fixes**

- Added `webglcontextrestored` recovery, aborted in-flight texture fetches, `MAX_TEXTURE_SIZE` clamping, and atomic target allocation rollback to `NoiseFieldPipeline`, paired with grace-period restore handling, bounded cooldown rebuilds, stability budget resets, and 2D fallback rendering in `NoiseAreaRenderer` so noise areas do not disappear after context loss.
- Added opt-in `releaseContext` WebGL context disposal to `WebGlRenderBackend.dispose` and enabled it in `OffscreenPreviewRenderer.dispose` and `NoiseFieldPipeline.dispose` so discarded offscreen frame captures and exports return WebGL contexts promptly without starving live preview pipelines.
- Added `ShaderRuntime.clear()` with load-epoch cancellation, `ShaderPipeline` context-loss/restore guards, and stricter `PreviewFrameCapture` / `OffscreenPreviewRenderer` disposal checks so closed documents and lost contexts never leave stale shader loads or broken cached renderers behind.
