/**
 * The mounted MCP guide.
 *
 * `sdk/llm-guide.md` is the canonical tool reference; the application entry
 * imports it as text and binds it here. The fallback covers the basic workflow
 * when the bundle has not mounted the guide text.
 */
import { createLateBound } from "../../utils/lateBound.ts";
import { filterAiGuide } from "./aiGuide.ts";

const FALLBACK_GUIDE = [
  "# RPE Redux MCP guide",
  "",
  "Connect to the local Streamable HTTP MCP endpoint at `/mcp` (default",
  "`http://127.0.0.1:47822/mcp`), enable **Allow MCP access** in Settings,",
  "then open the chart you want to edit.",
  "",
  "Call `redux_status` first, then `redux_document_state`",
  "for the active document's revisions and `redux_editor_context` for the",
  "read-only selection, playback, viewport, and recent undo/redo state. Orient with `redux_chart_summary`,",
  "then read targeted pages with `redux_chart_read`; notes and events accept",
  "`lineId`/`lineIndex` or `lineIds`/`lineIndices`, `fromBeat`/`toBeat` or",
  "`fromSeconds`/`toSeconds`, `eventType`, `layer`, and `noteType` filters.",
  "Filtered notes and events are sorted by authored beat.",
  "For multi-step edits, validate the transaction with `redux_chart_validate`.",
  "Create a reviewable proposal with `redux_chart_propose` and the current",
  "`expectedChartFingerprint`; the editor shows Accept/Reject controls. After",
  "the user accepts, call `redux_proposal_accept` with the proposalId, or",
  "`redux_proposal_reject`. Use `redux_chart_apply` directly only when the user",
  "asks for immediate application without review. Roll back AI edits with",
  "`redux_undo_ai` by requestId, clientId, or entryId. Re-read and rebuild after",
  "a conflict or stale read. The full request schema is available on demand at",
  "`redux://schema/transaction`.",
  "",
  "Transactions change `metadata`, `timing.bpmList`, judge lines, notes, and",
  "events atomically. Times are reduced beat triples, not seconds. Chart edits",
  "update the open editor session; they do not save the file.",
  "",
  "Optional tool groups (preview, inspect, extensions, workbench) stay out of",
  "`tools/list` until enabled with `redux_tools action=enable group=<name>`.",
  "Use `redux_tools` with `action=list` to discover their tools. Every tool",
  "accepts an optional `instanceId`.",
  "",
  "The full guide ships as `sdk/llm-guide.md` and is served by `redux_guide`.",
].join("\n");

const guideBinding = createLateBound<string>();

/** Bind the bundled guide text; returns an idempotent disposer. */
export function connectMcpGuide(text: string): () => void {
  return guideBinding.bind(text);
}

/** The bundled guide, or a compact fallback when the app entry is not mounted. */
export function getMcpGuide(): string {
  return filterAiGuide(guideBinding.value() ?? FALLBACK_GUIDE);
}
