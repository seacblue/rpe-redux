---
"rpe-redux": patch
---

### 中文

**修复**

- 修复导出 MP4/MOV 视频在 Windows 原生播放器及部分解码器中无法打开或缺少音轨的问题：为 FFmpeg H.264 裸流输入生成准确时间戳、补齐有声视频 `apad` 截断与 `128k` AAC 音频码率、修复阶段一分片帧率漂移，并在编码结束后自动将 MP4/MOV 无损重封装为标准 `faststart` 容器再发布（同时保留录制中途实时预览能力）。
- 修复无音轨导出格式与 WebCodecs H.264 编码链路：跳过 GIF/APNG/WebP 等静默动画格式的音频采集、暂存与混音（并为 GIF 启用逐帧调色板 `stats_mode=single` / `paletteuse=new=1`）；按目标分辨率、帧率与码率选择最低合规 H.264 档位（不再统一标为 Level 5.2），严格校验并标准化 Annex B 输出与关键帧 SPS/PPS 注入、合并独立参数集块、检测丢帧与乱序帧、支持取消中断与异步清理，并让 WebM/GIF/APNG/WebP 直接走无损 PNG 路径。
- 加固录屏编码器子进程生命周期与错误诊断：修复取消/关闭管道时的互斥锁顺序以防阻塞死锁，在应用退出与会话异常退出时彻底清理 FFmpeg 子进程与会话句柄，采用有界且不截断 UTF-8 字符的日志尾部读取并在报错提示中保留诊断详情，同时避免在未打开录屏面板或网页端环境下误报内置编码器缺失提示。

### English

**Fixes**

- Fixed exported MP4/MOV recordings failing to open or losing their audio track in native Windows players and strict decoders by synthesizing accurate H.264 input timestamps, padding audio with `apad` before `-shortest` with `128k` AAC bitrate, stabilizing live fragment timescales, and remuxing finished MP4/MOV recordings into standard `faststart` containers before publication while keeping mid-export partial previews readable.
- Fixed audio-less export formats and hardened the browser WebCodecs H.264 pipeline: skipped audio capture, staging, and mixing for silent animation formats (GIF, APNG, WebP) while enabling per-frame GIF palette generation (`stats_mode=single` / `paletteuse=new=1`), selected the lowest compliant H.264 level for the target geometry, frame rate, and bitrate instead of defaulting to Level 5.2, normalized Annex B framing with inline SPS/PPS on keyframes, coalesced standalone parameter-set chunks, detected dropped or out-of-order frames, honored abort signals and safe disposal, and routed transcoding formats through lossless PNG frames.
- Hardened encoder subprocess teardown and diagnostics: fixed lock ordering when terminating active FFmpeg processes to prevent deadlocks, ensured `stop_all` and `SessionGuard` clean up child processes and sessions on app exit or failure, added bounded UTF-8-safe log tail reading with diagnostic details surfaced in recording errors, and deferred missing-encoder warnings until the recording panel is actually opened on desktop.
