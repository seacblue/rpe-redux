/**
 * The quantity prompt for a new line batch or noise-area batch.
 *
 * It is a pure Popconfirm form: the tree owns the draft value and the commit
 * handler, so this file only maps the draft to labels and the input control.
 */
import type { RefObject } from "react";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Popconfirm } from "../../../../../design/components/popconfirm/Popconfirm.tsx";
import { t } from "../../../../../i18n/index.ts";

/** One create action must add at least this many lines, groups, or noise areas. */
export const MIN_BATCH_COUNT = 1;

/** One create action may add at most this many lines, groups, or noise areas. */
export const MAX_BATCH_COUNT = 100;

/** Whether the open create form lacks a valid batch count. */
export function createPromptIncomplete(prompt: CreatePrompt | null): boolean {
  if (!prompt) {
    return false;
  }
  const amount = Number(prompt.value);
  return !Number.isSafeInteger(amount) || amount < MIN_BATCH_COUNT || amount > MAX_BATCH_COUNT;
}

/** The in-progress quantity dialog: kind, target folder, anchor, and draft value. */
export interface CreatePrompt {
  kind: "line" | "noise";
  /** The folder new lines go into; ignored for noise areas. */
  group: number;
  anchor: HTMLElement;
  value: string;
}

interface LineTreeCreatePromptProps {
  prompt: CreatePrompt | null;
  labels: readonly string[];
  inputRef: RefObject<HTMLInputElement | null>;
  confirmRef: RefObject<HTMLButtonElement | null>;
  confirmIncomplete: boolean;
  onValueChange(value: string): void;
  onCancel(): void;
  onConfirm(): void;
}

/** Renders the create prompt; a null draft keeps the popover closed. */
export function LineTreeCreatePrompt({
  prompt,
  labels,
  inputRef,
  confirmRef,
  confirmIncomplete,
  onValueChange,
  onCancel,
  onConfirm,
}: LineTreeCreatePromptProps) {
  return (
    <Popconfirm
      open={prompt !== null}
      anchor={prompt?.anchor ?? null}
      title={t(
        prompt?.kind === "line"
          ? "editorPanels.linePanel.addLinesTitle"
          : "editorPanels.linePanel.addNoiseAreasTitle",
      )}
      description={
        prompt?.kind === "line"
          ? t("editorPanels.linePanel.addLinesDescription", {
              group: labels[prompt.group] ?? "",
            })
          : t("editorPanels.linePanel.addNoiseAreasDescription")
      }
      confirmLabel={t("common.action.confirm")}
      confirmRef={confirmRef}
      confirmIncomplete={confirmIncomplete}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      <FieldRow
        density="compact"
        label={t(
          prompt?.kind === "line"
            ? "editorPanels.linePanel.addLinesCount"
            : "editorPanels.linePanel.addNoiseAreasCount",
        )}
        control={(id) => (
          <Input
            id={id}
            ref={inputRef}
            type="number"
            min={MIN_BATCH_COUNT}
            max={MAX_BATCH_COUNT}
            step={1}
            value={prompt?.value ?? ""}
            onChange={(event) => {
              const value = event.currentTarget.value;
              onValueChange(value);
            }}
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
