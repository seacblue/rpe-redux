---
"rpe-redux": patch
---

### 中文

**修复**

- 修复按住 `Z` 用左键拖动 Hold 时只能调整头部、细小尾部难以抓取的问题：头部、身体、尾部分别调整起点、整体移动、终点，并给细小的头尾端点保留最小拖拽范围；单选 Hold 后在 Hold 外任意位置按 `Z` 加左键或右键都会把对应头/尾移到指针所在拍。

### English

**Fixes**

- Fix Z-key primary-button Hold drags always trimming the head and thin tail caps being hard to grab: the head, body, and tail trim the start, move the whole Hold, and trim the end, with a minimum drag grip around thin caps; with one Hold selected, a primary or secondary press outside every Hold moves its head or tail to the pointer row.
