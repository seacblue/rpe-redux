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
  useMemo,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import { expressionRegistry } from "../../../../../core/extensions/expressionRegistry.ts";
import { formulaMathArity } from "../../../../../core/extensions/formulaMath.ts";
import type { StepScopeBinding } from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { mergeRefs } from "../../../../platform/mergeRefs.ts";
import { EquationEditor } from "../../curveEvents/EquationEditor.tsx";
import { tokenizeScriptFormula } from "./scriptFormula.ts";

const METHOD_LIKE_FUNCTIONS: ReadonlySet<string> = new Set(["count", "min", "max", "sum"]);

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
  const popupRoot = useRef<HTMLDivElement>(null);
  const inlineVariables = useSyncExternalStore(
    expressionRegistry.subscribe,
    () => expressionRegistry.snapshot().inlineVariables,
    () => expressionRegistry.snapshot().inlineVariables,
  );

  const functions = useMemo(
    () => [...Object.keys(formulaMathArity), "random", "addBeat", "beat"],
    [],
  );
  const references = useMemo(
    () => [
      ...new Set([
        "chart",
        "selection",
        "metadata",
        ...variables,
        ...bindings.map(({ name }) => name),
        ...parameterNames.map((name) => `params.${name}`),
        ...inlineVariables.map((item) => item.name),
      ]),
    ],
    [bindings, inlineVariables, parameterNames, variables],
  );

  useEffect(() => {
    const node = field.current;
    if (node && !readOnly) {
      node.focus({ preventScroll: true });
      node.setSelectionRange(node.value.length, node.value.length);
    } else {
      popupRoot.current?.focus({ preventScroll: true });
    }
  }, [readOnly]);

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
    const { next, caret } = insertAtCaret(value, field.current, text, functionCall);
    onChange(next);
    requestAnimationFrame(() => {
      const node = field.current;
      if (!node) {
        return;
      }
      node.focus({ preventScroll: true });
      node.setSelectionRange(caret, caret);
    });
  };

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
          className="redux-script-editor-card-content"
          onWheel={(event) => event.stopPropagation()}
        >
          <div className={error ? "redux-script-equation-invalid-wrap" : undefined}>
            <EquationEditor
              inputId={inputId}
              multiline
              disabled={readOnly}
              placeholder={t("workspace.scripts.studio.expression.formulaPlaceholder" as never)}
              ariaLabel={t("workspace.scripts.studio.expression.textInput" as never)}
              value={value}
              onChange={onChange}
              inputRef={(node) => {
                field.current = node;
              }}
              tokenize={tokenizeScriptFormula}
            />
          </div>
          {error && (
            <p className="redux-script-expression-error" role="alert">
              {error}
            </p>
          )}
          <section className="redux-script-equation-palette" aria-label="Formula palette">
            <div className="redux-script-equation-palette-head">
              {t("workspace.scripts.studio.expression.methods" as never)}
            </div>
            <div className="redux-script-equation-palette-list">
              {functions.map((name) => (
                <Button
                  key={name}
                  type="button"
                  variant="outlined"
                  className="redux-script-equation-chip"
                  disabled={readOnly}
                  onClick={() => insert(name, true)}
                >
                  {name}
                </Button>
              ))}
            </div>
            <div className="redux-script-equation-palette-head">
              {t("workspace.scripts.studio.expression.references" as never)}
            </div>
            <div className="redux-script-equation-palette-list">
              {references.map((name) => (
                <Button
                  key={name}
                  type="button"
                  variant="outlined"
                  className="redux-script-equation-chip"
                  disabled={readOnly}
                  onClick={() => insert(name, false)}
                >
                  {name}
                </Button>
              ))}
            </div>
          </section>
        </div>
      </div>
      {footer ? <div className="reduxScriptExpressionFxFooter">{footer}</div> : null}
    </div>
  );
}
