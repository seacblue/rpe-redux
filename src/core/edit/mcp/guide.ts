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
  "Four tools cover the workflow: `redux_guide`, `redux_read`, `redux_edit`, and `redux_script`.",
  "Every registered tool is listed directly by `tools/list`; there is no",
  "session tool-group opt-in. Every tool accepts an optional `instanceId`.",
  "",
  'For task work, call `redux_guide` with `{"section":"index"}`, then',
  "read `### How to work` and the matching Playbook before editing. Prefer",
  "local scripts/PTC for repeated read-only aggregation (only `redux_guide`",
  "and `redux_read`), and submit one atomic transaction outside the script.",
  "",
  'Call `redux_read` with no arguments (`view: "context"`) for document state,',
  "document state, editor selection/playback/history, and review (saved",
  'acceptance scope plus pending proposals). Use `view: "summary"`, `"page"`,',
  '`"inspect"`, or `"frame"` for chart data, issue scans, and evaluated',
  "frame data. `fromBeat`/`toBeat` windows match every overlapping span, not",
  "only fully contained items. Call `redux_guide` with no section for this",
  'guide, `section: "index"` for ##/### heading slugs, or one slug.',
  "",
  'Use `redux_edit action: "apply"` with a transaction `request` and the',
  "current `expectedChartFingerprint`. It validates automatically before",
  "committing. In read-only access mode apply queues a reviewable proposal",
  'instead (`fallback: "proposal"`, `applied: false`, `proposalId`, `review`).',
  '`action: "undo"` with no selector rejects a pending proposal when one',
  "exists, otherwise it undoes the newest applied AI edit; `requestId`,",
  '`clientId`, or `entryId` selects an applied edit. `action: "accept"` or',
  '`"reject"` handles a pending proposal. The saved scope can be once, this',
  "AI context, this chart, or global. Transactions change `metadata`,",
  "`timing.bpmList`, judge lines, notes, and events atomically; beat triples",
  "are reduced rational numbers, not seconds. Edits update the open session",
  "and never save the file. Read `sdk/llm-guide.md` or `redux_guide` for the",
  "complete event, alpha, speed, and transaction rules. Declarative Extension",
  "scripts and temporary MCP scripts use `redux_script` and `redux://schema/script`.",
  "Any transaction that deletes existing chart objects is rejected once with",
  "`human_confirmation_required`; ask the human, then retry the exact same",
  "request with the returned `humanApprovalId`. Never invent or reuse an",
  "approval id for a different request.",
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
