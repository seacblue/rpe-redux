/**
 * Floating review bar for the active MCP chart proposal.
 *
 * The MCP adapter publishes one pending transaction preview into the proposal
 * store. This bar lets the user accept it as one atomic commit or reject it,
 * making MCP edits reviewable without any extra configuration.
 */
import { useState, useSyncExternalStore } from "react";
import { getMcpApi } from "../../core/edit/mcp/api.ts";
import {
  clearActiveMcpProposal,
  getActiveMcpProposal,
  subscribeActiveMcpProposal,
} from "../../core/edit/mcp/proposal.ts";
import { useTranslation } from "../../i18n/react.ts";
import { showToast } from "../../design/patterns/ToastHost.tsx";
import { Button } from "../../design/components/button/Button.tsx";

/** Render the pending AI proposal bar, or null when no proposal is active. */
export function McpProposalBar() {
  const { t } = useTranslation();
  const proposal = useSyncExternalStore(
    subscribeActiveMcpProposal,
    getActiveMcpProposal,
    getActiveMcpProposal,
  );
  const [busy, setBusy] = useState(false);
  if (!proposal) {
    return null;
  }

  const settle = async (method: "proposal.accept" | "proposal.reject") => {
    if (busy) {
      return;
    }
    const api = getMcpApi();
    if (!api) {
      showToast({ message: t("editorPanels.mcpProposal.unavailable"), level: "error" });
      return;
    }
    setBusy(true);
    try {
      const response = await api.handle({
        method,
        params: { proposalId: proposal.id },
      });
      if (response.ok) {
        showToast({
          message: t(
            method === "proposal.accept"
              ? "editorPanels.mcpProposal.accepted"
              : "editorPanels.mcpProposal.rejected",
          ),
          level: method === "proposal.accept" ? "success" : undefined,
        });
        return;
      }
      showToast({
        message: response.error?.message ?? t("editorPanels.mcpProposal.failed"),
        level: "error",
      });
      if (
        response.error?.code === "not_found" ||
        response.error?.code === "conflict" ||
        response.error?.code === "stale_read" ||
        response.error?.code === "rejected"
      ) {
        clearActiveMcpProposal(proposal.id);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="redux-mcp-proposal-bar"
      role="region"
      aria-label={t("editorPanels.mcpProposal.title")}
      data-mcp-proposal=""
    >
      <div className="redux-mcp-proposal-copy">
        <span className="redux-mcp-proposal-title">{t("editorPanels.mcpProposal.title")}</span>
        <span className="redux-mcp-proposal-label">{proposal.label}</span>
        <span className="redux-mcp-proposal-summary">
          {t("editorPanels.mcpProposal.summary", { count: proposal.affectedCount })}
        </span>
      </div>
      <div className="redux-mcp-proposal-actions">
        <Button
          variant="outlined"
          size="sm"
          disabled={busy}
          data-action="mcp-proposal-reject"
          onClick={() => void settle("proposal.reject")}
        >
          {t("editorPanels.mcpProposal.reject")}
        </Button>
        <Button
          variant="solid"
          size="sm"
          disabled={busy}
          data-action="mcp-proposal-accept"
          onClick={() => void settle("proposal.accept")}
        >
          {t("editorPanels.mcpProposal.accept")}
        </Button>
      </div>
    </div>
  );
}
