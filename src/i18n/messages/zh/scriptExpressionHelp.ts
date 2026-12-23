/** 脚本表达式面板的悬停提示与方法/引用说明。 */
export default {
  "workspace.scripts.studio.expression.help.sin": "正弦。sin(x)，x 为弧度",
  "workspace.scripts.studio.expression.help.cos": "余弦。cos(x)，x 为弧度",
  "workspace.scripts.studio.expression.help.tan": "正切。tan(x)，x 为弧度",
  "workspace.scripts.studio.expression.help.floor": "向下取整。floor(x)",
  "workspace.scripts.studio.expression.help.ceil": "向上取整。ceil(x)",
  "workspace.scripts.studio.expression.help.round": "四舍五入取整。round(x)",
  "workspace.scripts.studio.expression.help.min": "取较小值。min(a, b)，支持 1 或 2 个参数",
  "workspace.scripts.studio.expression.help.max": "取较大值。max(a, b)，支持 1 或 2 个参数",
  "workspace.scripts.studio.expression.help.clamp": "限制到区间。clamp(x, min, max)",
  "workspace.scripts.studio.expression.help.lerp": "线性插值。lerp(a, b, t)",
  "workspace.scripts.studio.expression.help.abs": "绝对值。abs(x)",
  "workspace.scripts.studio.expression.help.sqrt": "平方根。sqrt(x)，x ≥ 0",
  "workspace.scripts.studio.expression.help.pow": "幂运算。pow(x, exponent)",
  "workspace.scripts.studio.expression.help.mod": "取余数。mod(x, divisor)，divisor 不能为 0",
  "workspace.scripts.studio.expression.help.random":
    "可复现随机。random(seed, max) 或 random(seed, min, max)，相同 seed 结果相同",
  "workspace.scripts.studio.expression.help.addBeat":
    "叠加拍数偏移。addBeat(base, 分子, 分母) 或 addBeat(base, [整拍, 分子, 分母])",
  "workspace.scripts.studio.expression.help.beat":
    "构造拍数值。beat(整拍, 分子, 分母)，三个参数都是整数",
  "workspace.scripts.studio.expression.help.count":
    "统计数组的元素数量或字符串的字符数。表达式.count()",
  "workspace.scripts.studio.expression.help.sum":
    "对数组中的所有数值求和。表达式.sum() 或 sum(表达式, 字段)",
  "workspace.scripts.studio.expression.help.filter":
    "按字段条件保留数组中的元素。表达式.filter(字段, 条件, 值)",
  "workspace.scripts.studio.expression.help.map": "把数组元素映射为某个字段值。表达式.map(字段)",
  "workspace.scripts.studio.expression.help.concat": "连接两个字符串。表达式.concat(文本)",
  "workspace.scripts.studio.expression.help.toUpperCase": "把字符串转为大写。表达式.toUpperCase()",
  "workspace.scripts.studio.expression.help.toLowerCase": "把字符串转为小写。表达式.toLowerCase()",
  "workspace.scripts.studio.expression.help.trim": "去除字符串首尾空白。表达式.trim()",
  "workspace.scripts.studio.expression.help.includes":
    "判断字符串或数组是否包含某个值。表达式.includes(值)",
  "workspace.scripts.studio.expression.help.startsWith":
    "判断字符串是否以指定文本开头。表达式.startsWith(文本)",
  "workspace.scripts.studio.expression.help.endsWith":
    "判断字符串是否以指定文本结尾。表达式.endsWith(文本)",
  "workspace.scripts.studio.expression.help.slice": "截取字符串的一部分。表达式.slice(起点, 终点)",
  "workspace.scripts.studio.expression.help.replace": "替换文本。表达式.replace(查找, 替换为)",
  "workspace.scripts.studio.expression.help.isNumber":
    "判断运行时值是否为有限数值，返回 true 或 false。",
  "workspace.scripts.studio.expression.help.chart": "当前谱面上下文，可读取判定线、音符、事件",
  "workspace.scripts.studio.expression.help.selection": "当前编辑器选中的对象集合",
  "workspace.scripts.studio.expression.help.metadata": "谱面元数据：曲名、曲师、BPM、偏移",
  "workspace.scripts.studio.expression.help.trigger": "触发当前脚本的上下文",
  "workspace.scripts.studio.expression.help.binding": "当前循环迭代的绑定对象",
  "workspace.scripts.studio.expression.help.variable": "脚本变量，可直接读取当前值",
  "workspace.scripts.studio.expression.help.parameter": "脚本参数，通过 params.名称 读取",
  "workspace.scripts.studio.expression.help.inline": "扩展提供的内联变量",
} as const;
