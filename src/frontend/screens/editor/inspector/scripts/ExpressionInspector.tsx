/** Edits only the currently selected expression node and keeps incomplete input local. */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { type ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import {
  ASSIGNABLE_STEP_FIELDS,
  inferStepValueType,
  stepMethodReceiver,
  type StepMethodExpression,
  type StepScopeBinding,
  type StepValueType,
} from "../../../../../core/extensions/steps.ts";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { NumberListEditor } from "./NumberListEditor.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  EMPTY_EXPRESSION,
  expressionValueKind,
  isBeatValue,
  isEmptyExpression,
  type ExpressionDraftValue,
} from "./scriptExpressionEditorModel.ts";
import { expressionRegistry } from "../../../../../core/extensions/expressionRegistry.ts";

type Variable = "note" | "event";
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

function nodeDescriptionKey(kind: string): string {
  if (
    kind === "member" ||
    kind === "method" ||
    kind === "binary" ||
    kind === "unary" ||
    kind === "conditional" ||
    kind === "index"
  ) {
    return `workspace.scripts.studio.expression.nodeDescription.${kind}`;
  }
  return "workspace.scripts.studio.expression.nodeDescription.literal";
}

function editablePartCount(kind: string): number {
  switch (kind) {
    case "member":
      return 2;
    case "method":
      return 1;
    case "binary":
      return 2;
    case "conditional":
      return 3;
    case "unary":
    case "index":
    case "beatOffset":
      return 1;
    default:
      return 0;
  }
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
  } else if (kind === "numberList" && isRecord(value) && Array.isArray(value.items)) {
    editor = (
      <NumberListEditor
        items={value.items as readonly number[]}
        readOnly={readOnly}
        onChange={(items) => onChange({ kind: "numberList", items })}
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
      <span
        className="redux-script-expression-inspector-input redux-script-expression-constant"
        aria-label={t("workspace.scripts.studio.expression.constants" as never)}
      >
        {kind === "chart"
          ? t("workspace.scripts.studio.expression.chartConstant" as never)
          : t("workspace.scripts.studio.expression.selectionConstant" as never)}
      </span>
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
    // Canonical member receivers carry their object family structurally. This keeps
    // field candidates independent from the legacy value-type inference path.
    const receiverRecord = receiver as Record<string, unknown> | undefined;
    const receiverIsContext =
      receiverRecord?.kind === "selection" || receiverRecord?.kind === "chart";
    const nestedCollection =
      receiverRecord?.kind === "member" &&
      (receiverRecord.name === "lines" ||
        receiverRecord.name === "notes" ||
        receiverRecord.name === "events")
        ? receiverRecord.name
        : undefined;
    const isContextReceiver = receiverIsContext;
    const receiverType = inferStepValueType(receiver, variableTypes, bindingTypes);
    const receiverIsArray = receiverType.kind === "array";
    const receiverObject =
      nestedCollection ??
      (receiver?.kind === "binding" || receiver?.kind === "object"
        ? receiver.object
        : receiverKindObject);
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
    const fieldOptions = receiverIsArray
      ? []
      : isContextReceiver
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
    editor =
      fieldOptions.length === 0 ? (
        <span className="redux-script-expression-inspector-hint">
          {t("workspace.scripts.studio.expression.selectChildHint" as never)}
        </span>
      ) : (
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

  const nodeLabel = t(`workspace.scripts.studio.expression.${kind}` as never);
  const description = t(nodeDescriptionKey(kind) as never);
  const partCount = editablePartCount(kind);
  const isMember = kind === "member" && isRecord(value);
  const memberReceiver =
    isMember && isRecord(value.receiver)
      ? expressionValueKind(value.receiver as ExpressionDraftValue)
      : "";
  const memberName = isMember ? String(value.name ?? "") : "";
  return (
    <div className="redux-script-expression-inspector">
      <div className="redux-script-expression-inspector-summary">
        <div className="redux-script-expression-inspector-summary-title">
          <span className="redux-script-expression-inspector-summary-label">
            {t("workspace.scripts.studio.expression.nodeType" as never)}
          </span>
          <strong>{nodeLabel}</strong>
        </div>
        <p className="redux-script-expression-inspector-summary-description">
          {isMember
            ? t("workspace.scripts.studio.expression.memberResult" as never, {
                receiver: memberReceiver,
                field: memberName,
              })
            : description}
        </p>
      </div>
      <div
        className={`redux-script-expression-inspector-editor${
          kind === "unary" || kind === "binary" || kind === "conditional" || kind === "beatOffset"
            ? " is-hint"
            : ""
        }`}
      >
        {editor}
      </div>
      <div className="redux-script-expression-inspector-footer">
        <span className="redux-script-expression-inspector-footer-label">
          {t("workspace.scripts.studio.expression.editableParts" as never)}
        </span>
        {partCount > 0
          ? t("workspace.scripts.studio.expression.editablePartCount" as never, {
              count: partCount,
            })
          : description}
      </div>
    </div>
  );
}
