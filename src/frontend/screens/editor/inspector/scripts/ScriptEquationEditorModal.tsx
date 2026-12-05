/** Renders the curve-style text editor inside the script's secondary canvas popup. */
import {
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from "react";
import { formulaMathArity } from "../../../../../core/extensions/formulaMath.ts";
import type { StepScopeBinding } from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { mergeRefs } from "../../../../platform/mergeRefs.ts";
import { EquationEditor } from "../../curveEvents/EquationEditor.tsx";
import { tokenizeScriptFormula } from "./scriptFormula.ts";

/** Whether adjacent formula tokens need an explicit multiplication sign. */
function needsMultiplication(left: string | undefined, right: string | undefined): boolean {
  return Boolean(left && right && /[A-Za-z0-9_)]/u.test(left) && /[A-Za-z0-9_(]/u.test(right));
}

/** Insert a token at the active caret, preserving simple multiplication boundaries. */
function insertAtCaret(value: string, input: HTMLTextAreaElement | null, text: string): string {
  const start = input?.selectionStart ?? value.length;
  const end = input?.selectionEnd ?? start;
  const prefix = needsMultiplication(value[start - 1], text[0]) ? "*" : "";
  const suffix = needsMultiplication(text.at(-1), value[end]) ? "*" : "";
  return `${value.slice(0, start)}${prefix}${text}${suffix}${value.slice(end)}`;
}

/** Renders the curve-style expression editor as a draggable canvas child, not a document modal. */
export function ScriptEquationEditorPopup({
  value,
  variables,
  bindings,
  readOnly,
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
}: {
  value: string;
  variables: readonly string[];
  bindings: readonly StepScopeBinding[];
  readOnly: boolean;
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
}) {
  const { t } = useTranslation();
  const field = useRef<HTMLTextAreaElement>(null);
  const popupRoot = useRef<HTMLDivElement>(null);
  const functions = useMemo(() => Object.keys(formulaMathArity), []);
  const references = useMemo(
    () => [
      ...new Set([
        "chart",
        "selection",
        "metadata",
        ...variables,
        ...bindings.map(({ name }) => name),
      ]),
    ],
    [bindings, variables],
  );

  useEffect(() => {
    const node = field.current;
    node?.focus();
    node?.setSelectionRange(node?.value.length ?? 0, node?.value.length ?? 0);
  }, []);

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
    const token = functionCall ? `${text}()` : text;
    const start = field.current?.selectionStart ?? value.length;
    const prefixLength = needsMultiplication(value[start - 1], token[0]) ? 1 : 0;
    const next = insertAtCaret(value, field.current, token);
    onChange(next);
    requestAnimationFrame(() => {
      const node = field.current;
      if (!node) {
        return;
      }
      node.focus();
      const caret = start + prefixLength + token.length - (functionCall ? 1 : 0);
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
        <IconButton
          icon="close"
          size="small"
          variant="plain"
          label={t("workspace.scripts.studio.expression.fxClose" as never)}
          onClick={onClose}
        />
      </div>
      <div className="redux-script-editor-card-body reduxScriptExpressionFxBody">
        <div
          className="redux-script-editor-card-content"
          onWheel={(event) => event.stopPropagation()}
        >
          <EquationEditor
            inputId="script-equation-popup"
            multiline
            ariaLabel={t("workspace.scripts.studio.expression.textInput" as never)}
            value={value}
            onChange={onChange}
            inputRef={(node) => {
              field.current = node;
            }}
            tokenize={tokenizeScriptFormula}
          />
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
    </div>
  );
}
