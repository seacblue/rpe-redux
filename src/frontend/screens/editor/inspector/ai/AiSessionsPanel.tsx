/**
 * AI sessions inspector pane: groups AI requests and AI-authored history
 * operations into one folder per external MCP client/session, lets the user
 * accept/reject a pending proposal in full or by top-level section, and offers
 * prompt recipes for advanced charting through the external AI client.
 */
import { useState, useSyncExternalStore } from "react";
import { MCP_HISTORY_ORIGIN } from "../../../../../core/mcp/constants.ts";
import type {
  HistoryEntries,
  HistoryEntrySummary,
} from "../../../../../core/edit/session/history.ts";
import { selectiveUndo } from "../../../../../core/edit/session/selectiveUndo.ts";
import { getSelectionSession } from "../../../../../core/edit/selection/api.ts";
import { getMcpApi } from "../../../../../core/edit/mcp/api.ts";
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
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { showToast } from "../../../../../design/patterns/ToastHost.tsx";
import { useEditorRuntimeValue } from "../../workspace/runtime/composition/EditorRuntime.tsx";
import { relativeTime } from "../relativeTime.ts";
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

/** Render the structured diff counts of one proposal request. */
function ProposalDiffSummary({ record, now }: { record: AiProposalRequestRecord; now: number }) {
  const { t } = useTranslation();
  const diff = record.diff;
  if (!diff) {
    return null;
  }
  const parts: string[] = [];
  const collection = (
    label: string,
    counts: { inserted: number; updated: number; deleted: number },
  ) => {
    if (counts.inserted || counts.updated || counts.deleted) {
      parts.push(`${label} +${counts.inserted} ~${counts.updated} -${counts.deleted}`);
    }
  };
  collection(t("workspace.ai.diff.notes"), diff.notes);
  collection(t("workspace.ai.diff.events"), diff.events);
  collection(t("workspace.ai.diff.lines"), diff.lines);
  if (diff.shaderEvents) {
    collection(t("workspace.ai.diff.shaderEvents"), diff.shaderEvents);
  }
  if (diff.metadataFields.length) {
    parts.push(t("workspace.ai.diff.metadata", { count: diff.metadataFields.length }));
  }
  if (diff.timingChanged) {
    parts.push(t("workspace.ai.diff.timing"));
  }
  if (diff.lineGroupsChanged) {
    parts.push(t("workspace.ai.diff.lineGroups"));
  }
  if (record.beatRange) {
    parts.push(
      t("workspace.ai.diff.beatRange", {
        start: record.beatRange.start,
        end: record.beatRange.end,
      }),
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
      {parts.length > 0 && <span className="redux-ai-diff-parts">{parts.join(" · ")}</span>}
    </div>
  );
}

/** One request card with review controls for the active pending proposal. */
function RequestCard({
  record,
  active,
  now,
}: {
  record: AiProposalRequestRecord;
  active: boolean;
  now: number;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<readonly ProposalSectionId[]>(record.sections);
  const [busy, setBusy] = useState(false);
  const pending = record.status === "pending";
  const canReview = pending && active;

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

  return (
    <article
      className="redux-ai-request"
      data-ai-request-id={record.id}
      data-status={record.status}
    >
      <header className="redux-ai-request-head">
        <strong className="redux-ai-request-label">{record.label}</strong>
        <span className="redux-ai-status">{t(`workspace.ai.status.${record.status}`)}</span>
      </header>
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
              variant={selected.includes(section) ? "solid" : "outlined"}
              size="sm"
              aria-pressed={selected.includes(section)}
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
    </article>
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
  const { summary, stack } = row;
  const canUndo =
    stack === "undo" &&
    !summary.discarded &&
    !summary.origin?.remote &&
    !summary.origin?.compensated;
  return (
    <div className="redux-ai-operation" data-ai-operation-id={summary.id}>
      <div className="redux-ai-operation-main">
        <strong>{summary.label}</strong>
        <span className="redux-ai-request-meta">
          {t("workspace.ai.operationMeta", {
            time: relativeTime(summary.at, now),
            count: summary.affectedCount,
          })}
        </span>
      </div>
      <span className="redux-ai-operation-stack">{t(`workspace.ai.stack.${stack}`)}</span>
      {canUndo && (
        <Button variant="outlined" size="sm" onClick={() => onUndo(summary)}>
          {t("workspace.ai.undoOne")}
        </Button>
      )}
    </div>
  );
}

const ADVANCED_RECIPES = ["repeat", "mirror", "inspect", "align"] as const;

/** Copyable external-AI prompts for the first advanced charting recipes. */
function AdvancedRecipes() {
  const { t, tRaw } = useTranslation();
  const copy = async (id: (typeof ADVANCED_RECIPES)[number]) => {
    try {
      await navigator.clipboard.writeText(tRaw(`workspace.ai.recipe.${id}.prompt`));
      showToast(t("workspace.ai.recipe.copied"), "success");
    } catch {
      showToast(t("workspace.ai.recipe.copyFailed"), "error");
    }
  };
  return (
    <section className="redux-ai-advanced" aria-label={t("workspace.ai.advanced.title")}>
      <div className="redux-ai-advanced-head">
        <strong>{t("workspace.ai.advanced.title")}</strong>
        <small>{t("workspace.ai.advanced.description")}</small>
      </div>
      <div className="redux-ai-advanced-actions">
        {ADVANCED_RECIPES.map((id) => (
          <Button key={id} variant="outlined" size="sm" onClick={() => void copy(id)}>
            {t(`workspace.ai.recipe.${id}.title`)}
          </Button>
        ))}
      </div>
    </section>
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
      {folders.length === 0 ? (
        <EmptyState
          icon="bot"
          title={t("workspace.ai.emptyTitle")}
          description={t("workspace.ai.empty")}
        />
      ) : (
        <div className="redux-ai-folders">
          {folders.map((folder) => (
            <details key={folder.id} className="redux-ai-folder" open data-ai-session={folder.id}>
              <summary className="redux-ai-folder-summary">
                <strong>
                  {folder.id === "unassigned" ? t("workspace.ai.unassignedSession") : folder.id}
                </strong>
                <small>
                  {t("workspace.ai.folderCounts", {
                    requests: folder.requests.length,
                    operations: folder.operations.length,
                  })}
                </small>
              </summary>
              <div className="redux-ai-folder-body">
                {folder.requests.length > 0 && (
                  <div className="redux-ai-subsection">
                    <h3>{t("workspace.ai.requestsTitle")}</h3>
                    {folder.requests.map((request) => (
                      <RequestCard
                        key={request.id}
                        record={request}
                        active={activeProposal?.id === request.id}
                        now={now}
                      />
                    ))}
                  </div>
                )}
                {folder.operations.length > 0 && (
                  <div className="redux-ai-subsection">
                    <h3>{t("workspace.ai.operationsTitle")}</h3>
                    {folder.operations.map((row) => (
                      <OperationRow
                        key={`${row.stack}:${row.summary.id}`}
                        row={row}
                        now={now}
                        onUndo={undoOperation}
                      />
                    ))}
                    <Button variant="outlined" size="sm" onClick={() => undoSession(folder.id)}>
                      {t("workspace.ai.undoSession")}
                    </Button>
                  </div>
                )}
              </div>
            </details>
          ))}
        </div>
      )}
      <AdvancedRecipes />
    </section>
  );
}
