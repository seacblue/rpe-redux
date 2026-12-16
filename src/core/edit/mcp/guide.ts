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
  "Call `redux_status` and `redux_instances` first, then `redux_document_state`",
  "for the active document's revisions and `redux_editor_context` for the",
  "read-only selection, playback, and undo/redo state. Orient with `redux_chart_summary`,",
  "then read targeted pages with `redux_chart_read`; notes and events accept",
  "`lineId`/`lineIndex`, `fromBeat`/`toBeat`, `eventType`, `layer`, and `noteType`",
  "filters.",
  "For multi-step edits, validate the transaction with `redux_chart_validate`.",
  "Commit it with `redux_chart_apply` and the current `expectedChartFingerprint`;",
  "re-read and rebuild after a conflict or stale read.",
  "",
  "Transactions change `metadata`, `timing.bpmList`, judge lines, notes, and",
  "events atomically. Times are reduced beat triples, not seconds. Chart edits",
  "update the open editor session; they do not save the file.",
  "",
  "Use `preview_frame`, `preview_frame_data`, `media`, and `chart_inspect` to",
  "inspect the result. `extension_scripts` and the `workbench_script_*` tools",
  "cover declarative scripts. Every tool accepts an optional `instanceId`.",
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
