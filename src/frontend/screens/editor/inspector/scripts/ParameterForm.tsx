/** Script parameter dialog and its global host: schema, remembered values, and pending requests. */
/* eslint-disable max-lines -- parameter form controls, validation, memory persistence, and modal host live together. */
import { createElement, useState, type FormEvent } from "react";
import { getSelectedBlockArea } from "../../../../../core/edit/noise/blockAreaSelection.ts";
import { getSelectionSession } from "../../../../../core/edit/selection/api.ts";
import { lineSelectionGroups } from "../../../../../core/edit/state/lineSelectionInput.ts";
import {
  formatNoiseAreaLabel,
  noiseAreaSwatchHex,
} from "../../../../../core/global/chart/noise/blockAreaTracks.ts";
import {
  effectiveScriptTranslations,
  resolveExtensionText,
  type ExtensionText,
  type ExtensionTranslations,
} from "../../../../../core/scripts/i18n.ts";
import {
  defaultValues,
  expressionLegend,
  formatBlockAreaList,
  formatJudgeLineList,
  isExtensionParameterInput,
  judgeLineCount,
  judgeLineIsMultiple,
  judgeLineModes,
  judgeLineValueLines,
  judgeLineValueMode,
  parameterKeys,
  parseBlockAreaList,
  parseJudgeLineList,
  validateParameterValues,
  type ExtensionBlockAreaParameter,
  type ExtensionJudgeLineMode,
  type ExtensionNumberParameter,
  type ExtensionParameter,
  type ExtensionParameterInput,
  type ExtensionParameterIssue,
  type ExtensionParameterSchema,
  type ParameterValidationContext,
  type ParameterValidationResult,
} from "../../../../../core/scripts/parameters.ts";
import { connectScriptParameterHost } from "../../../../../core/scripts/scriptUi.ts";
import { scriptRegistry, type ScriptSnapshot } from "../../../../../core/scripts/scriptRegistry.ts";
import {
  formatBeat,
  normalizeBeat,
  parseBeat,
  type Beat,
} from "../../../../../core/global/chart/timing/beat.ts";
import { PREFERENCE_SECTIONS } from "../../../../../core/state/preferences.ts";
import { defineValue, values } from "../../../../../core/state/values.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { SchemaControl } from "../../../../../design/components/field/SchemaControl.tsx";
import { ColorField } from "../../../../../design/components/input/ColorField.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Segmented } from "../../../../../design/components/segmented/Segmented.tsx";
import { SliderField } from "../../../../../design/components/slider/SliderField.tsx";
import {
  reportValidationIssues,
  type ValidationIssue,
} from "../../../../../design/patterns/validationFeedback.ts";
import { t as translate, tRaw, type MessageKey } from "../../../../../i18n/index.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  dismissModal,
  presentModal,
  type ModalOptions,
} from "../../../../overlays/modals/modalQueue.ts";
import { BeatField } from "../beat/BeatField.tsx";
import {
  commitPendingScriptJudgeLines,
  planScriptJudgeLineAllocation,
  type PendingJudgeLineAllocation,
} from "./judgeLineAllocation.ts";
import { resolveScriptUiText } from "./scriptFallbackText.ts";
import { ScriptPreviewSummary } from "./ScriptPreviewSummary.tsx";

export interface ParameterFormProps {
  readonly owner: string;
  readonly scriptId: string;
  readonly schema: ExtensionParameterSchema;
  readonly translations?: ExtensionTranslations;
  readonly initialValues?: Readonly<Record<string, unknown>>;
  /** Optional detached-preview snapshot when running an unregistered template. */
  readonly previewScript?: ScriptSnapshot;
  /** Override the submit button label (defaults to "Run"). */
  readonly submitLabel?: string;
  /** Render the live 4-number preview strip above the footer (defaults to true). */
  readonly showPreview?: boolean;
  onSubmit(values: Readonly<Record<string, ExtensionParameterInput>>): void;
  onCancel(): void;
}

export interface ParameterFormRequest {
  readonly owner: string;
  readonly scriptId: string;
  readonly schema: ExtensionParameterSchema;
  readonly translations?: ExtensionTranslations;
  readonly initialValues?: Readonly<Record<string, unknown>>;
  readonly previewScript?: ScriptSnapshot;
  readonly submitLabel?: string;
  readonly title: string;
}

const MEMORY_ID_PREFIX = "extension-parameter-memory:";
const HEX_COLOR_8 = /^#[0-9a-f]{8}$/iu;
let nextRequestId = 0;

function memoryKey(owner: string, scriptId: string): string {
  return `${owner}:${scriptId}`;
}

function memoryValueId(owner: string, scriptId: string): string {
  return `${MEMORY_ID_PREFIX}${memoryKey(owner, scriptId)}`;
}

function isParameterRecord(value: unknown): value is Record<string, ExtensionParameterInput> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every(isExtensionParameterInput)
  );
}

/** Defines the persistent value cell on first use and returns its id. */
function ensureMemoryValue(owner: string, scriptId: string): string {
  const id = memoryValueId(owner, scriptId);
  if (!values.byId.has(id)) {
    defineValue<string>({
      id,
      storageKey: memoryKey(owner, scriptId),
      initial: "{}",
      persist: PREFERENCE_SECTIONS.settings,
      validate(value) {
        if (typeof value !== "string") {
          throw new TypeError("Extension parameter memory must be JSON text");
        }
        const parsed: unknown = JSON.parse(value);
        if (!isParameterRecord(parsed)) {
          throw new TypeError("Extension parameter memory must be an object");
        }
      },
    });
  }
  return id;
}

function parseMemory(raw: string): Record<string, ExtensionParameterInput> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isParameterRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * A beat parameter's stored text as the field's three parts.
 *
 * The schema stores a beat as `whole:numerator/denominator`, and an empty or
 * unreadable value seeds the field at the chart's start.
 */
function beatOf(value: unknown): Beat {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") {
    return [0, 0, 1];
  }
  try {
    return normalizeBeat(parseBeat(text));
  } catch {
    return [0, 0, 1];
  }
}

/** Validate values while also accepting 8-digit `#RRGGBBAA` alpha colors. */
function validateFormParameterValues(
  schema: ExtensionParameterSchema,
  raw: Readonly<Record<string, unknown>>,
  context: ParameterValidationContext = {},
): ParameterValidationResult {
  const normalizedRaw: Record<string, unknown> = { ...raw };
  const alphaColors = new Map<string, string>();
  for (const key of parameterKeys(schema)) {
    const parameter = schema.parameters[key];
    const value = normalizedRaw[key];
    if (parameter.kind === "color" && typeof value === "string" && HEX_COLOR_8.test(value)) {
      alphaColors.set(key, value);
      normalizedRaw[key] = value.slice(0, 7);
    }
  }
  const result = validateParameterValues(schema, normalizedRaw, context);
  if (!result.ok || alphaColors.size === 0) {
    return result;
  }
  const merged: Record<string, ExtensionParameterInput> = { ...result.values };
  for (const [key, fullHex] of alphaColors) {
    merged[key] = fullHex;
  }
  return { ok: true, values: Object.freeze(merged) };
}

/** Drop out-of-range judge-line indices when reading remembered values on a smaller chart. */
function sanitizeRememberedForChart(
  schema: ExtensionParameterSchema,
  parsed: Readonly<Record<string, ExtensionParameterInput>>,
  lineCount: number | undefined,
): Record<string, ExtensionParameterInput> {
  const cleaned: Record<string, ExtensionParameterInput> = {};
  for (const key of parameterKeys(schema)) {
    if (!Object.hasOwn(parsed, key)) {
      continue;
    }
    const parameter = schema.parameters[key];
    const value = parsed[key];
    if (parameter.kind !== "judgeLine" || lineCount === undefined) {
      cleaned[key] = value;
      continue;
    }
    const need = judgeLineCount(parameter) ?? 1;
    const mode = judgeLineValueMode(value);
    if (mode === "global") {
      if (lineCount >= need) {
        cleaned[key] = value;
      }
      continue;
    }
    const inBounds = judgeLineValueLines(value).filter((index) => index >= 0 && index < lineCount);
    if (mode === "range") {
      if (inBounds.length >= need) {
        cleaned[key] = { mode: "range", lines: Object.freeze(inBounds) };
      }
      continue;
    }
    const fixedCount = judgeLineCount(parameter);
    if (judgeLineIsMultiple(parameter)) {
      if (inBounds.length > 0 && (fixedCount === undefined || inBounds.length === fixedCount)) {
        cleaned[key] = Object.freeze(inBounds);
      }
    } else if (inBounds.length > 0) {
      cleaned[key] = inBounds[0];
    }
  }
  return cleaned;
}

/** Returns remembered values that still satisfy the current schema and chart line bounds. */
export function readRememberedParameterValues(
  owner: string,
  scriptId: string,
  schema: ExtensionParameterSchema,
  lineCount?: number,
): Readonly<Record<string, ExtensionParameterInput>> | null {
  const id = ensureMemoryValue(owner, scriptId);
  const parsed = parseMemory(values.byId.get<string>(id));
  if (!parsed) {
    return null;
  }
  const effectiveLineCount = lineCount ?? getSelectionSession()?.chart.judgeLineList?.length;
  const cleaned = sanitizeRememberedForChart(schema, parsed, effectiveLineCount);
  const full = validateFormParameterValues(schema, cleaned, {
    lineCount: effectiveLineCount,
  });
  if (full.ok) {
    return Object.freeze({ ...full.values });
  }
  // If a judge-line index was dropped because the active chart has fewer lines,
  // retain the other valid remembered fields instead of discarding everything.
  const kept: Record<string, ExtensionParameterInput> = {};
  for (const key of parameterKeys(schema)) {
    if (!Object.hasOwn(cleaned, key)) {
      continue;
    }
    const single = validateFormParameterValues(
      { parameters: { [key]: schema.parameters[key] } },
      { [key]: cleaned[key] },
      { lineCount: effectiveLineCount },
    );
    if (single.ok && Object.hasOwn(single.values, key)) {
      kept[key] = single.values[key];
    }
  }
  return Object.keys(kept).length > 0 ? Object.freeze(kept) : null;
}

/** Returns remembered values, falling back to schema defaults. */
export function rememberedOrDefaultParameterValues(
  owner: string,
  scriptId: string,
  schema: ExtensionParameterSchema,
): Readonly<Record<string, ExtensionParameterInput>> {
  return readRememberedParameterValues(owner, scriptId, schema) ?? defaultValues(schema);
}

function rememberParameterValues(
  owner: string,
  scriptId: string,
  valuesToRemember: Readonly<Record<string, ExtensionParameterInput>>,
): void {
  const id = ensureMemoryValue(owner, scriptId);
  values.byId.set(id, JSON.stringify(valuesToRemember));
}

/** Clears one script's remembered parameter values. */
export function forgetRememberedParameterValues(owner: string, scriptId: string): void {
  const id = ensureMemoryValue(owner, scriptId);
  values.byId.set(id, "{}");
}

/** Initial form values: supplied value, schema default, or aligned initial value by kind. */
function seedValues(
  schema: ExtensionParameterSchema,
  initialValues: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  const defaults = defaultValues(schema);
  const valuesToEdit: Record<string, unknown> = {};
  for (const key of parameterKeys(schema)) {
    const parameter = schema.parameters[key];
    if (initialValues && Object.hasOwn(initialValues, key)) {
      valuesToEdit[key] = initialValues[key];
    } else if (Object.hasOwn(defaults, key)) {
      valuesToEdit[key] = defaults[key];
    } else if (parameter.kind === "boolean") {
      valuesToEdit[key] = false;
    } else if (parameter.kind === "beat") {
      valuesToEdit[key] = "0:0/1";
    } else if (parameter.kind === "color") {
      valuesToEdit[key] = "#000000";
    } else if (parameter.kind === "blockArea") {
      valuesToEdit[key] =
        parameter.allowAuto !== false ? "auto" : parameter.multiple === true ? [] : "";
    } else {
      valuesToEdit[key] = "";
    }
  }
  return valuesToEdit;
}

/** Build initial raw text drafts for all numeric parameters so invalid text is never swallowed. */
function seedNumberDrafts(
  schema: ExtensionParameterSchema,
  valuesToEdit: Readonly<Record<string, unknown>>,
): Record<string, string> {
  const drafts: Record<string, string> = {};
  for (const key of parameterKeys(schema)) {
    const parameter = schema.parameters[key];
    if (parameter.kind === "number") {
      const value = valuesToEdit[key];
      drafts[key] = typeof value === "number" ? String(value) : String(value ?? "");
    }
  }
  return drafts;
}

/** Validate one numeric parameter's raw text draft and return a localized error when invalid. */
function numberDraftError(
  parameter: ExtensionNumberParameter,
  rawText: string,
  t: ReturnType<typeof useTranslation>["t"],
): string | null {
  const trimmed = rawText.trim();
  if (trimmed === "") {
    return t("workspace.scripts.parameters.numberInvalid");
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) {
    return t("workspace.scripts.parameters.numberInvalid");
  }
  if (
    parameter.min !== undefined &&
    parameter.max !== undefined &&
    (numeric < parameter.min || numeric > parameter.max)
  ) {
    return t("workspace.scripts.parameters.numberOutOfRange", {
      min: parameter.min,
      max: parameter.max,
    });
  }
  if (parameter.min !== undefined && numeric < parameter.min) {
    return t("workspace.scripts.parameters.numberMinError", {
      min: parameter.min,
    });
  }
  if (parameter.max !== undefined && numeric > parameter.max) {
    return t("workspace.scripts.parameters.numberMaxError", {
      max: parameter.max,
    });
  }
  return null;
}

function textFor(
  owner: string,
  translations: ExtensionTranslations | undefined,
  value: ExtensionText | undefined,
  fallback: string,
): string {
  return resolveExtensionText(owner, translations, value ?? fallback);
}

function issueText(
  owner: string,
  translations: ExtensionTranslations | undefined,
  issue: ExtensionParameterIssue | undefined,
): string | null {
  return issue ? resolveExtensionText(owner, translations, issue.message) : null;
}

function fieldId(owner: string, scriptId: string, key: string): string {
  return `extension-parameter-${owner}-${scriptId}-${key}`.replace(/[^a-zA-Z0-9_-]/g, "-");
}

interface JudgeLineOption {
  readonly index: number;
  readonly name: string;
  readonly group: string;
}

function judgeLineIndex(value: unknown): number | null {
  if (value === "" || value === null || value === undefined) {
    return null;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isInteger(parsed) ? parsed : null;
}

type JudgeLineControlMode = ExtensionJudgeLineMode | "idle";

const JUDGE_LINE_MODE_LABELS: Readonly<Record<ExtensionJudgeLineMode, MessageKey>> = {
  exact: "workspace.scripts.parameters.judgeLine.mode.exact",
  range: "workspace.scripts.parameters.judgeLine.mode.range",
  global: "workspace.scripts.parameters.judgeLine.mode.global",
};

const JUDGE_LINE_MODE_HINTS: Readonly<Record<ExtensionJudgeLineMode, MessageKey>> = {
  exact: "workspace.scripts.parameters.judgeLine.mode.exactHint",
  range: "workspace.scripts.parameters.judgeLine.mode.rangeHint",
  global: "workspace.scripts.parameters.judgeLine.mode.globalHint",
};

interface JudgeLineDraft {
  readonly mode: JudgeLineControlMode;
  readonly text: string;
}

/** Builds the mode and text draft for one judge-line parameter. */
function judgeLineDraftFor(parameter: ExtensionParameter, raw: unknown): JudgeLineDraft {
  const requested = judgeLineValueMode(raw);
  const mode =
    parameter.kind === "judgeLine" && !judgeLineModes(parameter).includes(requested)
      ? "exact"
      : requested;
  return {
    mode,
    text: mode === "global" ? "" : formatJudgeLineList(judgeLineValueLines(raw)),
  };
}

function judgeLineDrafts(
  schema: ExtensionParameterSchema,
  valuesToEdit: Readonly<Record<string, unknown>>,
): Record<string, JudgeLineDraft> {
  const drafts: Record<string, JudgeLineDraft> = {};
  for (const key of parameterKeys(schema)) {
    const parameter = schema.parameters[key];
    if (parameter.kind === "judgeLine") {
      drafts[key] = judgeLineDraftFor(parameter, valuesToEdit[key]);
    }
  }
  return drafts;
}

interface NoiseAreaOption {
  readonly index: number;
  readonly label: string;
  readonly swatchHex: string;
}

/** Build initial raw `#`-syntax text drafts for multi-select noise-area parameters. */
function seedBlockAreaDrafts(
  schema: ExtensionParameterSchema,
  valuesToEdit: Readonly<Record<string, unknown>>,
): Record<string, string> {
  const drafts: Record<string, string> = {};
  for (const key of parameterKeys(schema)) {
    const parameter = schema.parameters[key];
    if (parameter.kind !== "blockArea" || parameter.multiple !== true) {
      continue;
    }
    const raw = valuesToEdit[key];
    if (Array.isArray(raw)) {
      drafts[key] = formatBlockAreaList(
        raw.filter((item): item is number => typeof item === "number"),
      );
    } else if (typeof raw === "number") {
      drafts[key] = formatBlockAreaList([raw]);
    } else if (typeof raw === "string" && raw.trim().toLocaleLowerCase() !== "auto") {
      drafts[key] = raw;
    } else {
      drafts[key] = "";
    }
  }
  return drafts;
}

/** Apply mode and text drafts to validation values and track multi-line/noise-area syntax errors. */
function applyDrafts(
  schema: ExtensionParameterSchema,
  valuesToEdit: Readonly<Record<string, unknown>>,
  numberDrafts: Readonly<Record<string, string>>,
  drafts: Readonly<Record<string, JudgeLineDraft>>,
  blockAreaDrafts: Readonly<Record<string, string>>,
  judgeLineGroups: readonly { name: string; indices: readonly number[] }[],
  blockAreaCount: number,
): {
  readonly values: Record<string, unknown>;
  readonly judgeLineSyntaxErrors: ReadonlySet<string>;
  readonly blockAreaErrors: ReadonlyMap<string, "invalid" | "outOfRange">;
} {
  const result: Record<string, unknown> = { ...valuesToEdit };
  const judgeLineSyntaxErrors = new Set<string>();
  const blockAreaErrors = new Map<string, "invalid" | "outOfRange">();
  for (const key of parameterKeys(schema)) {
    const parameter = schema.parameters[key];
    if (parameter.kind === "number" && Object.hasOwn(numberDrafts, key)) {
      const raw = numberDrafts[key].trim();
      const parsed = Number(raw);
      result[key] = raw !== "" && Number.isFinite(parsed) ? parsed : numberDrafts[key];
      continue;
    }
    if (parameter.kind === "blockArea" && parameter.multiple === true) {
      const rawText = blockAreaDrafts[key] ?? "";
      const trimmed = rawText.trim();
      if (trimmed === "") {
        result[key] = parameter.allowAuto !== false ? "auto" : [];
        continue;
      }
      if (trimmed.toLocaleLowerCase() === "auto") {
        result[key] = "auto";
        continue;
      }
      const parsed = parseBlockAreaList(trimmed, blockAreaCount);
      if (parsed === null) {
        result[key] = trimmed;
        blockAreaErrors.set(key, parseBlockAreaList(trimmed) !== null ? "outOfRange" : "invalid");
      } else {
        result[key] = parsed;
      }
      continue;
    }
    const draft = drafts[key];
    if (parameter.kind !== "judgeLine" || !draft) {
      continue;
    }
    if (draft.mode === "global") {
      result[key] = { mode: "global" };
      continue;
    }
    const usesTextList = draft.mode === "range" || judgeLineIsMultiple(parameter);
    if (!usesTextList) {
      continue;
    }
    const trimmed = draft.text.trim();
    const parsedLines = parseJudgeLineList(draft.text, judgeLineGroups);
    if (trimmed !== "" && parsedLines === null) {
      judgeLineSyntaxErrors.add(key);
    }
    const lines = parsedLines ?? [];
    if (draft.mode === "range") {
      result[key] = { mode: "range", lines };
    } else {
      result[key] = lines;
    }
  }
  return { values: result, judgeLineSyntaxErrors, blockAreaErrors };
}

/** Remap staged virtual judge-line indices to committed chart indices after submit. */
function remapSubmittedJudgeLines(
  schema: ExtensionParameterSchema,
  submitted: Readonly<Record<string, ExtensionParameterInput>>,
  remapped: ReadonlyMap<number, number>,
): Readonly<Record<string, ExtensionParameterInput>> {
  if (remapped.size === 0) {
    return submitted;
  }
  const mapIndex = (index: number): number => remapped.get(index) ?? index;
  const next: Record<string, ExtensionParameterInput> = { ...submitted };
  for (const key of parameterKeys(schema)) {
    const parameter = schema.parameters[key];
    if (parameter.kind !== "judgeLine") {
      continue;
    }
    const value = next[key];
    if (typeof value === "number") {
      next[key] = mapIndex(value);
    } else if (Array.isArray(value)) {
      next[key] = Object.freeze(value.map(mapIndex));
    } else if (value && typeof value === "object" && "mode" in value && value.mode === "range") {
      next[key] = Object.freeze({
        mode: "range",
        lines: Object.freeze(value.lines.map(mapIndex)),
      });
    }
  }
  return Object.freeze(next);
}

/** Renders the control for one parameter kind. */
function ParameterControl({
  owner,
  translations,
  parameter,
  value,
  numberDraft,
  blockAreaDraft,
  blockAreaOptions,
  selectedBlockAreaIndices,
  blockAreaError,
  hasError,
  id,
  describedBy,
  lineOptions,
  judgeLineSuggestions,
  canAllocateLine,
  judgeLineDraft,
  onJudgeLineModeChange,
  onJudgeLineTextChange,
  onNumberTextChange,
  onBlockAreaTextChange,
  onChange,
}: {
  owner: string;
  translations?: ExtensionTranslations;
  parameter: ExtensionParameter;
  value: unknown;
  numberDraft?: string;
  blockAreaDraft?: string;
  blockAreaOptions: readonly NoiseAreaOption[];
  selectedBlockAreaIndices: readonly number[];
  blockAreaError?: string;
  hasError: boolean;
  id: string;
  describedBy?: string;
  lineOptions: readonly JudgeLineOption[];
  judgeLineSuggestions: readonly string[];
  canAllocateLine: boolean;
  judgeLineDraft?: JudgeLineDraft;
  onJudgeLineModeChange(mode: JudgeLineControlMode): void;
  onJudgeLineTextChange(text: string): void;
  onNumberTextChange(text: string): void;
  onBlockAreaTextChange(text: string): void;
  onChange(value: unknown): void;
}) {
  const { t, tRaw: tRawFn, language } = useTranslation();
  switch (parameter.kind) {
    case "number": {
      const unitText = parameter.unit
        ? resolveExtensionText(owner, translations, parameter.unit)
        : undefined;
      const shownText =
        numberDraft ?? (typeof value === "number" ? String(value) : String(value ?? ""));
      const parsed = Number(shownText.trim());
      if (parameter.min !== undefined && parameter.max !== undefined) {
        const sliderValue = Number.isFinite(parsed)
          ? Math.max(parameter.min, Math.min(parameter.max, parsed))
          : parameter.min;
        return (
          <span className="redux-parameter-range-control">
            <SliderField
              id={`${id}-slider`}
              min={parameter.min}
              max={parameter.max}
              step={parameter.step}
              value={sliderValue}
              unit={unitText}
              aria-describedby={describedBy}
              onChange={(event) => onNumberTextChange(event.currentTarget.value)}
            />
            <Input
              id={id}
              type="text"
              inputMode="decimal"
              className="redux-parameter-range-input"
              value={shownText}
              aria-invalid={hasError}
              aria-describedby={describedBy}
              onChange={(event) => onNumberTextChange(event.currentTarget.value)}
            />
          </span>
        );
      }
      return (
        <span className="redux-setting-range">
          <Input
            id={id}
            type="text"
            inputMode="decimal"
            value={shownText}
            aria-invalid={hasError}
            aria-describedby={describedBy}
            onChange={(event) => onNumberTextChange(event.currentTarget.value)}
          />
          {unitText && <output className="redux-setting-value">{unitText}</output>}
        </span>
      );
    }
    case "boolean":
      return (
        <SchemaControl
          id={id}
          kind="toggle"
          value={value === true}
          onChange={(next) => onChange(next)}
          describedBy={describedBy}
        />
      );
    case "text":
      return (
        <SchemaControl
          id={id}
          kind="text"
          multiline={parameter.multiline}
          maxLength={parameter.maxLength}
          rows={4}
          value={String(value ?? "")}
          onChange={(next) => onChange(next)}
          describedBy={describedBy}
        />
      );
    case "select": {
      const selected = String(value ?? "");
      return (
        <SchemaControl
          id={id}
          kind="select"
          value={selected}
          emptyOption={selected ? undefined : t("extensions.parameters.required")}
          options={parameter.options.map((option) => ({
            value: option.value,
            label: resolveExtensionText(owner, translations, option.label),
            disabled: option.disabled,
          }))}
          onChange={(next) => onChange(next)}
          describedBy={describedBy}
        />
      );
    }
    case "judgeLine": {
      const draft = judgeLineDraft ?? judgeLineDraftFor(parameter, value);
      const modes = judgeLineModes(parameter);
      const count = judgeLineCount(parameter) ?? 1;
      const multiple = judgeLineIsMultiple(parameter);
      const modeOptions: {
        readonly value: JudgeLineControlMode;
        readonly label: string;
        readonly title: string;
      }[] = modes.map((mode) => ({
        value: mode,
        label: t(JUDGE_LINE_MODE_LABELS[mode]),
        title: t(JUDGE_LINE_MODE_HINTS[mode]),
      }));
      if (canAllocateLine) {
        modeOptions.push({
          value: "idle",
          label: t("workspace.scripts.parameters.judgeLine.mode.idle"),
          title: t("workspace.scripts.parameters.judgeLine.mode.idleHint"),
        });
      }
      const idle = draft.mode === "idle";
      const listControl = (
        <SchemaControl
          id={id}
          kind="text"
          value={draft.text}
          placeholder={t("workspace.scripts.parameters.judgeLine.placeholder")}
          onChange={(next) => onJudgeLineTextChange(String(next))}
          describedBy={describedBy}
          suggestions={judgeLineSuggestions}
          disabled={idle}
        />
      );
      const index = judgeLineIndex(value);
      const selected = index !== null && lineOptions.some((option) => option.index === index);
      const exactControl = (
        <SchemaControl
          id={id}
          kind="select"
          value={selected ? String(index) : ""}
          emptyOption={t(
            value === "" || value === undefined
              ? "workspace.scripts.parameters.judgeLine.emptyOption"
              : "extensions.parameters.judgeLine.invalid",
          )}
          options={lineOptions.map((option) => ({
            value: String(option.index),
            label: t("workspace.scripts.parameters.judgeLine.option", {
              index: option.index,
              name: `${option.group ? `${option.group} / ` : ""}${option.name || t("model.line.untitled")}`,
            }),
          }))}
          onChange={(next) => {
            const raw = String(next).trim();
            onChange(raw === "" ? "" : Number(raw));
          }}
          describedBy={describedBy}
          disabled={idle}
        />
      );
      return (
        <span className="redux-parameter-line-control">
          {modeOptions.length > 1 && (
            <Segmented
              ariaLabel={t("workspace.scripts.parameters.judgeLine.modeLabel")}
              value={draft.mode}
              options={modeOptions}
              onChange={(mode) => onJudgeLineModeChange(mode)}
            />
          )}
          <span className="redux-parameter-line-row">
            {draft.mode === "global" ? (
              <span className="redux-parameter-line-hint" role="status">
                {t("workspace.scripts.parameters.judgeLine.globalHint", {
                  count,
                })}
              </span>
            ) : draft.mode === "range" || multiple ? (
              listControl
            ) : (
              exactControl
            )}
          </span>
        </span>
      );
    }
    case "blockArea": {
      const areaParam = parameter as ExtensionBlockAreaParameter;
      const allowAuto = areaParam.allowAuto !== false;
      const activeOption =
        selectedBlockAreaIndices.length > 0
          ? blockAreaOptions.find((option) => option.index === selectedBlockAreaIndices[0])
          : undefined;
      if (areaParam.multiple === true) {
        const text = blockAreaDraft ?? "";
        const trimmed = text.trim();
        const parsed =
          trimmed !== "" && trimmed.toLocaleLowerCase() !== "auto"
            ? parseBlockAreaList(trimmed, blockAreaOptions.length)
            : null;
        return (
          <div className="redux-parameter-noise-control">
            <div className="redux-parameter-noise-row">
              <Input
                id={id}
                type="text"
                value={text}
                placeholder={resolveScriptUiText(
                  tRawFn,
                  "workspace.scripts.studio.parameters.blockArea.multiPlaceholder",
                  allowAuto ? "e.g. #0, #1-3 (empty = selected)" : "e.g. #0, #1-3",
                  allowAuto ? "如 #0, #1-3（留空取当前选中）" : "如 #0, #1-3",
                  undefined,
                  language,
                )}
                aria-invalid={hasError}
                aria-describedby={describedBy}
                onChange={(event) => onBlockAreaTextChange(event.currentTarget.value)}
              />
              <Button
                type="button"
                size="sm"
                variant="outlined"
                disabled={selectedBlockAreaIndices.length === 0}
                onClick={() => onBlockAreaTextChange(formatBlockAreaList(selectedBlockAreaIndices))}
              >
                {resolveScriptUiText(
                  tRawFn,
                  "workspace.scripts.studio.parameters.blockArea.useSelected",
                  "Use selected",
                  "填入当前选中",
                  undefined,
                  language,
                )}
              </Button>
            </div>
            {blockAreaError ? (
              <small className="redux-parameter-noise-error" role="alert">
                {blockAreaError}
              </small>
            ) : parsed ? (
              <small className="redux-parameter-noise-hint">
                {resolveScriptUiText(
                  tRawFn,
                  "workspace.scripts.studio.parameters.blockArea.selectedCount",
                  "{count} area(s): {preview}",
                  "已选 {count} 个噪域：{preview}",
                  {
                    count: parsed.length,
                    preview:
                      parsed
                        .slice(0, 4)
                        .map((index) => `#${index}`)
                        .join(", ") + (parsed.length > 4 ? "…" : ""),
                  },
                  language,
                )}
              </small>
            ) : allowAuto ? (
              <small className="redux-parameter-noise-hint">
                {activeOption
                  ? resolveScriptUiText(
                      tRawFn,
                      "workspace.scripts.studio.parameters.blockArea.autoCurrent",
                      "Auto: {label}",
                      "自动：{label}",
                      { label: activeOption.label },
                      language,
                    )
                  : resolveScriptUiText(
                      tRawFn,
                      "workspace.scripts.studio.parameters.blockArea.autoEmpty",
                      "Auto: current selected noise area",
                      "自动：当前选中的噪域",
                      undefined,
                      language,
                    )}
              </small>
            ) : null}
          </div>
        );
      }
      const selectedValue =
        value === "auto" || ((value === "" || value === undefined) && allowAuto)
          ? "auto"
          : typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value.trim()))
            ? String(Number(value))
            : "";
      const selectedOption =
        selectedValue !== "auto" && selectedValue !== ""
          ? blockAreaOptions.find((option) => String(option.index) === selectedValue)
          : activeOption;
      return (
        <div className="redux-parameter-noise-row">
          {selectedOption ? (
            <span
              className="redux-parameter-noise-swatch"
              style={{ backgroundColor: selectedOption.swatchHex }}
              aria-hidden="true"
            />
          ) : null}
          <SchemaControl
            id={id}
            kind="select"
            value={selectedValue}
            emptyOption={
              allowAuto
                ? undefined
                : resolveScriptUiText(
                    tRawFn,
                    "workspace.scripts.studio.parameters.blockArea.emptyOption",
                    "Select a noise area",
                    "请选择噪域",
                    undefined,
                    language,
                  )
            }
            options={[
              ...(allowAuto
                ? [
                    {
                      value: "auto",
                      label: activeOption
                        ? resolveScriptUiText(
                            tRawFn,
                            "workspace.scripts.studio.parameters.blockArea.autoOptionWithName",
                            "Current selected ({label})",
                            "当前选中（自动：{label}）",
                            { label: activeOption.label },
                            language,
                          )
                        : resolveScriptUiText(
                            tRawFn,
                            "workspace.scripts.studio.parameters.blockArea.autoOption",
                            "Current selected (auto)",
                            "当前选中（自动）",
                            undefined,
                            language,
                          ),
                    },
                  ]
                : []),
              ...blockAreaOptions.map((option) => ({
                value: String(option.index),
                label: option.label,
              })),
            ]}
            onChange={(next) => {
              const raw = String(next).trim();
              if (raw === "auto") {
                onChange("auto");
              } else {
                onChange(raw === "" ? "" : Number(raw));
              }
            }}
            describedBy={describedBy}
          />
        </div>
      );
    }
    case "color":
      return (
        <ColorField
          id={id}
          value={typeof value === "string" ? value : "#000000"}
          allowAlpha
          describedBy={describedBy}
          onChange={(next) => onChange(next)}
        />
      );
    case "beat":
      return (
        <BeatField
          id={id}
          value={beatOf(value)}
          onCommit={(next) => {
            onChange(formatBeat(next));
          }}
        />
      );
    case "expression":
      return (
        <SchemaControl
          id={id}
          kind="text"
          value={String(value ?? "")}
          onChange={(next) => onChange(next)}
          describedBy={describedBy}
        />
      );
  }
}

/** Lists the fields, functions, and hints an expression parameter offers. */
function ExpressionLegend({
  owner,
  translations,
  parameter,
}: {
  owner: string;
  translations?: ExtensionTranslations;
  parameter: Extract<ExtensionParameter, { kind: "expression" }>;
}) {
  const { t } = useTranslation();
  const legend = expressionLegend(parameter.vocabulary);
  return (
    <span className="redux-parameter-legend">
      <small>
        {t("workspace.scripts.parameters.fields", {
          value: legend.fields.join(", "),
        })}
      </small>
      <small>
        {t("workspace.scripts.parameters.functions", {
          value: legend.functions.join(", "),
        })}
      </small>
      {legend.hints.map((hint, index) => (
        <small key={`${typeof hint === "string" ? hint : hint.key}-${index}`}>
          {resolveExtensionText(owner, translations, hint)}
        </small>
      ))}
    </span>
  );
}

/** Renders the parameter schema and resolves the request on submit or cancel. */
export function ParameterForm({
  owner,
  scriptId,
  schema,
  translations,
  initialValues,
  previewScript: previewScriptProp,
  submitLabel,
  showPreview = true,
  onSubmit,
  onCancel,
}: ParameterFormProps) {
  const { t, tRaw: tRawFn, language } = useTranslation();
  const [initial] = useState(() => seedValues(schema, initialValues));
  const [valuesToEdit, setValuesToEdit] = useState<Record<string, unknown>>(initial);
  const [numberDrafts, setNumberDrafts] = useState<Record<string, string>>(() =>
    seedNumberDrafts(schema, initial),
  );
  const [lineDrafts, setLineDrafts] = useState<Record<string, JudgeLineDraft>>(() =>
    judgeLineDrafts(schema, initial),
  );
  const [blockAreaDrafts, setBlockAreaDrafts] = useState<Record<string, string>>(() =>
    seedBlockAreaDrafts(schema, initial),
  );
  const [pendingLines, setPendingLines] = useState<readonly PendingJudgeLineAllocation[]>([]);
  const session = getSelectionSession();
  const judgeLineGroups = lineSelectionGroups(session?.chart).map((group) => ({
    name: group.name,
    indices: group.indices,
  }));
  const judgeLineSuggestions = judgeLineGroups
    .map((group) => group.name.trim())
    .filter((name) => name.length > 0);
  const baseLines = session?.chart.judgeLineList ?? [];
  const lineOptions: readonly JudgeLineOption[] = [
    ...baseLines.map((line, index) => ({
      index,
      name: line.Name ?? "",
      group: judgeLineGroups.find((group) => group.indices.includes(index))?.name.trim() ?? "",
    })),
    ...pendingLines.map((pending) => ({
      index: pending.index,
      name: pending.name,
      group: "",
    })),
  ];
  const fallbackNoiseName = resolveScriptUiText(
    tRawFn,
    "editorPanels.inspector.noise.untitled",
    "Noise",
    "噪域",
    undefined,
    language,
  );
  const blockAreaOptions: readonly NoiseAreaOption[] = (session?.chart.blockAreaList ?? []).map(
    (area, index) => ({
      index,
      label: formatNoiseAreaLabel(area, index, { fallbackName: fallbackNoiseName }),
      swatchHex: noiseAreaSwatchHex(area.color),
    }),
  );
  const activeNoiseArea = session ? getSelectedBlockArea(session.chart) : null;
  const selectedBlockAreaIndices: readonly number[] =
    session && session.multiLineNoiseIndices.length > 0
      ? session.multiLineNoiseIndices
      : activeNoiseArea
        ? [activeNoiseArea.index]
        : [];
  const {
    values: currentValues,
    judgeLineSyntaxErrors,
    blockAreaErrors,
  } = applyDrafts(
    schema,
    valuesToEdit,
    numberDrafts,
    lineDrafts,
    blockAreaDrafts,
    judgeLineGroups,
    blockAreaOptions.length,
  );
  const validation = validateFormParameterValues(schema, currentValues, {
    lineCount: lineOptions.length,
    judgeLineGroups,
    blockAreaCount: blockAreaOptions.length,
  });
  const schemaIssues = new Map(
    validation.ok ? [] : validation.issues.map((entry) => [entry.key, entry]),
  );
  const localErrors = new Map<string, string>();
  for (const key of parameterKeys(schema)) {
    const parameter = schema.parameters[key];
    if (parameter.kind === "number") {
      const err = numberDraftError(parameter, numberDrafts[key] ?? "", t);
      if (err) {
        localErrors.set(key, err);
      }
    } else if (parameter.kind === "judgeLine" && judgeLineSyntaxErrors.has(key)) {
      localErrors.set(key, t("workspace.scripts.parameters.judgeLine.syntaxError"));
    } else if (parameter.kind === "blockArea" && blockAreaErrors.has(key)) {
      const kind = blockAreaErrors.get(key);
      localErrors.set(
        key,
        kind === "outOfRange"
          ? resolveScriptUiText(
              tRawFn,
              "extensions.parameters.blockArea.outOfRange",
              "Index out of range (total {count}).",
              "噪域索引越界（当前共 {count} 个）。",
              { count: blockAreaOptions.length },
              language,
            )
          : resolveScriptUiText(
              tRawFn,
              "extensions.parameters.blockArea.invalid",
              "Enter #index values like #0 or #0-3.",
              "请输入 #编号 格式，例如 #0 或 #0-3。",
              undefined,
              language,
            ),
      );
    }
  }
  const validationMessages = new Map<string, string>();
  for (const key of parameterKeys(schema)) {
    const message = localErrors.get(key) ?? issueText(owner, translations, schemaIssues.get(key));
    if (message) {
      validationMessages.set(key, message);
    }
  }
  const submitIncomplete = !validation.ok || localErrors.size > 0;
  const canAllocateLine = Boolean(session?.editable);
  const resolvedPreviewScript = showPreview
    ? (previewScriptProp ?? scriptRegistry.list().find((entry) => entry.id === scriptId) ?? null)
    : null;

  const update = (key: string, value: unknown) => {
    setValuesToEdit((current) => ({ ...current, [key]: value }));
  };
  const updateNumberDraft = (key: string, text: string) => {
    setNumberDrafts((current) => ({ ...current, [key]: text }));
    const trimmed = text.trim();
    const numeric = Number(trimmed);
    if (trimmed !== "" && Number.isFinite(numeric)) {
      update(key, numeric);
    }
  };
  const updateLineDraft = (key: string, draft: JudgeLineDraft) => {
    setLineDrafts((current) => ({ ...current, [key]: draft }));
  };
  const updateBlockAreaDraft = (key: string, text: string) => {
    setBlockAreaDrafts((current) => ({ ...current, [key]: text }));
  };
  const allocateIdleLines = (key: string): readonly number[] | null => {
    const parameter = schema.parameters[key];
    if (parameter.kind !== "judgeLine") {
      return null;
    }
    const excluded = new Set(
      parameterKeys(schema)
        .filter((other) => schema.parameters[other].kind === "judgeLine")
        .flatMap((other) => judgeLineValueLines(currentValues[other])),
    );
    const nextPending = [...pendingLines];
    const indices: number[] = [];
    const required = Math.max(1, judgeLineCount(parameter) ?? 1);
    for (let index = 0; index < required; index += 1) {
      const allocation = planScriptJudgeLineAllocation({
        exclude: [...excluded],
        pending: nextPending,
        name: t("workspace.scripts.parameters.judgeLine.createdName"),
      });
      if (!allocation) {
        return null;
      }
      indices.push(allocation.index);
      excluded.add(allocation.index);
      if (allocation.created && !nextPending.some((entry) => entry.id === allocation.id)) {
        nextPending.push(allocation);
      }
    }
    setPendingLines(nextPending);
    return indices;
  };
  const changeLineMode = (key: string, mode: JudgeLineControlMode) => {
    const parameter = schema.parameters[key];
    if (parameter.kind !== "judgeLine") {
      return;
    }
    if (mode === "idle") {
      const lines = allocateIdleLines(key);
      if (!lines || lines.length === 0) {
        return;
      }
      if (!judgeLineIsMultiple(parameter)) {
        update(key, lines[0]);
      }
      updateLineDraft(key, { mode, text: formatJudgeLineList(lines) });
      return;
    }
    const draft = lineDrafts[key] ?? judgeLineDraftFor(parameter, valuesToEdit[key]);
    let text = draft.text;
    if ((draft.mode === "exact" || draft.mode === "idle") && !judgeLineIsMultiple(parameter)) {
      text = formatJudgeLineList(judgeLineValueLines(currentValues[key]));
    }
    if (mode === "exact" && !judgeLineIsMultiple(parameter)) {
      const lines = parseJudgeLineList(text, judgeLineGroups) ?? [];
      update(key, lines[0] ?? "");
    }
    updateLineDraft(key, { mode, text });
  };
  const changeLineText = (key: string, text: string) => {
    const draft = lineDrafts[key];
    if (!draft) {
      return;
    }
    updateLineDraft(key, { ...draft, text });
  };
  const resetDefaults = () => {
    forgetRememberedParameterValues(owner, scriptId);
    const nextSeed = seedValues(schema, undefined);
    setPendingLines([]);
    setValuesToEdit(nextSeed);
    setNumberDrafts(seedNumberDrafts(schema, nextSeed));
    setLineDrafts(judgeLineDrafts(schema, nextSeed));
    setBlockAreaDrafts(seedBlockAreaDrafts(schema, nextSeed));
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const issues: ValidationIssue[] = [];
    for (const [key, message] of validationMessages) {
      issues.push({
        control: form.querySelector<HTMLElement>(`#${fieldId(owner, scriptId, key)}`),
        message,
      });
    }
    const anchor = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (reportValidationIssues(anchor, issues) || !validation.ok || localErrors.size > 0) {
      return;
    }
    const referencedIndices = new Set<number>(
      parameterKeys(schema)
        .filter((key) => schema.parameters[key].kind === "judgeLine")
        .flatMap((key) => judgeLineValueLines(validation.values[key])),
    );
    const remapped = commitPendingScriptJudgeLines(pendingLines, referencedIndices);
    const finalValues = remapSubmittedJudgeLines(schema, validation.values, remapped);
    rememberParameterValues(owner, scriptId, finalValues);
    onSubmit(finalValues);
  };

  return (
    <form className="redux-parameter-form" onSubmit={submit} autoComplete="off">
      <fieldset className="redux-parameter-fields">
        {parameterKeys(schema).map((key) => {
          const parameter = schema.parameters[key];
          const id = fieldId(owner, scriptId, key);
          const error = validationMessages.get(key);
          const label = textFor(owner, translations, parameter.label, key);
          return (
            <FieldRow
              key={key}
              divided
              density="compact"
              align="start"
              htmlFor={id}
              idPrefix={id}
              label={label}
              description={
                parameter.description
                  ? resolveExtensionText(owner, translations, parameter.description)
                  : undefined
              }
              footer={
                parameter.kind === "expression" ? (
                  <ExpressionLegend
                    owner={owner}
                    translations={translations}
                    parameter={parameter}
                  />
                ) : undefined
              }
              control={(_, describedBy) => (
                <ParameterControl
                  owner={owner}
                  translations={translations}
                  parameter={parameter}
                  value={currentValues[key]}
                  numberDraft={parameter.kind === "number" ? numberDrafts[key] : undefined}
                  blockAreaDraft={parameter.kind === "blockArea" ? blockAreaDrafts[key] : undefined}
                  blockAreaOptions={blockAreaOptions}
                  selectedBlockAreaIndices={selectedBlockAreaIndices}
                  blockAreaError={
                    parameter.kind === "blockArea" ? validationMessages.get(key) : undefined
                  }
                  hasError={Boolean(error)}
                  id={id}
                  describedBy={describedBy}
                  lineOptions={lineOptions}
                  judgeLineSuggestions={judgeLineSuggestions}
                  canAllocateLine={canAllocateLine}
                  judgeLineDraft={parameter.kind === "judgeLine" ? lineDrafts[key] : undefined}
                  onJudgeLineModeChange={(mode) => changeLineMode(key, mode)}
                  onJudgeLineTextChange={(text) => changeLineText(key, text)}
                  onNumberTextChange={(text) => updateNumberDraft(key, text)}
                  onBlockAreaTextChange={(text) => updateBlockAreaDraft(key, text)}
                  onChange={(value) => update(key, value)}
                />
              )}
            />
          );
        })}
      </fieldset>
      {resolvedPreviewScript && (
        <ScriptPreviewSummary
          script={resolvedPreviewScript}
          values={currentValues}
          enabled={!submitIncomplete}
        />
      )}
      <footer className="redux-parameter-actions">
        <Button variant="plain" type="button" onClick={resetDefaults}>
          {t("workspace.scripts.parameters.resetDefaults")}
        </Button>
        <span className="redux-parameter-actions-spacer" />
        <Button variant="outlined" type="button" onClick={onCancel}>
          {t("common.action.cancel")}
        </Button>
        <Button
          variant="solid"
          type="submit"
          data-validation-state={submitIncomplete ? "incomplete" : undefined}
        >
          {submitLabel ?? t("workspace.scripts.run")}
        </Button>
      </footer>
    </form>
  );
}

const pendingRequests = new Map<
  string,
  (values: Readonly<Record<string, ExtensionParameterInput>> | null) => void
>();

/** Removes and dismisses one pending request, then resolves it. */
function finishRequest(
  id: string,
  valuesToResolve: Readonly<Record<string, ExtensionParameterInput>> | null,
): void {
  const resolve = pendingRequests.get(id);
  if (!resolve) {
    return;
  }
  pendingRequests.delete(id);
  dismissModal(id);
  resolve(valuesToResolve);
}

/** Opens the parameter modal and resolves with its values or null on cancel. */
export function requestParameterValues(
  options: ParameterFormRequest,
): Promise<Readonly<Record<string, ExtensionParameterInput>> | null> {
  const id = `extension-parameters:${++nextRequestId}`;
  return new Promise((resolve) => {
    pendingRequests.set(id, resolve);
    const children = createElement(ParameterForm, {
      owner: options.owner,
      scriptId: options.scriptId,
      schema: options.schema,
      translations: options.translations,
      initialValues: options.initialValues,
      previewScript: options.previewScript,
      submitLabel: options.submitLabel,
      onSubmit: (submitted: Readonly<Record<string, ExtensionParameterInput>>) =>
        finishRequest(id, submitted),
      onCancel: () => finishRequest(id, null),
    });
    const modal: ModalOptions = {
      label: options.title,
      onClose: () => finishRequest(id, null),
      children,
    };
    presentModal(id, modal);
  });
}

/** Connects the global parameter host; the returned callback disconnects it. */
export function installParameterFormHost(): () => void {
  return connectScriptParameterHost({
    collect(owner, scriptId, schema, initial) {
      // Every parameterized run asks the user: remembered values only prefill the
      // modal, so pressing the script's single action never skips the overlay.
      const remembered = readRememberedParameterValues(owner, scriptId, schema);
      const key = scriptId;
      const script = scriptRegistry.list().find((entry) => entry.id === key);
      const label = script?.label;
      const translations = script?.translations
        ? effectiveScriptTranslations(script.translations, script.sourceLanguage)
        : undefined;
      return requestParameterValues({
        owner,
        scriptId,
        schema,
        ...(translations === undefined ? {} : { translations }),
        initialValues: remembered ?? initial,
        title: translate("workspace.scripts.parameters.title", {
          script: label === undefined ? key : tRaw(label),
        }),
      });
    },
  });
}
