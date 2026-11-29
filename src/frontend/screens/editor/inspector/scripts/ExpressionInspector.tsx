/** Edits only the currently selected expression node and keeps incomplete input local. */
/* eslint-disable max-lines */

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { isChartObjectId, type ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import {
  ASSIGNABLE_STEP_FIELDS,
  inferStepValueType,
  isArrayStepValueType,
  stepMethodReceiver,
  stepArrayElement,
  type StepMethodExpression,
  type StepFieldReference,
  type StepScopeBinding,
  type StepValueType,
} from "../../../../../core/extensions/steps.ts";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  EMPTY_EXPRESSION,
  expressionValueKind,
  isBeatValue,
  isEmptyExpression,
  type ExpressionDraftValue,
} from "./scriptExpressionEditorModel.ts";
import {
  expressionRegistry,
  type ExpressionFieldSnapshot,
} from "../../../../../core/extensions/expressionRegistry.ts";

type Variable = "note" | "event";
type FieldObject = "lines" | "notes" | "events" | "metadata";
type BindingInfo = StepScopeBinding;

const noteFields = ASSIGNABLE_STEP_FIELDS.notes;
type EventField = (typeof ASSIGNABLE_STEP_FIELDS.events)[number];
const eventFields = ASSIGNABLE_STEP_FIELDS.events.filter(
  (field): field is Exclude<EventField, "start" | "end"> => field !== "start" && field !== "end",
);
const lineFields = [
  "Name",
  "Group",
  "Texture",
  "bpmfactor",
  "father",
  "rotateWithFather",
  "isCover",
  "zOrder",
  "anchor",
  "isGif",
  "attachUI",
  "alphaControl",
  "posControl",
  "sizeControl",
  "skewControl",
  "yControl",
] as const;
const metadataFields = [
  "name",
  "composer",
  "charter",
  "illustration",
  "level",
  "song",
  "background",
  "offset",
] as const;
type MemberField =
  | (typeof noteFields)[number]
  | Exclude<EventField, "start" | "end">
  | (typeof lineFields)[number]
  | (typeof metadataFields)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function updateRecord(
  value: ExpressionDraftValue,
  patch: Record<string, unknown>,
): ExpressionDraftValue {
  return { ...(isRecord(value) ? value : {}), ...patch } as ExpressionDraftValue;
}

function fieldReference(value: ExpressionDraftValue, variable: Variable): StepFieldReference {
  if (!isRecord(value) || isEmptyExpression(value) || !isRecord(value.reference)) {
    return { kind: "binding", name: variable, object: variable === "note" ? "notes" : "events" };
  }
  const record = value as Record<string, unknown>;
  const reference = record.reference as Record<string, unknown>;
  if (reference.kind === "metadata") {
    return { kind: "metadata" };
  }
  if (reference.kind === "object") {
    return {
      kind: "object",
      object:
        reference.object === "lines" || reference.object === "events" ? reference.object : "notes",
      id: String(reference.id ?? "") as ChartObjectId,
    };
  }
  return {
    kind: "binding",
    name: String(reference.name ?? variable),
    object:
      reference.object === "lines" || reference.object === "events" ? reference.object : "notes",
  };
}

function fieldsForReference(
  reference: StepFieldReference,
  variable: Variable,
  registeredFields: readonly ExpressionFieldSnapshot[] = [],
): readonly MemberField[] {
  if (reference.kind === "metadata") {
    return metadataFields;
  }
  if (reference.object === "lines") {
    return lineFields;
  }
  if (reference.object === "events") {
    return eventFields;
  }
  const builtIn = reference.kind === "binding" || variable === "note" ? noteFields : eventFields;
  const object = reference.object;
  return [
    ...builtIn,
    ...registeredFields.filter((field) => field.object === object).map((field) => field.name),
  ] as readonly MemberField[];
}

function numberText(value: ExpressionDraftValue): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function BeatInspector({
  value,
  readOnly,
  onChange,
}: {
  value: ExpressionDraftValue;
  readOnly: boolean;
  onChange(value: ExpressionDraftValue): void;
}) {
  const { t } = useTranslation();
  const beat = isBeatValue(value) ? value : ([0, 0, 1] as const);
  const [draft, setDraft] = useState(() => beat.map(String));
  const committed = useRef(beat.join(","));
  useEffect(() => {
    const next = isBeatValue(value) ? value : ([0, 0, 1] as const);
    const key = next.join(",");
    if (committed.current === key) {
      return;
    }
    committed.current = key;
    setDraft(next.map(String));
  }, [value]);
  const labels = [
    t("workspace.scripts.studio.expression.beat.whole" as never),
    t("workspace.scripts.studio.expression.beat.numerator" as never),
    t("workspace.scripts.studio.expression.beat.denominator" as never),
  ];
  const updatePart = (index: number, text: string) => {
    const nextDraft = [...draft];
    nextDraft[index] = text;
    setDraft(nextDraft);
    const parsed = nextDraft.map(Number);
    if (parsed.every((part) => Number.isFinite(part))) {
      const next = parsed as [number, number, number];
      committed.current = next.join(",");
      onChange(next);
    }
  };
  const reset = () => {
    const next = isBeatValue(value) ? value : ([0, 0, 1] as const);
    setDraft(next.map(String));
  };
  return (
    <div className="redux-script-expression-inspector-fields is-beat">
      {draft.map((part, index) => (
        <Input
          key={labels[index]}
          value={part}
          type="text"
          inputMode="decimal"
          disabled={readOnly}
          aria-label={labels[index]}
          aria-invalid={!Number.isFinite(Number(part))}
          onChange={(event) => updatePart(index, event.currentTarget.value)}
          onBlur={reset}
        />
      ))}
    </div>
  );
}

/** Render the single form that edits the selected expression node. */
export function ExpressionInspector({
  value,
  variable,
  mode = "value",
  bindings,
  variables,
  variableTypes = new Map(),
  readOnly,
  validObjectIds,
  onChange,
}: {
  value: ExpressionDraftValue;
  variable: Variable;
  mode?: "value" | "target";
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  readOnly: boolean;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  onChange(value: ExpressionDraftValue): void;
}) {
  const { t } = useTranslation();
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
  const bindingTypes = new Map(bindings.map((binding) => [binding.name, binding.object] as const));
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
  if (kind === "empty" || isEmptyExpression(value)) {
    return (
      <div className="redux-script-expression-inspector is-empty">
        <div className="redux-script-expression-inspector-editor">
          <span className="redux-script-expression-empty-label">
            {t("workspace.scripts.studio.expression.emptySlot" as never)}
          </span>
        </div>
      </div>
    );
  }

  let editor: ReactNode;
  if (kind === "literal-number") {
    const commitNumber = () => {
      if (numberDraft.trim() === "") {
        onChange(EMPTY_EXPRESSION);
        return;
      }
      const parsed = Number(numberDraft);
      if (Number.isFinite(parsed)) {
        onChange(parsed);
      }
    };
    editor = (
      <Input
        className="redux-script-expression-inspector-input"
        type="text"
        inputMode="decimal"
        value={numberDraft}
        disabled={readOnly}
        aria-label={t("workspace.scripts.studio.expression.number" as never)}
        aria-invalid={numberDraft.trim() !== "" && !Number.isFinite(Number(numberDraft))}
        onChange={(event) => {
          setNumberDraft(event.currentTarget.value);
          const parsed = Number(event.currentTarget.value);
          if (event.currentTarget.value.trim() !== "" && Number.isFinite(parsed)) {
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
    );
  } else if (kind === "literal-string") {
    editor = (
      <Input
        className="redux-script-expression-inspector-input"
        value={typeof value === "string" ? value : ""}
        disabled={readOnly}
        aria-label={t("workspace.scripts.studio.expression.string" as never)}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    );
  } else if (kind === "literal-boolean") {
    editor = (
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
    );
  } else if (kind === "parameter") {
    const record = value as Record<string, unknown>;
    editor = (
      <Input
        className="redux-script-expression-inspector-input"
        value={String(record.parameter ?? record.expression ?? "")}
        disabled={readOnly}
        aria-label={t("workspace.scripts.studio.expression.parameter" as never)}
        onChange={(event) => onChange({ parameter: event.currentTarget.value })}
      />
    );
  } else if (kind === "binding") {
    const record = value as Record<string, unknown>;
    const name = String(record.name ?? "");
    const object =
      record.object === "lines" || record.object === "events" ? record.object : "notes";
    const currentKey = `${name}:${object}`;
    // A binding name is the lexical identity. The object tag is derived metadata and
    // can lag behind after a loop source is edited; do not mark a live same-name
    // binding invalid solely because that tag is stale.
    const selectedBinding =
      bindings.find((binding) => binding.name === name && binding.object === object) ??
      bindings.find((binding) => binding.name === name);
    const bindingInvalid = selectedBinding === undefined;
    editor = (
      <div className="redux-script-expression-inspector-fields">
        <Select
          className={`redux-script-expression-inspector-input${bindingInvalid ? " is-scope-invalid" : ""}`}
          data-select-tone={bindingInvalid ? "danger" : undefined}
          value={currentKey}
          disabled={readOnly}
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
            <option value={currentKey} translate="no">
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
        {bindingInvalid && (
          <small className="redux-script-expression-error" role="alert">
            {t("workspace.scripts.studio.expression.bindingUnavailable" as never)}
          </small>
        )}
      </div>
    );
  } else if (kind === "variable") {
    const name = isRecord(value) ? String(value.name ?? "") : "";
    editor = (
      <Select
        className={`redux-script-expression-inspector-input${!variables.includes(name) ? " is-scope-invalid" : ""}`}
        data-select-tone={!variables.includes(name) ? "danger" : undefined}
        value={name}
        disabled={readOnly}
        aria-label={t("workspace.scripts.studio.expression.variable" as never)}
        onChange={(event) => onChange({ kind: "variable", name: event.currentTarget.value })}
      >
        {!variables.includes(name) && (
          <option value={name} translate="no">
            {name}
          </option>
        )}
        {variables.map((variableName) => (
          <option value={variableName} key={variableName} translate="no">
            {variableName}
          </option>
        ))}
      </Select>
    );
  } else if (kind === "inlineVariable") {
    const record = value as Record<string, unknown>;
    const extension = isRecord(record.extension) ? record.extension : undefined;
    const owner = String(extension?.owner ?? "");
    const id = String(extension?.id ?? "");
    const currentKey = `${owner}:${id}`;
    const selectedInline = registeredInlineVariables.find(
      (item) => item.ref.owner === owner && item.ref.id === id,
    );
    const inlineInvalid = selectedInline === undefined;
    editor = (
      <Select
        className={`redux-script-expression-inspector-input${inlineInvalid ? " is-scope-invalid" : ""}`}
        data-select-tone={inlineInvalid ? "danger" : undefined}
        value={currentKey}
        disabled={readOnly}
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
            {String(record.name ?? currentKey)}
          </option>
        )}
        {registeredInlineVariables.map((item) => (
          <option
            value={`${item.ref.owner}:${item.ref.id}`}
            key={`${item.ref.owner}:${item.ref.id}`}
            translate="no"
          >
            {item.name}
          </option>
        ))}
      </Select>
    );
  } else if (kind === "selection" || kind === "chart") {
    editor = (
      <Select
        className="redux-script-expression-inspector-input"
        value={kind}
        disabled={readOnly}
        aria-label={t("workspace.scripts.studio.expression.constants" as never)}
        onChange={(event) =>
          onChange(
            event.currentTarget.value === "chart" ? { kind: "chart" } : { kind: "selection" },
          )
        }
      >
        <option value="selection">
          {t("workspace.scripts.studio.expression.selectionConstant" as never)}
        </option>
        <option value="chart">
          {t("workspace.scripts.studio.expression.chartConstant" as never)}
        </option>
      </Select>
    );
  } else if (kind === "field") {
    const reference = fieldReference(value, variable);
    const fieldOptions = fieldsForReference(reference, variable, registeredFields);
    const fieldName =
      isRecord(value) && typeof value.field === "string" ? value.field : fieldOptions[0];
    const referenceObject = reference.kind === "metadata" ? undefined : reference.object;
    const extensionReference =
      isRecord(value) && isRecord(value.extension)
        ? { owner: String(value.extension.owner ?? ""), id: String(value.extension.id ?? "") }
        : undefined;
    const registeredField = registeredFields.find(
      (field) => field.object === referenceObject && field.name === fieldName,
    );
    const selectedExtensionField =
      extensionReference &&
      registeredFields.find(
        (field) =>
          field.ref.owner === extensionReference.owner && field.ref.id === extensionReference.id,
      );
    const scopeInvalid =
      reference.kind === "binding" &&
      !bindings.some(
        (binding) =>
          binding.name === reference.name &&
          (binding.object === reference.object ||
            !bindings.some(
              (candidate) => candidate.name === reference.name && candidate !== binding,
            )),
      );
    // Keep every binding visible so the source selector can switch domains;
    // changing the source also resets the field to that domain's first option.
    const visibleBindings = bindings;
    const objectLabel: FieldObject =
      reference.kind === "object" ? reference.object : variable === "note" ? "notes" : "events";
    const updateReference = (nextReference: StepFieldReference) => {
      const nextFields = fieldsForReference(nextReference, variable, registeredFields);
      const nextField = nextFields[0] ?? fieldName;
      const nextReferenceObject =
        nextReference.kind === "metadata" ? undefined : nextReference.object;
      const nextRegistration = registeredFields.find(
        (field) => field.object === nextReferenceObject && field.name === nextField,
      );
      onChange(
        updateRecord(value, {
          reference: nextReference,
          field: nextField,
          ...(nextRegistration ? { extension: nextRegistration.ref } : { extension: undefined }),
        }),
      );
    };
    editor = (
      <div className="redux-script-expression-inspector-fields">
        <Select
          className={scopeInvalid ? "is-scope-invalid" : undefined}
          data-select-tone={scopeInvalid ? "danger" : undefined}
          value={reference.kind === "binding" ? `binding:${reference.name}` : reference.kind}
          disabled={readOnly}
          aria-label={t("workspace.scripts.studio.expression.reference" as never)}
          onChange={(event) => {
            const selected = event.currentTarget.value;
            const binding = visibleBindings.find(
              (candidate) => `binding:${candidate.name}` === selected,
            );
            updateReference(
              binding
                ? { kind: "binding", name: binding.name, object: binding.object }
                : selected === "metadata"
                  ? { kind: "metadata" }
                  : { kind: "object", object: objectLabel, id: "" as ChartObjectId },
            );
          }}
        >
          {visibleBindings.map((binding) => (
            <option
              value={`binding:${binding.name}`}
              key={`${binding.name}:${binding.object}`}
              translate="no"
            >
              {binding.name}
            </option>
          ))}
          {scopeInvalid && reference.kind === "binding" && (
            <option value={`binding:${reference.name}`} translate="no">
              {reference.name}
            </option>
          )}
          <option value="object">
            {t("workspace.scripts.studio.expression.specificObject" as never)}
          </option>
          <option value="metadata">
            {t("workspace.scripts.studio.expression.metadata" as never)}
          </option>
        </Select>
        {reference.kind === "object" && (
          <>
            <Select
              value={reference.object}
              disabled={readOnly}
              aria-label={t("workspace.scripts.studio.expression.objectType" as never)}
              onChange={(event) =>
                updateReference({
                  ...reference,
                  object: event.currentTarget.value as Exclude<FieldObject, "metadata">,
                })
              }
            >
              <option value="notes" translate="no">
                note
              </option>
              <option value="events" translate="no">
                event
              </option>
              <option value="lines" translate="no">
                line
              </option>
            </Select>
            <Input
              className="is-uuid"
              value={reference.id}
              disabled={readOnly}
              aria-invalid={
                !isChartObjectId(reference.id) ||
                (validObjectIds !== undefined && !validObjectIds.has(reference.id))
              }
              aria-label={t("workspace.scripts.studio.expression.objectId" as never)}
              onChange={(event) =>
                onChange(
                  updateRecord(value, {
                    reference: { ...reference, id: event.currentTarget.value as ChartObjectId },
                  }),
                )
              }
            />
          </>
        )}
        <Select
          className={
            extensionReference && (!registeredField || !selectedExtensionField)
              ? "is-scope-invalid"
              : undefined
          }
          value={fieldOptions.some((field) => field === fieldName) ? fieldName : fieldOptions[0]}
          disabled={readOnly}
          aria-label={t("workspace.scripts.studio.expression.field" as never)}
          onChange={(event) => {
            const nextField = event.currentTarget.value;
            const nextRegistration = registeredFields.find(
              (field) => field.object === referenceObject && field.name === nextField,
            );
            onChange(
              updateRecord(value, {
                field: nextField,
                ...(nextRegistration
                  ? { extension: nextRegistration.ref }
                  : { extension: undefined }),
              }),
            );
          }}
        >
          {fieldOptions.map((field) => (
            <option value={field} key={field} translate="no">
              {field}
            </option>
          ))}
        </Select>
      </div>
    );
  } else if (kind === "member" && isRecord(value)) {
    const receiver = isRecord(value.receiver) ? value.receiver : undefined;
    const receiverKindObject =
      receiver?.kind === "binding" || receiver?.kind === "object"
        ? receiver.object
        : receiver?.kind === "metadata"
          ? "metadata"
          : variable === "note"
            ? "notes"
            : "events";
    const inferredReceiverType = inferStepValueType(value.receiver, variableTypes, bindingTypes);
    const isContextReceiver =
      inferredReceiverType.kind === "object" &&
      (inferredReceiverType.name === "selection" || inferredReceiverType.name === "chart");
    const receiverObject = isArrayStepValueType(inferredReceiverType)
      ? (stepArrayElement(inferredReceiverType) ?? receiverKindObject)
      : receiverKindObject;
    const contextProperties = ["lines", "notes", "events"] as const;
    const builtInFields = isContextReceiver
      ? []
      : receiverObject === "metadata"
        ? metadataFields
        : receiverObject === "lines"
          ? lineFields
          : receiverObject === "events"
            ? eventFields
            : noteFields;
    const memberFields =
      receiverObject === "metadata"
        ? []
        : registeredFields.filter((field) => field.object === receiverObject);
    const fieldOptions = isContextReceiver
      ? contextProperties
      : [
          ...builtInFields,
          ...memberFields
            .filter((field) => mode !== "target" || field.writable !== false || field.write)
            .map((field) => field.name),
        ];
    const currentName = String(value.name ?? fieldOptions[0] ?? "");
    const selectedField = memberFields.find((field) => field.name === currentName);
    const isInvalidTarget =
      mode === "target" &&
      selectedField !== undefined &&
      selectedField.writable === false &&
      selectedField.write === undefined;
    editor = (
      <div className="redux-script-expression-inspector-fields">
        <Select
          className={isInvalidTarget ? "is-scope-invalid" : undefined}
          data-select-tone={isInvalidTarget ? "danger" : undefined}
          value={
            fieldOptions.some((field) => field === currentName) ? currentName : fieldOptions[0]
          }
          disabled={readOnly || fieldOptions.length === 0}
          aria-label={t("workspace.scripts.studio.expression.field" as never)}
          onChange={(event) => {
            const nextName = event.currentTarget.value;
            const nextField = isContextReceiver
              ? undefined
              : memberFields.find((field) => field.name === nextName);
            onChange(
              updateRecord(value, {
                name: nextName,
                ...(nextField ? { extension: nextField.ref } : { extension: undefined }),
              }),
            );
          }}
        >
          {fieldOptions.map((field) => (
            <option value={field} key={field} translate="no">
              {field}
            </option>
          ))}
        </Select>
      </div>
    );
  } else if (kind === "index") {
    editor = (
      <span className="redux-script-expression-inspector-hint">
        {t("workspace.scripts.studio.expression.selectChildHint" as never)}
      </span>
    );
  } else if (kind === "literal-beat") {
    editor = <BeatInspector value={value} readOnly={readOnly} onChange={onChange} />;
  } else if (kind === "method" && isRecord(value)) {
    const fields = variable === "note" ? noteFields : eventFields;
    const receiver = stepMethodReceiver(value as unknown as StepMethodExpression);
    const receiverType = inferStepValueType(receiver, variableTypes, bindingTypes);
    const isStringReceiver = receiverType.kind === "primitive" && receiverType.name === "string";
    const extensionRef = isRecord(value.extension) ? value.extension : undefined;
    const extensionMethod =
      extensionRef &&
      registeredMethods.find(
        (candidate) =>
          candidate.ref.owner === extensionRef.owner && candidate.ref.id === extensionRef.id,
      );
    const stringMethods = [
      "concat",
      "toUpperCase",
      "toLowerCase",
      "trim",
      "includes",
      "startsWith",
      "endsWith",
      "slice",
      "replace",
    ] as const;
    const method = isStringReceiver
      ? stringMethods.includes(String(value.method) as (typeof stringMethods)[number])
        ? String(value.method)
        : "concat"
      : ["count", "min", "max", "sum"].includes(String(value.method))
        ? String(value.method)
        : "count";
    const methodType = method === "count" ? "size" : "aggregate";
    const stringArguments = {
      concat: [""] as const,
      includes: [""] as const,
      startsWith: [""] as const,
      endsWith: [""] as const,
      slice: [0, 1] as const,
      replace: ["", ""] as const,
    } as const;
    const updateStringMethod = (nextMethod: string) => {
      const args =
        nextMethod in stringArguments
          ? [...stringArguments[nextMethod as keyof typeof stringArguments]]
          : [];
      onChange(updateRecord(value, { method: nextMethod, args, field: undefined }));
    };
    editor = (
      <div className="redux-script-expression-inspector-fields">
        {extensionMethod ? (
          <Select
            value={`extension:${extensionMethod.ref.owner}:${extensionMethod.ref.id}`}
            disabled={readOnly}
            aria-label={t("workspace.scripts.studio.expression.methods" as never)}
            onChange={(event) => {
              const [, owner, id] = event.currentTarget.value.split(":");
              const next = registeredMethods.find(
                (candidate) => candidate.ref.owner === owner && candidate.ref.id === id,
              );
              if (next) {
                onChange(updateRecord(value, { method: next.name, extension: next.ref }));
              }
            }}
          >
            {registeredMethods.map((candidate) => (
              <option
                key={`${candidate.ref.owner}:${candidate.ref.id}`}
                value={`extension:${candidate.ref.owner}:${candidate.ref.id}`}
              >
                {typeof candidate.label === "string" ? candidate.label : candidate.name}
              </option>
            ))}
          </Select>
        ) : null}
        {!extensionMethod && isStringReceiver && (
          <>
            <Select
              value={method}
              disabled={readOnly}
              aria-label={t("workspace.scripts.studio.expression.methods" as never)}
              onChange={(event) => updateStringMethod(event.currentTarget.value)}
            >
              {stringMethods.map((name) => (
                <option value={name} key={name} translate="no">
                  {t(`workspace.scripts.studio.expression.method.${name}` as never)}
                </option>
              ))}
            </Select>
            {Array.isArray(value.args) && value.args.length > 0 && (
              <span className="redux-script-expression-inspector-hint">
                {t("workspace.scripts.studio.expression.method.argumentsHint" as never)}
              </span>
            )}
          </>
        )}
        {!extensionMethod && !isStringReceiver && (
          <>
            <Select
              value={methodType}
              disabled={readOnly}
              aria-label={t("workspace.scripts.studio.expression.methods" as never)}
              onChange={(event) =>
                onChange(
                  updateRecord(value, {
                    method: event.currentTarget.value === "size" ? "count" : "sum",
                    ...(event.currentTarget.value === "size"
                      ? { field: undefined }
                      : { field: fields[0] }),
                  }),
                )
              }
            >
              <option value="size">
                {t("workspace.scripts.studio.expression.method.count" as never)}
              </option>
              <option value="aggregate">
                {t("workspace.scripts.studio.expression.method.aggregate" as never)}
              </option>
            </Select>
            {methodType === "aggregate" && (
              <Select
                value={method}
                disabled={readOnly}
                aria-label={t(
                  "workspace.scripts.studio.expression.method.aggregateOperation" as never,
                )}
                onChange={(event) =>
                  onChange(updateRecord(value, { method: event.currentTarget.value }))
                }
              >
                <option value="min">
                  {t("workspace.scripts.studio.expression.method.min" as never)}
                </option>
                <option value="max">
                  {t("workspace.scripts.studio.expression.method.max" as never)}
                </option>
                <option value="sum">
                  {t("workspace.scripts.studio.expression.method.sum" as never)}
                </option>
              </Select>
            )}
            {methodType === "aggregate" && (
              <Select
                value={
                  fields.includes(String(value.field) as never) ? String(value.field) : fields[0]
                }
                disabled={readOnly}
                aria-label={t("workspace.scripts.studio.expression.field" as never)}
                onChange={(event) =>
                  onChange(updateRecord(value, { field: event.currentTarget.value }))
                }
              >
                {fields.map((field) => (
                  <option value={field} key={field} translate="no">
                    {field}
                  </option>
                ))}
              </Select>
            )}
          </>
        )}
      </div>
    );
  } else if (kind === "array") {
    editor = (
      <span className="redux-script-expression-inspector-hint">
        {t("workspace.scripts.studio.expression.unsupportedValue" as never)}
      </span>
    );
  } else if (
    kind === "unary" ||
    kind === "binary" ||
    kind === "conditional" ||
    kind === "beatOffset"
  ) {
    editor = (
      <span className="redux-script-expression-inspector-hint">
        {t("workspace.scripts.studio.expression.selectChildHint" as never)}
      </span>
    );
  } else {
    editor = (
      <span className="redux-script-expression-inspector-hint is-scope-invalid">
        {t("workspace.scripts.studio.expression.invalidValue" as never)}
      </span>
    );
  }

  return (
    <div className="redux-script-expression-inspector">
      <div
        className={`redux-script-expression-inspector-editor${
          kind === "unary" || kind === "binary" || kind === "conditional" || kind === "beatOffset"
            ? " is-hint"
            : ""
        }`}
      >
        {editor}
      </div>
    </div>
  );
}
