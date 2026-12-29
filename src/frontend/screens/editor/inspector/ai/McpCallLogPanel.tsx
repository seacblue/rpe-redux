/**
 * AI call activity view for the AI sessions inspector.
 *
 * Polls the sidecar's bounded call log, draws one bar per call on a time axis
 * the user can drag to choose a sub-window, and lists only calls inside that
 * window with their request/response previews and duration.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { aiServiceOrigin } from "../../../../../core/global/documentStore/client.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Disclosure } from "../../../../../design/components/disclosure/Disclosure.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";

interface McpCallRecord {
  readonly id: number;
  readonly at: string;
  readonly durationMs: number;
  readonly method: string;
  readonly target?: string;
  readonly status: string;
  readonly request?: string;
  readonly response?: string;
}

interface DragState {
  readonly start: number;
  readonly current: number;
}

const PAGE_SIZE = 10;
const POLL_MS = 2_000;
const PENDING_POLL_MS = 350;
const MIN_DRAG_FRACTION = 0.01;

function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

function formatClock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour12: false });
}

/** Renders the draggable call timeline and the page of calls inside its window. */
export function McpCallLogPanel() {
  const { t } = useTranslation();
  const [calls, setCalls] = useState<McpCallRecord[]>([]);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState<{ readonly start: number; readonly end: number } | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const timelineRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`${aiServiceOrigin()}/api/mcp/calls`, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = (await response.json()) as Record<string, unknown>;
      const nextCalls = payload["calls"];
      setCalls(Array.isArray(nextCalls) ? (nextCalls as McpCallRecord[]) : []);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  const hasPending = calls.some((call) => call.status === "pending");
  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), hasPending ? PENDING_POLL_MS : POLL_MS);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [hasPending, load]);

  const timeBounds = useMemo(() => {
    let minimum = Number.POSITIVE_INFINITY;
    let maximum = Number.NEGATIVE_INFINITY;
    for (const call of calls) {
      const at = Date.parse(call.at);
      if (Number.isFinite(at)) {
        minimum = Math.min(minimum, at);
        maximum = Math.max(maximum, at);
      }
    }
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) {
      return { start: 0, end: 1 };
    }
    return { start: minimum, end: maximum > minimum ? maximum : minimum + 1 };
  }, [calls]);

  const rangeStart = zoom?.start ?? timeBounds.start;
  const rangeEnd = zoom?.end ?? timeBounds.end;
  const rangeSpan = rangeEnd - rangeStart;

  const windowedCalls = useMemo(() => {
    if (!zoom) {
      return calls;
    }
    return calls.filter((call) => {
      const at = Date.parse(call.at);
      return Number.isFinite(at) && at >= zoom.start && at <= zoom.end;
    });
  }, [calls, zoom]);

  const sortedCalls = useMemo(
    () => [...windowedCalls].sort((left, right) => Date.parse(right.at) - Date.parse(left.at)),
    [windowedCalls],
  );
  const timelineCalls = useMemo(
    () => [...windowedCalls].sort((left, right) => Date.parse(left.at) - Date.parse(right.at)),
    [windowedCalls],
  );
  const maxDuration = Math.max(1, ...windowedCalls.map((call) => call.durationMs));
  const totalPages = Math.max(1, Math.ceil(sortedCalls.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageCalls = sortedCalls.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const showChrome = calls.length > 0 || failed;

  const resetWindow = () => {
    setZoom(null);
    setDrag(null);
    setPage(0);
  };

  const fractionAt = (clientX: number): number => {
    const rect = timelineRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) {
      return 0;
    }
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || windowedCalls.length === 0) {
      return;
    }
    const point = fractionAt(event.clientX);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events and older hosts may not expose capture.
    }
    setDrag({ start: point, current: point });
  };

  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) {
      return;
    }
    setDrag({ start: drag.start, current: fractionAt(event.clientX) });
  };

  const pointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) {
      return;
    }
    const endpoint = fractionAt(event.clientX);
    const from = Math.min(drag.start, endpoint);
    const to = Math.max(drag.start, endpoint);
    setDrag(null);
    if (to - from < MIN_DRAG_FRACTION) {
      return;
    }
    const nextStart = rangeStart + from * rangeSpan;
    const nextEnd = rangeStart + to * rangeSpan;
    setZoom({ start: nextStart, end: nextEnd > nextStart ? nextEnd : nextStart + 1 });
    setPage(0);
  };

  const selectionStart = drag ? Math.min(drag.start, drag.current) : 0;
  const selectionWidth = drag ? Math.abs(drag.current - drag.start) : 0;

  return (
    <div className="redux-ai-calls">
      {showChrome && (
        <div className="redux-ai-calls-head">
          <span className="redux-ai-calls-title">{t("workspace.ai.calls.chartTitle")}</span>
          <div className="redux-ai-calls-controls">
            <IconButton
              icon="undo"
              size="small"
              variant="plain"
              label={t("workspace.ai.calls.resetWindow")}
              disabled={!zoom}
              onClick={resetWindow}
            />
            <IconButton
              icon="rotate"
              size="small"
              variant="plain"
              label={t("workspace.ai.calls.refresh")}
              onClick={() => void load()}
            />
          </div>
        </div>
      )}
      {failed && <p className="redux-ai-calls-error">{t("workspace.ai.calls.loadFailed")}</p>}
      {sortedCalls.length === 0 ? (
        <EmptyState
          icon="bot"
          title={t("workspace.ai.calls.emptyTitle")}
          description={t("workspace.ai.calls.empty")}
        />
      ) : (
        <>
          <div
            ref={timelineRef}
            className="redux-ai-calls-timeline"
            role="group"
            aria-label={t("workspace.ai.calls.timelineLabel")}
            onPointerDown={pointerDown}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={() => setDrag(null)}
          >
            {timelineCalls.map((call) => {
              const at = Date.parse(call.at);
              const left = rangeSpan > 0 ? ((at - rangeStart) / rangeSpan) * 100 : 0;
              const height = Math.max(4, Math.round((call.durationMs / maxDuration) * 100));
              return (
                <span
                  key={call.id}
                  className="redux-ai-calls-timeline-bar"
                  data-status={call.status}
                  style={{
                    left: `${Math.min(100, Math.max(0, left))}%`,
                    height: `${height}%`,
                  }}
                />
              );
            })}
            {drag && selectionWidth > 0 && (
              <span
                className="redux-ai-calls-selection"
                style={{
                  left: `${selectionStart * 100}%`,
                  width: `${selectionWidth * 100}%`,
                }}
              />
            )}
          </div>
          <div className="redux-ai-calls-axis">
            <span>{formatClock(rangeStart)}</span>
            <span>{formatClock(rangeEnd)}</span>
          </div>
          <div className="redux-ai-calls-list">
            {pageCalls.map((call) => (
              <Disclosure
                className="redux-ai-call"
                key={call.id}
                data-status={call.status}
                summaryClassName="redux-ai-call-summary"
                summary={
                  <>
                    <span className="redux-ai-call-time">{formatClock(Date.parse(call.at))}</span>
                    <span className="redux-ai-call-name">
                      {call.method}
                      {call.target ? ` · ${call.target}` : ""}
                    </span>
                    <span className="redux-ai-call-status">
                      {call.status === "pending"
                        ? t("workspace.ai.calls.statusPending")
                        : call.status === "error"
                          ? t("workspace.ai.calls.statusError")
                          : t("workspace.ai.calls.statusOk")}
                    </span>
                    <span className="redux-ai-call-duration">
                      {call.status === "pending" ? "…" : formatDuration(call.durationMs)}
                    </span>
                  </>
                }
              >
                <div className="redux-ai-call-detail">
                  <span>{t("workspace.ai.calls.request")}</span>
                  <pre>{call.request || "—"}</pre>
                  <span>{t("workspace.ai.calls.response")}</span>
                  <pre>{call.response || "—"}</pre>
                </div>
              </Disclosure>
            ))}
          </div>
          <div className="redux-ai-calls-pagination">
            <IconButton
              icon="chevronLeft"
              size="small"
              variant="plain"
              label={t("workspace.ai.calls.previousPage")}
              disabled={safePage <= 0}
              onClick={() => setPage(Math.max(0, safePage - 1))}
            />
            <span className="redux-ai-calls-page">
              {t("workspace.ai.calls.page", { page: safePage + 1, total: totalPages })}
            </span>
            <IconButton
              icon="chevronRight"
              size="small"
              variant="plain"
              label={t("workspace.ai.calls.nextPage")}
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage(Math.min(totalPages - 1, safePage + 1))}
            />
          </div>
        </>
      )}
    </div>
  );
}
