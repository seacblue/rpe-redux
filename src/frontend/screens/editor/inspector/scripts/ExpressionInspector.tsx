/**
 * Four-layer AST property sheet inspector for the selected expression node.
 *
 * Displays: (1) node type title + human description, (2) left-label / right-field
 * editable properties plus read-only type/writability/origin metadata, (3) quick-fill
 * actions for empty slots so no slot can become a dead end, and (4) dynamic semantic
 * summary with clickable child-part navigation chips and parent-up control.
 */
/* eslint-disable max-lines -- one focused four-layer property sheet covering all canonical expression node kinds. */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { FormattedScriptDiagnostic } from "../../../../../core/scripts/compiler/diagnosticMessages.ts";
import { localizeTypeDescription } from "../../../../../core/scripts/compiler/diagnosticMessages.ts";
import type { EntityTargetCandidate } from "../../../../../core/scripts/compiler/entityTargets.ts";
import type { SemanticTargetRef } from "../../../../../core/scripts/compiler/ast.ts";
import {
  expressionRegistry,
  type ExpressionMethodSnapshot,
} from "../../../../../core/scripts/expressionRegistry.ts";
import { formulaMathArity, isFormulaMath } from "../../../../../core/scripts/formulaMath.ts";
import { extensionCatalogKey, type ExtensionText } from "../../../../../core/scripts/i18n.ts";
import { binaryExpression, unaryExpression } from "../../../../../core/scripts/scriptBlocks.ts";
import {
  inferStepValueType,
  isArrayStepValueType,
  stepArrayElement,
  stepMethodReceiver,
  type StepAssignmentValue,
  type StepBinaryOperator,
  type StepMethodExpression,
  type StepScopeBinding,
  type StepUnaryOperator,
  type StepValueType,
} from "../../../../../core/scripts/steps.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  EXPRESSION_NUMERIC_METHOD_GROUPS,
  EXPRESSION_NUMERIC_METHOD_NAMES,
} from "./expressionMethodCatalog.ts";
import { NumberListEditor } from "./NumberListEditor.tsx";
import { eventFields, lineFields, metadataFields, noteFields } from "./scriptEditorOperations.tsx";
import {
  argumentPathPart,
  describeExpressionNode,
  effectiveMethodArgs,
  expressionValueKind,
  formatExpressionFormula,
  isBeatValue,
  isEmptyExpression,
  itemPathPart,
  resolveExpressionResultType,
  type ExpressionDraftValue,
  type ExpressionPath,
} from "./scriptExpressionEditorModel.ts";

type Variable = "line" | "note" | "event";
type BindingInfo = StepScopeBinding;

const NUMERIC_METHODS = EXPRESSION_NUMERIC_METHOD_NAMES;

const STRING_METHODS = [
  "concat",
  "toUpperCase",
  "toLowerCase",
  "trim",
  "includes",
  "startsWith",
  "endsWith",
  "slice",
  "replace",
  "count",
  "random",
] as const;

const COLLECTION_METHODS = ["count", "min", "max", "sum", "filter", "map"] as const;
const TYPE_PREDICATE_METHODS = ["isNumber"] as const;

const BINARY_OPERATOR_OPTIONS: readonly {
  readonly op: StepBinaryOperator;
  readonly label: string;
}[] = [
  { op: "add", label: "+" },
  { op: "subtract", label: "−" },
  { op: "multiply", label: "×" },
  { op: "divide", label: "÷" },
  { op: "modulo", label: "%" },
  { op: "equal", label: "===" },
  { op: "notEqual", label: "!==" },
  { op: "less", label: "<" },
  { op: "lessOrEqual", label: "≤" },
  { op: "greater", label: ">" },
  { op: "greaterOrEqual", label: "≥" },
  { op: "and", label: "&&" },
  { op: "or", label: "||" },
];

const READONLY_NOTE_FIELDS = ["id", "lineId", "lineIndex"] as const;
const READONLY_EVENT_FIELDS = ["id", "lineId", "lineIndex", "eventType", "layer"] as const;
const READONLY_LINE_FIELDS = [
  "id",
  "index",
  "notes",
  "events",
  "name",
  "bpmFactor",
  "width",
  "height",
  "alpha",
  "angle",
  "speed",
] as const;
const READONLY_METADATA_FIELDS = ["numOfNotes"] as const;
const TRIGGER_PROPERTY_NAMES: readonly string[] = [
  "kind",
  "text",
  "number",
  "tokens",
  "key",
  "phase",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function updateRecord(
  value: ExpressionDraftValue,
  patch: Record<string, unknown>,
): ExpressionDraftValue {
  return { ...(isRecord(value) ? value : {}), ...patch } as ExpressionDraftValue;
}

function numberText(value: ExpressionDraftValue): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function defaultArgsForNumericMethod(methodName: string): readonly StepAssignmentValue[] {
  if (methodName === "random") {
    return [0, 1];
  }
  if (methodName === "clamp") {
    return [0, 1];
  }
  if (methodName === "lerp") {
    return [1, 0.5];
  }
  if (methodName === "pow") {
    return [2];
  }
  if (methodName === "mod") {
    return [1];
  }
  if (methodName === "min" || methodName === "max") {
    return [0];
  }
  if (isFormulaMath(methodName)) {
    return Array.from({ length: formulaMathArity[methodName] }, () => 0);
  }
  return [];
}

function defaultArgsForStringMethod(methodName: string): readonly StepAssignmentValue[] {
  switch (methodName) {
    case "concat":
    case "includes":
    case "startsWith":
    case "endsWith":
      return [""];
    case "slice":
      return [0, 1];
    case "replace":
      return ["", ""];
    case "random":
      return [0, 1];
    default:
      return [];
  }
}

function resolveExtensionLabel(
  owner: string,
  label: ExtensionText | undefined,
  fallback: string,
  tRaw: (key: string, params?: Readonly<Record<string, string | number>>) => string,
): string {
  if (!label) {
    return fallback;
  }
  if (typeof label === "string") {
    return label;
  }
  const qualified = extensionCatalogKey(owner, label.key);
  const translated = tRaw(qualified, label.params);
  if (translated !== qualified) {
    return translated;
  }
  const direct = tRaw(label.key, label.params);
  return direct !== label.key ? direct : fallback;
}

function targetRefKey(ref: SemanticTargetRef): string {
  switch (ref.mode) {
    case "binding":
      return `binding:${ref.name}`;
    case "param":
      return `param:${ref.name}`;
    case "selection":
      return `selection:${ref.entity}:${ref.index ?? 0}`;
    case "lineByIndex":
      return `lineByIndex:${ref.index}`;
    case "lineByName":
      return `lineByName:${ref.name}`;
  }
}

function formatTargetCandidateLabel(
  candidate: EntityTargetCandidate,
  tRaw: (key: string, params?: Readonly<Record<string, string | number>>) => string,
): string {
  const ref = candidate.ref;
  switch (ref.mode) {
    case "binding":
      return ref.name;
    case "param":
      return tRaw("workspace.scripts.studio.editor.target.param", { name: ref.name });
    case "selection": {
      const entityPlural =
        ref.entity === "line" ? "lines" : ref.entity === "note" ? "notes" : "events";
      return tRaw("workspace.scripts.studio.editor.target.selection", {
        entity: tRaw(`workspace.scripts.studio.entity.${entityPlural}`),
      });
    }
    case "lineByIndex":
      return candidate.label
        ? tRaw("workspace.scripts.studio.editor.target.lineIndexNamed", {
            index: ref.index,
            name: candidate.label,
          })
        : tRaw("workspace.scripts.studio.editor.target.lineIndex", { index: ref.index });
    case "lineByName":
      return tRaw("workspace.scripts.studio.editor.target.lineName", { name: ref.name });
  }
}

function PropertyRow({
  label,
  readOnlyValue,
  children,
}: {
  label: string;
  readOnlyValue?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`redux-script-expression-prop-row${readOnlyValue ? " is-readonly-meta" : ""}`}>
      <span className="redux-script-expression-prop-label">{label}</span>
      <div className="redux-script-expression-prop-field">{children}</div>
    </div>
  );
}

function BeatInspector({
  value,
  readOnly,
  onChange,
  onValidityChange,
}: {
  value: ExpressionDraftValue;
  readOnly: boolean;
  onChange(value: ExpressionDraftValue): void;
  onValidityChange?: (valid: boolean, error?: string | null) => void;
}) {
  const { t } = useTranslation();
  const beat = isBeatValue(value) ? value : ([0, 0, 1] as const);
  const [draft, setDraft] = useState<readonly [string, string, string]>(() => [
    String(beat[0]),
    String(beat[1]),
    String(beat[2]),
  ]);
  const committed = useRef(beat.join(","));

  useEffect(() => {
    const next = isBeatValue(value) ? value : ([0, 0, 1] as const);
    const key = next.join(",");
    if (committed.current === key) {
      return;
    }
    committed.current = key;
    setDraft([String(next[0]), String(next[1]), String(next[2])]);
  }, [value]);

  const parsedParts = draft.map((part) => {
    const trimmed = part.trim();
    if (!trimmed) {
      return null;
    }
    const numeric = Number(trimmed);
    return Number.isInteger(numeric) ? numeric : null;
  });

  const wholeValid = parsedParts[0] !== null;
  const numValid = parsedParts[1] !== null;
  const denValid = parsedParts[2] !== null && parsedParts[2] > 0;
  const invalidDenominatorMessage = t(
    "workspace.scripts.studio.expression.beatInvalidDenominator" as never,
  );
  const invalidNumberMessage = t("workspace.scripts.studio.expression.numberListInvalid" as never);
  const errorMessage = !denValid
    ? invalidDenominatorMessage
    : !wholeValid || !numValid
      ? invalidNumberMessage
      : null;

  useEffect(() => {
    onValidityChange?.(errorMessage === null, errorMessage);
  }, [errorMessage, onValidityChange]);

  const labels = [
    t("workspace.scripts.studio.expression.beat.whole" as never),
    t("workspace.scripts.studio.expression.beat.numerator" as never),
    t("workspace.scripts.studio.expression.beat.denominator" as never),
  ] as const;

  const updatePart = (index: 0 | 1 | 2, text: string) => {
    const nextDraft: [string, string, string] = [draft[0], draft[1], draft[2]];
    nextDraft[index] = text;
    setDraft(nextDraft);
    const nextParsed = nextDraft.map((part) => {
      const trimmed = part.trim();
      if (!trimmed) {
        return null;
      }
      const numeric = Number(trimmed);
      return Number.isInteger(numeric) ? numeric : null;
    });
    if (
      nextParsed[0] !== null &&
      nextParsed[1] !== null &&
      nextParsed[2] !== null &&
      nextParsed[2] > 0
    ) {
      const next: [number, number, number] = [nextParsed[0], nextParsed[1], nextParsed[2]];
      committed.current = next.join(",");
      onChange(next);
    }
  };

  return (
    <div className="redux-script-expression-inspector-fields">
      <div className="redux-script-expression-inspector-fields is-beat">
        {([0, 1, 2] as const).map((index) => {
          const isValid = index === 0 ? wholeValid : index === 1 ? numValid : denValid;
          return (
            <Input
              key={labels[index]}
              value={draft[index]}
              type="text"
              inputMode="numeric"
              disabled={readOnly}
              aria-label={labels[index]}
              aria-invalid={!isValid}
              onChange={(event) => updatePart(index, event.currentTarget.value)}
            />
          );
        })}
      </div>
    </div>
  );
}

function BeatOffsetInspector({
  value,
  ownerPath,
  variable,
  readOnly,
  onChange,
  onSelectPath,
  onValidityChange,
}: {
  value: Record<string, unknown>;
  ownerPath: ExpressionPath;
  variable: Variable;
  readOnly: boolean;
  onChange(next: ExpressionDraftValue): void;
  onSelectPath?: (path: ExpressionPath) => void;
  onValidityChange?: (valid: boolean, error?: string | null) => void;
}) {
  const { t } = useTranslation();
  const baseValue = (value.value ?? [0, 0, 1]) as ExpressionDraftValue;
  const currentNum =
    typeof value.numerator === "number" && Number.isFinite(value.numerator) ? value.numerator : 1;
  const currentDen = value.denominator;
  const denMode: "number" | "division" | "lineCount" =
    currentDen === "division" ? "division" : currentDen === "lineCount" ? "lineCount" : "number";

  const [numEdit, setNumEdit] = useState<{ readonly base: number; readonly text: string } | null>(
    null,
  );
  const [denEdit, setDenEdit] = useState<{
    readonly base: number | "division" | "lineCount";
    readonly text: string;
  } | null>(null);
  const currentDenKey: number | "division" | "lineCount" =
    currentDen === "division" || currentDen === "lineCount"
      ? currentDen
      : typeof currentDen === "number" && Number.isFinite(currentDen)
        ? currentDen
        : 4;
  const numDraft = numEdit?.base === currentNum ? numEdit.text : String(currentNum);
  const denDraft =
    denEdit?.base === currentDenKey
      ? denEdit.text
      : typeof currentDen === "number" && Number.isFinite(currentDen)
        ? String(currentDen)
        : "4";

  const numParsed =
    numDraft.trim() !== "" && Number.isFinite(Number(numDraft)) ? Number(numDraft) : null;
  const denParsed =
    denMode !== "number"
      ? 1
      : denDraft.trim() !== "" && Number.isInteger(Number(denDraft)) && Number(denDraft) > 0
        ? Number(denDraft)
        : null;

  const invalidNumMsg = t("workspace.scripts.studio.expression.numberListInvalid" as never);
  const invalidDenMsg = t("workspace.scripts.studio.expression.beatInvalidDenominator" as never);
  const errorMessage =
    numParsed === null ? invalidNumMsg : denParsed === null ? invalidDenMsg : null;

  useEffect(() => {
    onValidityChange?.(errorMessage === null, errorMessage);
  }, [errorMessage, onValidityChange]);

  return (
    <>
      <PropertyRow label={t("workspace.scripts.studio.expression.path.beatValue" as never)}>
        <div className="redux-script-expression-slot-inline">
          <code translate="no">{formatExpressionFormula(baseValue, variable)}</code>
          {onSelectPath && (
            <Button
              size="sm"
              density="compact"
              variant="outlined"
              onClick={() => onSelectPath([...ownerPath, "beatValue"])}
            >
              {t("workspace.scripts.studio.expression.editing" as never)}
            </Button>
          )}
        </div>
      </PropertyRow>
      <PropertyRow label={t("workspace.scripts.studio.expression.path.numerator" as never)}>
        <Input
          className="redux-script-expression-inspector-input"
          type="text"
          inputMode="numeric"
          value={numDraft}
          disabled={readOnly}
          aria-invalid={numParsed === null}
          aria-label={t("workspace.scripts.studio.expression.numerator" as never)}
          onChange={(event) => {
            const raw = event.currentTarget.value;
            const parsed = Number(raw.trim());
            if (raw.trim() !== "" && Number.isFinite(parsed)) {
              setNumEdit({ base: parsed, text: raw });
              onChange(updateRecord(value as ExpressionDraftValue, { numerator: parsed }));
            } else {
              setNumEdit({ base: currentNum, text: raw });
            }
          }}
        />
      </PropertyRow>
      <PropertyRow label={t("workspace.scripts.studio.expression.path.denominator" as never)}>
        <div className="redux-script-expression-inspector-fields">
          <Select
            className="redux-script-expression-inspector-input"
            value={denMode}
            disabled={readOnly}
            aria-invalid={denMode === "number" && denParsed === null}
            aria-label={t("workspace.scripts.studio.expression.path.denominator" as never)}
            onChange={(event) => {
              const nextMode = event.currentTarget.value as "number" | "division" | "lineCount";
              if (nextMode === "division" || nextMode === "lineCount") {
                setDenEdit(null);
                onChange(updateRecord(value as ExpressionDraftValue, { denominator: nextMode }));
              } else {
                const parsed = Number(denDraft.trim());
                const safeDen = Number.isInteger(parsed) && parsed > 0 ? parsed : 4;
                setDenEdit({ base: safeDen, text: String(safeDen) });
                onChange(updateRecord(value as ExpressionDraftValue, { denominator: safeDen }));
              }
            }}
          >
            <option value="number">
              {t("workspace.scripts.studio.expression.denominatorMode.number" as never)}
            </option>
            <option value="division">
              {t("workspace.scripts.studio.expression.denominatorMode.division" as never)}
            </option>
            <option value="lineCount">
              {t("workspace.scripts.studio.expression.denominatorMode.lineCount" as never)}
            </option>
          </Select>
          {denMode === "number" && (
            <Input
              className="redux-script-expression-inspector-input"
              type="text"
              inputMode="numeric"
              value={denDraft}
              disabled={readOnly}
              aria-invalid={denParsed === null}
              aria-label={t("workspace.scripts.studio.expression.beat.denominator" as never)}
              onChange={(event) => {
                const raw = event.currentTarget.value;
                const parsed = Number(raw.trim());
                if (raw.trim() !== "" && Number.isInteger(parsed) && parsed > 0) {
                  setDenEdit({ base: parsed, text: raw });
                  onChange(updateRecord(value as ExpressionDraftValue, { denominator: parsed }));
                } else {
                  setDenEdit({ base: currentDenKey, text: raw });
                }
              }}
            />
          )}
        </div>
      </PropertyRow>
    </>
  );
}

/** Props for the four-layer AST property sheet inspector. */
export interface ExpressionInspectorProps {
  value: ExpressionDraftValue;
  rootValue?: ExpressionDraftValue;
  selectedPath?: ExpressionPath;
  variable: Variable;
  mode?: "value" | "target" | "predicate";
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  parameterNames?: readonly string[];
  targetCandidates?: readonly EntityTargetCandidate[];
  diagnostics?: readonly FormattedScriptDiagnostic[];
  readOnly: boolean;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  onChange(value: ExpressionDraftValue): void;
  onSelectPath?: (path: ExpressionPath) => void;
  onValidityChange?: (valid: boolean, error?: string | null) => void;
}

/** Render the four-layer AST property sheet for the currently selected expression node. */
export function ExpressionInspector({
  value,
  rootValue,
  selectedPath = [],
  variable,
  mode = "value",
  bindings,
  variables,
  variableTypes = new Map(),
  parameterNames = [],
  targetCandidates = [],
  readOnly,
  validObjectIds,
  onChange,
  onSelectPath,
  onValidityChange,
}: ExpressionInspectorProps) {
  const { t, tRaw } = useTranslation();
  const registeredFields = useSyncExternalStore(
    expressionRegistry.subscribe,
    () => expressionRegistry.snapshot().fields,
    () => expressionRegistry.snapshot().fields,
  );
  const registeredMethods = useSyncExternalStore(
    expressionRegistry.subscribe,
    () => expressionRegistry.snapshot().methods,
    () => expressionRegistry.snapshot().methods,
  );
  const registeredInlineVariables = useSyncExternalStore(
    expressionRegistry.subscribe,
    () => expressionRegistry.snapshot().inlineVariables,
    () => expressionRegistry.snapshot().inlineVariables,
  );

  const kind = expressionValueKind(value);
  const ownerPath = selectedPath.at(-1) === "memberName" ? selectedPath.slice(0, -1) : selectedPath;
  const bindingTypes = useMemo(
    () => new Map(bindings.map((binding) => [binding.name, binding.object] as const)),
    [bindings],
  );
  const descriptor = useMemo(
    () =>
      describeExpressionNode(rootValue ?? value, selectedPath, {
        variable,
        mode,
        bindings,
        variables,
        variableTypes,
      }),
    [bindings, mode, rootValue, selectedPath, value, variable, variableTypes, variables],
  );

  const [numberDraft, setNumberDraft] = useState(() => numberText(value));
  const publishedNumber = useRef<string | null>(null);
  useEffect(() => {
    const next = numberText(value);
    if (publishedNumber.current === next) {
      publishedNumber.current = null;
      return;
    }
    setNumberDraft(next);
  }, [value]);

  const numberDraftInvalid =
    kind === "literal-number" &&
    (numberDraft.trim() === "" || !Number.isFinite(Number(numberDraft)));
  const invalidNumberMessage = t("workspace.scripts.studio.expression.numberListInvalid" as never);

  useEffect(() => {
    if (kind === "literal-number") {
      onValidityChange?.(!numberDraftInvalid, numberDraftInvalid ? invalidNumberMessage : null);
    } else if (kind !== "literal-beat" && kind !== "numberList" && kind !== "beatOffset") {
      onValidityChange?.(true, null);
    }
  }, [invalidNumberMessage, kind, numberDraftInvalid, onValidityChange]);

  const sourceLabel = (() => {
    switch (descriptor.sourceKind) {
      case "loop":
        return t("workspace.scripts.studio.expression.sourceLoop" as never);
      case "script":
        return t("workspace.scripts.studio.expression.sourceScript" as never);
      case "context":
        return t("workspace.scripts.studio.expression.sourceContext" as never);
      case "extension":
        return t("workspace.scripts.studio.expression.sourceExtension" as never, {
          owner: descriptor.sourceOwner ?? "extension",
        });
      case "parameter":
        return t("workspace.scripts.studio.expression.parameter" as never);
      case "literal":
        return t("workspace.scripts.studio.expression.fillLiteral" as never);
      default:
        return "";
    }
  })();

  const renderHeader = () => (
    <div className="redux-script-expression-sheet-header">
      <div className="redux-script-expression-sheet-title-row">
        <span className="redux-script-expression-node-badge">
          {t(descriptor.titleKey as never)}
        </span>
        {descriptor.navigation.parentPath !== null && onSelectPath && (
          <Button
            size="sm"
            density="compact"
            variant="plain"
            className="redux-script-expression-parent-btn"
            onClick={() => onSelectPath(descriptor.navigation.parentPath!)}
          >
            <Icon name="chevronUp" size={12} />
            {t("workspace.scripts.studio.expression.parentUp" as never)}
          </Button>
        )}
      </div>
      <p className="redux-script-expression-sheet-desc">{t(descriptor.descriptionKey as never)}</p>
    </div>
  );

  if (kind === "empty" || isEmptyExpression(value)) {
    const firstBinding = bindings[0];
    const firstVariable = variables[0];
    const firstParam = parameterNames[0];
    return (
      <div className="redux-script-expression-inspector is-empty">
        {renderHeader()}
        <div className="redux-script-expression-fill-panel">
          <span className="redux-script-expression-fill-heading">
            {t("workspace.scripts.studio.expression.fillSlotTitle" as never)}
          </span>
          <div className="redux-script-expression-fill-group">
            <span className="redux-script-expression-prop-label">
              {t("workspace.scripts.studio.expression.fillLiteral" as never)}
            </span>
            <div className="redux-script-expression-chip-row">
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange(0)}
              >
                {t("workspace.scripts.studio.expression.literal-number" as never)}
              </Button>
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange("")}
              >
                {t("workspace.scripts.studio.expression.literal-string" as never)}
              </Button>
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange(false)}
              >
                {t("workspace.scripts.studio.expression.literal-boolean" as never)}
              </Button>
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange([0, 0, 1])}
              >
                {t("workspace.scripts.studio.expression.literal-beat" as never)}
              </Button>
            </div>
          </div>
          <div className="redux-script-expression-fill-group is-reference-scope">
            <span className="redux-script-expression-prop-label">
              {t("workspace.scripts.studio.expression.fillScope" as never)}
            </span>
            <div className="redux-script-expression-chip-row">
              {firstBinding && (
                <Button
                  className="redux-script-expression-fill-chip is-binding"
                  size="sm"
                  density="compact"
                  variant="outlined"
                  disabled={readOnly}
                  onClick={() => onChange({ kind: "identifier", name: firstBinding.name })}
                >
                  {firstBinding.name}
                </Button>
              )}
              {firstVariable && (
                <Button
                  className="redux-script-expression-fill-chip is-variable"
                  size="sm"
                  density="compact"
                  variant="outlined"
                  disabled={readOnly}
                  onClick={() => onChange({ kind: "variable", name: firstVariable })}
                >
                  {firstVariable}
                </Button>
              )}
              {firstParam && (
                <Button
                  className="redux-script-expression-fill-chip is-parameter"
                  size="sm"
                  density="compact"
                  variant="outlined"
                  disabled={readOnly}
                  onClick={() => onChange({ parameter: firstParam })}
                >
                  {`params.${firstParam}`}
                </Button>
              )}
            </div>
          </div>
          <div className="redux-script-expression-fill-group is-reference-constants">
            <span className="redux-script-expression-prop-label">
              {t("workspace.scripts.studio.expression.constants" as never)}
            </span>
            <div className="redux-script-expression-chip-row">
              <Button
                className="redux-script-expression-fill-chip is-selection"
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange({ kind: "selection" })}
              >
                selection
              </Button>
              <Button
                className="redux-script-expression-fill-chip is-chart"
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange({ kind: "chart" })}
              >
                chart
              </Button>
              <Button
                className="redux-script-expression-fill-chip is-metadata"
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange({ kind: "metadata" })}
              >
                metadata
              </Button>
              <Button
                className="redux-script-expression-fill-chip is-trigger"
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange({ kind: "trigger" })}
              >
                trigger
              </Button>
              <Button
                className="redux-script-expression-fill-chip is-trigger"
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() =>
                  onChange({ kind: "member", receiver: { kind: "trigger" }, name: "number" })
                }
              >
                trigger.number
              </Button>
              <Button
                className="redux-script-expression-fill-chip is-trigger"
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() =>
                  onChange({ kind: "member", receiver: { kind: "trigger" }, name: "text" })
                }
              >
                trigger.text
              </Button>
            </div>
          </div>
          <div className="redux-script-expression-fill-group">
            <span className="redux-script-expression-prop-label">
              {t("workspace.scripts.studio.expression.fillOperation" as never)}
            </span>
            <div className="redux-script-expression-chip-row">
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange(binaryExpression("add", 0, 0))}
              >
                a + b
              </Button>
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange(binaryExpression("equal", 0, 0))}
              >
                a === b
              </Button>
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange(unaryExpression("negate", 0))}
              >
                −x
              </Button>
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() =>
                  onChange({ kind: "conditional", condition: false, whenTrue: 0, whenFalse: 0 })
                }
              >
                a ? b : c
              </Button>
            </div>
          </div>
          <div className="redux-script-expression-fill-group">
            <span className="redux-script-expression-prop-label">
              {t("workspace.scripts.studio.expression.fillFunction" as never)}
            </span>
            <div className="redux-script-expression-chip-row">
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() => onChange({ kind: "method", receiver: 0, method: "sin", args: [] })}
              >
                sin(x)
              </Button>
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() =>
                  onChange({ kind: "method", receiver: 0, method: "clamp", args: [0, 1] })
                }
              >
                clamp(...)
              </Button>
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() =>
                  onChange({ kind: "method", receiver: 0, method: "lerp", args: [1, 0.5] })
                }
              >
                lerp(...)
              </Button>
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                disabled={readOnly}
                onClick={() =>
                  onChange({ kind: "beatOffset", value: [0, 0, 1], numerator: 1, denominator: 4 })
                }
              >
                {t("workspace.scripts.studio.expression.fillBeatOffset" as never)}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  let propertyRows: ReactNode;

  if (kind === "literal-number") {
    const commitNumber = () => {
      const trimmed = numberDraft.trim();
      if (!trimmed) {
        return;
      }
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) {
        publishedNumber.current = String(parsed);
        onChange(parsed);
      }
    };
    propertyRows = (
      <PropertyRow label={t("workspace.scripts.studio.expression.path.value" as never)}>
        <div className="redux-script-expression-inspector-fields">
          <Input
            className="redux-script-expression-inspector-input"
            type="text"
            inputMode="decimal"
            value={numberDraft}
            disabled={readOnly}
            aria-label={t("workspace.scripts.studio.expression.number" as never)}
            aria-invalid={numberDraftInvalid}
            onChange={(event) => {
              const raw = event.currentTarget.value;
              setNumberDraft(raw);
              const trimmed = raw.trim();
              const parsed = Number(trimmed);
              if (trimmed !== "" && Number.isFinite(parsed)) {
                publishedNumber.current = String(parsed);
                onChange(parsed);
              }
            }}
            onBlur={commitNumber}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitNumber();
              }
            }}
          />
        </div>
      </PropertyRow>
    );
  } else if (kind === "numberList" && isRecord(value) && Array.isArray(value.items)) {
    propertyRows = (
      <PropertyRow label={t("workspace.scripts.studio.expression.numberList" as never)}>
        <NumberListEditor
          items={value.items as readonly number[]}
          readOnly={readOnly}
          onValidityChange={onValidityChange}
          onChange={(items) => onChange({ kind: "numberList", items })}
        />
      </PropertyRow>
    );
  } else if (kind === "literal-string") {
    propertyRows = (
      <PropertyRow label={t("workspace.scripts.studio.expression.path.value" as never)}>
        <Input
          className="redux-script-expression-inspector-input"
          value={typeof value === "string" ? value : ""}
          disabled={readOnly}
          aria-label={t("workspace.scripts.studio.expression.string" as never)}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      </PropertyRow>
    );
  } else if (kind === "literal-boolean") {
    propertyRows = (
      <PropertyRow label={t("workspace.scripts.studio.expression.path.value" as never)}>
        <Select
          className="redux-script-expression-inspector-input"
          value={String(value)}
          disabled={readOnly}
          aria-label={t("workspace.scripts.studio.expression.boolean" as never)}
          onChange={(event) => onChange(event.currentTarget.value === "true")}
        >
          <option value="true">true</option>
          <option value="false">false</option>
        </Select>
      </PropertyRow>
    );
  } else if (kind === "literal-beat") {
    propertyRows = (
      <PropertyRow label={t("workspace.scripts.studio.expression.beat" as never)}>
        <BeatInspector
          value={value}
          readOnly={readOnly}
          onChange={onChange}
          onValidityChange={onValidityChange}
        />
      </PropertyRow>
    );
  } else if (kind === "parameter" && isRecord(value)) {
    const paramName = String(value.parameter ?? value.expression ?? "");
    const knownParam = parameterNames.includes(paramName);
    propertyRows = (
      <PropertyRow label={t("workspace.scripts.studio.expression.parameter" as never)}>
        {parameterNames.length > 0 ? (
          <Select
            className="redux-script-expression-inspector-input"
            value={paramName}
            disabled={readOnly}
            aria-invalid={!knownParam && Boolean(paramName)}
            aria-label={t("workspace.scripts.studio.expression.parameter" as never)}
            onChange={(event) => onChange({ parameter: event.currentTarget.value })}
          >
            {!knownParam && (
              <option value={paramName} translate="no">
                {paramName}
              </option>
            )}
            {parameterNames.map((candidate) => (
              <option key={candidate} value={candidate} translate="no">
                {candidate}
              </option>
            ))}
          </Select>
        ) : (
          <Input
            className="redux-script-expression-inspector-input"
            value={paramName}
            disabled={readOnly}
            aria-invalid={!knownParam && Boolean(paramName)}
            aria-label={t("workspace.scripts.studio.expression.parameter" as never)}
            onChange={(event) => onChange({ parameter: event.currentTarget.value })}
          />
        )}
      </PropertyRow>
    );
  } else if (kind === "binding" && isRecord(value)) {
    const name = String(value.name ?? "");
    const object = value.object === "lines" || value.object === "events" ? value.object : "notes";
    const selectedBinding =
      bindings.find((binding) => binding.name === name && binding.object === object) ??
      bindings.find((binding) => binding.name === name);
    const bindingInvalid = selectedBinding === undefined;
    const selectValue = selectedBinding
      ? `${selectedBinding.name}:${selectedBinding.object}`
      : `${name}:${object}`;
    propertyRows = (
      <PropertyRow label={t("workspace.scripts.studio.expression.binding" as never)}>
        <div className="redux-script-expression-inspector-fields">
          <Select
            className="redux-script-expression-inspector-input"
            value={selectValue}
            disabled={readOnly}
            aria-invalid={bindingInvalid}
            aria-label={t("workspace.scripts.studio.expression.binding" as never)}
            onChange={(event) => {
              const next = bindings.find(
                (binding) => `${binding.name}:${binding.object}` === event.currentTarget.value,
              );
              if (next) {
                onChange({ kind: "binding", name: next.name, object: next.object });
              }
            }}
          >
            {bindingInvalid && (
              <option value={selectValue} translate="no">
                {name}
              </option>
            )}
            {bindings.map((binding) => (
              <option
                key={`${binding.name}:${binding.object}`}
                value={`${binding.name}:${binding.object}`}
                translate="no"
              >
                {binding.name}
              </option>
            ))}
          </Select>
        </div>
      </PropertyRow>
    );
  } else if ((kind === "variable" || kind === "identifier") && isRecord(value)) {
    const name = String(value.name ?? "");
    const builtinConstants = ["selection", "chart", "metadata", "trigger"] as const;
    const scopeNames = [
      ...new Set([
        ...bindings.map((binding) => binding.name),
        ...variables,
        ...builtinConstants,
        ...registeredInlineVariables.map((item) => item.name),
      ]),
    ];
    const isResolved = scopeNames.includes(name);
    propertyRows = (
      <PropertyRow label={t("workspace.scripts.studio.expression.variable" as never)}>
        <div className="redux-script-expression-inspector-fields">
          <Select
            className="redux-script-expression-inspector-input"
            value={name}
            disabled={readOnly}
            aria-invalid={!isResolved}
            aria-label={t("workspace.scripts.studio.expression.variable" as never)}
            onChange={(event) => {
              const nextName = event.currentTarget.value;
              if (
                nextName === "selection" ||
                nextName === "chart" ||
                nextName === "metadata" ||
                nextName === "trigger"
              ) {
                onChange({ kind: nextName });
                return;
              }
              onChange({ kind: kind === "identifier" ? "identifier" : "variable", name: nextName });
            }}
          >
            {!isResolved && (
              <option value={name} translate="no">
                {name}
              </option>
            )}
            {scopeNames.map((scopeName) => (
              <option value={scopeName} key={scopeName} translate="no">
                {scopeName}
              </option>
            ))}
          </Select>
        </div>
      </PropertyRow>
    );
  } else if (kind === "inlineVariable" && isRecord(value)) {
    const extension = isRecord(value.extension) ? value.extension : undefined;
    const owner = String(extension?.owner ?? "");
    const id = String(extension?.id ?? "");
    const currentKey = `${owner}:${id}`;
    const selectedInline = registeredInlineVariables.find(
      (item) => item.ref.owner === owner && item.ref.id === id,
    );
    const inlineInvalid = selectedInline === undefined;
    propertyRows = (
      <PropertyRow label={t("workspace.scripts.studio.expression.inlineVariables" as never)}>
        <Select
          className="redux-script-expression-inspector-input"
          value={currentKey}
          disabled={readOnly}
          aria-invalid={inlineInvalid}
          aria-label={t("workspace.scripts.studio.expression.inlineVariables" as never)}
          onChange={(event) => {
            const next = registeredInlineVariables.find(
              (item) => `${item.ref.owner}:${item.ref.id}` === event.currentTarget.value,
            );
            if (next) {
              onChange({ kind: "inlineVariable", name: next.name, extension: next.ref });
            }
          }}
        >
          {inlineInvalid && (
            <option value={currentKey} translate="no">
              {String(value.name ?? currentKey)}
            </option>
          )}
          {registeredInlineVariables.map((item) => (
            <option
              value={`${item.ref.owner}:${item.ref.id}`}
              key={`${item.ref.owner}:${item.ref.id}`}
            >
              {resolveExtensionLabel(item.ref.owner, item.label, item.name, tRaw)}
            </option>
          ))}
        </Select>
      </PropertyRow>
    );
  } else if (
    kind === "selection" ||
    kind === "chart" ||
    kind === "metadata" ||
    kind === "trigger"
  ) {
    const labelKey =
      kind === "chart"
        ? "workspace.scripts.studio.expression.chartConstant"
        : kind === "selection"
          ? "workspace.scripts.studio.expression.selectionConstant"
          : kind === "trigger"
            ? "workspace.scripts.studio.expression.triggerConstant"
            : "workspace.scripts.studio.expression.metadata";
    propertyRows = (
      <PropertyRow
        label={t("workspace.scripts.studio.expression.constants" as never)}
        readOnlyValue
      >
        <span
          className="redux-script-expression-inspector-input redux-script-expression-constant"
          aria-label={t("workspace.scripts.studio.expression.constants" as never)}
        >
          {t(labelKey as never)}
        </span>
      </PropertyRow>
    );
  } else if (kind === "target" && isRecord(value)) {
    const entity =
      value.entity === "line" || value.entity === "note" || value.entity === "event"
        ? value.entity
        : "line";
    const currentRef = isRecord(value.target)
      ? (value.target as unknown as SemanticTargetRef)
      : undefined;
    const currentKey = currentRef ? targetRefKey(currentRef) : "";
    const matchingCandidates = targetCandidates.filter((candidate) => candidate.entity === entity);
    const matched = matchingCandidates.find(
      (candidate) => targetRefKey(candidate.ref) === currentKey,
    );
    propertyRows = (
      <PropertyRow label={t("workspace.scripts.studio.expression.path.target" as never)}>
        {matchingCandidates.length > 0 ? (
          <Select
            className="redux-script-expression-inspector-input"
            value={matched ? currentKey : currentKey}
            disabled={readOnly}
            aria-label={t("workspace.scripts.studio.expression.target" as never)}
            onChange={(event) => {
              const next = matchingCandidates.find(
                (candidate) => targetRefKey(candidate.ref) === event.currentTarget.value,
              );
              if (next) {
                onChange({ kind: "target", entity: next.entity, target: next.ref });
              }
            }}
          >
            {!matched && currentKey && (
              <option value={currentKey} translate="no">
                {formatExpressionFormula(value, variable)}
              </option>
            )}
            {matchingCandidates.map((candidate) => {
              const key = targetRefKey(candidate.ref);
              return (
                <option key={key} value={key}>
                  {formatTargetCandidateLabel(candidate, tRaw)}
                </option>
              );
            })}
          </Select>
        ) : (
          <code translate="no">{formatExpressionFormula(value, variable)}</code>
        )}
      </PropertyRow>
    );
  } else if ((kind === "entityId" || kind === "object") && isRecord(value)) {
    const rawFamily = kind === "entityId" ? value.entity : value.object;
    const entityPlural =
      rawFamily === "lines" || rawFamily === "notes" || rawFamily === "events"
        ? rawFamily
        : "lines";
    const entitySingular =
      entityPlural === "lines" ? "line" : entityPlural === "notes" ? "note" : "event";
    const rawId = String(kind === "entityId" ? (value.value ?? "") : (value.id ?? ""));
    const idInvalid = validObjectIds !== undefined && !validObjectIds.has(rawId as ChartObjectId);
    const matchingCandidates = targetCandidates.filter(
      (candidate) => candidate.entity === entitySingular,
    );
    propertyRows = (
      <>
        <PropertyRow label={t("workspace.scripts.studio.expression.objectId" as never)}>
          <Input
            className="redux-script-expression-inspector-input"
            value={rawId}
            disabled={readOnly}
            aria-invalid={idInvalid}
            aria-label={t("workspace.scripts.studio.expression.objectId" as never)}
            onChange={(event) =>
              onChange({ kind: "entityId", entity: entityPlural, value: event.currentTarget.value })
            }
          />
        </PropertyRow>
        {matchingCandidates.length > 0 && (
          <PropertyRow label={t("workspace.scripts.studio.expression.target" as never)}>
            <Select
              className="redux-script-expression-inspector-input"
              value=""
              disabled={readOnly}
              aria-label={t("workspace.scripts.studio.expression.target" as never)}
              onChange={(event) => {
                const next = matchingCandidates.find(
                  (candidate) => targetRefKey(candidate.ref) === event.currentTarget.value,
                );
                if (next) {
                  onChange({ kind: "target", entity: next.entity, target: next.ref });
                }
              }}
            >
              <option value="">{t("workspace.scripts.studio.expression.target" as never)}</option>
              {matchingCandidates.map((candidate) => {
                const key = targetRefKey(candidate.ref);
                return (
                  <option key={key} value={key}>
                    {formatTargetCandidateLabel(candidate, tRaw)}
                  </option>
                );
              })}
            </Select>
          </PropertyRow>
        )}
      </>
    );
  } else if (kind === "member" && isRecord(value)) {
    const receiver = (value.receiver ?? { kind: "empty" }) as ExpressionDraftValue;
    const receiverRecord = isRecord(receiver) ? (receiver as Record<string, unknown>) : undefined;
    const receiverIsContext =
      receiverRecord?.kind === "selection" ||
      receiverRecord?.kind === "chart" ||
      receiverRecord?.kind === "trigger";
    const receiverType = inferStepValueType(
      receiver as StepAssignmentValue,
      variableTypes,
      bindingTypes,
    );
    const receiverIsArray = receiverType.kind === "array";

    const receiverObject = (() => {
      if (receiverRecord?.kind === "metadata") {
        return "metadata" as const;
      }
      if (receiverRecord?.kind === "binding" || receiverRecord?.kind === "object") {
        if (
          receiverRecord.object === "lines" ||
          receiverRecord.object === "notes" ||
          receiverRecord.object === "events"
        ) {
          return receiverRecord.object;
        }
      }
      if (receiverRecord?.kind === "identifier" || receiverRecord?.kind === "variable") {
        const bound = bindingTypes.get(String(receiverRecord.name ?? ""));
        if (bound) {
          return bound;
        }
      }
      if (receiverRecord?.kind === "target") {
        return receiverRecord.entity === "line"
          ? "lines"
          : receiverRecord.entity === "event"
            ? "events"
            : "notes";
      }
      if (receiverRecord?.kind === "entityId") {
        return receiverRecord.entity === "lines"
          ? "lines"
          : receiverRecord.entity === "events"
            ? "events"
            : "notes";
      }
      if (
        receiverRecord?.kind === "member" &&
        (receiverRecord.name === "lines" ||
          receiverRecord.name === "notes" ||
          receiverRecord.name === "events")
      ) {
        return receiverRecord.name;
      }
      if (isArrayStepValueType(receiverType)) {
        const elem = stepArrayElement(receiverType);
        if (elem) {
          return elem;
        }
      }
      return variable === "line" ? "lines" : variable === "event" ? "events" : "notes";
    })();

    const contextProperties: readonly string[] =
      receiverRecord?.kind === "chart"
        ? (["lines", "notes", "events", "bpmList", "division"] as const)
        : receiverRecord?.kind === "trigger"
          ? mode === "target"
            ? []
            : TRIGGER_PROPERTY_NAMES
          : (["lines", "notes", "events"] as const);

    const builtInFields: readonly string[] = receiverIsContext
      ? contextProperties
      : receiverObject === "metadata"
        ? mode === "target"
          ? metadataFields
          : [...metadataFields, ...READONLY_METADATA_FIELDS]
        : receiverObject === "lines"
          ? mode === "target"
            ? lineFields
            : [...lineFields, ...READONLY_LINE_FIELDS]
          : receiverObject === "events"
            ? mode === "target"
              ? eventFields
              : [...eventFields, ...READONLY_EVENT_FIELDS]
            : mode === "target"
              ? noteFields
              : [...noteFields, ...READONLY_NOTE_FIELDS];

    const memberExtensionFields =
      receiverObject === "metadata" || receiverIsContext
        ? []
        : registeredFields.filter(
            (field) =>
              field.object === receiverObject &&
              (mode !== "target" || field.writable !== false || field.write !== undefined),
          );

    const fieldOptions: readonly { readonly name: string; readonly label: string }[] =
      receiverIsArray && mode !== "target"
        ? []
        : [
            ...builtInFields.map((name) => ({ name, label: name })),
            ...memberExtensionFields
              .filter((field) => !builtInFields.includes(field.name))
              .map((field) => ({
                name: field.name,
                label: resolveExtensionLabel(field.ref.owner, field.label, field.name, tRaw),
              })),
          ];

    const currentName = String(value.name ?? "");
    const currentInOptions = fieldOptions.some((option) => option.name === currentName);
    const selectedExtField = memberExtensionFields.find((field) => field.name === currentName);
    const isInvalidTarget =
      mode === "target" &&
      selectedExtField !== undefined &&
      selectedExtField.writable === false &&
      selectedExtField.write === undefined;

    propertyRows = (
      <>
        <PropertyRow label={t("workspace.scripts.studio.expression.receiver" as never)}>
          <div className="redux-script-expression-slot-inline">
            <code translate="no">{formatExpressionFormula(receiver, variable)}</code>
            {onSelectPath && (
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                onClick={() => onSelectPath([...ownerPath, "receiver"])}
              >
                {t("workspace.scripts.studio.expression.editing" as never)}
              </Button>
            )}
          </div>
        </PropertyRow>
        <PropertyRow label={t("workspace.scripts.studio.expression.propertyName" as never)}>
          {fieldOptions.length === 0 ? (
            <code translate="no">{currentName}</code>
          ) : (
            <Select
              className="redux-script-expression-inspector-input"
              value={currentName}
              disabled={readOnly}
              aria-invalid={isInvalidTarget || !currentInOptions}
              aria-label={t("workspace.scripts.studio.expression.field" as never)}
              onChange={(event) => {
                const nextName = event.currentTarget.value;
                const nextField = receiverIsContext
                  ? undefined
                  : memberExtensionFields.find((field) => field.name === nextName);
                const nextRecord: Record<string, unknown> = {
                  ...(isRecord(value) ? value : {}),
                  name: nextName,
                };
                if (nextField) {
                  nextRecord.extension = nextField.ref;
                } else {
                  delete nextRecord.extension;
                }
                onChange(nextRecord as ExpressionDraftValue);
              }}
            >
              {!currentInOptions && currentName && (
                <option value={currentName} translate="no">
                  {currentName}
                </option>
              )}
              {fieldOptions.map((option) => (
                <option value={option.name} key={option.name} translate="no">
                  {option.label}
                </option>
              ))}
            </Select>
          )}
        </PropertyRow>
      </>
    );
  } else if (kind === "method" && isRecord(value)) {
    const receiver = (stepMethodReceiver(value as unknown as StepMethodExpression) ?? {
      kind: "empty",
    }) as ExpressionDraftValue;
    const receiverResultType = resolveExpressionResultType(receiver, {
      variable,
      mode,
      bindings,
      variables,
      variableTypes,
    });
    const receiverType = inferStepValueType(
      receiver as StepAssignmentValue,
      variableTypes,
      bindingTypes,
    );
    const currentMethodName = String(value.method ?? "");
    const effectiveArgs = effectiveMethodArgs(value);

    const isCollectionReceiver =
      receiverResultType.startsWith("array<") || receiverType.kind === "array";
    const isStringReceiver = receiverResultType === "string";
    const isNumericReceiver =
      receiverResultType === "number" ||
      (!isCollectionReceiver &&
        !isStringReceiver &&
        (isFormulaMath(currentMethodName) || currentMethodName === "random"));

    const elementFamily: "lines" | "notes" | "events" = (() => {
      if (receiverResultType === "array<line>" || receiverResultType === "line") {
        return "lines";
      }
      if (receiverResultType === "array<event>" || receiverResultType === "event") {
        return "events";
      }
      if (receiverResultType === "array<note>" || receiverResultType === "note") {
        return "notes";
      }
      const elem = stepArrayElement(receiverType);
      if (elem) {
        return elem;
      }
      if (
        isRecord(receiver) &&
        receiver.kind === "member" &&
        (receiver.name === "lines" || receiver.name === "notes" || receiver.name === "events")
      ) {
        return receiver.name;
      }
      return variable === "line" ? "lines" : variable === "event" ? "events" : "notes";
    })();

    const compatibleExtensionMethods: readonly ExpressionMethodSnapshot[] =
      registeredMethods.filter((candidate) => {
        if (candidate.receiver === "collection") {
          return isCollectionReceiver;
        }
        return (
          receiverResultType ===
            (candidate.receiver === "lines"
              ? "line"
              : candidate.receiver === "notes"
                ? "note"
                : "event") ||
          (isCollectionReceiver && elementFamily === candidate.receiver)
        );
      });

    const extensionRef = isRecord(value.extension) ? value.extension : undefined;
    const extensionOwner = String(extensionRef?.owner ?? "");
    const extensionId = String(extensionRef?.id ?? "");
    const matchedExtension = extensionRef
      ? registeredMethods.find(
          (candidate) => candidate.ref.owner === extensionOwner && candidate.ref.id === extensionId,
        )
      : undefined;
    const missingExtension = Boolean(extensionRef && !matchedExtension);

    const builtInMethodNames: readonly string[] = [
      ...(isNumericReceiver
        ? NUMERIC_METHODS
        : isStringReceiver
          ? STRING_METHODS
          : COLLECTION_METHODS),
      ...TYPE_PREDICATE_METHODS,
    ];

    const currentSelectValue = extensionRef
      ? `extension:${extensionOwner}:${extensionId}`
      : `builtin:${currentMethodName}`;

    const elementFields: readonly string[] =
      elementFamily === "lines"
        ? [...lineFields, ...READONLY_LINE_FIELDS]
        : elementFamily === "events"
          ? [...eventFields, ...READONLY_EVENT_FIELDS]
          : [...noteFields, ...READONLY_NOTE_FIELDS];

    const isObjectCollection = isCollectionReceiver && receiverResultType !== "array<number>";
    const showsAggregateField =
      !extensionRef &&
      isObjectCollection &&
      (currentMethodName === "min" ||
        currentMethodName === "max" ||
        currentMethodName === "sum" ||
        currentMethodName === "map");

    const currentFieldArg =
      typeof effectiveArgs[0] === "string"
        ? effectiveArgs[0]
        : typeof value.field === "string"
          ? value.field
          : "";
    const fieldInList = elementFields.includes(currentFieldArg);

    const handleMethodSelect = (rawSelection: string) => {
      if (rawSelection.startsWith("extension:")) {
        const [, owner, id] = rawSelection.split(":");
        const next = registeredMethods.find(
          (candidate) => candidate.ref.owner === owner && candidate.ref.id === id,
        );
        if (next) {
          onChange(
            updateRecord(value, {
              method: next.name,
              extension: next.ref,
              field: undefined,
            }),
          );
        }
        return;
      }
      const nextName = rawSelection.slice("builtin:".length);
      if (nextName === "isNumber") {
        onChange(
          updateRecord(value, {
            method: "isNumber",
            args: [],
            extension: undefined,
            field: undefined,
          }),
        );
        return;
      }
      if (isNumericReceiver) {
        onChange(
          updateRecord(value, {
            method: nextName,
            args: defaultArgsForNumericMethod(nextName),
            extension: undefined,
            field: undefined,
          }),
        );
        return;
      }
      if (isStringReceiver) {
        onChange(
          updateRecord(value, {
            method: nextName,
            args: defaultArgsForStringMethod(nextName),
            extension: undefined,
            field: undefined,
          }),
        );
        return;
      }
      if (nextName === "count") {
        onChange(
          updateRecord(value, {
            method: "count",
            args: [],
            extension: undefined,
            field: undefined,
          }),
        );
        return;
      }
      if (nextName === "filter") {
        onChange(
          updateRecord(value, {
            method: "filter",
            args: [elementFields[0] ?? "type", "===", 1],
            extension: undefined,
            field: undefined,
          }),
        );
        return;
      }
      const nextArgs: readonly StepAssignmentValue[] = isObjectCollection
        ? [currentFieldArg || elementFields[0] || "positionX"]
        : [];
      onChange(
        updateRecord(value, {
          method: nextName,
          args: nextArgs,
          extension: undefined,
          field: undefined,
        }),
      );
    };

    const methodOptionLabel = (name: string): string => {
      const key = `workspace.scripts.studio.expression.method.${name}`;
      const translated = tRaw(key);
      return translated === key ? name : translated;
    };

    const currentBuiltinKnown = !extensionRef && builtInMethodNames.includes(currentMethodName);

    propertyRows = (
      <>
        <PropertyRow label={t("workspace.scripts.studio.expression.receiver" as never)}>
          <div className="redux-script-expression-slot-inline">
            <code translate="no">{formatExpressionFormula(receiver, variable)}</code>
            {onSelectPath && (
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                onClick={() => onSelectPath([...ownerPath, "receiver"])}
              >
                {t("workspace.scripts.studio.expression.editing" as never)}
              </Button>
            )}
          </div>
        </PropertyRow>
        <PropertyRow label={t("workspace.scripts.studio.expression.method" as never)}>
          <Select
            className="redux-script-expression-inspector-input"
            value={currentSelectValue}
            disabled={readOnly}
            aria-invalid={missingExtension}
            aria-label={t("workspace.scripts.studio.expression.methods" as never)}
            onChange={(event) => handleMethodSelect(event.currentTarget.value)}
          >
            {missingExtension && (
              <option value={currentSelectValue} translate="no">
                {currentMethodName || `${extensionOwner}:${extensionId}`}
              </option>
            )}
            {!extensionRef && !currentBuiltinKnown && (
              <option value={currentSelectValue} translate="no">
                {currentMethodName}
              </option>
            )}
            {isNumericReceiver
              ? EXPRESSION_NUMERIC_METHOD_GROUPS.map((group) => (
                  <optgroup key={group.id} label={t(group.labelKey as never)}>
                    {group.names.map((name) => (
                      <option key={`builtin:${name}`} value={`builtin:${name}`}>
                        {methodOptionLabel(name)}
                      </option>
                    ))}
                  </optgroup>
                ))
              : builtInMethodNames.map((name) => (
                  <option key={`builtin:${name}`} value={`builtin:${name}`}>
                    {methodOptionLabel(name)}
                  </option>
                ))}
            {compatibleExtensionMethods.map((candidate) => (
              <option
                key={`extension:${candidate.ref.owner}:${candidate.ref.id}`}
                value={`extension:${candidate.ref.owner}:${candidate.ref.id}`}
              >
                {resolveExtensionLabel(candidate.ref.owner, candidate.label, candidate.name, tRaw)}
              </option>
            ))}
          </Select>
        </PropertyRow>
        {showsAggregateField && (
          <PropertyRow label={t("workspace.scripts.studio.expression.field" as never)}>
            <Select
              className="redux-script-expression-inspector-input"
              value={currentFieldArg || elementFields[0] || ""}
              disabled={readOnly}
              aria-label={t("workspace.scripts.studio.expression.field" as never)}
              onChange={(event) =>
                onChange(
                  updateRecord(value, {
                    args: [event.currentTarget.value],
                    field: undefined,
                  }),
                )
              }
            >
              {!fieldInList && currentFieldArg && (
                <option value={currentFieldArg} translate="no">
                  {currentFieldArg}
                </option>
              )}
              {elementFields.map((fieldName) => (
                <option key={fieldName} value={fieldName} translate="no">
                  {fieldName}
                </option>
              ))}
            </Select>
          </PropertyRow>
        )}
        {effectiveArgs.length > 0 && !showsAggregateField && (
          <PropertyRow label={t("workspace.scripts.studio.expression.editableParts" as never)}>
            <div className="redux-script-expression-chip-row">
              {effectiveArgs.map((arg, index) => (
                <Button
                  key={argumentPathPart(index)}
                  size="sm"
                  density="compact"
                  variant="outlined"
                  onClick={() => onSelectPath?.([...ownerPath, argumentPathPart(index)])}
                >
                  {t("workspace.scripts.studio.expression.path.argument" as never, {
                    index: index + 1,
                  })}
                  {`: ${formatExpressionFormula(arg, variable)}`}
                </Button>
              ))}
            </div>
          </PropertyRow>
        )}
      </>
    );
  } else if (kind === "beatOffset" && isRecord(value)) {
    propertyRows = (
      <BeatOffsetInspector
        value={value}
        ownerPath={ownerPath}
        variable={variable}
        readOnly={readOnly}
        onChange={onChange}
        onSelectPath={onSelectPath}
        onValidityChange={onValidityChange}
      />
    );
  } else if (kind === "unary" && isRecord(value)) {
    const currentOp: StepUnaryOperator = value.operator === "not" ? "not" : "negate";
    propertyRows = (
      <>
        <PropertyRow label={t("workspace.scripts.studio.expression.operator" as never)}>
          <Select
            className="redux-script-expression-inspector-input"
            value={currentOp}
            disabled={readOnly}
            aria-label={t("workspace.scripts.studio.expression.operator" as never)}
            onChange={(event) =>
              onChange(
                updateRecord(value, {
                  operator: event.currentTarget.value as StepUnaryOperator,
                }),
              )
            }
          >
            <option value="negate">− (negate)</option>
            <option value="not">! (not)</option>
          </Select>
        </PropertyRow>
        <PropertyRow label={t("workspace.scripts.studio.expression.path.operand" as never)}>
          <div className="redux-script-expression-slot-inline">
            <code translate="no">
              {formatExpressionFormula(
                (value.value ?? { kind: "empty" }) as ExpressionDraftValue,
                variable,
              )}
            </code>
            {onSelectPath && (
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                onClick={() => onSelectPath([...ownerPath, "operand"])}
              >
                {t("workspace.scripts.studio.expression.editing" as never)}
              </Button>
            )}
          </div>
        </PropertyRow>
      </>
    );
  } else if (kind === "binary" && isRecord(value)) {
    const currentOp = String(value.operator ?? "add") as StepBinaryOperator;
    propertyRows = (
      <>
        <PropertyRow label={t("workspace.scripts.studio.expression.operator" as never)}>
          <Select
            className="redux-script-expression-inspector-input"
            value={currentOp}
            disabled={readOnly}
            aria-label={t("workspace.scripts.studio.expression.operator" as never)}
            onChange={(event) =>
              onChange(
                updateRecord(value, {
                  operator: event.currentTarget.value as StepBinaryOperator,
                }),
              )
            }
          >
            {BINARY_OPERATOR_OPTIONS.map(({ op, label }) => (
              <option key={op} value={op} translate="no">
                {label}
              </option>
            ))}
          </Select>
        </PropertyRow>
        <PropertyRow label={t("workspace.scripts.studio.expression.path.left" as never)}>
          <div className="redux-script-expression-slot-inline">
            <code translate="no">
              {formatExpressionFormula(
                (value.left ?? { kind: "empty" }) as ExpressionDraftValue,
                variable,
              )}
            </code>
            {onSelectPath && (
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                onClick={() => onSelectPath([...ownerPath, "left"])}
              >
                {t("workspace.scripts.studio.expression.editing" as never)}
              </Button>
            )}
          </div>
        </PropertyRow>
        <PropertyRow label={t("workspace.scripts.studio.expression.path.right" as never)}>
          <div className="redux-script-expression-slot-inline">
            <code translate="no">
              {formatExpressionFormula(
                (value.right ?? { kind: "empty" }) as ExpressionDraftValue,
                variable,
              )}
            </code>
            {onSelectPath && (
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                onClick={() => onSelectPath([...ownerPath, "right"])}
              >
                {t("workspace.scripts.studio.expression.editing" as never)}
              </Button>
            )}
          </div>
        </PropertyRow>
      </>
    );
  } else if (kind === "conditional" && isRecord(value)) {
    const branches = [
      ["condition", "workspace.scripts.studio.expression.path.condition", value.condition],
      ["whenTrue", "workspace.scripts.studio.expression.path.whenTrue", value.whenTrue],
      ["whenFalse", "workspace.scripts.studio.expression.path.whenFalse", value.whenFalse],
    ] as const;
    propertyRows = (
      <>
        {branches.map(([part, labelKey, branchValue]) => (
          <PropertyRow key={part} label={t(labelKey as never)}>
            <div className="redux-script-expression-slot-inline">
              <code translate="no">
                {formatExpressionFormula(
                  (branchValue ?? { kind: "empty" }) as ExpressionDraftValue,
                  variable,
                )}
              </code>
              {onSelectPath && (
                <Button
                  size="sm"
                  density="compact"
                  variant="outlined"
                  onClick={() => onSelectPath([...ownerPath, part])}
                >
                  {t("workspace.scripts.studio.expression.editing" as never)}
                </Button>
              )}
            </div>
          </PropertyRow>
        ))}
      </>
    );
  } else if (kind === "index" && isRecord(value)) {
    propertyRows = (
      <>
        <PropertyRow label={t("workspace.scripts.studio.expression.receiver" as never)}>
          <div className="redux-script-expression-slot-inline">
            <code translate="no">
              {formatExpressionFormula(
                (value.receiver ?? { kind: "empty" }) as ExpressionDraftValue,
                variable,
              )}
            </code>
            {onSelectPath && (
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                onClick={() => onSelectPath([...ownerPath, "receiver"])}
              >
                {t("workspace.scripts.studio.expression.editing" as never)}
              </Button>
            )}
          </div>
        </PropertyRow>
        <PropertyRow label={t("workspace.scripts.studio.expression.path.index" as never)}>
          <div className="redux-script-expression-slot-inline">
            <code translate="no">
              {formatExpressionFormula(
                (value.index ?? { kind: "empty" }) as ExpressionDraftValue,
                variable,
              )}
            </code>
            {onSelectPath && (
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                onClick={() => onSelectPath([...ownerPath, "index"])}
              >
                {t("workspace.scripts.studio.expression.editing" as never)}
              </Button>
            )}
          </div>
        </PropertyRow>
      </>
    );
  } else if (kind === "array" && Array.isArray(value)) {
    propertyRows = (
      <PropertyRow label={t("workspace.scripts.studio.expression.array" as never)}>
        <div className="redux-script-expression-inspector-fields">
          {value.map((entry, index) => (
            <div key={itemPathPart(index)} className="redux-script-expression-slot-inline">
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                onClick={() => onSelectPath?.([...ownerPath, itemPathPart(index)])}
              >
                {`#${index + 1}: ${formatExpressionFormula(entry as ExpressionDraftValue, variable)}`}
              </Button>
              {!readOnly && (
                <IconButton
                  icon="trash"
                  size="small"
                  variant="plain"
                  label={`${t("workspace.scripts.studio.expression.removeArrayItem" as never)} ${index + 1}`}
                  onClick={() =>
                    onChange(
                      value.filter(
                        (_, itemIndex) => itemIndex !== index,
                      ) as unknown as ExpressionDraftValue,
                    )
                  }
                />
              )}
            </div>
          ))}
          <Button
            size="sm"
            density="compact"
            variant="plain"
            disabled={readOnly || value.length >= 256}
            onClick={() => onChange([...value, 0] as unknown as ExpressionDraftValue)}
          >
            {t("workspace.scripts.studio.expression.addArrayItem" as never)}
          </Button>
        </div>
      </PropertyRow>
    );
  } else {
    propertyRows = (
      <span className="redux-script-expression-inspector-hint">
        {t("workspace.scripts.studio.expression.invalidValue" as never)}
      </span>
    );
  }

  return (
    <div className="redux-script-expression-inspector">
      {renderHeader()}
      <div className="redux-script-expression-prop-table">
        {propertyRows}
        <PropertyRow
          label={t("workspace.scripts.studio.expression.resultType" as never)}
          readOnlyValue
        >
          <span className="redux-script-expression-meta-value">
            {localizeTypeDescription(descriptor.resultType)}
          </span>
        </PropertyRow>
        <PropertyRow
          label={t("workspace.scripts.studio.expression.writable" as never)}
          readOnlyValue
        >
          <span className="redux-script-expression-meta-value">
            {descriptor.writable
              ? t("workspace.scripts.studio.expression.writableYes" as never)
              : t("workspace.scripts.studio.expression.writableNo" as never)}
          </span>
        </PropertyRow>
        {sourceLabel && (
          <PropertyRow
            label={t("workspace.scripts.studio.expression.source" as never)}
            readOnlyValue
          >
            <span className="redux-script-expression-meta-value">{sourceLabel}</span>
          </PropertyRow>
        )}
      </div>
      <div className="redux-script-expression-sheet-footer">
        {descriptor.semanticSummary && (
          <div className="redux-script-expression-semantic-line">
            <span className="redux-script-expression-prop-label">
              {t("workspace.scripts.studio.expression.semanticSummary" as never)}
            </span>
            <code translate="no">{descriptor.semanticSummary}</code>
          </div>
        )}
        {descriptor.parts.length > 0 && onSelectPath && (
          <div className="redux-script-expression-nav-chips">
            <span className="redux-script-expression-prop-label">
              {t("workspace.scripts.studio.expression.editableParts" as never)}
            </span>
            <div className="redux-script-expression-chip-row">
              {descriptor.parts.map((part) => (
                <Button
                  key={part.key}
                  size="sm"
                  density="compact"
                  variant="outlined"
                  onClick={() => onSelectPath(part.childPath)}
                >
                  {tRaw(part.labelKey, part.labelParams)}
                </Button>
              ))}
              {descriptor.navigation.parentPath !== null && (
                <Button
                  size="sm"
                  density="compact"
                  variant="plain"
                  onClick={() => onSelectPath(descriptor.navigation.parentPath!)}
                >
                  <Icon name="chevronUp" size={12} />
                  {t("workspace.scripts.studio.expression.parentUp" as never)}
                </Button>
              )}
            </div>
          </div>
        )}
        {descriptor.role === "composite" && (
          <small className="redux-script-expression-recompose-hint">
            {t("workspace.scripts.studio.expression.recomposeHint" as never)}
          </small>
        )}
      </div>
    </div>
  );
}
