/**
 * Announces each new pending MCP chart proposal and applies the saved
 * acceptance-scope policy (one-off, AI session, chart, global) to it.
 *
 * Review controls live in the AI sessions inspector pane; this headless
 * listener raises the transient reminder when manual review is required, or
 * accepts the proposal through the same mounted adapter when the saved scope
 * already trusts it.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { getMcpApi } from "../../core/edit/mcp/api.ts";
import { getAiProposalRequests } from "../../core/edit/mcp/aiSessions.ts";
import { getActiveMcpProposal, subscribeActiveMcpProposal } from "../../core/edit/mcp/proposal.ts";
import { mcpShouldAutoAcceptProposal } from "../../core/mcp/enabled.ts";
import { useTranslation } from "../../i18n/react.ts";
import { showToast } from "../../design/patterns/ToastHost.tsx";

/** Notifies once per active proposal id; renders no DOM. */
export function McpProposalNotifier(): null {
  const { t } = useTranslation();
  const proposal = useSyncExternalStore(
    subscribeActiveMcpProposal,
    getActiveMcpProposal,
    getActiveMcpProposal,
  );
  const announcedId = useRef<string | null>(null);
  useEffect(() => {
    if (!proposal) {
      announcedId.current = null;
      return;
    }
    if (announcedId.current === proposal.id) {
      return;
    }
    announcedId.current = proposal.id;
    const reviewToast = () =>
      showToast({
        message: t("editorPanels.mcpProposal.notify", { label: proposal.label }),
        level: "info",
        key: `mcp-proposal-${proposal.id}`,
      });
    const record = getAiProposalRequests().find((entry) => entry.id === proposal.id);
    if (
      !record ||
      !mcpShouldAutoAcceptProposal({ sessionId: record.sessionId, chartKey: proposal.chartKey })
    ) {
      reviewToast();
      return;
    }
    const api = getMcpApi();
    if (!api) {
      reviewToast();
      return;
    }
    void api.handle({ method: "proposal.accept", params: { proposalId: proposal.id } }).then(
      (response) => {
        if (response.ok) {
          showToast({
            message: t("editorPanels.mcpProposal.autoAccepted", { label: proposal.label }),
            level: "success",
            key: `mcp-proposal-auto-${proposal.id}`,
          });
        } else {
          reviewToast();
        }
      },
      () => reviewToast(),
    );
  }, [proposal, t]);
  return null;
}
