/**
 * AI sessions inspector pane: groups AI requests and AI-authored history
 * operations into one folder per external MCP client/session, lets the user
 * accept/reject a pending proposal in full or by top-level section, and offers
 * prompt recipes for advanced charting through the external AI client.
 */
import { Fragment, useState, useSyncExternalStore, type ReactNode } from "react";
import { MCP_HISTORY_ORIGIN } from "../../../../../core/mcp/constants.ts";
import type {
  HistoryEntries,
  HistoryEntrySummary,
} from "../../../../../core/edit/session/history.ts";
import { selectiveUndo } from "../../../../../core/edit/session/selectiveUndo.ts";
import { getSelectionSession } from "../../../../../core/edit/selection/api.ts";
import { getMcpApi } from "../../../../../core/edit/mcp/api.ts";
import {
  grantMcpProposalAcceptance,
  MCP_ACCEPT_SCOPE_KEY,
  setMcpAcceptScope,
  type McpProposalAcceptScope,
} from "../../../../../core/mcp/enabled.ts";
import {
  getActiveMcpProposal,
  subscribeActiveMcpProposal,
} from "../../../../../core/edit/mcp/proposal.ts";
import {
  getAiProposalRequests,
  subscribeAiProposalRequests,
  type AiProposalRequestRecord,
  type ProposalSectionId,
} from "../../../../../core/edit/mcp/aiSessions.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Divider } from "../../../../../design/components/divider/Divider.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { Segmented } from "../../../../../design/components/segmented/Segmented.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { showToast } from "../../../../../design/patterns/ToastHost.tsx";
import {
  useEditorRuntime,
  useEditorRuntimeValue,
} from "../../workspace/runtime/composition/EditorRuntime.tsx";
import { useSetting } from "../../../settings/useSetting.ts";
import { relativeTime } from "../relativeTime.ts";
import { McpCallLogPanel } from "./McpCallLogPanel.tsx";
import { notifySelectiveUndoFailure } from "../history/HistoryPanel.tsx";
import { useHistoryClock } from "../history/useHistoryClock.ts";

const emptyEntries: HistoryEntries = Object.freeze({
  undo: Object.freeze([]),
  redo: Object.freeze([]),
  discarded: 0,
  discardedEntries: Object.freeze([]),
});

type AiHistoryStack = "undo" | "redo" | "discarded";

interface AiHistoryRow {
  readonly summary: HistoryEntrySummary;
  readonly stack: AiHistoryStack;
}

/** Subscribes to the selection session's history cell and change events. */
function subscribeHistory(listener: () => void): () => void {
  const session = getSelectionSession();
  if (!session) {
    return () => {};
  }
  const disposeHistory = session.history.subscribe(listener);
  const onChange = () => listener();
  session.addEventListener("change", onChange);
  return () => {
    disposeHistory();
    session.removeEventListener("change", onChange);
  };
}

/** Reads the live history entries, or the frozen empty set. */
function historyEntries(): HistoryEntries {
  return getSelectionSession()?.historyEntries() ?? emptyEntries;
}

/** Session bucket used when an origin has no clientId. */
function sessionIdOf(origin: { readonly clientId?: string } | undefined): string {
  return origin?.clientId?.trim() || "unassigned";
}

/** Every MCP-authored history stack entry, newest first within each stack. */
function aiHistoryRows(entries: HistoryEntries): AiHistoryRow[] {
  const rows: AiHistoryRow[] = [];
  for (const [stack, summaries] of [
    ["undo", entries.undo],
    ["redo", entries.redo],
    ["discarded", entries.discardedEntries],
  ] as const) {
    for (const summary of [...summaries].reverse()) {
      if (summary.origin?.kind === MCP_HISTORY_ORIGIN) {
        rows.push({ summary, stack });
      }
    }
  }
  return rows;
}

interface FolderData {
  readonly id: string;
  readonly requests: readonly AiProposalRequestRecord[];
  readonly operations: readonly AiHistoryRow[];
  readonly latestAt: number;
}

/** Merge request records and live AI history operations into session folders. */
function buildFolders(
  requests: readonly AiProposalRequestRecord[],
  operations: readonly AiHistoryRow[],
): FolderData[] {
  const folders = new Map<
    string,
    { requests: AiProposalRequestRecord[]; operations: AiHistoryRow[] }
  >();
  const ensure = (id: string) => {
    let folder = folders.get(id);
    if (!folder) {
      folder = { requests: [], operations: [] };
      folders.set(id, folder);
    }
    return folder;
  };
  for (const request of requests) {
    ensure(request.sessionId).requests.push(request);
  }
  for (const operation of operations) {
    ensure(sessionIdOf(operation.summary.origin)).operations.push(operation);
  }
  return [...folders.entries()]
    .map(([id, folder]) => ({
      id,
      requests: [...folder.requests].sort((left, right) => right.createdAt - left.createdAt),
      operations: [...folder.operations].sort((left, right) => right.summary.at - left.summary.at),
      latestAt: Math.max(
        0,
        ...folder.requests.map((request) => request.updatedAt),
        ...folder.operations.map((operation) => operation.summary.at),
      ),
    }))
    .sort((left, right) => right.latestAt - left.latestAt);
}

/** Collapse sorted line indices into compact ranges such as "32–36, 40". */
function formatAffectedLines(indices: readonly number[]): {
  readonly text: string;
  readonly count: number;
} {
  const sorted = [...new Set(indices)].sort((left, right) => left - right);
  const parts: string[] = [];
  let start = 0;
  while (start < sorted.length) {
    let end = start;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) {
      end += 1;
    }
    parts.push(start === end ? `${sorted[start]}` : `${sorted[start]}–${sorted[end]}`);
    start = end + 1;
  }
  return { text: parts.join(", "), count: sorted.length };
}

/** Jump the editor timeline to the first affected line and beat of a change. */
function jumpToChange(
  runtime: ReturnType<typeof useEditorRuntime>,
  target: {
    readonly lineIndex?: number;
    readonly beatRange?: { readonly start: number } | null;
  },
): void {
  if (!runtime) {
    return;
  }
  const session = runtime.getSession();
  const before = session.selectionState();
  if (target.lineIndex !== undefined) {
    session.focus = "notes";
    session.marqueeSelection = null;
    session.lineIndex = target.lineIndex;
    session.selection.clear();
    session.eventSelection.clear();
    session.multiEventSelection.clear();
    session.multiLineSelection.clear();
    session.multiLineEnabled = false;
    session.multiLineIndices = [];
    session.multiLineTokens = [];
    session.normalizeMultiLine();
    session.selectionRevision += 1;
    session.recordSelection(undefined, before, true);
  }
  if (target.beatRange) {
    runtime.providers.playback.seekBeat(target.beatRange.start, true);
  }
  runtime.timeline.changed();
}

/** Render colored structured diff counts of one proposal request. */
function ProposalDiffSummary({ record, now }: { record: AiProposalRequestRecord; now: number }) {
  const { t } = useTranslation();
  const diff = record.diff;
  if (!diff) {
    return null;
  }
  const parts: ReactNode[] = [];
  const collection = (
    key: string,
    label: string,
    counts: { inserted: number; updated: number; deleted: number },
  ) => {
    if (!counts.inserted && !counts.updated && !counts.deleted) {
      return;
    }
    parts.push(
      <span className="redux-ai-diff-part" key={key}>
        <span className="redux-ai-diff-label">{label}</span>
        {counts.inserted > 0 && (
          <span className="redux-ai-diff-count is-added">+{counts.inserted}</span>
        )}
        {counts.updated > 0 && (
          <span className="redux-ai-diff-count is-updated">~{counts.updated}</span>
        )}
        {counts.deleted > 0 && (
          <span className="redux-ai-diff-count is-removed">-{counts.deleted}</span>
        )}
      </span>,
    );
  };
  collection("notes", t("workspace.ai.diff.notes"), diff.notes);
  collection("events", t("workspace.ai.diff.events"), diff.events);
  collection("lines", t("workspace.ai.diff.lines"), diff.lines);
  if (diff.shaderEvents) {
    collection("shaderEvents", t("workspace.ai.diff.shaderEvents"), diff.shaderEvents);
  }
  if (diff.metadataFields.length) {
    parts.push(
      <span className="redux-ai-diff-note" key="metadata">
        {t("workspace.ai.diff.metadata", { count: diff.metadataFields.length })}
      </span>,
    );
  }
  if (diff.timingChanged) {
    parts.push(
      <span className="redux-ai-diff-note" key="timing">
        {t("workspace.ai.diff.timing")}
      </span>,
    );
  }
  if (diff.lineGroupsChanged) {
    parts.push(
      <span className="redux-ai-diff-note" key="lineGroups">
        {t("workspace.ai.diff.lineGroups")}
      </span>,
    );
  }
  if (record.beatRange) {
    parts.push(
      <span className="redux-ai-diff-note" key="beats">
        {t("workspace.ai.diff.beatRange", {
          start: record.beatRange.start,
          end: record.beatRange.end,
        })}
      </span>,
    );
  }
  return (
    <div className="redux-ai-request-diff">
      <span className="redux-ai-request-meta">
        {t("workspace.ai.requestMeta", {
          time: relativeTime(record.createdAt, now),
          count: record.affectedCount,
        })}
      </span>
      {parts.length > 0 && <div className="redux-ai-diff-parts">{parts}</div>}
    </div>
  );
}

/** One compact review row for an AI proposal. */
function RequestCard({
  record,
  active,
  chartKey,
  now,
}: {
  record: AiProposalRequestRecord;
  active: boolean;
  chartKey: string;
  now: number;
}) {
  const { t } = useTranslation();
  const runtime = useEditorRuntime();
  const scope = useSetting<McpProposalAcceptScope>(MCP_ACCEPT_SCOPE_KEY, "once");
  const [selected, setSelected] = useState<readonly ProposalSectionId[]>(record.sections);
  const [busy, setBusy] = useState(false);
  const pending = record.status === "pending";
  const canReview = pending && active;
  const lines = formatAffectedLines(record.affectedLineIndices);

  const toggleSection = (section: ProposalSectionId) => {
    setSelected((current) =>
      current.includes(section)
        ? current.filter((value) => value !== section)
        : record.sections.filter((value) => value === section || current.includes(value)),
    );
  };

  const accept = async () => {
    if (busy || selected.length === 0) {
      return;
    }
    const api = getMcpApi();
    if (!api) {
      showToast(t("editorPanels.mcpProposal.unavailable"), "error");
      return;
    }
    const allSelected = selected.length === record.sections.length;
    setBusy(true);
    try {
      const response = await api.handle({
        method: "proposal.accept",
        params: {
          proposalId: record.id,
          ...(allSelected
            ? {}
            : { sections: record.sections.filter((value) => selected.includes(value)) }),
        },
      });
      if (response.ok) {
        grantMcpProposalAcceptance(scope, { sessionId: record.sessionId, chartKey });
      }
      showToast(
        response.ok
          ? t(
              allSelected
                ? "workspace.ai.review.accepted"
                : "workspace.ai.review.partiallyAccepted",
            )
          : (response.error?.message ?? t("workspace.ai.review.failed")),
        response.ok ? "success" : "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    if (busy) {
      return;
    }
    const api = getMcpApi();
    if (!api) {
      showToast(t("editorPanels.mcpProposal.unavailable"), "error");
      return;
    }
    setBusy(true);
    try {
      const response = await api.handle({
        method: "proposal.reject",
        params: { proposalId: record.id },
      });
      showToast(
        response.ok
          ? t("workspace.ai.review.rejected")
          : (response.error?.message ?? t("workspace.ai.review.failed")),
        response.ok ? undefined : "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const jump = () => {
    jumpToChange(runtime, {
      lineIndex: record.affectedLineIndices[0],
      beatRange: record.beatRange,
    });
  };

  return (
    <ListRow
      as="div"
      className="redux-ai-request"
      data-ai-request-id={record.id}
      data-status={record.status}
    >
      <header className="redux-ai-request-head">
        <strong className="redux-ai-request-label">{record.label}</strong>
        <span className="redux-ai-request-trailing">
          <IconButton
            className="redux-ai-locate"
            icon="paperPlane"
            size="md"
            variant="plain"
            label={t("workspace.ai.locate")}
            data-tip-title={t("workspace.ai.locate")}
            onClick={jump}
          />
        </span>
      </header>
      {lines.count > 0 && (
        <div className="redux-ai-request-lines">
          {t("workspace.ai.affectedLines", { lines: lines.text, count: lines.count })}
        </div>
      )}
      <ProposalDiffSummary record={record} now={now} />
      {record.status === "partial" && record.acceptedSections && (
        <small className="redux-ai-request-sections">
          {t("workspace.ai.review.partialDetail", {
            sections: record.acceptedSections
              .map((section) => t(`workspace.ai.section.${section}`))
              .join(", "),
          })}
        </small>
      )}
      {canReview && record.sections.length > 0 && (
        <div
          className="redux-ai-section-picker"
          role="group"
          aria-label={t("workspace.ai.review.sections")}
        >
          {record.sections.map((section) => (
            <Button
              key={section}
              variant="plain"
              size="sm"
              className="redux-ai-section-toggle"
              role="checkbox"
              aria-checked={selected.includes(section)}
              disabled={busy}
              onClick={() => toggleSection(section)}
            >
              {t(`workspace.ai.section.${section}`)}
            </Button>
          ))}
        </div>
      )}
      {canReview && (
        <div className="redux-ai-request-actions">
          <label className="redux-ai-scope">
            <span>{t("workspace.ai.review.scope")}</span>
            <Select
              value={scope}
              aria-label={t("workspace.ai.review.scope")}
              onChange={(event) =>
                setMcpAcceptScope(event.currentTarget.value as McpProposalAcceptScope)
              }
            >
              {(["once", "session", "chart", "global"] as const).map((option) => (
                <option key={option} value={option}>
                  {t(`settings.option.mcp-proposal-accept-scope.${option}`)}
                </option>
              ))}
            </Select>
          </label>
          <Button variant="outlined" size="sm" disabled={busy} onClick={() => void reject()}>
            {t("workspace.ai.review.reject")}
          </Button>
          <Button
            variant="solid"
            size="sm"
            disabled={busy || selected.length === 0}
            onClick={() => void accept()}
          >
            {t("workspace.ai.review.accept")}
          </Button>
        </div>
      )}
    </ListRow>
  );
}

/** One MCP-authored history operation row with its targeted undo action. */
function OperationRow({
  row,
  now,
  onUndo,
}: {
  row: AiHistoryRow;
  now: number;
  onUndo(summary: HistoryEntrySummary): void;
}) {
  const { t } = useTranslation();
  const runtime = useEditorRuntime();
  const { summary, stack } = row;
  const canUndo =
    stack === "undo" &&
    !summary.discarded &&
    !summary.origin?.remote &&
    !summary.origin?.compensated;
  return (
    <ListRow as="div" className="redux-ai-operation" data-ai-operation-id={summary.id}>
      <div className="redux-ai-operation-main">
        <strong>{summary.label}</strong>
        <span className="redux-ai-request-meta">
          {t("workspace.ai.operationMeta", {
            time: relativeTime(summary.at, now),
            count: summary.affectedCount,
          })}
        </span>
      </div>
      {stack !== "undo" && (
        <span className="redux-ai-operation-stack">{t(`workspace.ai.stack.${stack}`)}</span>
      )}
      <div className="redux-ai-operation-actions">
        {summary.beatRange && (
          <IconButton
            icon="paperPlane"
            size="md"
            variant="plain"
            label={t("workspace.ai.locate")}
            data-tip-title={t("workspace.ai.locate")}
            onClick={() => jumpToChange(runtime, { beatRange: summary.beatRange })}
          />
        )}
        {canUndo && (
          <IconButton
            icon="undo"
            size="small"
            variant="plain"
            label={t("workspace.ai.undoOne")}
            onClick={() => onUndo(summary)}
          />
        )}
      </div>
    </ListRow>
  );
}

/** Render the AI sessions inspector pane. */
export function AiSessionsPanel() {
  const { t } = useTranslation();
  const requests = useSyncExternalStore(
    subscribeAiProposalRequests,
    getAiProposalRequests,
    getAiProposalRequests,
  );
  const entries = useSyncExternalStore(subscribeHistory, historyEntries, historyEntries);
  const activeProposal = useSyncExternalStore(
    subscribeActiveMcpProposal,
    getActiveMcpProposal,
    getActiveMcpProposal,
  );
  const session = getSelectionSession();
  const activeInspector = useEditorRuntimeValue((current) => current.ui.activeInspector, "");
  const active = activeInspector === "ai";
  const folders = buildFolders(requests, aiHistoryRows(entries));
  const now = useHistoryClock(active, folders.length > 0);
  const [view, setView] = useState<"review" | "edits" | "calls">(() =>
    folders.some((folder) => folder.requests.some((request) => request.status === "pending"))
      ? "review"
      : "edits",
  );
  const visibleFolders = folders.flatMap((folder) => {
    const pending = folder.requests.filter((request) => request.status === "pending");
    if (view === "review" ? pending.length === 0 : folder.operations.length === 0) {
      return [];
    }
    return [{ ...folder, pending }];
  });

  const undoOperation = (summary: HistoryEntrySummary) => {
    if (!session) {
      return;
    }
    const result = selectiveUndo(session, summary.id, t("workspace.ai.undoOne"));
    notifySelectiveUndoFailure(result, t);
  };

  const undoSession = (sessionId: string) => {
    if (!session) {
      return;
    }
    let changed = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const rows = aiHistoryRows(session.historyEntries()).filter(
        (row) =>
          row.stack === "undo" &&
          sessionIdOf(row.summary.origin) === sessionId &&
          !row.summary.discarded &&
          !row.summary.origin?.remote &&
          !row.summary.origin?.compensated,
      );
      const target = rows[0];
      if (!target) {
        break;
      }
      const result = selectiveUndo(session, target.summary.id, t("workspace.ai.undoOne"));
      if (result.status !== "committed") {
        notifySelectiveUndoFailure(result, t);
        return;
      }
      changed = true;
    }
    if (changed) {
      showToast(t("workspace.ai.undoneSession"), "success");
    }
  };

  return (
    <section className="redux-ai-panel">
      <Segmented
        className="redux-ai-switch"
        ariaLabel={t("workspace.ai.viewSwitch")}
        value={view}
        onChange={(value) => setView(value as "review" | "edits" | "calls")}
        options={[
          { value: "review", label: t("workspace.ai.requestsTitle") },
          { value: "edits", label: t("workspace.ai.operationsTitle") },
          { value: "calls", label: t("workspace.ai.callsTitle") },
        ]}
      />
      {view === "calls" ? (
        <McpCallLogPanel />
      ) : visibleFolders.length === 0 ? (
        <EmptyState
          icon="bot"
          title={t(
            view === "review" ? "workspace.ai.emptyReviewTitle" : "workspace.ai.emptyEditsTitle",
          )}
          description={t(
            view === "review" ? "workspace.ai.emptyReview" : "workspace.ai.emptyEdits",
          )}
        />
      ) : (
        <div className="redux-ai-sessions">
          {visibleFolders.map((folder) => (
            <section key={folder.id} className="redux-ai-session" data-ai-session={folder.id}>
              <header className="redux-ai-session-head">
                <div className="redux-ai-session-title">
                  <Icon name="bot" size={16} aria-hidden="true" />
                  <strong>
                    {folder.id === "unassigned" ? t("workspace.ai.unassignedSession") : folder.id}
                  </strong>
                </div>
                <span className="redux-ai-session-trailing">
                  <span className="redux-ai-session-meta">
                    {t(view === "review" ? "workspace.ai.reviewCount" : "workspace.ai.editCount", {
                      count: view === "review" ? folder.pending.length : folder.operations.length,
                    })}
                  </span>
                  {view === "edits" && (
                    <IconButton
                      className="redux-ai-session-undo"
                      icon="undo"
                      size="small"
                      variant="plain"
                      label={t("workspace.ai.undoSession")}
                      onClick={() => undoSession(folder.id)}
                    />
                  )}
                </span>
              </header>
              <div className="redux-ai-session-body">
                <div className="redux-ai-rows">
                  {view === "review"
                    ? folder.pending.map((request, index) => (
                        <Fragment key={request.id}>
                          {index > 0 && <Divider axis="x" />}
                          <RequestCard
                            record={request}
                            active={activeProposal?.id === request.id}
                            chartKey={
                              activeProposal?.id === request.id ? activeProposal.chartKey : ""
                            }
                            now={now}
                          />
                        </Fragment>
                      ))
                    : folder.operations.map((row, index) => (
                        <Fragment key={`${row.stack}:${row.summary.id}`}>
                          {index > 0 && <Divider axis="x" />}
                          <OperationRow row={row} now={now} onUndo={undoOperation} />
                        </Fragment>
                      ))}
                </div>
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
