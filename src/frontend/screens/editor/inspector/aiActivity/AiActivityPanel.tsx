/**
 * The AI activity pane.
 *
 * Shows a live running banner with emergency stop, filter controls (all /
 * writes / failed), discarded-entry notices, streaming logs, human-readable
 * transaction diffs and policy issues, asset mutations, one-click per-entry
 * rollback via `selectiveUndo`, and collapsible raw request/response payloads.
 */
import { useState, useSyncExternalStore } from "react";
import { CODE_CELL_HISTORY_ORIGIN } from "../../../../../core/codecell/contract.ts";
import { codeCellRuntime } from "../../../../../core/codecell/runtime.ts";
import { collaborationActive } from "../../../../../core/collaboration/ui.ts";
import type {
  CodeCellActiveRun,
  CodeCellAssetChange,
  CodeCellTransactionRecord,
} from "../../../../../core/codecell/runtimeEvents.ts";
import {
  getAiPresence,
  isAiPresenceVisible,
  requestAiPresenceFocus,
  setAiPresenceVisible,
  subscribeAiPresence,
} from "../../../../../core/edit/codecell/presence.ts";
import {
  codeCellActivity,
  type CodeCellActivityEntry,
  type CodeCellActivityOutcome,
} from "../../../../../core/edit/codecell/activity.ts";
import {
  getSelectionSession,
  subscribeSelectionSession,
} from "../../../../../core/edit/selection/api.ts";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import { selectiveUndo } from "../../../../../core/edit/session/selectiveUndo.ts";
import { isRecord } from "../../../../../core/utils/guards.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Disclosure } from "../../../../../design/components/disclosure/Disclosure.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { showToast } from "../../../../../design/patterns/ToastHost.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { MessageKey } from "../../../../../i18n/index.ts";
import { useSetting } from "../../../settings/useSetting.ts";
import { openSettings } from "../../../settings/settingsWindowController.ts";
import { TransactionDiffView } from "./AiActivityDiffView.tsx";

const MAX_DETAIL_CHARS = 40_000;

/** Activity filter tabs shown above the list. */
export type AiActivityFilter = "all" | "writes" | "failed";

const outcomeStatusKeys: Readonly<Record<CodeCellActivityOutcome, MessageKey>> = Object.freeze({
  pending: "editorPanels.aiActivity.status.pending",
  ok: "editorPanels.aiActivity.status.ok",
  rejected: "editorPanels.aiActivity.status.rejected",
  error: "editorPanels.aiActivity.status.error",
});

const txStatusKeys: Readonly<Record<CodeCellTransactionRecord["status"], MessageKey>> =
  Object.freeze({
    committed: "editorPanels.aiActivity.txStatus.committed",
    unchanged: "editorPanels.aiActivity.txStatus.unchanged",
    rejected: "editorPanels.aiActivity.txStatus.rejected",
    conflict: "editorPanels.aiActivity.txStatus.conflict",
    unavailable: "editorPanels.aiActivity.txStatus.unavailable",
  });

const activityMethodKeys: Readonly<Record<string, MessageKey>> = Object.freeze({
  "cell.run": "editorPanels.aiActivity.method.cellRun",
  "code.run": "editorPanels.aiActivity.method.cellRun",
  "cell.guide": "editorPanels.aiActivity.method.cellGuide",
  "cell.frame": "editorPanels.aiActivity.method.cellFrame",
  "cell.frameData": "editorPanels.aiActivity.method.cellFrameData",
  "recipe.list": "editorPanels.aiActivity.method.recipeList",
  "recipe.get": "editorPanels.aiActivity.method.recipeGet",
  "recipe.save": "editorPanels.aiActivity.method.recipeSave",
  "recipe.remove": "editorPanels.aiActivity.method.recipeRemove",
  "recipe.run": "editorPanels.aiActivity.method.recipeRun",
});

const subscribeActivity = (listener: () => void): (() => void) =>
  codeCellActivity.subscribe(listener);
const activitySnapshot = (): readonly CodeCellActivityEntry[] => codeCellActivity.get();
const discardedSnapshot = (): number => codeCellActivity.discardedCount;

const subscribeRuntime = (listener: () => void): (() => void) =>
  codeCellRuntime.subscribe(listener);
const readRunning = (): boolean => codeCellRuntime.isRunning();
const readActiveRun = (): CodeCellActiveRun | null => codeCellRuntime.activeRunInfo();

/** Subscribes to the active editor session's history and rebinds when documents switch. */
function subscribeSessionHistory(listener: () => void): () => void {
  let activeSession: EditorSession | null = null;
  let disposeHistory: (() => void) | null = null;
  const onChange = () => listener();
  const bind = (next: EditorSession | null) => {
    if (next === activeSession) {
      return;
    }
    disposeHistory?.();
    disposeHistory = null;
    activeSession?.removeEventListener("change", onChange);
    activeSession = next;
    if (activeSession) {
      disposeHistory = activeSession.history.subscribe(listener);
      activeSession.addEventListener("change", onChange);
    }
  };
  bind(getSelectionSession());
  const disposeSession = subscribeSelectionSession(() => {
    bind(getSelectionSession());
    listener();
  });
  return () => {
    disposeSession();
    bind(null);
  };
}

/** Reads the active session identity, history revision, and editability for rollback buttons. */
function sessionRevisionSnapshot(): string {
  const session = getSelectionSession();
  return session
    ? `${session.sessionId}:${session.history.revision}:${session.editable ? 1 : 0}`
    : "none";
}

/** Formats one timestamp as a local time-of-day. */
function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** Formats one timestamp as a full local date and time for the tooltip. */
function fullTime(at: number): string {
  return new Date(at).toLocaleString();
}

/** Serializes a detail value as capped JSON text. */
function prettyValue(value: unknown): string {
  try {
    const text = JSON.stringify(value, null, 2) ?? String(value);
    return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}\n…` : text;
  } catch {
    return String(value);
  }
}

/** Reads the raw cell source out of a request frame, when it carries one. */
function sourceOf(request: unknown): string | null {
  if (!isRecord(request) || !isRecord(request.params)) {
    return null;
  }
  return typeof request.params.source === "string" ? request.params.source : null;
}

/** Replaces the inline escaped `source` copy when the source block is shown separately. */
function sanitizeRequestForRawView(request: unknown, placeholder: string): unknown {
  if (
    !isRecord(request) ||
    !isRecord(request.params) ||
    typeof request.params.source !== "string"
  ) {
    return request;
  }
  return {
    ...request,
    params: {
      ...request.params,
      source: placeholder,
    },
  };
}

/** Resolves the effective display outcome for one activity entry. */
function outcomeOf(entry: CodeCellActivityEntry): CodeCellActivityOutcome {
  if (entry.outcome) {
    return entry.outcome;
  }
  return entry.status;
}

/** Whether one entry matches the selected activity filter. */
export function matchesActivityFilter(
  entry: CodeCellActivityEntry,
  filter: AiActivityFilter,
): boolean {
  if (filter === "all") {
    return true;
  }
  if (filter === "failed") {
    const outcome = outcomeOf(entry);
    return entry.status === "error" || outcome === "error" || outcome === "rejected";
  }
  return (
    entry.profile === "write" ||
    Boolean(entry.transactions?.length) ||
    Boolean(entry.assetChanges?.length)
  );
}

/**
 * Roll back one committed AI transaction by history entry id and toast the outcome.
 *
 * Refuses to roll back across a different document session or against any entry
 * that is not a local, uncompensated code-cell edit.
 */
export function rollbackAiTransaction(
  historyEntryId: number,
  label: string,
  translate: ReturnType<typeof useTranslation>["t"],
  expectedSessionId?: string,
): void {
  const session = getSelectionSession();
  if (!session) {
    showToast(translate("workspace.history.undoUnavailable"), "warning");
    return;
  }
  if (expectedSessionId && session.sessionId !== expectedSessionId) {
    showToast(translate("workspace.history.undoUnavailable"), "warning");
    return;
  }
  const detail = session.history.entry(historyEntryId);
  if (
    !detail ||
    detail.discarded ||
    detail.origin?.kind !== CODE_CELL_HISTORY_ORIGIN ||
    detail.origin?.remote === true ||
    detail.origin?.compensated === true
  ) {
    showToast(translate("workspace.history.undoUnavailable"), "warning");
    return;
  }
  const result = selectiveUndo(
    session,
    historyEntryId,
    translate("editorPanels.aiActivity.rollbackLabel", { label }),
  );
  if (result.status === "committed") {
    showToast(translate("editorPanels.aiActivity.rollbackSuccess"), "success");
    return;
  }
  if (result.status === "conflict") {
    showToast(
      translate("workspace.history.undoConflict", { paths: result.paths.join(", ") }),
      "warning",
    );
    return;
  }
  if (result.status === "unavailable") {
    showToast(translate("workspace.history.undoUnavailable"), "warning");
    return;
  }
  showToast(translate("workspace.history.undoRejected"), "error");
}

/** Renders one transaction record with diff summary, issues, and selective rollback. */
function TransactionRecordView({
  record,
  fallbackLabel,
  entrySessionId,
}: {
  record: CodeCellTransactionRecord;
  fallbackLabel: string;
  entrySessionId?: string;
}) {
  const { t } = useTranslation();
  const session = getSelectionSession();
  const historyId = record.historyEntryId;
  const recordSessionId = record.sessionId ?? entrySessionId;
  const sessionMatches = Boolean(
    session && (!recordSessionId || session.sessionId === recordSessionId),
  );
  const entryDetail =
    sessionMatches && historyId !== undefined ? session?.history.entry(historyId) : null;
  const isLocalAiEntry = Boolean(
    entryDetail &&
    entryDetail.origin?.kind === CODE_CELL_HISTORY_ORIGIN &&
    entryDetail.origin?.remote !== true,
  );
  const compensated = isLocalAiEntry && entryDetail?.origin?.compensated === true;
  const canRollback =
    record.status === "committed" &&
    typeof historyId === "number" &&
    Boolean(session?.editable) &&
    isLocalAiEntry &&
    !entryDetail?.discarded &&
    !compensated;
  const showRollbackButton = record.status === "committed" && typeof historyId === "number";
  const label = record.label || fallbackLabel;

  return (
    <article
      className="redux-ai-activity-tx"
      data-tx-status={record.status}
      data-tx-source={record.source}
    >
      <div className="redux-ai-activity-tx-header">
        <span className="redux-ai-activity-tx-title">
          <strong>{label}</strong>
          <small className="redux-ai-activity-badge">
            {t(
              record.source === "recipe"
                ? "editorPanels.aiActivity.txSource.recipe"
                : "editorPanels.aiActivity.txSource.transaction",
            )}
          </small>
        </span>
        <span className="redux-ai-activity-tx-status" data-status={record.status}>
          {t(txStatusKeys[record.status])}
        </span>
      </div>
      {record.diff && <TransactionDiffView diff={record.diff} />}
      {record.issues.length > 0 && (
        <div className="redux-ai-activity-issues" data-ai-activity-issues>
          <small className="redux-ai-activity-label">{t("editorPanels.aiActivity.issues")}</small>
          <ul className="redux-ai-activity-issue-list">
            {record.issues.map((item, index) => (
              <li key={`${item.code}-${item.path ?? index}`}>
                <code>{item.code}</code>
                {item.path && <span className="redux-ai-activity-issue-path">{item.path}</span>}
                {item.message && <span>{item.message}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {showRollbackButton && (
        <div className="redux-ai-activity-tx-actions">
          <Button
            variant="outlined"
            size="sm"
            density="compact"
            className="redux-ai-activity-rollback"
            data-action="rollback-transaction"
            data-history-entry-id={String(historyId)}
            disabled={!canRollback}
            onClick={() => rollbackAiTransaction(historyId, label, t, recordSessionId)}
          >
            <Icon name="undo" size={14} />
            {compensated
              ? t("editorPanels.aiActivity.rolledBack")
              : t("editorPanels.aiActivity.rollback")}
          </Button>
        </div>
      )}
    </article>
  );
}

/** Renders one recorded library asset mutation row. */
function AssetChangeRow({ change }: { change: CodeCellAssetChange }) {
  const { t } = useTranslation();
  return (
    <li className="redux-ai-activity-asset" data-asset-ok={change.ok ? "true" : "false"}>
      <span className="redux-ai-activity-badge">
        {t(
          change.action === "remove"
            ? "editorPanels.aiActivity.assetAction.remove"
            : "editorPanels.aiActivity.assetAction.add",
        )}
      </span>
      <code className="redux-ai-activity-asset-name">{change.name}</code>
      <span className="redux-ai-activity-asset-status">
        {change.ok
          ? t("editorPanels.aiActivity.assetStatus.ok")
          : change.error || t("editorPanels.aiActivity.assetStatus.failed")}
      </span>
    </li>
  );
}

/** Renders one activity row with readable summaries and collapsible raw payloads. */
function ActivityEntryView({ entry }: { entry: CodeCellActivityEntry }) {
  const { t } = useTranslation();
  const [rawOpen, setRawOpen] = useState(false);
  const outcome = outcomeOf(entry);
  const methodKey = activityMethodKeys[entry.method];
  const source = sourceOf(entry.request);
  const logs = entry.logs ?? [];
  const transactions = entry.transactions ?? [];
  const assetChanges = entry.assetChanges ?? [];
  const hasReadableBody = logs.length > 0 || transactions.length > 0 || assetChanges.length > 0;
  const rawRequest =
    source !== null
      ? sanitizeRequestForRawView(entry.request, t("editorPanels.aiActivity.sourceOmitted"))
      : entry.request;

  return (
    <li
      className="redux-ai-activity-item"
      data-ai-activity-entry
      data-method={entry.method}
      data-status={entry.status}
      data-outcome={outcome}
    >
      <div className="redux-ai-activity-card">
        <header className="redux-ai-activity-header">
          <span
            className="redux-ai-activity-status"
            data-status={entry.status}
            data-outcome={outcome}
            aria-hidden="true"
          />
          <span className="redux-ai-activity-method" data-method-code={entry.method}>
            {methodKey ? t(methodKey) : entry.method}
          </span>
          {entry.profile && (
            <span className="redux-ai-activity-profile" data-profile={entry.profile}>
              {t(
                entry.profile === "read"
                  ? "editorPanels.aiActivity.profile.read"
                  : "editorPanels.aiActivity.profile.write",
              )}
            </span>
          )}
          {outcome === "rejected" && (
            <span className="redux-ai-activity-outcome" data-outcome="rejected">
              {t("editorPanels.aiActivity.status.rejected")}
            </span>
          )}
          <span className="redux-ai-activity-meta">
            <time dateTime={new Date(entry.at).toISOString()} data-tip-title={fullTime(entry.at)}>
              {clockTime(entry.at)}
            </time>
            <span aria-hidden="true">, </span>
            {entry.status === "pending"
              ? t("editorPanels.aiActivity.pending")
              : t("editorPanels.aiActivity.duration", {
                  ms: Math.round(entry.durationMs ?? 0),
                })}
          </span>
          <span className="redux-visually-hidden">{t(outcomeStatusKeys[outcome])}</span>
        </header>

        {hasReadableBody && (
          <div className="redux-ai-activity-summary-body">
            {logs.length > 0 && (
              <section className="redux-ai-activity-section" data-ai-activity-logs>
                <small className="redux-ai-activity-label">
                  {t("editorPanels.aiActivity.logs")}
                </small>
                <ol className="redux-ai-activity-log-list">
                  {logs.map((log, index) => (
                    <li
                      key={`${log.level}-${index}`}
                      className="redux-ai-activity-log-line"
                      data-level={log.level}
                    >
                      <span className="redux-ai-activity-log-level">{log.level}</span>
                      <span>{log.text}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {transactions.length > 0 && (
              <section className="redux-ai-activity-section" data-ai-activity-transactions>
                <small className="redux-ai-activity-label">
                  {t("editorPanels.aiActivity.transactions")}
                </small>
                <div className="redux-ai-activity-tx-list">
                  {transactions.map((record, index) => (
                    <TransactionRecordView
                      key={`${record.historyEntryId ?? index}-${record.status}`}
                      record={record}
                      fallbackLabel={entry.method}
                      entrySessionId={entry.sessionId}
                    />
                  ))}
                </div>
              </section>
            )}

            {assetChanges.length > 0 && (
              <section className="redux-ai-activity-section" data-ai-activity-assets>
                <small className="redux-ai-activity-label">
                  {t("editorPanels.aiActivity.assets")}
                </small>
                <ul className="redux-ai-activity-asset-list">
                  {assetChanges.map((change, index) => (
                    <AssetChangeRow
                      key={`${change.projectId}-${change.name}-${change.action}-${index}`}
                      change={change}
                    />
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        <Disclosure
          className="redux-ai-activity-raw"
          onOpenChange={setRawOpen}
          summaryClassName="redux-ai-activity-raw-summary"
          summary={
            <>
              <Icon
                name="chevronRight"
                size={14}
                className="redux-ai-activity-chevron"
                aria-hidden="true"
              />
              <span>{t("editorPanels.aiActivity.rawDetails")}</span>
            </>
          }
        >
          {rawOpen && (
            <div className="redux-ai-activity-detail" data-ai-activity-detail>
              <section className="redux-ai-activity-section">
                <div className="redux-ai-activity-section-heading">
                  <strong>{t("editorPanels.aiActivity.request")}</strong>
                  <small>{t("editorPanels.aiActivity.transport")}</small>
                </div>
                {source !== null && (
                  <>
                    <small className="redux-ai-activity-label">
                      {t("editorPanels.aiActivity.source")}
                    </small>
                    <pre className="redux-ai-activity-code redux-ai-activity-source">{source}</pre>
                  </>
                )}
                <pre className="redux-ai-activity-code">{prettyValue(rawRequest)}</pre>
              </section>
              <section className="redux-ai-activity-section">
                <div className="redux-ai-activity-section-heading">
                  <strong>{t("editorPanels.aiActivity.response")}</strong>
                </div>
                <pre className="redux-ai-activity-code">
                  {entry.response === undefined
                    ? t("editorPanels.aiActivity.pending")
                    : prettyValue(entry.response)}
                </pre>
              </section>
            </div>
          )}
        </Disclosure>
      </div>
    </li>
  );
}

/** Renders the AI activity log with live stop banner, filters, and readable diffs. */
export function AiActivityPanel() {
  const { t } = useTranslation();
  const enabled = useSetting("code-execution-enabled", false);
  const entries = useSyncExternalStore(subscribeActivity, activitySnapshot, activitySnapshot);
  const discardedCount = useSyncExternalStore(
    subscribeActivity,
    discardedSnapshot,
    discardedSnapshot,
  );
  const running = useSyncExternalStore(subscribeRuntime, readRunning, readRunning);
  const activeRun = useSyncExternalStore(subscribeRuntime, readActiveRun, readActiveRun);
  const presence = useSyncExternalStore(subscribeAiPresence, getAiPresence, getAiPresence);
  const cursorVisible = useSyncExternalStore(
    subscribeAiPresence,
    isAiPresenceVisible,
    isAiPresenceVisible,
  );
  const roomActive = useSyncExternalStore(
    collaborationActive.subscribe,
    collaborationActive.get,
    collaborationActive.get,
  );
  useSyncExternalStore(subscribeSessionHistory, sessionRevisionSnapshot, sessionRevisionSnapshot);
  const [filter, setFilter] = useState<AiActivityFilter>("all");
  const filteredEntries = entries.filter((entry) => matchesActivityFilter(entry, filter));
  const canLocate = presence?.beat !== undefined;

  return (
    <section className="redux-ai-activity-panel">
      {running && (
        <div
          className="redux-ai-activity-running"
          role="status"
          aria-live="polite"
          data-ai-running="true"
        >
          <span className="redux-ai-activity-running-copy">
            <span className="redux-ai-activity-running-dot" aria-hidden="true" />
            <span>
              {t("editorPanels.aiActivity.runningBanner", {
                profile: t(
                  activeRun?.profile === "read"
                    ? "editorPanels.aiActivity.profile.read"
                    : "editorPanels.aiActivity.profile.write",
                ),
              })}
            </span>
          </span>
          <Button
            variant="danger"
            size="sm"
            density="compact"
            data-action="ai-stop"
            onClick={() => codeCellRuntime.cancel()}
          >
            <Icon name="close" size={14} />
            {t("editorPanels.aiActivity.emergencyStop")}
          </Button>
        </div>
      )}

      {roomActive && (
        <p className="redux-ai-activity-room-blocked" role="status" data-ai-room-blocked>
          {t("editorPanels.aiActivity.roomBlockedHint")}
        </p>
      )}

      {enabled && !roomActive && (
        <div
          className="inspector-pane-meta redux-ai-activity-cursor-controls"
          data-ai-cursor-controls
        >
          <span className="redux-ai-activity-label">
            {t("editorPanels.aiActivity.cursorTitle")}
          </span>
          <IconButton
            icon={cursorVisible ? "eye" : "eyeOff"}
            variant="ghost"
            label={t(
              cursorVisible
                ? "editorPanels.aiActivity.cursorHide"
                : "editorPanels.aiActivity.cursorShow",
            )}
            active={cursorVisible}
            data-action="ai-cursor-toggle"
            onClick={() => setAiPresenceVisible(!cursorVisible)}
          />
          <Button
            variant="outlined"
            size="sm"
            density="compact"
            data-action="ai-cursor-locate"
            disabled={!canLocate}
            title={
              canLocate
                ? t("editorPanels.aiActivity.cursorLocate")
                : t("editorPanels.aiActivity.cursorLocateUnavailable")
            }
            onClick={() => requestAiPresenceFocus()}
          >
            {t("editorPanels.aiActivity.cursorLocate")}
          </Button>
        </div>
      )}

      {(entries.length > 0 || discardedCount > 0) && (
        <div className="inspector-pane-meta redux-ai-activity-toolbar">
          <div className="redux-ai-activity-filters" role="group">
            {(["all", "writes", "failed"] as const).map((option) => (
              <Button
                key={option}
                variant={filter === option ? "solid" : "outlined"}
                size="sm"
                density="compact"
                className="redux-ai-activity-filter"
                data-filter={option}
                aria-pressed={filter === option}
                onClick={() => setFilter(option)}
              >
                {t(`editorPanels.aiActivity.filter.${option}`)}
              </Button>
            ))}
          </div>
          <IconButton
            className="redux-ai-activity-clear"
            icon="trash"
            variant="ghost"
            label={t("editorPanels.aiActivity.clear")}
            data-action="clear"
            onClick={() => codeCellActivity.clear()}
          />
        </div>
      )}

      <div className="redux-ai-activity-body">
        {!enabled && (
          <div className="redux-ai-activity-disabled">
            <p>{t("editorPanels.aiActivity.disabledHint")}</p>
            <Button variant="outlined" onClick={() => openSettings("general.codeCell")}>
              {t("editorPanels.aiActivity.openSettings")}
            </Button>
          </div>
        )}

        {discardedCount > 0 && (
          <p className="redux-ai-activity-discarded" data-ai-activity-discarded={discardedCount}>
            {t("editorPanels.aiActivity.discardedNotice", { count: discardedCount })}
          </p>
        )}

        {entries.length === 0 ? (
          enabled ? (
            <EmptyState
              variant="full"
              icon="bot"
              title={t("editorPanels.aiActivity.emptyTitle")}
              description={t("editorPanels.aiActivity.empty")}
            />
          ) : null
        ) : filteredEntries.length === 0 ? (
          <p className="redux-ai-activity-filter-empty">
            {t("editorPanels.aiActivity.filterEmpty")}
          </p>
        ) : (
          <ol className="redux-ai-activity-list">
            {filteredEntries.map((entry) => (
              <ActivityEntryView key={entry.id} entry={entry} />
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
