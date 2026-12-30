/**
 * First-level floating editor for one pinned script parameter definition.
 *
 * It only edits the parameter's name, kind, and the fields that kind requires;
 * it never owns default values or a sidebar surface.
 */
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  judgeLineModes,
  type ExtensionBlockAreaParameter,
  type ExtensionExpressionParameter,
  type ExtensionJudgeLineMode,
  type ExtensionJudgeLineParameter,
  type ExtensionParameter,
  type ExtensionParameterSchema,
  type ExtensionSelectOption,
  type ExtensionSelectParameter,
} from "../../../../../core/scripts/parameters.ts";
import type { ExtensionText } from "../../../../../core/scripts/i18n.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { CheckboxChip } from "../../../../../design/components/field/CheckboxChip.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useAnchoredPopover } from "../../../../../design/patterns/useAnchoredPopover.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { resolveScriptUiText } from "./scriptFallbackText.ts";
import {
  createScriptParameter,
  renameScriptParameter,
  scriptParameterNameIssue,
  SCRIPT_PARAMETER_KINDS,
  type ScriptParameterKind,
  type ScriptParameterNameIssue,
} from "./scriptParameterModel.ts";

const JUDGE_LINE_MODE_VALUES: readonly ExtensionJudgeLineMode[] = ["exact", "range", "global"];

type Translator = ReturnType<typeof useTranslation>;

/** Props for the floating editor attached to one parameter node. */
export interface ScriptParameterPopoverProps {
  readonly name: string;
  readonly parameter: ExtensionParameter;
  readonly schema: ExtensionParameterSchema;
  readonly readOnly: boolean;
  readonly usageCount: number;
  readonly resolveParameterText?: (text: ExtensionText) => string;
  readonly anchor: HTMLElement;
  readonly autoFocusName?: boolean;
  readonly onChangeParameter: (parameter: ExtensionParameter) => void;
  readonly onRenameParameter: (
    oldName: string,
    newName: string,
    nextSchema: ExtensionParameterSchema,
  ) => void;
  readonly onRemoveParameter: () => void;
  readonly onClose: () => void;
}

function nameIssueText(issue: ScriptParameterNameIssue, t: Translator["t"]): string {
  switch (issue) {
    case "empty":
      return t("workspace.scripts.studio.parameters.nameEmpty");
    case "invalid":
      return t("workspace.scripts.studio.parameters.nameInvalid");
    case "reserved":
      return t("workspace.scripts.studio.parameters.nameReserved");
    case "duplicate":
      return t("workspace.scripts.studio.parameters.nameDuplicate");
  }
}

function textFromExtension(text: ExtensionText, resolve?: (text: ExtensionText) => string): string {
  return resolve ? resolve(text) : typeof text === "string" ? text : text.key;
}

interface OptionRow {
  readonly value: string;
  readonly label: string;
}

function optionRows(
  options: readonly ExtensionSelectOption[],
  resolve?: (text: ExtensionText) => string,
): OptionRow[] {
  return options.map((option) => ({
    value: option.value,
    label: textFromExtension(option.label, resolve),
  }));
}

function normalizedOptions(rows: readonly OptionRow[]): ExtensionSelectOption[] | null {
  if (rows.length === 0) {
    return null;
  }
  const seen = new Set<string>();
  const options: ExtensionSelectOption[] = [];
  for (const row of rows) {
    const value = row.value.trim();
    if (!value || seen.has(value)) {
      return null;
    }
    seen.add(value);
    options.push({ value, label: row.label.trim() || value });
  }
  return options;
}

function nextOptionValue(rows: readonly OptionRow[]): string {
  const used = new Set(rows.map((row) => row.value.trim()));
  for (let index = 1; ; index += 1) {
    const candidate = `option${index}`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
}

function SelectOptionsField({
  options,
  readOnly,
  resolveParameterText,
  onChange,
}: {
  readonly options: readonly ExtensionSelectOption[];
  readonly readOnly: boolean;
  readonly resolveParameterText?: (text: ExtensionText) => string;
  readonly onChange: (options: readonly ExtensionSelectOption[]) => void;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<OptionRow[]>(() => optionRows(options, resolveParameterText));
  const invalid = normalizedOptions(rows) === null;

  const editRows = (nextRows: OptionRow[]): void => {
    setRows(nextRows);
    const valid = normalizedOptions(nextRows);
    if (valid) {
      onChange(valid);
    }
  };

  return (
    <div className="redux-script-parameter-options-field">
      <span className="redux-script-parameter-field-label">
        {t("workspace.scripts.studio.parameters.select.options")}
      </span>
      <div className="redux-script-parameter-option-list">
        {rows.map((row, index) => (
          <div className="redux-script-parameter-option-row" key={index}>
            <Input
              type="text"
              autoComplete="off"
              disabled={readOnly}
              value={row.value}
              aria-invalid={!readOnly && invalid ? true : undefined}
              aria-label={`${t("workspace.scripts.studio.parameters.select.optionValue")} ${index + 1}`}
              placeholder={t("workspace.scripts.studio.parameters.select.optionValue")}
              onChange={(event) => {
                const nextRows = rows.map((current, currentIndex) =>
                  currentIndex === index
                    ? { ...current, value: event.currentTarget.value }
                    : current,
                );
                editRows(nextRows);
              }}
            />
            <Input
              type="text"
              autoComplete="off"
              disabled={readOnly}
              value={row.label}
              aria-label={`${t("workspace.scripts.studio.parameters.select.optionLabel")} ${index + 1}`}
              placeholder={t("workspace.scripts.studio.parameters.select.optionLabel")}
              onChange={(event) => {
                const nextRows = rows.map((current, currentIndex) =>
                  currentIndex === index
                    ? { ...current, label: event.currentTarget.value }
                    : current,
                );
                editRows(nextRows);
              }}
            />
            {!readOnly && (
              <IconButton
                type="button"
                icon="minus"
                size={12}
                compact
                label={t("workspace.scripts.studio.parameters.select.removeOption")}
                disabled={rows.length <= 1}
                onClick={() => editRows(rows.filter((_, currentIndex) => currentIndex !== index))}
              />
            )}
          </div>
        ))}
      </div>
      {!readOnly && (
        <div className="redux-script-parameter-options-actions">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              const value = nextOptionValue(rows);
              editRows([...rows, { value, label: value }]);
            }}
          >
            <Icon name="plus" size={12} />
            <span>{t("workspace.scripts.studio.parameters.select.addOption")}</span>
          </Button>
        </div>
      )}
      {!readOnly && invalid && (
        <p className="redux-script-parameter-field-error" role="alert">
          {t(
            rows.length === 0
              ? "workspace.scripts.studio.parameters.select.empty"
              : "workspace.scripts.studio.parameters.select.invalid",
          )}
        </p>
      )}
    </div>
  );
}

function SelectParameterFields({
  parameter,
  readOnly,
  resolveParameterText,
  onChange,
}: {
  readonly parameter: ExtensionSelectParameter;
  readonly readOnly: boolean;
  readonly resolveParameterText?: (text: ExtensionText) => string;
  readonly onChange: (parameter: ExtensionParameter) => void;
}) {
  return (
    <SelectOptionsField
      options={parameter.options}
      readOnly={readOnly}
      resolveParameterText={resolveParameterText}
      onChange={(options) => onChange({ ...parameter, options })}
    />
  );
}

function OptionalIntegerRow({
  label,
  description,
  value,
  readOnly,
  invalidMessage,
  onChange,
}: {
  readonly label: string;
  readonly description?: string;
  readonly value: number | undefined;
  readonly readOnly: boolean;
  readonly invalidMessage: string;
  readonly onChange: (value: number | undefined) => void;
}) {
  const [draft, setDraft] = useState(value === undefined ? "" : String(value));
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (document.activeElement === inputRef.current) {
      return;
    }
    setDraft(value === undefined ? "" : String(value));
    setError(null);
  }, [value]);

  const editDraft = (raw: string): void => {
    setDraft(raw);
    const text = raw.trim();
    if (text === "") {
      setError(null);
      if (value !== undefined) {
        onChange(undefined);
      }
      return;
    }
    const parsed = Number(text);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      setError(invalidMessage);
      return;
    }
    setError(null);
    if (parsed !== value) {
      onChange(parsed);
    }
  };

  return (
    <FieldRow
      density="compact"
      layout="block"
      label={label}
      description={description}
      error={error ?? undefined}
      control={(id) => (
        <Input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          disabled={readOnly}
          value={draft}
          aria-invalid={error ? true : undefined}
          onChange={(event) => editDraft(event.currentTarget.value)}
          onBlur={() => {
            if (!error) {
              setDraft(value === undefined ? "" : String(value));
            }
          }}
          onKeyDown={(event) => {
            if (readOnly) {
              return;
            }
            if (event.key === "Enter") {
              event.preventDefault();
              if (!error) {
                setDraft(value === undefined ? "" : String(value));
              }
            } else if (event.key === "Escape") {
              setDraft(value === undefined ? "" : String(value));
              setError(null);
            }
          }}
        />
      )}
    />
  );
}

function JudgeLineParameterFields({
  parameter,
  readOnly,
  onChange,
}: {
  readonly parameter: ExtensionJudgeLineParameter;
  readonly readOnly: boolean;
  readonly onChange: (parameter: ExtensionParameter) => void;
}) {
  const { t, tRaw } = useTranslation();
  const effectiveModes = judgeLineModes(parameter);
  const checksId = useId();

  const toggleMode = (mode: ExtensionJudgeLineMode, checked: boolean): void => {
    const selected = new Set(effectiveModes);
    if (checked) {
      selected.add(mode);
    } else {
      selected.delete(mode);
    }
    if (selected.size === 0) {
      return;
    }
    onChange({
      ...parameter,
      modes: JUDGE_LINE_MODE_VALUES.filter((value) => selected.has(value)),
    });
  };

  return (
    <>
      <OptionalIntegerRow
        label={t("workspace.scripts.studio.parameters.judgeLine.count")}
        description={t("workspace.scripts.studio.parameters.judgeLine.countHint")}
        value={parameter.count}
        readOnly={readOnly}
        invalidMessage={t("workspace.scripts.studio.parameters.number.positiveInteger")}
        onChange={(value) => {
          const next = { ...parameter };
          if (value === undefined) {
            delete next.count;
          } else {
            next.count = value;
          }
          onChange(next);
        }}
      />
      <CheckboxChip
        id={`${checksId}-multiple`}
        label={t("workspace.scripts.studio.parameters.judgeLine.multiple")}
        checked={parameter.multiple === true}
        disabled={readOnly}
        onChange={(checked) => {
          const next = { ...parameter };
          if (checked) {
            next.multiple = true;
          } else {
            delete next.multiple;
          }
          onChange(next);
        }}
      />
      <div className="redux-script-parameter-checks-field">
        <span className="redux-script-parameter-field-label">
          {t("workspace.scripts.studio.parameters.judgeLine.modes")}
        </span>
        <div className="redux-script-parameter-checks">
          {JUDGE_LINE_MODE_VALUES.map((mode) => {
            const checked = effectiveModes.includes(mode);
            return (
              <CheckboxChip
                key={mode}
                id={`${checksId}-${mode}`}
                label={tRaw(`workspace.scripts.studio.parameters.judgeLine.mode.${mode}`)}
                checked={checked}
                disabled={readOnly || (checked && effectiveModes.length === 1)}
                onChange={(nextChecked) => toggleMode(mode, nextChecked)}
              />
            );
          })}
        </div>
      </div>
    </>
  );
}

function BlockAreaParameterFields({
  parameter,
  readOnly,
  onChange,
}: {
  readonly parameter: ExtensionBlockAreaParameter;
  readonly readOnly: boolean;
  readonly onChange: (parameter: ExtensionParameter) => void;
}) {
  const { tRaw, language } = useTranslation();
  const checksId = useId();
  return (
    <>
      <CheckboxChip
        id={`${checksId}-multiple`}
        label={resolveScriptUiText(
          tRaw,
          "workspace.scripts.studio.parameters.blockArea.multiple",
          "Allow multiple areas",
          "允许多选噪域",
          undefined,
          language,
        )}
        checked={parameter.multiple === true}
        disabled={readOnly}
        onChange={(checked) => {
          const next = { ...parameter };
          if (checked) {
            next.multiple = true;
          } else {
            delete next.multiple;
          }
          onChange(next);
        }}
      />
      <CheckboxChip
        id={`${checksId}-allow-auto`}
        label={resolveScriptUiText(
          tRaw,
          "workspace.scripts.studio.parameters.blockArea.allowAuto",
          "Allow selected area (auto)",
          "允许自动选中当前噪域",
          undefined,
          language,
        )}
        checked={parameter.allowAuto !== false}
        disabled={readOnly}
        onChange={(checked) => {
          onChange({ ...parameter, allowAuto: checked });
        }}
      />
    </>
  );
}

function ExpressionParameterFields({
  parameter,
  readOnly,
  onChange,
}: {
  readonly parameter: ExtensionExpressionParameter;
  readonly readOnly: boolean;
  readonly onChange: (parameter: ExtensionParameter) => void;
}) {
  const { t } = useTranslation();
  return (
    <FieldRow
      density="compact"
      layout="block"
      label={t("workspace.scripts.studio.parameters.expression.vocabulary")}
      control={(id) => (
        <Select
          id={id}
          disabled={readOnly}
          value={parameter.vocabulary}
          onChange={(event) => {
            const vocabulary = event.currentTarget.value === "events" ? "events" : "notes";
            onChange({ ...parameter, vocabulary });
          }}
        >
          <option value="notes">{t("workspace.scripts.studio.parameters.expression.notes")}</option>
          <option value="events">
            {t("workspace.scripts.studio.parameters.expression.events")}
          </option>
        </Select>
      )}
    />
  );
}

function ParameterKindFields({
  parameter,
  readOnly,
  resolveParameterText,
  onChange,
}: {
  readonly parameter: ExtensionParameter;
  readonly readOnly: boolean;
  readonly resolveParameterText?: (text: ExtensionText) => string;
  readonly onChange: (parameter: ExtensionParameter) => void;
}) {
  switch (parameter.kind) {
    case "select":
      return (
        <SelectParameterFields
          parameter={parameter}
          readOnly={readOnly}
          resolveParameterText={resolveParameterText}
          onChange={onChange}
        />
      );
    case "judgeLine":
      return (
        <JudgeLineParameterFields parameter={parameter} readOnly={readOnly} onChange={onChange} />
      );
    case "blockArea":
      return (
        <BlockAreaParameterFields parameter={parameter} readOnly={readOnly} onChange={onChange} />
      );
    case "expression":
      return (
        <ExpressionParameterFields parameter={parameter} readOnly={readOnly} onChange={onChange} />
      );
    case "number":
    case "boolean":
    case "text":
    case "color":
    case "beat":
      return null;
  }
}

/** Render the floating parameter editor anchored to its pinned definition node. */
export function ScriptParameterPopover({
  name,
  parameter,
  schema,
  readOnly,
  usageCount,
  resolveParameterText,
  anchor,
  autoFocusName = false,
  onChangeParameter,
  onRenameParameter,
  onRemoveParameter,
  onClose,
}: ScriptParameterPopoverProps) {
  const { t, tRaw } = useTranslation();
  const anchorRef = useRef<HTMLElement | null>(anchor);
  const panelRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [portalHost] = useState(
    () => anchor.closest<HTMLElement>(".redux-app-root") ?? anchor.ownerDocument.body,
  );
  const [nameDraft, setNameDraft] = useState(name);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { style, side } = useAnchoredPopover({
    open: true,
    anchor: anchorRef,
    panel: panelRef,
    onClose,
    align: "start",
    gap: 8,
    toggle: anchorRef,
    maxHeight: 640,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (autoFocusName && !readOnly) {
        nameInputRef.current?.focus();
        nameInputRef.current?.select();
      } else {
        panelRef.current?.focus({ preventScroll: true });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [autoFocusName, readOnly]);

  const nameIssue =
    nameDraft.trim() === name ? null : scriptParameterNameIssue(nameDraft, schema, name);

  const editName = (value: string): void => {
    if (readOnly) {
      return;
    }
    setNameDraft(value);
    const trimmed = value.trim();
    if (trimmed === name || scriptParameterNameIssue(value, schema, name) !== null) {
      return;
    }
    const nextSchema = renameScriptParameter(schema, name, trimmed);
    if (nextSchema) {
      onRenameParameter(name, trimmed, nextSchema);
    }
  };

  const changeKind = (value: string): void => {
    if (!SCRIPT_PARAMETER_KINDS.includes(value as ScriptParameterKind)) {
      return;
    }
    onChangeParameter(createScriptParameter(value as ScriptParameterKind));
  };

  return createPortal(
    <div
      ref={panelRef}
      className="redux-script-parameter-popover"
      role="dialog"
      aria-label={t("workspace.scripts.studio.parameters.editorTitle")}
      tabIndex={-1}
      data-script-parameter-popover="true"
      data-placement={side}
      style={style}
    >
      <header className="redux-script-parameter-popover-header">
        <div className="redux-script-parameter-popover-heading">
          <Icon name="sliders" size={14} />
          <h3>{t("workspace.scripts.studio.parameters.editorTitle")}</h3>
          <code>{`params.${name}`}</code>
        </div>
        {!readOnly && (
          <IconButton
            type="button"
            icon="trash"
            size="small"
            label={t("workspace.scripts.studio.parameters.remove")}
            onClick={() => setConfirmDelete(true)}
          />
        )}
        <IconButton
          type="button"
          icon="close"
          size="small"
          label={t("common.action.close")}
          onClick={onClose}
        />
      </header>
      {readOnly && (
        <p className="redux-script-parameter-popover-hint">
          {t("workspace.scripts.studio.parameters.readOnlyHint")}
        </p>
      )}
      {confirmDelete && (
        <div
          className="redux-script-parameter-delete-confirm"
          role="alertdialog"
          aria-label={t("workspace.scripts.studio.parameters.remove")}
        >
          <p className="redux-script-parameter-delete-title">
            {t("workspace.scripts.studio.parameters.removeConfirm", { name })}
          </p>
          <p className="redux-script-parameter-delete-description">
            {usageCount > 0
              ? t("workspace.scripts.studio.parameters.removeUsed", { count: usageCount })
              : t("workspace.scripts.studio.parameters.removeUnused")}
          </p>
          <div className="redux-script-parameter-delete-actions">
            <Button
              type="button"
              size="sm"
              variant="outlined"
              onClick={() => setConfirmDelete(false)}
            >
              {t("common.action.cancel")}
            </Button>
            <Button type="button" size="sm" variant="danger" onClick={onRemoveParameter}>
              {t("common.action.delete")}
            </Button>
          </div>
        </div>
      )}
      <div className="redux-script-parameter-popover-fields">
        <FieldRow
          density="compact"
          layout="block"
          label={t("workspace.scripts.studio.parameters.name")}
          error={nameIssue ? nameIssueText(nameIssue, t) : undefined}
          control={(id) => (
            <Input
              ref={nameInputRef}
              id={id}
              type="text"
              autoComplete="off"
              spellCheck={false}
              disabled={readOnly}
              data-script-parameter-name-input="true"
              value={nameDraft}
              aria-invalid={nameIssue ? true : undefined}
              placeholder={t("workspace.scripts.studio.parameters.namePlaceholder")}
              onChange={(event) => editName(event.currentTarget.value)}
              onBlur={() => {
                if (nameDraft.trim() === name) {
                  setNameDraft(name);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setNameDraft(name);
                }
              }}
            />
          )}
        />
        <FieldRow
          density="compact"
          layout="block"
          label={t("workspace.scripts.studio.parameters.kind")}
          control={(id) => (
            <Select
              id={id}
              value={parameter.kind}
              disabled={readOnly}
              data-script-parameter-kind-select="true"
              onChange={(event) => changeKind(event.currentTarget.value)}
            >
              {SCRIPT_PARAMETER_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {kind === "blockArea"
                    ? resolveScriptUiText(
                        tRaw,
                        "workspace.scripts.studio.parameters.kind.blockArea",
                        "Noise area",
                        "噪域",
                      )
                    : tRaw(`workspace.scripts.studio.parameters.kind.${kind}`)}
                </option>
              ))}
            </Select>
          )}
        />
        <ParameterKindFields
          parameter={parameter}
          readOnly={readOnly}
          resolveParameterText={resolveParameterText}
          onChange={onChangeParameter}
        />
      </div>
    </div>,
    portalHost,
  );
}
