/**
 * Compact 2-3 line script preview summary driven by detached `previewScript`.
 *
 * Debounces preview requests (~250ms), cancels stale results, displays only
 * non-zero delta counts (noise areas, active intervals, noise events, beat
 * range, plus chart lines/notes/events when touched), and surfaces at most one
 * condition-warning line without rendering raw JSON diffs.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { formatBeat } from "../../../../../core/global/chart/timing/beat.ts";
import {
  previewScript,
  type ScriptChartDiffSummary,
  type ScriptPreviewResult,
  type ScriptPreviewWarningCode,
} from "../../../../../core/scripts/scriptPreview.ts";
import type { ScriptSnapshot } from "../../../../../core/scripts/scriptRegistry.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { resolveScriptUiText } from "./scriptFallbackText.ts";

/** Props for {@link ScriptPreviewSummary}. */
export interface ScriptPreviewSummaryProps {
  /** Snapshot executed on a detached chart clone. */
  readonly script: ScriptSnapshot | null;
  /** Current raw parameter values passed into `previewScript`. */
  readonly values?: Readonly<Record<string, unknown>>;
  /** When false, preview computation is paused (e.g. validation errors present). */
  readonly enabled?: boolean;
  /** Optional debounce override in milliseconds (defaults to 250ms). */
  readonly debounceMs?: number;
  /** Optional action button for parameterless inline preview bars. */
  readonly onApply?: () => void;
  /** Optional close button for dismissible inline preview bars. */
  readonly onClose?: () => void;
  /** Disable the inline apply button while an execution is running. */
  readonly applying?: boolean;
}

type PreviewState =
  | { readonly key: string; readonly kind: "done"; readonly result: ScriptPreviewResult }
  | { readonly key: string; readonly kind: "error"; readonly message: string };

/** Format a compact `+a/~m/-d` counter string containing only non-zero parts. */
function formatDeltaTriplet(added: number, modified: number, removed: number): string | null {
  const parts: string[] = [];
  if (added > 0) {
    parts.push(`+${added}`);
  }
  if (modified > 0) {
    parts.push(`~${modified}`);
  }
  if (removed > 0) {
    parts.push(`-${removed}`);
  }
  return parts.length > 0 ? parts.join("/") : null;
}

/** Format the first three `#index` noise-area indices with ellipsis for longer lists. */
function formatTopIndices(indices: readonly number[] | undefined): string {
  if (!indices || indices.length === 0) {
    return "";
  }
  const head = indices
    .slice(0, 3)
    .map((index) => `#${index}`)
    .join(" ");
  return indices.length > 3 ? `${head} …` : head;
}

/** Translate one preview warning code into concise single-line guidance. */
function warningLabel(
  code: ScriptPreviewWarningCode,
  tRaw: (key: string, params?: Readonly<Record<string, string | number>>) => string,
  language: string,
): string {
  switch (code) {
    case "no_active_intervals":
      return resolveScriptUiText(
        tRaw,
        "workspace.scripts.studio.preview.warning.noActiveIntervals",
        "No active intervals",
        "无激活区间（运行后不会显示）",
        undefined,
        language,
      );
    case "extreme_scale":
      return resolveScriptUiText(
        tRaw,
        "workspace.scripts.studio.preview.warning.extremeScale",
        "Extreme scale factor",
        "存在极端缩放值",
        undefined,
        language,
      );
    case "high_event_count":
      return resolveScriptUiText(
        tRaw,
        "workspace.scripts.studio.preview.warning.highEventCount",
        "High event count (>500)",
        "噪域事件数量较多（>500）",
        undefined,
        language,
      );
  }
}

/** Build ordered non-zero summary chips from a computed chart diff. */
function buildDiffChips(
  diff: ScriptChartDiffSummary,
  tRaw: (key: string, params?: Readonly<Record<string, string | number>>) => string,
  language: string,
): readonly { readonly id: string; readonly label: string }[] {
  const chips: { readonly id: string; readonly label: string }[] = [];

  const areaDelta = formatDeltaTriplet(
    diff.blockAreasAdded ?? 0,
    diff.blockAreasModified ?? 0,
    diff.blockAreasRemoved ?? 0,
  );
  if (areaDelta) {
    const indices = formatTopIndices(diff.changedBlockAreaIndices);
    const title = resolveScriptUiText(
      tRaw,
      "workspace.scripts.studio.preview.chip.blockAreas",
      "Noise",
      "噪域",
      undefined,
      language,
    );
    chips.push({
      id: "blockAreas",
      label: indices ? `${title} ${areaDelta} (${indices})` : `${title} ${areaDelta}`,
    });
  }

  const intervalDelta = formatDeltaTriplet(
    diff.blockAreaIntervalsAdded ?? 0,
    0,
    diff.blockAreaIntervalsRemoved ?? 0,
  );
  if (intervalDelta) {
    const title = resolveScriptUiText(
      tRaw,
      "workspace.scripts.studio.preview.chip.intervals",
      "Intervals",
      "区间",
      undefined,
      language,
    );
    chips.push({ id: "intervals", label: `${title} ${intervalDelta}` });
  }

  const noiseEventDelta = formatDeltaTriplet(
    diff.blockAreaEventsAdded ?? 0,
    0,
    diff.blockAreaEventsRemoved ?? 0,
  );
  if (noiseEventDelta) {
    const title = resolveScriptUiText(
      tRaw,
      "workspace.scripts.studio.preview.chip.noiseEvents",
      "Noise events",
      "噪域事件",
      undefined,
      language,
    );
    chips.push({ id: "noiseEvents", label: `${title} ${noiseEventDelta}` });
  }

  const lineDelta = formatDeltaTriplet(diff.linesAdded, 0, diff.linesRemoved);
  if (lineDelta) {
    const title = resolveScriptUiText(
      tRaw,
      "workspace.scripts.studio.preview.chip.lines",
      "Lines",
      "判定线",
      undefined,
      language,
    );
    chips.push({ id: "lines", label: `${title} ${lineDelta}` });
  }

  const noteDelta = formatDeltaTriplet(diff.notesAdded, diff.notesModified, diff.notesRemoved);
  if (noteDelta) {
    const title = resolveScriptUiText(
      tRaw,
      "workspace.scripts.studio.preview.chip.notes",
      "Notes",
      "音符",
      undefined,
      language,
    );
    chips.push({ id: "notes", label: `${title} ${noteDelta}` });
  }

  const eventDelta = formatDeltaTriplet(diff.eventsAdded, 0, diff.eventsRemoved);
  if (eventDelta) {
    const title = resolveScriptUiText(
      tRaw,
      "workspace.scripts.studio.preview.chip.events",
      "Events",
      "事件",
      undefined,
      language,
    );
    chips.push({ id: "events", label: `${title} ${eventDelta}` });
  }

  if (diff.affectedBeatRange) {
    const start = formatBeat(diff.affectedBeatRange.start);
    const end = formatBeat(diff.affectedBeatRange.end);
    chips.push({ id: "beatRange", label: `${start} - ${end}` });
  }

  return chips;
}

/** Render a compact 2-3 line preview strip with non-zero counts and optional warning row. */
export function ScriptPreviewSummary({
  script,
  values,
  enabled = true,
  debounceMs = 250,
  onApply,
  onClose,
  applying = false,
}: ScriptPreviewSummaryProps) {
  const { tRaw, language } = useTranslation();
  const [state, setState] = useState<PreviewState | null>(null);
  const requestIdRef = useRef(0);
  const valuesKey = useMemo(() => JSON.stringify(values ?? {}), [values]);
  const activeKey = script && enabled ? `${script.id}:${valuesKey}` : null;

  useEffect(() => {
    if (!script || !enabled || activeKey === null) {
      requestIdRef.current += 1;
      return;
    }
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    const parsedValues = JSON.parse(valuesKey) as Readonly<Record<string, unknown>>;
    const timer = window.setTimeout(() => {
      void previewScript(script, parsedValues, { aiPolicy: null }).then(
        (result) => {
          if (requestIdRef.current !== requestId) {
            return;
          }
          setState({ key: activeKey, kind: "done", result });
        },
        (error: unknown) => {
          if (requestIdRef.current !== requestId) {
            return;
          }
          setState({
            key: activeKey,
            kind: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        },
      );
    }, debounceMs);
    return () => {
      window.clearTimeout(timer);
      if (requestIdRef.current === requestId) {
        requestIdRef.current += 1;
      }
    };
  }, [activeKey, debounceMs, enabled, script, valuesKey]);

  if (!script) {
    return null;
  }

  const currentView =
    activeKey === null
      ? ({ kind: "idle" } as const)
      : state && state.key === activeKey
        ? state
        : ({ kind: "loading" } as const);

  const diff =
    currentView.kind === "done" && currentView.result.ok ? currentView.result.diff : undefined;
  const chips = diff ? buildDiffChips(diff, tRaw, language) : [];
  const warnings = diff?.warnings ?? [];
  const previewTitle = resolveScriptUiText(
    tRaw,
    "workspace.scripts.studio.preview.compactTitle",
    "Preview",
    "试运行预览",
    undefined,
    language,
  );

  return (
    <section
      className="redux-script-preview-summary"
      aria-label={previewTitle}
      aria-live="polite"
      data-script-preview-status={
        currentView.kind === "done" ? currentView.result.status : currentView.kind
      }
    >
      <div className="redux-script-preview-summary-row">
        <span className="redux-script-preview-summary-label">{previewTitle}</span>
        <div className="redux-script-preview-summary-chips">
          {!enabled && (
            <span className="redux-script-preview-summary-muted">
              {resolveScriptUiText(
                tRaw,
                "workspace.scripts.studio.preview.fixInputs",
                "Fix invalid parameters to preview.",
                "修正参数后自动刷新预览。",
                undefined,
                language,
              )}
            </span>
          )}
          {enabled && currentView.kind === "loading" && (
            <span className="redux-script-preview-summary-muted">
              {resolveScriptUiText(
                tRaw,
                "workspace.scripts.studio.preview.loading",
                "Calculating changes…",
                "正在计算变动…",
                undefined,
                language,
              )}
            </span>
          )}
          {enabled && currentView.kind === "error" && (
            <span className="redux-script-preview-summary-error">{currentView.message}</span>
          )}
          {enabled && currentView.kind === "done" && !currentView.result.ok && (
            <span className="redux-script-preview-summary-error">
              {currentView.result.reason ?? currentView.result.summary}
            </span>
          )}
          {enabled &&
            currentView.kind === "done" &&
            currentView.result.ok &&
            chips.length === 0 && (
              <span className="redux-script-preview-summary-muted">
                {resolveScriptUiText(
                  tRaw,
                  "workspace.scripts.studio.preview.unchanged",
                  "No chart changes.",
                  "预览结果没有变化",
                  undefined,
                  language,
                )}
              </span>
            )}
          {enabled &&
            chips.map((chip) => (
              <span key={chip.id} className="redux-script-preview-summary-chip">
                {chip.label}
              </span>
            ))}
        </div>
        {(onApply || onClose) && (
          <div className="redux-script-preview-summary-actions">
            {onApply && (
              <Button
                type="button"
                size="sm"
                variant="solid"
                disabled={
                  applying ||
                  currentView.kind === "loading" ||
                  (currentView.kind === "done" && !currentView.result.ok)
                }
                onClick={onApply}
              >
                {resolveScriptUiText(
                  tRaw,
                  "workspace.scripts.studio.action.apply",
                  "Apply",
                  "应用",
                  undefined,
                  language,
                )}
              </Button>
            )}
            {onClose && (
              <Button type="button" size="sm" variant="ghost" onClick={onClose}>
                {resolveScriptUiText(
                  tRaw,
                  "workspace.scripts.studio.inspection.close",
                  "Close",
                  "关闭",
                  undefined,
                  language,
                )}
              </Button>
            )}
          </div>
        )}
      </div>
      {enabled && warnings.length > 0 && (
        <div className="redux-script-preview-summary-warning" role="status">
          {warnings.map((code) => warningLabel(code, tRaw, language)).join(" · ")}
        </div>
      )}
    </section>
  );
}
