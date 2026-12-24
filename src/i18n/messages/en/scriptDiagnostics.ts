/**
 * English messages for script compiler diagnostics, runtime failures, and type names.
 *
 * Compiler diagnostics keep stable codes and structured parameters inside
 * `src/core/scripts/compiler/`; this catalog turns those codes and runtime
 * failure categories into user-facing text at the UI boundary.
 */
export default {
  "scriptDiagnostics.code.syntax.unknownNode": "Unsupported syntax node in script.",
  "scriptDiagnostics.code.name.unknown": 'Unknown name "{name}".',
  "scriptDiagnostics.code.name.duplicate": 'Name "{name}" is already declared in this scope.',
  "scriptDiagnostics.code.scope.unavailable":
    "This scope is unavailable because an enclosing step ({blockedBy}) failed: {reason}.",
  "scriptDiagnostics.code.type.expectedArray": "Expected an array for {slot}, but got {actual}.",
  "scriptDiagnostics.code.type.expectedBoolean": "Expected a boolean for {slot}, but got {actual}.",
  "scriptDiagnostics.code.type.expectedNumber": "Expected a number for {slot}, but got {actual}.",
  "scriptDiagnostics.code.type.mismatch": "Type mismatch: expected {expected}, but got {actual}.",
  "scriptDiagnostics.code.type.expectedObject": "Expected an object value.",
  "scriptDiagnostics.code.property.unknown": '"{object}" has no property named "{name}".',
  "scriptDiagnostics.code.member.invalidReceiver": 'Cannot read member "{member}" from {receiver}.',
  "scriptDiagnostics.code.method.unknown": 'Unknown method "{method}" on {receiver}.',
  "scriptDiagnostics.code.method.argumentCount":
    'Method "{method}" expects {expected} argument(s), but received {actual}.',
  "scriptDiagnostics.code.method.argumentType":
    'Argument {position} of "{method}" expects {expected}, but got {actual}.',
  "scriptDiagnostics.code.target.notWritable": "Assignment target is not writable: {reason}.",
  "scriptDiagnostics.code.target.readOnly": 'Property "{object}.{name}" is read-only.',
  "scriptDiagnostics.code.index.notIndexable": "Values of type {receiver} cannot be indexed.",
  "scriptDiagnostics.code.index.invalidArgument": "Array index must be a number, but got {actual}.",
  "scriptDiagnostics.code.binary.invalidOperands":
    'Operator "{operator}" cannot be applied to {left} and {right}.',
  "scriptDiagnostics.code.unary.invalidOperand":
    'Unary operator "{operator}" cannot be applied to {operand}.',
  "scriptDiagnostics.code.conditional.invalidCondition":
    "Conditional expression requires a boolean condition, but got {actual}.",
  "scriptDiagnostics.code.schema.unknownField": 'Unknown field "{name}" on "{object}".',
  "scriptDiagnostics.code.schema.duplicateField": "Duplicate field entry in record.",
  "scriptDiagnostics.code.schema.missingField": 'Missing required field "{name}" for "{object}".',
  "scriptDiagnostics.code.loop.bindingShadowed":
    "Loop variable shadows an existing binding in an enclosing scope.",
  "scriptDiagnostics.code.goto.unknownTarget":
    'Unknown target procedure "{target}"; goto can only enter yellow procedures.',

  "scriptDiagnostics.runtime.timeout": "The script timed out before completing.",
  "scriptDiagnostics.runtime.cancelled": "The script run was cancelled.",
  "scriptDiagnostics.runtime.loopLimit":
    "The script exceeded the maximum number of loop iterations.",
  "scriptDiagnostics.runtime.statementLimit":
    "The script exceeded the maximum number of executed statements.",
  "scriptDiagnostics.runtime.depthLimit":
    "The script exceeded the maximum control-flow nesting depth.",
  "scriptDiagnostics.runtime.divisionByZero": "Division by zero is not allowed.",
  "scriptDiagnostics.runtime.moduloByZero": "Modulo by zero is not allowed.",
  "scriptDiagnostics.runtime.unknownParameter":
    "The script referenced a parameter that was not provided.",
  "scriptDiagnostics.runtime.unknownVariable": "The script referenced an undefined variable.",
  "scriptDiagnostics.runtime.invalidHandle": "The script used an invalid chart object handle.",
  "scriptDiagnostics.runtime.readOnly": "The editor is read-only and cannot apply script changes.",
  "scriptDiagnostics.runtime.stalePlan":
    "The chart changed after this script plan was prepared. Preview and try again.",
  "scriptDiagnostics.runtime.targetNotFound": "The target chart object could not be found.",
  "scriptDiagnostics.runtime.invalidEventValue": "The event value is invalid for this event type.",
  "scriptDiagnostics.runtime.unknownProcedure": "The procedure to enter could not be found.",
  "scriptDiagnostics.runtime.unavailable": "The editor runtime is unavailable.",
  "scriptDiagnostics.runtime.generic": "The script could not be completed.",

  "scriptDiagnostics.type.number": "Number",
  "scriptDiagnostics.type.string": "String",
  "scriptDiagnostics.type.boolean": "Boolean",
  "scriptDiagnostics.type.beat": "Beat",
  "scriptDiagnostics.type.color": "Color",
  "scriptDiagnostics.type.array": "Array",
  "scriptDiagnostics.type.lineId": "Judge Line ID",
  "scriptDiagnostics.type.noteId": "Note ID",
  "scriptDiagnostics.type.eventId": "Event ID",
  "scriptDiagnostics.type.object": "Object",
  "scriptDiagnostics.type.unknown": "Unknown",
  "scriptDiagnostics.type.error": "Error",
} as const;
