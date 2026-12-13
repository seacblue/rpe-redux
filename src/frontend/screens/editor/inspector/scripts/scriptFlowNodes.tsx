/**
 * Flow-graph rendering: node visuals, insertion slots, blocks, lists, and the palette.
 *
 * These render the shape of a program and the places a drop can land. They take
 * layout and selection as inputs and never compute them, so the graph's pointer
 * state has exactly one owner.
 */

import { type ReactNode, useLayoutEffect, useRef } from "react";
import { expressionToSource } from "../../../../../core/extensions/scriptBlocks.ts";
import type { StatementRecord } from "../../../../../core/extensions/compiler/ir.ts";

import { displayHexColor } from "../../../../../core/utils/colors.ts";
import { inferStepValueType, stepValueTypeMatches } from "../../../../../core/extensions/steps.ts";

import type {
  AssignStep,
  ExtensionScriptStep,
  StepAssignmentValue,
  StepCondition,
  StepScopeInfo,
} from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";

import { useTranslation } from "../../../../../i18n/react.ts";

import type { DragGhostPosition } from "./scriptEditorTypes.ts";
import { assignmentVariable } from "./scriptEditorOperations.tsx";
import { ExpressionPreview } from "./scriptNodeEditorFields.tsx";

/** Keep every compact node summary as one inline text run with real spaces. */
export function SummaryGroup({ children }: { children: ReactNode }) {
  return <span className="redux-script-summary-group">{children}</span>;
}

const summarySpace = " ";

export function conditionSummary(condition: StepCondition, tRaw: (key: string) => string): string {
  const entity = tRaw(
    condition.kind === "lines"
      ? "workspace.scripts.studio.entity.lines"
      : condition.kind === "notes"
        ? "workspace.scripts.studio.entity.notes"
        : "workspace.scripts.studio.entity.events",
  );
  const countComparison =
    condition.test === "count"
      ? ` ${tRaw(`workspace.scripts.studio.condition.operator.${condition.operator ?? "greater"}`)} ${expressionToSource(condition.value ?? 0)}`
      : "";
  return `${tRaw(`workspace.scripts.studio.condition.source.${condition.source}`)} · ${entity} · ${tRaw(`workspace.scripts.studio.condition.test.${condition.test}`)}${countComparison}`;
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
        className={`redux-script-assignment-expression redux-script-assignment-expression-target${targetInvalid ? " is-scope-invalid" : ""}`}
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
          />
        ) : (
          <span className="redux-script-summary-muted">?</span>
        )}
      </span>
      {summarySpace}
      <span>{tRaw("workspace.scripts.studio.assign.propertyTo")}</span>
      {summarySpace}
      <span
        className={`redux-script-assignment-expression redux-script-assignment-expression-value${valueInvalid ? " is-scope-invalid" : ""}`}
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
): ReactNode {
  return (
    <ExpressionPreview
      value={step.source}
      variable="note"
      memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
      propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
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

export function forEachSummary(
  step: Extract<ExtensionScriptStep, { op: "forEach" }>,
  tRaw: (key: string) => string,
  sourceInvalid = false,
): ReactNode {
  const sourceLabel = forEachSourceLabel(step, tRaw);
  return (
    <SummaryGroup>
      <span>{tRaw("workspace.scripts.studio.forEachPrefix")}</span>
      {summarySpace}
      <span
        className={sourceInvalid ? "is-scope-invalid" : undefined}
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
): ReactNode {
  // Captured before the switch below narrows `step` to never, so the fallback keeps
  // naming an operation a future step grows without waiting for an exhaustive branch.
  const unknownOp: string = step.op;
  if (step.op === "assign") {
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
          className={`redux-script-semantic-target${scopeInvalid ? " is-scope-invalid" : ""}`}
          translate="no"
        >
          {targetExpression ? (
            <ExpressionPreview
              value={targetExpression as unknown as StepAssignmentValue}
              variable={variable}
              memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
              propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
            />
          ) : (
            "?"
          )}
        </span>
        {summarySpace}
        <span>{tRaw("workspace.scripts.studio.assign.propertyTo")}</span>
        {summarySpace}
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
          <code className="redux-script-syntax" translate="no">
            <ExpressionPreview
              value={step.value}
              variable={variable}
              memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
              propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
            />
          </code>
        )}
      </SummaryGroup>
    );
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
          {String(step.count)}
        </span>
        {summarySpace}
        <span>{tRaw("workspace.scripts.studio.repeatSuffix")}</span>
      </SummaryGroup>
    );
  }
  if (step.op === "forEach") {
    return forEachSummary(step, tRaw, expressionTypeInvalid);
  }
  if (step.op === "notice") {
    return (
      <SummaryGroup>
        <span>{tRaw("workspace.scripts.studio.node.notice")}</span>
        {summarySpace}
        <span className="redux-script-token-literal" translate="no">
          {typeof step.message === "string" ? step.message : step.message.key}
        </span>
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
          {step.name} ={" "}
          <ExpressionPreview
            value={step.value}
            variable="note"
            memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
            propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
          />
        </code>
      </SummaryGroup>
    );
  }
  if (step.op === "for") {
    return (
      <SummaryGroup>
        <span>{tRaw("workspace.scripts.studio.node.for")}</span>
        {summarySpace}
        <code className="redux-script-code-label" translate="no">
          {step.variable} ={" "}
          <ExpressionPreview
            value={step.from}
            variable="note"
            memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
            propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
          />
          …
          <ExpressionPreview
            value={step.to}
            variable="note"
            memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
            propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
          />
          {step.step !== undefined ? (
            <>
              {", += "}
              <ExpressionPreview
                value={step.step}
                variable="note"
                memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
                propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
              />
            </>
          ) : null}
        </code>
      </SummaryGroup>
    );
  }
  if (step.op === "while") {
    return (
      <SummaryGroup>
        <span>{tRaw("workspace.scripts.studio.node.while")}</span>
        {summarySpace}
        <code className="redux-script-code-label" translate="no">
          <ExpressionPreview
            value={step.condition}
            variable="note"
            memberJoinLabel={tRaw("workspace.scripts.studio.expression.memberJoin")}
            propertySuffixLabel={tRaw("workspace.scripts.studio.expression.propertySuffix")}
          />
        </code>
        {step.maxIterations !== undefined ? (
          <>
            {summarySpace}
            <span className="redux-script-summary-muted" translate="no">
              (≤ {step.maxIterations})
            </span>
          </>
        ) : null}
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
  } = {},
): ReactNode {
  if (step.op === "assign") {
    return assignmentNodeSummary(
      step,
      tRaw,
      options.targetInvalid ?? options.scopeInvalid ?? false,
      options.expressionInvalid ?? false,
    );
  }
  return nodeSummary(
    step,
    tRaw,
    options.scopeInvalid ?? false,
    options.expressionTypeInvalid ?? false,
  );
}

/** Render the translucent preview that follows the pointer during a native step drag. */
export function ScriptDragGhost({
  step,
  width,
  height,
  position,
  sourceElement,
  dragCount = 1,
}: {
  step: ExtensionScriptStep;
  width: number;
  height: number;
  position: DragGhostPosition | null;
  sourceElement: HTMLElement | null;
  dragCount?: number;
}) {
  const { t, tRaw } = useTranslation();
  const cloneHost = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const host = cloneHost.current;
    if (!host) {
      return;
    }
    if (!sourceElement) {
      return;
    }
    host.replaceChildren();
    const clone = sourceElement.cloneNode(true) as HTMLElement;
    clone.classList.remove("is-dragging");
    // Keep the clone on the source node's single-line geometry. The canvas
    // transform already supplies the rendered scale; a second max-width rule
    // here would reflow text and make a one-line source look like two rows.
    clone.style.width = "100%";
    clone.style.maxWidth = "none";
    clone.style.boxSizing = "border-box";
    clone
      .querySelectorAll<HTMLElement>(".redux-script-step-surface, .redux-script-flow-node")
      .forEach((element) => {
        element.style.maxWidth = "none";
        element.style.width = "max-content";
        element.style.whiteSpace = "nowrap";
      });
    clone.querySelectorAll<HTMLElement>(".redux-script-summary-group").forEach((element) => {
      // Keep the original inline text layout so authored spaces remain visible.
      element.style.display = "inline";
      element.style.whiteSpace = "nowrap";
    });
    clone.querySelectorAll<HTMLElement>("[data-script-step-id]").forEach((element) => {
      element.removeAttribute("data-script-step-id");
    });
    clone.querySelectorAll<HTMLElement>(".is-dragging").forEach((element) => {
      element.classList.remove("is-dragging");
    });
    host.appendChild(clone);
    return () => {
      host.replaceChildren();
    };
  }, [sourceElement]);
  return (
    <div
      className="redux-script-drag-overlay redux-script-drag-ghost"
      data-script-drag-ghost
      aria-hidden="true"
      style={{
        width: `${width}px`,
        minHeight: `${height}px`,
        transform: position ? `translate3d(${position.x}px, ${position.y}px, 0)` : undefined,
      }}
    >
      <div className="redux-script-drag-ghost-content" ref={cloneHost}>
        {!sourceElement && <StepVisual step={step} tRaw={tRaw} />}
      </div>
      {dragCount > 1 && (
        <span className="redux-script-drag-multi-badge">
          {t("workspace.scripts.studio.drag.multiBadge" as never, { count: dragCount })}
        </span>
      )}
    </div>
  );
}

/** Render the shared compact card used by both a live step and its drag ghost. */
export function StepVisual({
  step,
  tRaw,
  scopeInvalid = false,
  className = "",
}: {
  step: ExtensionScriptStep;
  tRaw: (key: string) => string;
  scopeInvalid?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`redux-script-block ${className}${scopeInvalid ? " is-scope-invalid" : ""}`}
      data-step-visual-root="true"
    >
      <Button variant="plain" className="redux-script-flow-node">
        {nodeSummary(step, tRaw, scopeInvalid)}
      </Button>
    </div>
  );
}
