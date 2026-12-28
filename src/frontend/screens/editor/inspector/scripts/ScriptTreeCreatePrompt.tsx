/**
 * Inline naming prompt for adding a local folder or script to the Scripts tree.
 *
 * The list owns validation and persistence; this component only maps the draft
 * and error state onto the shared Popconfirm and field primitives.
 */
import { useEffect, useRef } from "react";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Popconfirm } from "../../../../../design/components/popconfirm/Popconfirm.tsx";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
import { useTranslation } from "../../../../../i18n/react.ts";

/** Kind of local tree entry currently being named. */
export type ScriptTreeCreateKind = "folder" | "script";

/** Draft state for one open create prompt. */
export interface ScriptTreeCreatePromptState {
  readonly kind: ScriptTreeCreateKind;
  readonly anchor: HTMLElement;
  readonly value: string;
  readonly error?: string;
  readonly folderId: string;
}

interface ScriptTreeCreatePromptProps {
  prompt: ScriptTreeCreatePromptState | null;
  /** Whether the current name fails the same live rule used by the commit. */
  incomplete: boolean;
  onValueChange(value: string): void;
  onCancel(): void;
  onConfirm(): void;
}

/** Render a compact name field anchored to the button that opened it. */
export function ScriptTreeCreatePrompt({
  prompt,
  incomplete,
  onValueChange,
  onCancel,
  onConfirm,
}: ScriptTreeCreatePromptProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const open = prompt !== null;

  useEffect(() => {
    if (!open) {
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [open]);
  useEffect(() => {
    if (!prompt?.error) {
      return;
    }
    reportValidationIssues(confirmRef.current, [
      {
        control: inputRef.current,
        message: prompt.error,
      },
    ]);
  }, [prompt]);

  return (
    <Popconfirm
      open={open}
      anchor={prompt?.anchor ?? null}
      title={t(
        prompt?.kind === "folder"
          ? "workspace.scripts.studio.library.newFolder"
          : "workspace.scripts.studio.library.newScript",
      )}
      confirmLabel={t("common.action.confirm")}
      confirmRef={confirmRef}
      confirmIncomplete={Boolean(prompt && (incomplete || prompt.error))}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      <FieldRow
        density="compact"
        label={t(
          prompt?.kind === "folder"
            ? "editorPanels.scripts.folderName"
            : "editorPanels.scripts.scriptName",
        )}
        control={(id) => (
          <Input
            id={id}
            ref={inputRef}
            type="text"
            aria-invalid={Boolean(prompt?.error) || undefined}
            data-autofocus="true"
            value={prompt?.value ?? ""}
            onChange={(event) => onValueChange(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onConfirm();
              } else if (event.key === "Escape") {
                event.preventDefault();
                onCancel();
              }
            }}
          />
        )}
      />
    </Popconfirm>
  );
}
