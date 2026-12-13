---
"rpe-redux": patch
---

### 中文

**改进**

- 现在音符的「上方/下方」判定只有一处定义：读取统一按「1 为上方，其余为下方」，写入按音符类型统一为「Hold 用 0，其它用 2」，编辑器、批量编辑、剪贴板与各格式读写共用同一组常量。

### English

**Improvements**

- Fixed the note direction rule in one place: reads treat `1` as above and everything else as below, writes use `0` for Hold and `2` for other kinds, and the editor, batch edits, clipboard and format readers/writers now share the same constants.
