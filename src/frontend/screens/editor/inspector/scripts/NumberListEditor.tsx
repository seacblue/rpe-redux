/**
 * Edits numeric list items while retaining incomplete field drafts locally so `NaN`
 * is never written into the script AST.
 */

import { useEffect, useRef, useState } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

interface NumberListRow {
  readonly id: number;
  readonly text: string;
}

function parseFiniteDraft(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function itemsSignature(items: readonly number[]): string {
  return items.map((entry) => (Number.isFinite(entry) ? String(entry) : "NaN")).join(",");
}

let nextNumberListRowId = 1;

function createRowsFromItems(items: readonly number[]): readonly NumberListRow[] {
  return items.map((item) => ({
    id: nextNumberListRowId++,
    text: Number.isFinite(item) ? String(item) : "",
  }));
}

/** Render editable numeric list rows with local string drafts, indices, and validation. */
export function NumberListEditor({
  items,
  readOnly,
  onChange,
  onValidityChange,
}: {
  items: readonly number[];
  readOnly: boolean;
  onChange(items: readonly number[]): void;
  onValidityChange?: (valid: boolean, error?: string | null) => void;
}) {
  const { t } = useTranslation();
  const lastCommitted = useRef(itemsSignature(items));
  const [rows, setRows] = useState<readonly NumberListRow[]>(() => createRowsFromItems(items));

  useEffect(() => {
    const signature = itemsSignature(items);
    if (signature === lastCommitted.current) {
      return;
    }
    lastCommitted.current = signature;
    setRows(createRowsFromItems(items));
  }, [items]);

  const invalidFlags = rows.map((row) => parseFiniteDraft(row.text) === null);
  const hasInvalid = invalidFlags.some(Boolean);
  const invalidMessage = t("workspace.scripts.studio.expression.numberListInvalid" as never);

  useEffect(() => {
    onValidityChange?.(!hasInvalid, hasInvalid ? invalidMessage : null);
  }, [hasInvalid, invalidMessage, onValidityChange]);

  const commitRows = (nextRows: readonly NumberListRow[]) => {
    setRows(nextRows);
    const parsed = nextRows.map((row) => parseFiniteDraft(row.text));
    if (parsed.every((value): value is number => value !== null)) {
      lastCommitted.current = itemsSignature(parsed);
      onChange(parsed);
    }
  };

  const updateRow = (rowId: number, text: string) => {
    const nextRows = rows.map((row) => (row.id === rowId ? { ...row, text } : row));
    setRows(nextRows);
    const parsed = parseFiniteDraft(text);
    if (parsed !== null) {
      const index = rows.findIndex((row) => row.id === rowId);
      if (index >= 0) {
        const nextItems = items.map((entry, idx) =>
          idx === index ? parsed : Number.isFinite(entry) ? entry : 0,
        );
        if (nextItems.length === nextRows.length) {
          lastCommitted.current = itemsSignature(nextItems);
          onChange(nextItems);
        }
      }
    }
  };

  const removeRow = (rowId: number, index: number) => {
    const nextRows = rows.filter((row) => row.id !== rowId);
    setRows(nextRows);
    const nextItems = items.filter((_, idx) => idx !== index);
    lastCommitted.current = itemsSignature(nextItems);
    onChange(nextItems);
  };

  const addRow = () => {
    if (readOnly || rows.length >= 256) {
      return;
    }
    const nextRows = [...rows, { id: nextNumberListRowId++, text: "0" }];
    commitRows(nextRows);
  };

  return (
    <div className="redux-script-action-form redux-script-number-list-editor">
      {rows.map((row, index) => {
        const invalid = invalidFlags[index];
        return (
          <div key={row.id} className="redux-script-number-list-row">
            <span className="redux-script-number-list-index" aria-hidden="true">
              #{index + 1}
            </span>
            <Input
              type="text"
              inputMode="decimal"
              value={row.text}
              disabled={readOnly}
              aria-invalid={invalid}
              aria-label={`${t("workspace.scripts.studio.expression.arrayItem")} ${index + 1}`}
              onChange={(event) => updateRow(row.id, event.currentTarget.value)}
            />
            <IconButton
              icon="trash"
              variant="plain"
              size="small"
              disabled={readOnly}
              label={`${t("workspace.scripts.studio.expression.removeArrayItem")} ${index + 1}`}
              onClick={() => removeRow(row.id, index)}
            />
          </div>
        );
      })}
      {hasInvalid && (
        <p className="redux-script-expression-error" role="alert">
          {invalidMessage}
        </p>
      )}
      <Button size="sm" variant="plain" disabled={readOnly || rows.length >= 256} onClick={addRow}>
        {t("workspace.scripts.studio.expression.addArrayItem")}
      </Button>
    </div>
  );
}
