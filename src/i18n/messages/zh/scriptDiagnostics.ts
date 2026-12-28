/**
 * Chinese messages for script compiler diagnostics, runtime failures, and type names.
 *
 * Mirrors `src/i18n/messages/en/scriptDiagnostics.ts` key-for-key with matching
 * interpolation placeholders so UI diagnostics translate cleanly at the boundary.
 */
export default {
  "scriptDiagnostics.code.syntax.unknownNode": "脚本包含不受支持的语法节点。",
  "scriptDiagnostics.code.name.unknown": "未知名称“{name}”。",
  "scriptDiagnostics.code.name.duplicate": "名称“{name}”已在当前作用域中声明。",
  "scriptDiagnostics.code.scope.unavailable":
    "由于外层步骤（{blockedBy}）无效，当前作用域不可用：{reason}。",
  "scriptDiagnostics.code.type.expectedArray": "{slot} 需要数组，但得到的是 {actual}。",
  "scriptDiagnostics.code.type.expectedBoolean": "{slot} 需要布尔值，但得到的是 {actual}。",
  "scriptDiagnostics.code.type.expectedNumber": "{slot} 需要数字，但得到的是 {actual}。",
  "scriptDiagnostics.code.type.mismatch": "类型不匹配：期望 {expected}，但得到的是 {actual}。",
  "scriptDiagnostics.code.type.expectedObject": "此处需要对象值。",
  "scriptDiagnostics.code.property.unknown": "“{object}”上不存在属性“{name}”。",
  "scriptDiagnostics.code.member.invalidReceiver": "无法从 {receiver} 读取成员“{member}”。",
  "scriptDiagnostics.code.method.unknown": "{receiver} 上不存在方法“{method}”。",
  "scriptDiagnostics.code.method.argumentCount":
    "方法“{method}”需要 {expected} 个参数，但传入了 {actual} 个。",
  "scriptDiagnostics.code.method.argumentType":
    "方法“{method}”的第 {position} 个参数需要 {expected}，但得到的是 {actual}。",
  "scriptDiagnostics.code.target.notWritable": "赋值目标不可写：{reason}。",
  "scriptDiagnostics.code.target.readOnly": "属性“{object}.{name}”为只读。",
  "scriptDiagnostics.code.index.notIndexable": "{receiver} 类型的值不支持索引访问。",
  "scriptDiagnostics.code.index.invalidArgument": "数组索引必须是数字，但得到的是 {actual}。",
  "scriptDiagnostics.code.binary.invalidOperands":
    "运算符“{operator}”不能作用于 {left} 和 {right}。",
  "scriptDiagnostics.code.unary.invalidOperand": "一元运算符“{operator}”不能作用于 {operand}。",
  "scriptDiagnostics.code.conditional.invalidCondition":
    "条件表达式需要布尔条件，但得到的是 {actual}。",
  "scriptDiagnostics.code.schema.unknownField": "“{object}”上不存在字段“{name}”。",
  "scriptDiagnostics.code.schema.duplicateField": "记录中存在重复字段。",
  "scriptDiagnostics.code.schema.missingField": "“{object}”缺少必填字段“{name}”。",
  "scriptDiagnostics.code.loop.bindingShadowed": "循环变量遮蔽了外层作用域中已有的绑定。",
  "scriptDiagnostics.code.goto.unknownTarget":
    "找不到目标过程“{target}”；goto 只能指向黄色的过程。",

  "scriptDiagnostics.runtime.timeout": "脚本执行超时，未能完成。",
  "scriptDiagnostics.runtime.cancelled": "脚本运行已取消。",
  "scriptDiagnostics.runtime.loopLimit": "脚本超出了循环最大迭代次数限制。",
  "scriptDiagnostics.runtime.statementLimit": "脚本超出了最大可执行语句数量限制。",
  "scriptDiagnostics.runtime.depthLimit": "脚本超出了最大控制流嵌套深度限制。",
  "scriptDiagnostics.runtime.divisionByZero": "不允许除以零。",
  "scriptDiagnostics.runtime.moduloByZero": "不允许对零取模。",
  "scriptDiagnostics.runtime.unknownParameter": "脚本引用了未提供的参数。",
  "scriptDiagnostics.runtime.unknownVariable": "脚本引用了未定义的变量。",
  "scriptDiagnostics.runtime.invalidHandle": "脚本使用了无效的谱面对象句柄。",
  "scriptDiagnostics.runtime.readOnly": "编辑器当前为只读状态，无法应用脚本修改。",
  "scriptDiagnostics.runtime.stalePlan": "此脚本计划生成后谱面已发生变化，请重新预览后再试。",
  "scriptDiagnostics.runtime.targetNotFound": "找不到目标谱面对象。",
  "scriptDiagnostics.runtime.invalidEventValue": "事件值不符合当前事件类型的要求。",
  "scriptDiagnostics.runtime.unknownProcedure": "找不到要进入的过程。",
  "scriptDiagnostics.runtime.unavailable": "编辑器运行时不可用。",
  "scriptDiagnostics.runtime.generic": "脚本未能完成执行。",

  "scriptDiagnostics.type.number": "数字",
  "scriptDiagnostics.type.string": "字符串",
  "scriptDiagnostics.type.boolean": "布尔值",
  "scriptDiagnostics.type.beat": "节拍",
  "scriptDiagnostics.type.color": "颜色",
  "scriptDiagnostics.type.array": "数组",
  "scriptDiagnostics.type.lineId": "判定线 ID",
  "scriptDiagnostics.type.noteId": "音符 ID",
  "scriptDiagnostics.type.eventId": "事件 ID",
  "scriptDiagnostics.type.object": "对象",
  "scriptDiagnostics.type.unknown": "未知",
  "scriptDiagnostics.type.error": "错误",
} as const;
