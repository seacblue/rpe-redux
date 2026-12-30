/**
 * Flow-graph rendering: node visuals, insertion slots, blocks, lists, and the palette.
 *
 * These render the shape of a program and the places a drop can land. They take
 * layout and selection as inputs and never compute them, so the graph's pointer
 * state has exactly one owner.
 */

import { type ReactNode } from "react";
import { expressionToSource } from "../../../../../core/scripts/scriptBlocks.ts";
import type { StatementRecord } from "../../../../../core/scripts/compiler/ir.ts";

import { displayHexColor } from "../../../../../core/utils/colors.ts";
import { EASING_TYPE_NAMES } from "../../../../../core/utils/easing.ts";
import { inferStepValueType, stepValueTypeMatches } from "../../../../../core/scripts/steps.ts";

import type {
  AssignStep,
  ExtensionScriptStep,
  StepAssignmentValue,
  StepCondition,
  StepScopeInfo,
} from "../../../../../core/scripts/steps.ts";
import type { ExtensionText } from "../../../../../core/scripts/i18n.ts";
import { assignmentVariable } from "./scriptEditorOperations.tsx";
import { ExpressionPreview } from "./scriptNodeEditorFields.tsx";
import { resolveScriptUiText } from "./scriptFallbackText.ts";

/** Keep every compact node summary as one inline text run with real spaces. */
export function SummaryGroup({ children }: { children: ReactNode }) {
  return <span className="redux-script-summary-group">{children}</span>;
}

const summarySpace = " ";

export function conditionSummary(condition: StepCondition, tRaw: (key: string) => string): string {
  void tRaw;
  return expressionToSource({
    kind: "binary",
    operator: condition.operator ?? "greater",
    left: {
      kind: "method",
      method: "count",
      receiver: {
        kind: "member",
        receiver: { kind: condition.source },
        name: condition.kind,
      },
      args: [],
    },
    right: condition.value ?? 0,
  });
}

/** Format an RGBA literal as a CSS-compatible hexadecimal color for the flow summary. */
export function colorHex(value: StepAssignmentValue): string | null {
  if (typeof value === "string" && /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value)) {
    return value.toUpperCase();
  }
  if (!Array.isArray(value) || (value.length !== 3 && value.length !== 4)) {
    return null;
  }
  const channels = value.map((channel) => Number(channel));
  if (channels.some((channel) => !Number.isFinite(channel))) {
    return null;
  }
  return `#${channels
    .map((channel) =>
      Math.max(0, Math.min(255, Math.round(channel)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`.toUpperCase();
}

export function assignmentNodeSummary(
  step: AssignStep,
  tRaw: (key: string) => string,
  targetInvalid: boolean,
  valueInvalid: boolean,
  invalidExpressionKeys?: ReadonlySet<string>,
): ReactNode {
  const targetExpression = step.target;
  const variable = assignmentVariable(step);
  const targetName = targetExpression?.kind === "member" ? targetExpression.name : undefined;
  const colorValue = targetName === "color" ? colorHex(step.value) : null;
  const colorLabel = colorValue ? displayHexColor(colorValue) : null;
  return (
    <SummaryGroup>
      <span>{tRaw("workspace.scripts.studio.assign.prefix")}</span>
      {summarySpace}
      <span
        className={`redux-script-assignment-expression redux-script-assignment-expression-target${targetInvalid && !invalidExpressionKeys ? " is-scope-invalid" : ""}`}
        data-expression-anchor="target"
        data-tip-title={targetInvalid ? tRaw("workspace.scripts.studio.scope.error") : undefined}
        data-tip-desc={targetInvalid ? tRaw("workspace.scripts.studio.scope.invalid") : undefined}
      >
        {targetExpression ? (
          <ExpressionPreview
            value={targetExpression as unknown as StepAssignmentValue}
            variable={variable}
            memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
            propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
            invalidExpressionKeys={invalidExpressionKeys}
            path={["target"]}
          />
        ) : (
          <span className="redux-script-summary-muted">?</span>
        )}
      </span>
      {summarySpace}
      <span>{tRaw("workspace.scripts.studio.assign.propertyTo")}</span>
      {summarySpace}
      <span
        className={`redux-script-assignment-expression redux-script-assignment-expression-value${valueInvalid && !invalidExpressionKeys ? " is-scope-invalid" : ""}`}
        data-expression-anchor="value"
        data-tip-title={valueInvalid ? tRaw("workspace.scripts.studio.scope.error") : undefined}
        data-tip-desc={valueInvalid ? tRaw("workspace.scripts.studio.scope.invalid") : undefined}
      >
        {colorLabel && colorValue ? (
          <span className="redux-script-color-value" translate="no">
            <code className="redux-script-token-literal" translate="no">
              {colorLabel}
            </code>
            <span
              className="redux-script-color-preview"
              style={{ backgroundColor: colorValue }}
              aria-hidden="true"
            />
          </span>
        ) : (
          <ExpressionPreview
            value={step.value}
            variable={variable}
            memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
            propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
            invalidExpressionKeys={invalidExpressionKeys}
            path={["value"]}
          />
        )}
      </span>
    </SummaryGroup>
  );
}

/** Resolve the compact, human-readable display for a queried collection source. */
export function forEachSourceLabel(
  step: Extract<ExtensionScriptStep, { op: "forEach" }>,
  tRaw: (key: string) => string,
  invalidExpressionKeys?: ReadonlySet<string>,
): ReactNode {
  return (
    <ExpressionPreview
      value={step.source}
      variable="note"
      memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
      propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
      invalidExpressionKeys={invalidExpressionKeys}
      path={["source"]}
    />
  );
}

export function forEachSourceIsInvalid(
  step: Extract<ExtensionScriptStep, { op: "forEach" }>,
  scope: StepScopeInfo | undefined,
  compilerRecord?: StatementRecord,
): boolean {
  if (compilerRecord) {
    return compilerRecord.diagnostics.some((item) => item.code === "type.expectedArray");
  }
  if (!scope) {
    return false;
  }
  const bindingTypes = new Map(
    scope.bindings.map((binding) => [binding.name, binding.object] as const),
  );
  return !stepValueTypeMatches(inferStepValueType(step.source, scope.variableTypes, bindingTypes), {
    kind: "array",
  });
}

/** Resolve one compact easing label for a node summary. */
function easingName(easingType: number): string {
  return EASING_TYPE_NAMES[easingType - 1] ?? EASING_TYPE_NAMES[0];
}

/** Keep authored field casing while presenting it as a visible label. */
function fieldLabel(field: string): string {
  return field.length > 0 ? `${field[0].toUpperCase()}${field.slice(1)}` : field;
}

/** Render the authored batch-edit recipe instead of hiding it behind its operation name. */
function batchEditSummary(
  step: Extract<ExtensionScriptStep, { op: "batchEdit" }>,
  tRaw: (key: string) => string,
  invalidExpressionKeys?: ReadonlySet<string>,
): ReactNode {
  return (
    <SummaryGroup>
      <span>{tRaw("workspace.scripts.studio.node.batchEdit")}</span>
      {summarySpace}
      <code className="redux-script-code-label" translate="no">
        <ExpressionPreview
          value={step.target}
          variable="note"
          memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
          propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
          invalidExpressionKeys={invalidExpressionKeys}
          path={["target"]}
        />
      </code>
      {summarySpace}
      <code className="redux-script-summary-muted" translate="no">
        {fieldLabel(step.recipe.field)} {step.recipe.operation} {step.recipe.lower}~
        {step.recipe.upper} {easingName(step.recipe.easingType)}
      </code>
    </SummaryGroup>
  );
}

/** Render the authored clone line list without exposing the full channel recipe. */
function cloneEventsSummary(
  step: Extract<ExtensionScriptStep, { op: "cloneEvents" }>,
  tRaw: (key: string) => string,
): ReactNode {
  const eventCount: StepAssignmentValue = {
    kind: "method",
    method: "count",
    receiver: step.target,
  };
  return (
    <SummaryGroup>
      <span>{tRaw("workspace.scripts.studio.node.cloneEvents")}</span>
      {summarySpace}
      <span className="redux-script-summary-muted">
        {tRaw("workspace.scripts.studio.clone.eventCountPrefix")}
      </span>
      {summarySpace}
      <code className="redux-script-code-label" translate="no">
        <ExpressionPreview
          value={eventCount}
          variable="note"
          memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
          propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
        />
      </code>
      {summarySpace}
      <span className="redux-script-summary-muted">
        {tRaw("workspace.scripts.studio.clone.eventCountSuffix")}
      </span>
      {summarySpace}
      <code className="redux-script-summary-muted" translate="no">
        {tRaw("editorPanels.multiEdit.clone.targets")} {step.recipe.targets || "?"}
      </code>
    </SummaryGroup>
  );
}

export function forEachSummary(
  step: Extract<ExtensionScriptStep, { op: "forEach" }>,
  tRaw: (key: string) => string,
  sourceInvalid = false,
  invalidExpressionKeys?: ReadonlySet<string>,
): ReactNode {
  const sourceLabel = forEachSourceLabel(step, tRaw, invalidExpressionKeys);
  return (
    <SummaryGroup>
      <span>{tRaw("workspace.scripts.studio.forEachPrefix")}</span>
      {summarySpace}
      <span
        className={sourceInvalid && !invalidExpressionKeys ? "is-scope-invalid" : undefined}
        data-expression-anchor="source"
        aria-invalid={sourceInvalid}
        data-tip-title={sourceInvalid ? tRaw("workspace.scripts.studio.scope.error") : undefined}
        data-tip-desc={
          sourceInvalid
            ? tRaw("workspace.scripts.studio.expression.forEachSourceInvalid")
            : undefined
        }
      >
        {sourceLabel}
      </span>
      {summarySpace}
      <span>{tRaw("workspace.scripts.studio.crud.boundSuffix")}</span>
      {summarySpace}
      <span className="redux-script-token-binding" data-expression-anchor="binding" translate="no">
        {step.binding}
      </span>
    </SummaryGroup>
  );
}

export function nodeSummary(
  step: ExtensionScriptStep,
  tRaw: (key: string) => string,
  scopeInvalid = false,
  expressionTypeInvalid = false,
  gotoTargetLabel?: string,
  resolveNoticeText?: (text: ExtensionText) => string,
  invalidExpressionKeys?: ReadonlySet<string>,
  setNameInvalid = false,
): ReactNode {
  // Captured before the switch below narrows `step` to never, so the fallback keeps
  // naming an operation a future step grows without waiting for an exhaustive branch.
  const unknownOp: string = step.op;
  if (step.op === "goto") {
    return (
      <SummaryGroup>
        <span>{tRaw("workspace.scripts.studio.node.goto")}</span>
        {summarySpace}
        <code className="redux-script-code-label" translate="no">
          {gotoTargetLabel ?? step.target}
        </code>
      </SummaryGroup>
    );
  }
  if (step.op === "procedure") {
    return (
      <SummaryGroup>
        <span>{tRaw("workspace.scripts.studio.node.procedure")}</span>
        {summarySpace}
        <code className="redux-script-code-label" translate="no">
          {step.name}
        </code>
      </SummaryGroup>
    );
  }
  if (step.op === "assign") {
    return assignmentNodeSummary(step, tRaw, scopeInvalid, scopeInvalid, invalidExpressionKeys);
  }
  if (step.op === "if") {
    return (
      <SummaryGroup>
        <span>{tRaw("workspace.scripts.studio.node.if")}</span>
        {summarySpace}
        {step.when !== undefined ? (
          <code className="redux-script-code-label" translate="no">
            <ExpressionPreview
              value={step.when}
              variable="note"
              memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
              propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
              invalidExpressionKeys={invalidExpressionKeys}
              path={["condition"]}
            />
          </code>
        ) : (
          <span className="redux-script-summary-muted">
            {conditionSummary(step.condition, tRaw)}
          </span>
        )}
      </SummaryGroup>
    );
  }
  if (step.op === "repeat") {
    return (
      <SummaryGroup>
        <span>{tRaw("workspace.scripts.studio.node.repeat")}</span>
        {summarySpace}
        <span className="redux-script-token-literal" translate="no">
          {typeof step.count === "number" || typeof step.count === "string" ? (
            String(step.count)
          ) : (
            <ExpressionPreview
              value={step.count}
              variable="note"
              memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
              propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
              invalidExpressionKeys={invalidExpressionKeys}
              path={["count"]}
            />
          )}
        </span>
        {summarySpace}
        <span>{tRaw("workspace.scripts.studio.repeatSuffix")}</span>
      </SummaryGroup>
    );
  }
  if (step.op === "forEach") {
    return forEachSummary(step, tRaw, expressionTypeInvalid, invalidExpressionKeys);
  }
  if (step.op === "batchEdit") {
    return batchEditSummary(step, tRaw, invalidExpressionKeys);
  }
  if (step.op === "cloneEvents") {
    return cloneEventsSummary(step, tRaw);
  }
  if (step.op === "notice") {
    const message =
      typeof step.message === "string"
        ? step.message
        : (resolveNoticeText?.(step.message) ?? step.message.key);
    return (
      <SummaryGroup>
        <span>{tRaw("workspace.scripts.studio.node.notice")}</span>
        {summarySpace}
        <code className="redux-script-token-literal" translate="no">
          {message}
        </code>
      </SummaryGroup>
    );
  }
  if (step.op === "define" || step.op === "set") {
    return (
      <SummaryGroup>
        <span>
          {step.op === "define"
            ? tRaw(
                typeof step.value === "object" &&
                  "kind" in step.value &&
                  step.value.kind === "numberList"
                  ? "workspace.scripts.studio.action.defineList"
                  : "workspace.scripts.studio.node.defineVariable",
              )
            : tRaw("workspace.scripts.studio.node.setVariable")}
        </span>
        {summarySpace}
        <code className="redux-script-code-label" translate="no">
          <span className={setNameInvalid ? "is-expression-invalid" : undefined}>{step.name}</span>{" "}
          ={" "}
          <ExpressionPreview
            value={step.value}
            variable="note"
            memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
            propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
            invalidExpressionKeys={invalidExpressionKeys}
            path={["value"]}
          />
        </code>
      </SummaryGroup>
    );
  }
  if (step.op === "create" || step.op === "update" || step.op === "delete") {
    const entityVariable =
      step.object === "lines" ? "line" : step.object === "events" ? "event" : "note";
    if (step.op === "create") {
      const bindingLabel = step.binding.trim();
      return (
        <SummaryGroup>
          <span className="redux-script-create-summary">
            <span>{tRaw("workspace.scripts.studio.action.create")}</span>
            {summarySpace}
            <span>{tRaw(`workspace.scripts.studio.entity.${step.object}`)}</span>
            {summarySpace}
            <span>{tRaw("workspace.scripts.studio.crud.boundSuffix")}</span>
            {summarySpace}
            <code
              className={bindingLabel ? "redux-script-token-binding" : "redux-script-summary-muted"}
              data-expression-anchor="binding"
              translate="no"
            >
              {bindingLabel || "?"}
            </code>
          </span>
        </SummaryGroup>
      );
    }
    if (step.op === "delete") {
      return (
        <SummaryGroup>
          <span>{tRaw("workspace.scripts.studio.action.delete")}</span>
          {summarySpace}
          <code className="redux-script-code-label">
            {tRaw(`workspace.scripts.studio.entity.${step.object}`)}
          </code>
          {summarySpace}
          <code className="redux-script-code-label" translate="no">
            <ExpressionPreview
              value={step.id}
              variable={entityVariable}
              memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
              propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
              invalidExpressionKeys={invalidExpressionKeys}
              path={["id"]}
            />
          </code>
        </SummaryGroup>
      );
    }
    const visibleFields = step.fields.slice(0, 2);
    const extraFieldCount = step.fields.length - visibleFields.length;
    return (
      <SummaryGroup>
        <span>{tRaw("workspace.scripts.studio.action.update")}</span>
        {summarySpace}
        <code className="redux-script-code-label">
          {tRaw(`workspace.scripts.studio.entity.${step.object}`)}
        </code>
        {summarySpace}
        <code className="redux-script-code-label" translate="no">
          <ExpressionPreview
            value={step.id}
            variable={entityVariable}
            memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
            propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
            invalidExpressionKeys={invalidExpressionKeys}
            path={["id"]}
          />
        </code>
        {visibleFields.length > 0 ? (
          <>
            {summarySpace}
            <span>{tRaw("workspace.scripts.studio.crud.fieldSuffix")}</span>
            {summarySpace}
            <code className="redux-script-code-label" translate="no">
              {visibleFields.map((entry, idx) => (
                <span key={`${entry.field}-${idx}`}>
                  {idx > 0 ? ", " : ""}
                  <span className="redux-script-token-field">{entry.field}</span>
                  {" = "}
                  <ExpressionPreview
                    value={entry.value}
                    variable={entityVariable}
                    memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
                    propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
                    invalidExpressionKeys={invalidExpressionKeys}
                    path={["fields", idx, "value"]}
                  />
                </span>
              ))}
              {extraFieldCount > 0 ? ` (+${extraFieldCount})` : ""}
            </code>
          </>
        ) : null}
      </SummaryGroup>
    );
  }
  if (step.op === "blockArea") {
    const actionFallbacks: Readonly<Record<string, readonly [string, string]>> = {
      create: ["create", "创建"],
      update: ["update", "修改"],
      delete: ["delete", "删除"],
      addInterval: ["add interval", "添加区间"],
      setEvents: ["set events", "写入事件"],
    };
    const [enAction, zhAction] = actionFallbacks[step.action] ?? [step.action, step.action];
    const opLabel = resolveScriptUiText(
      tRaw,
      "workspace.scripts.studio.node.blockArea",
      "Noise area",
      "噪域",
    );
    const actionLabel = resolveScriptUiText(
      tRaw,
      `workspace.scripts.studio.blockArea.action.${step.action}`,
      enAction,
      zhAction,
    );
    return (
      <SummaryGroup>
        <span>{opLabel}</span>
        {summarySpace}
        <code className="redux-script-code-label" translate="no">
          {actionLabel}
        </code>
        {step.target !== undefined ? (
          <>
            {summarySpace}
            <code className="redux-script-code-label" translate="no">
              <ExpressionPreview
                value={step.target}
                variable="line"
                memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
                propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
                invalidExpressionKeys={invalidExpressionKeys}
                path={["target"]}
              />
            </code>
          </>
        ) : null}
        {step.track !== undefined ? (
          <>
            {summarySpace}
            <code className="redux-script-summary-muted" translate="no">
              <ExpressionPreview
                value={step.track}
                variable="line"
                memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
                propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
                invalidExpressionKeys={invalidExpressionKeys}
                path={["track"]}
              />
            </code>
          </>
        ) : null}
        {step.as ? (
          <>
            {summarySpace}
            <span>{tRaw("workspace.scripts.studio.crud.boundSuffix")}</span>
            {summarySpace}
            <code className="redux-script-token-binding" translate="no">
              {step.as}
            </code>
          </>
        ) : null}
      </SummaryGroup>
    );
  }
  return (
    <SummaryGroup>
      <span>{tRaw(`workspace.scripts.studio.operation.${unknownOp}`)}</span>
      {summarySpace}
      <span className="redux-script-summary-muted">
        {tRaw(`workspace.scripts.studio.operation.${unknownOp}`)}
      </span>
    </SummaryGroup>
  );
}

/** Render every step summary through the same surface contract. */
export function stepSummary(
  step: ExtensionScriptStep,
  tRaw: (key: string) => string,
  options: {
    scopeInvalid?: boolean;
    targetInvalid?: boolean;
    expressionInvalid?: boolean;
    expressionTypeInvalid?: boolean;
    gotoTargetLabel?: string;
    noticeText?: (text: ExtensionText) => string;
    invalidExpressionKeys?: ReadonlySet<string>;
    setNameInvalid?: boolean;
  } = {},
): ReactNode {
  if (step.op === "assign") {
    return assignmentNodeSummary(
      step,
      tRaw,
      options.targetInvalid ?? options.scopeInvalid ?? false,
      options.expressionInvalid ?? false,
      options.invalidExpressionKeys,
    );
  }
  return nodeSummary(
    step,
    tRaw,
    options.scopeInvalid ?? false,
    options.expressionTypeInvalid ?? false,
    options.gotoTargetLabel,
    options.noticeText,
    options.invalidExpressionKeys,
    options.setNameInvalid,
  );
}
