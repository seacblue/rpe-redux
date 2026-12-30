/**
 * Renders the curve-style formula editor inside the script's secondary viewport popup.
 *
 * Keeps keyboard focus on the inner textarea (preventing canvas-level Backspace/Delete
 * step deletion), blocks Undo/Redo/Delete leakage to the flow canvas, forwards read-only
 * state to `EquationEditor`, displays live syntax validation errors, and exposes all
 * PR-4 math functions, `params.*`, and registered extension inline variables.
 */

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import { expressionRegistry } from "../../../../../core/scripts/expressionRegistry.ts";
import { extendFields } from "../../../../../core/global/chart/extendFields.ts";
import type { StepScopeBinding, StepValueType } from "../../../../../core/scripts/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { mergeRefs } from "../../../../platform/mergeRefs.ts";
import { EquationEditor } from "../../curveEvents/EquationEditor.tsx";
import {
  ExpressionPalette,
  ExpressionRecentGroup,
  useExpressionPaletteRecentItems,
} from "./ExpressionPalette.tsx";
import {
  buildExpressionMethodPaletteGroups,
  type ExpressionPaletteGroup,
  type ExpressionPaletteItem,
} from "./expressionPaletteModel.ts";
import { tokenizeScriptFormula } from "./scriptFormula.ts";
import {
  scriptFormulaCompletionAt,
  type ScriptCompletionCandidate,
  type ScriptCompletionKind,
  type ScriptFormulaCompletion,
} from "./scriptFormulaCompletion.ts";

const METHOD_LIKE_FUNCTIONS: ReadonlySet<string> = new Set([
  "count",
  "min",
  "max",
  "sum",
  "filter",
  "map",
  "concat",
  "toUpperCase",
  "toLowerCase",
  "trim",
  "includes",
  "startsWith",
  "endsWith",
  "slice",
  "replace",
  "isNumber",
]);

const VARIABLE_GROUPS = [
  ["bindings", "workspace.scripts.studio.expression.binding"],
  ["variables", "workspace.scripts.studio.expression.variables"],
  ["parameters", "workspace.scripts.studio.expression.parameter"],
  ["inline-variables", "workspace.scripts.studio.expression.inlineVariables"],
] as const;

function paletteInsertion(item: ExpressionPaletteItem): {
  readonly text: string;
  readonly functionCall: boolean;
} {
  if (item.id.startsWith("method:")) {
    return { text: item.id.slice("method:".length), functionCall: true };
  }
  if (item.id.startsWith("const:")) {
    return { text: item.id.slice("const:".length), functionCall: false };
  }
  return { text: item.label, functionCall: false };
}

const COMPLETION_KIND_META: Readonly<
  Record<
    ScriptCompletionKind,
    {
      readonly icon: "fx" | "layers" | "pencil" | "sliders" | "loop" | "star";
      readonly labelKey: string;
    }
  >
> = {
  method: {
    icon: "fx",
    labelKey: "workspace.scripts.studio.expression.completion.kind.method",
  },
  function: {
    icon: "fx",
    labelKey: "workspace.scripts.studio.expression.completion.kind.function",
  },
  field: {
    icon: "layers",
    labelKey: "workspace.scripts.studio.expression.completion.kind.field",
  },
  variable: {
    icon: "pencil",
    labelKey: "workspace.scripts.studio.expression.completion.kind.variable",
  },
  parameter: {
    icon: "sliders",
    labelKey: "workspace.scripts.studio.expression.completion.kind.parameter",
  },
  binding: {
    icon: "loop",
    labelKey: "workspace.scripts.studio.expression.completion.kind.binding",
  },
  constant: {
    icon: "star",
    labelKey: "workspace.scripts.studio.expression.completion.kind.constant",
  },
};

/** Whether a prefix expression token after `leftChar` needs an explicit `*`. */
function needsMultiplicationBefore(beforeText: string, token: string): boolean {
  const last = beforeText.at(-1);
  if (!last || !token) {
    return false;
  }
  return (/[0-9)]/u.test(last) && /[A-Za-z_(]/u.test(token[0])) || false;
}

/** Whether inserting a token before `afterText` needs an explicit trailing `*`. */
function needsMultiplicationAfter(token: string, afterText: string): boolean {
  const next = afterText[0];
  const last = token.at(-1);
  if (!last || !next) {
    return false;
  }
  return /[0-9)]/u.test(last) && /[A-Za-z0-9_(]/u.test(next);
}

/** Insert a function call or identifier at the active caret without generating broken `*min()`. */
function insertAtCaret(
  value: string,
  input: HTMLTextAreaElement | null,
  text: string,
  functionCall: boolean,
): { readonly next: string; readonly caret: number } {
  const start = input?.selectionStart ?? value.length;
  const end = input?.selectionEnd ?? start;
  const before = value.slice(0, start);
  const selected = value.slice(start, end);
  const after = value.slice(end);

  if (functionCall && selected.trim().length > 0) {
    const wrapped = `${text}(${selected})`;
    const prefix = needsMultiplicationBefore(before, wrapped) ? "*" : "";
    const suffix = needsMultiplicationAfter(wrapped, after) ? "*" : "";
    const next = `${before}${prefix}${wrapped}${suffix}${after}`;
    return { next, caret: before.length + prefix.length + wrapped.length };
  }

  if (
    functionCall &&
    METHOD_LIKE_FUNCTIONS.has(text) &&
    /[A-Za-z0-9_)\]]$/u.test(before) &&
    !/\.\s*$/u.test(before)
  ) {
    const call = `.${text}()`;
    const next = `${before}${call}${after}`;
    return { next, caret: before.length + call.length - 1 };
  }

  const token = functionCall ? `${text}()` : text;
  const prefix = needsMultiplicationBefore(before, token) ? "*" : "";
  const separator =
    !prefix &&
    before.length > 0 &&
    /[A-Za-z0-9_]/u.test(before.at(-1) ?? "") &&
    !before.endsWith(".") &&
    /[A-Za-z_]/u.test(token[0] ?? "")
      ? " "
      : "";
  const suffix = needsMultiplicationAfter(token, after) ? "*" : "";
  const next = `${before}${prefix}${separator}${token}${suffix}${after}`;
  const caretOffset = before.length + prefix.length + separator.length + token.length;
  return { next, caret: functionCall ? caretOffset - 1 : caretOffset };
}

/** Renders the curve-style expression editor as a draggable viewport popup. */
export function ScriptEquationEditorPopup({
  value,
  variables,
  bindings,
  parameterNames = [],
  variableTypes = new Map(),
  readOnly,
  error,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onChange,
  onClose,
  style,
  windowRef,
  onHeaderPointerDown,
  onHeaderPointerMove,
  onHeaderPointerUp,
  onHeaderPointerCancel,
  onActivate,
  isActive,
  footer,
}: {
  value: string;
  variables: readonly string[];
  bindings: readonly StepScopeBinding[];
  parameterNames?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  readOnly: boolean;
  error?: string | null;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onChange(value: string): void;
  onClose(): void;
  style: CSSProperties;
  windowRef?: Ref<HTMLDivElement>;
  onHeaderPointerDown(event: ReactPointerEvent<HTMLDivElement>): void;
  onHeaderPointerMove(event: ReactPointerEvent<HTMLDivElement>): void;
  onHeaderPointerUp(event: ReactPointerEvent<HTMLDivElement>): void;
  onHeaderPointerCancel(event: ReactPointerEvent<HTMLDivElement>): void;
  onActivate?(): void;
  isActive?: boolean;
  footer?: ReactNode;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const pendingCaretRef = useRef<number | null>(null);
  const popupRoot = useRef<HTMLDivElement>(null);
  const inlineVariables = useSyncExternalStore(
    expressionRegistry.subscribe,
    () => expressionRegistry.snapshot().inlineVariables,
    () => expressionRegistry.snapshot().inlineVariables,
  );
  const extendRevision = useSyncExternalStore(
    extendFields.subscribe.bind(extendFields),
    () => extendFields.getRevision(),
    () => extendFields.getRevision(),
  );
  const [caret, setCaret] = useState(value.length);
  const [activeOption, setActiveOption] = useState({ key: "", index: 0 });
  const [dismissedCompletionKey, setDismissedCompletionKey] = useState<string | null>(null);
  const completion = useMemo(() => {
    void extendRevision;
    const registeredFields: Record<
      "lines" | "notes" | "events",
      { name: string; type: "number" | "string" }[]
    > = { lines: [], notes: [], events: [] };
    for (const definition of extendFields.list()) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(definition.field)) {
        continue;
      }
      const family =
        definition.objectKind === "note"
          ? "notes"
          : definition.objectKind === "event"
            ? "events"
            : "lines";
      registeredFields[family].push({
        name: definition.field,
        type: definition.kind === "number" ? "number" : "string",
      });
    }
    return scriptFormulaCompletionAt(value, caret, {
      variableTypes,
      bindings,
      variables,
      parameterNames,
      registeredFields,
    });
  }, [bindings, caret, extendRevision, parameterNames, value, variableTypes, variables]);
  const visibleCompletion =
    completion && dismissedCompletionKey !== completion.key ? completion : null;
  const activeIndex =
    visibleCompletion && activeOption.key === visibleCompletion.key
      ? Math.min(activeOption.index, visibleCompletion.candidates.length - 1)
      : 0;

  const variableItems = useMemo(() => {
    const items = [
      ...bindings.map(({ name, object }) => ({
        id: `binding:${name}:${object}`,
        group: "bindings",
        name,
        helpKey: "workspace.scripts.studio.expression.help.binding",
      })),
      ...variables.map((name) => ({
        id: `var:${name}`,
        group: "variables",
        name,
        helpKey: "workspace.scripts.studio.expression.help.variable",
      })),
      ...parameterNames.map((name) => ({
        id: `param:${name}`,
        group: "parameters",
        name: `params.${name}`,
        helpKey: "workspace.scripts.studio.expression.help.parameter",
      })),
      ...inlineVariables.map((item) => ({
        id: `inline:${item.ref.owner}:${item.ref.id}`,
        group: "inline-variables",
        name: item.name,
        helpKey: "workspace.scripts.studio.expression.help.inline",
      })),
    ];
    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.name)) {
        return false;
      }
      seen.add(item.name);
      return true;
    });
  }, [bindings, inlineVariables, parameterNames, variables]);
  const constants = [
    { name: "chart", titleKey: "workspace.scripts.studio.expression.chartConstant" },
    { name: "selection", titleKey: "workspace.scripts.studio.expression.selectionConstant" },
    { name: "metadata", titleKey: "workspace.scripts.studio.expression.metadata" },
  ] as const;

  useEffect(() => {
    const node = field.current;
    if (node && !readOnly) {
      node.focus({ preventScroll: true });
      node.setSelectionRange(node.value.length, node.value.length);
    } else {
      popupRoot.current?.focus({ preventScroll: true });
    }
  }, [readOnly]);

  useLayoutEffect(() => {
    const pendingCaret = pendingCaretRef.current;
    const node = field.current;
    if (pendingCaret === null || !node) {
      return;
    }
    pendingCaretRef.current = null;
    node.focus({ preventScroll: true });
    node.setSelectionRange(pendingCaret, pendingCaret);
    setCaret(pendingCaret);
  }, [value]);

  useEffect(() => {
    const popup = popupRoot.current;
    if (!popup) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      event.stopPropagation();
      const target = event.target instanceof Element ? event.target : null;
      const scroller = target?.closest<HTMLElement>(".redux-script-editor-card-content") ?? null;
      if (!scroller || !popup.contains(scroller)) {
        event.preventDefault();
        return;
      }
      if (event.defaultPrevented) {
        event.preventDefault();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1;
        scroller.scrollTop += event.deltaY * unit;
      }
    };
    popup.addEventListener("wheel", onWheel, { passive: false });
    return () => popup.removeEventListener("wheel", onWheel);
  }, []);

  const insert = (text: string, functionCall: boolean) => {
    if (readOnly) {
      return;
    }
    const { next, caret: nextCaret } = insertAtCaret(value, field.current, text, functionCall);
    pendingCaretRef.current = nextCaret;
    setCaret(nextCaret);
    setDismissedCompletionKey(null);
    onChange(next);
  };

  const acceptCompletion = (
    candidate: ScriptCompletionCandidate,
    source: ScriptFormulaCompletion,
  ) => {
    if (readOnly) {
      return;
    }
    const insertion = candidate.callable ? `${candidate.name}()` : candidate.name;
    const before = value.slice(0, source.replaceStart);
    const after = value.slice(source.replaceEnd);
    const next = `${before}${insertion}${after}`;
    const nextCaret =
      before.length + (candidate.callable ? candidate.name.length + 1 : insertion.length);
    pendingCaretRef.current = nextCaret;
    setCaret(nextCaret);
    setDismissedCompletionKey(null);
    onChange(next);
  };

  const handleFormulaChange = (next: string) => {
    setDismissedCompletionKey(null);
    onChange(next);
    setCaret(field.current?.selectionStart ?? next.length);
  };

  const handleFormulaKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (readOnly || !visibleCompletion) {
      return false;
    }
    const { key, candidates } = visibleCompletion;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const nextIndex = (activeIndex + delta + candidates.length) % candidates.length;
      setActiveOption({ key, index: nextIndex });
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      const candidate = candidates[activeIndex];
      if (candidate) {
        event.preventDefault();
        event.stopPropagation();
        acceptCompletion(candidate, visibleCompletion);
        return true;
      }
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDismissedCompletionKey(visibleCompletion.key);
      return true;
    }
    return false;
  };

  const referenceGroups: ExpressionPaletteGroup[] = VARIABLE_GROUPS.flatMap(
    ([groupId, labelKey]): ExpressionPaletteGroup[] => {
      const items = variableItems
        .filter((item) => item.group === groupId)
        .map((item) => ({
          id: item.id,
          label: item.name,
          title: item.name,
          description: t(item.helpKey as never),
          disabled: readOnly,
        }));
      return items.length > 0
        ? [{ id: `reference-group:${groupId}`, label: t(labelKey), items }]
        : [];
    },
  );
  const paletteGroups: ExpressionPaletteGroup[] = [
    ...(referenceGroups.length > 0
      ? [
          {
            id: "reference-family:scope",
            label: t("workspace.scripts.studio.expression.palette.scope" as never),
            groups: referenceGroups,
          },
        ]
      : []),
    {
      id: "reference-family:context",
      label: t("workspace.scripts.studio.expression.palette.context" as never),
      items: constants.map((constant) => ({
        id: `const:${constant.name}`,
        label: constant.name,
        title: t(constant.titleKey),
        description: t(`workspace.scripts.studio.expression.help.${constant.name}` as never),
        disabled: readOnly,
      })),
    },
    ...buildExpressionMethodPaletteGroups({
      t,
      disabled: readOnly,
    }),
  ];
  const recentItems = useExpressionPaletteRecentItems(paletteGroups);
  const activeCompletionCandidate = visibleCompletion?.candidates[activeIndex];

  return (
    <div
      ref={mergeRefs(popupRoot, windowRef)}
      className={`redux-script-floating-window reduxScriptExpressionFxWindow is-entered${isActive ? " is-active-surface" : ""}`}
      role="dialog"
      tabIndex={-1}
      aria-label={t("workspace.scripts.studio.expression.fxTitle" as never)}
      data-control-popup-boundary="escape"
      data-control-popup-stack="above-sidebar"
      style={style}
      onPointerDown={(event) => {
        onActivate?.();
        event.stopPropagation();
      }}
      onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onFocusCapture={onActivate}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
          return;
        }
        if (event.key === "Backspace" || event.key === "Delete") {
          event.stopPropagation();
          return;
        }
        const modifier = event.ctrlKey || event.metaKey;
        const lowerKey = event.key.toLowerCase();
        if (modifier && (lowerKey === "z" || lowerKey === "y")) {
          event.stopPropagation();
          const target = event.target as HTMLElement | null;
          const inTextEntry = Boolean(target?.closest("textarea, input"));
          if (!inTextEntry && !readOnly) {
            event.preventDefault();
            if (lowerKey === "y" || (lowerKey === "z" && event.shiftKey)) {
              onRedo?.();
            } else {
              onUndo?.();
            }
          }
        }
      }}
    >
      <div
        className="redux-script-editor-card-header reduxScriptExpressionFxHeader"
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
        onPointerCancel={onHeaderPointerCancel}
      >
        <strong>{t("workspace.scripts.studio.expression.fxTitle" as never)}</strong>
        <div className="redux-script-expression-fx-header-actions">
          {onUndo && (
            <IconButton
              icon="undo"
              size="small"
              variant="plain"
              disabled={readOnly || !canUndo}
              label={t("workspace.scripts.studio.expression.undo" as never)}
              onClick={onUndo}
            />
          )}
          {onRedo && (
            <IconButton
              icon="redo"
              size="small"
              variant="plain"
              disabled={readOnly || !canRedo}
              label={t("workspace.scripts.studio.expression.redo" as never)}
              onClick={onRedo}
            />
          )}
          <IconButton
            icon="close"
            size="small"
            variant="plain"
            label={t("workspace.scripts.studio.expression.fxClose" as never)}
            onClick={onClose}
          />
        </div>
      </div>
      <div className="redux-script-editor-card-body reduxScriptExpressionFxBody">
        <div
          className="redux-script-editor-card-content reduxScriptExpressionFxContent"
          onWheel={(event) => event.stopPropagation()}
        >
          <div className="reduxScriptExpressionFxInputPane">
            <EquationEditor
              inputId={inputId}
              multiline
              disabled={readOnly}
              invalid={Boolean(error)}
              placeholder={t("workspace.scripts.studio.expression.formulaPlaceholder" as never)}
              ariaLabel={t("workspace.scripts.studio.expression.textInput" as never)}
              value={value}
              onChange={handleFormulaChange}
              onCaretChange={(nextCaret) => setCaret(nextCaret)}
              onKeyDown={handleFormulaKeyDown}
              inputRef={(node) => {
                field.current = node;
              }}
              tokenize={tokenizeScriptFormula}
            />
            {!readOnly && visibleCompletion && (
              <div
                className="reduxScriptExpressionCompletion"
                data-script-formula-completion-list="true"
              >
                <div
                  className="reduxScriptExpressionCompletionOptions"
                  role="listbox"
                  aria-label={t("workspace.scripts.studio.expression.completion.label" as never)}
                >
                  {visibleCompletion.candidates.map((candidate, index) => {
                    const meta = COMPLETION_KIND_META[candidate.kind];
                    return (
                      <Button
                        key={candidate.id}
                        type="button"
                        variant="plain"
                        size="sm"
                        density="compact"
                        role="option"
                        aria-selected={index === activeIndex}
                        className={`reduxScriptExpressionCompletionItem${index === activeIndex ? " is-active" : ""}`}
                        data-script-formula-completion={candidate.name}
                        data-script-formula-completion-kind={candidate.kind}
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => acceptCompletion(candidate, visibleCompletion)}
                      >
                        <span
                          className={`reduxScriptExpressionCompletionIcon is-${candidate.kind}`}
                          role="img"
                          data-tip-title={t(meta.labelKey as never)}
                          aria-label={t(meta.labelKey as never)}
                        >
                          <Icon name={meta.icon} size={12} />
                        </span>
                        <span className="reduxScriptExpressionCompletionMain">
                          <code>{candidate.callable ? `${candidate.name}()` : candidate.name}</code>
                        </span>
                      </Button>
                    );
                  })}
                </div>
                {activeCompletionCandidate && (
                  <div
                    className="reduxScriptExpressionCompletionDetail"
                    data-script-formula-completion-detail="true"
                    data-script-formula-completion-detail-kind={activeCompletionCandidate.kind}
                  >
                    {activeCompletionCandidate.signature && (
                      <code className="reduxScriptExpressionCompletionSignature">
                        {activeCompletionCandidate.signature}
                      </code>
                    )}
                    <span className="reduxScriptExpressionCompletionDescription">
                      {t(
                        activeCompletionCandidate.detailKey as never,
                        activeCompletionCandidate.detailParams,
                      )}
                    </span>
                  </div>
                )}
              </div>
            )}
            {recentItems.length > 0 && (
              <div className="redux-expression-palette reduxScriptExpressionFxHistory">
                <ExpressionRecentGroup
                  items={recentItems}
                  onSelect={(item) => {
                    const target = paletteInsertion(item);
                    insert(target.text, target.functionCall);
                  }}
                />
              </div>
            )}
          </div>
          <aside className="reduxScriptExpressionFxPalettePane">
            <ExpressionPalette
              className="redux-script-equation-palette"
              ariaLabel={t("workspace.scripts.studio.expression.palette.label" as never)}
              groups={paletteGroups}
              includeRecent={false}
              onSelect={(item) => {
                const target = paletteInsertion(item);
                insert(target.text, target.functionCall);
              }}
            />
          </aside>
        </div>
      </div>
      {footer ? <div className="reduxScriptExpressionFxFooter">{footer}</div> : null}
    </div>
  );
}
