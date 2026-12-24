/**
 * Syntax-highlighted text field for curve equations.
 *
 * A transparent textarea owns editing and selection; the matching `<pre>` layer
 * paints the same string with token colors. Both layers share font, padding,
 * wrapping, and scroll offsets so the caret stays aligned with the colors.
 */
import { useMemo, useRef, type KeyboardEvent, type UIEvent } from "react";
import { IconButton } from "../../../../design/components/button/IconButton.tsx";
import { tokenizeEquation, type EquationToken } from "./equationSyntax.ts";

/** Props for one syntax-highlighted equation field. */
export interface EquationEditorProps {
  value: string;
  onChange(value: string): void;
  ariaLabel: string;
  /** Applies to the native textarea so callers keep their existing test hooks. */
  className?: string;
  inputId?: string;
  multiline?: boolean;
  placeholder?: string;
  disabled?: boolean;
  /** Receives the textarea node for palette insertion and focus management. */
  inputRef?: (node: HTMLTextAreaElement | null) => void;
  onFocus?(): void;
  /** Receives the caret offset after text or selection changes. */
  onCaretChange?(caret: number): void;
  /** Intercept a textarea key before built-in shortcuts; return true when consumed. */
  onKeyDown?(event: KeyboardEvent<HTMLTextAreaElement>): boolean;
  autoFocus?: boolean;
  /** Opens the enlarged editor for this field. */
  onOpenEditor?(): void;
  /** Accessible name for the three-dot action. */
  actionLabel?: string;
  /** Supplies a different display vocabulary for another formula editor. */
  tokenize?(value: string): readonly EquationToken[];
  /** Marks the field for submit-time validation without painting a persistent error. */
  invalid?: boolean;
}

/** One equation field with live token coloring. */
export function EquationEditor({
  value,
  onChange,
  ariaLabel,
  className = "",
  inputId,
  multiline = false,
  placeholder,
  disabled = false,
  inputRef,
  onFocus,
  onCaretChange,
  onKeyDown,
  autoFocus = false,
  onOpenEditor,
  actionLabel,
  tokenize = tokenizeEquation,
  invalid = false,
}: EquationEditorProps) {
  const highlight = useRef<HTMLPreElement>(null);
  const tokens = useMemo(() => tokenize(value), [value, tokenize]);

  /** Keep the highlight layer aligned with the textarea's scroll offsets. */
  const syncScroll = (event: UIEvent<HTMLTextAreaElement>) => {
    const pre = highlight.current;
    if (!pre) {
      return;
    }
    pre.scrollTop = event.currentTarget.scrollTop;
    pre.scrollLeft = event.currentTarget.scrollLeft;
  };

  /** Keep a single-line equation from accepting a newline. */
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (onKeyDown?.(event)) {
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === "Backspace") {
      event.preventDefault();
      onChange("");
      return;
    }
    if (!multiline && event.key === "Enter") {
      event.preventDefault();
    }
  };

  const reportCaret = (node: HTMLTextAreaElement) => {
    onCaretChange?.(node.selectionStart ?? node.value.length);
  };

  return (
    <div
      className={`curve-equation-editor${multiline ? " is-multiline" : ""}${
        onOpenEditor ? " has-action" : ""
      }`}
    >
      <pre ref={highlight} className="curve-equation-highlight" aria-hidden="true">
        {tokens.map((token, index) =>
          token.kind === "space" ? (
            token.text
          ) : (
            <span
              key={`${index}:${token.kind}`}
              className={`curve-equation-token is-${token.kind}`}
            >
              {token.text}
            </span>
          ),
        )}
        {value.endsWith("\n") ? "\n" : null}
      </pre>
      <textarea
        ref={(node) => {
          inputRef?.(node);
        }}
        id={inputId}
        className={`curve-equation-input ${className}`}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        rows={multiline ? 5 : 1}
        wrap={multiline ? "soft" : "off"}
        spellCheck={false}
        autoComplete="off"
        autoFocus={autoFocus}
        onChange={(event) => {
          onChange(event.currentTarget.value);
          reportCaret(event.currentTarget);
        }}
        onScroll={syncScroll}
        onKeyDown={handleKeyDown}
        onKeyUp={(event) => reportCaret(event.currentTarget)}
        onClick={(event) => reportCaret(event.currentTarget)}
        onSelect={(event) => reportCaret(event.currentTarget)}
        onFocus={(event) => {
          onFocus?.();
          reportCaret(event.currentTarget);
        }}
      />
      {onOpenEditor ? (
        <IconButton
          type="button"
          variant="plain"
          className="curve-equation-more"
          icon="bezier"
          size="small"
          label={actionLabel ?? ariaLabel}
          title={actionLabel ?? ariaLabel}
          onClick={onOpenEditor}
        />
      ) : null}
    </div>
  );
}
