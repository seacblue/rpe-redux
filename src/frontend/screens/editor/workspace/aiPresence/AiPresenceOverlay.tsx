/**
 * Draws the local AI collaborator's ephemeral presence beside the timeline.
 *
 * It reuses the collaboration coordinate mapping but reads the AI's own
 * presence store, so the human's selection and transport stay untouched. The
 * overlay is hidden while a collaboration room is open: a room is a human-only
 * surface and never shows the AI as another member.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { collaborationActive } from "../../../../../core/collaboration/ui.ts";
import {
  AI_PRESENCE_TTL_MS,
  aiPresenceFocusSequence,
  getAiPresence,
  isAiPresenceVisible,
  requestAiPresenceFocus,
  subscribeAiPresence,
  type AiPresenceState,
} from "../../../../../core/edit/codecell/presence.ts";
import { markerAudioRatio } from "../../../../../core/global/chart/timelineMarkers.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { useTransportSurface } from "../../../../chrome/transport/TransportDomSurface.tsx";
import { PresenceCursorPointer } from "../collaboration/PresenceCursorPointer.tsx";
import { useEditorRuntime } from "../runtime/composition/EditorRuntime.tsx";
import { formatAiPresenceLabel } from "./aiPresenceLabel.ts";

/** Position one AI presence record over the live editor canvases and transport. */
function usePresenceGeometry(presence: AiPresenceState | null, now: number) {
  const runtime = useEditorRuntime();
  const transport = useTransportSurface();
  if (!runtime || !presence || now - presence.updatedAt > AI_PRESENCE_TTL_MS) {
    return null;
  }
  let session;
  try {
    session = runtime.getSession();
  } catch {
    return null;
  }
  const viewport = runtime.timeline.viewport;
  const beat = presence.beat;
  let cursor: { left: number; top: number; offscreen: boolean } | null = null;
  if (beat !== undefined) {
    const area = presence.timelineArea === "events" ? "events" : "notes";
    const canvas = area === "events" ? runtime.timeline.eventsCanvas : runtime.timeline.notesCanvas;
    const bounds = canvas.getBoundingClientRect();
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (bounds.width > 0 && bounds.height > 0 && width > 0 && height > 0) {
      let x: number | undefined;
      let y: number | undefined;
      const lineIndex = presence.lineId
        ? (session.chart.judgeLineList?.findIndex((line) => line.id === presence.lineId) ?? -1)
        : -1;
      if (area === "notes" && lineIndex >= 0 && presence.positionX !== undefined) {
        x = viewport.noteHorizontal(presence.positionX, lineIndex);
        y = viewport.verticalForLine(beat, lineIndex, height, "notes");
      }
      if (x === undefined || y === undefined) {
        const ratio = Math.min(1, Math.max(0, presence.cursorRatio ?? 0.5));
        x = ratio * width;
        y =
          area === "events"
            ? viewport.eventVertical(beat, "moveX")
            : viewport.vertical(beat, height);
      }
      if (Number.isFinite(x) && Number.isFinite(y)) {
        const offscreen = x < 0 || y < 0 || x > width || y > height;
        x = Math.min(width, Math.max(0, x));
        y = Math.min(height, Math.max(0, y));
        cursor = {
          left: bounds.left + (x * bounds.width) / width,
          top: bounds.top + (y * bounds.height) / height,
          offscreen,
        };
      }
    }
  }
  let playhead: { left: number; top: number } | null = null;
  const scrubber = transport?.refs.scrubber.current;
  const scrubberBounds = scrubber?.getBoundingClientRect();
  const tempo = runtime.providers.session.tempo.get();
  const duration = runtime.audio.buffer?.duration ?? 0;
  if (
    presence.playheadBeat !== undefined &&
    scrubberBounds &&
    scrubberBounds.width > 0 &&
    tempo &&
    duration > 0
  ) {
    try {
      const chartSeconds = tempo.seconds(presence.playheadBeat);
      const offset = Number(session.chart.META.offset ?? 0) / 1000;
      const ratio = markerAudioRatio(chartSeconds, offset, duration);
      if (Number.isFinite(ratio)) {
        playhead = {
          left: scrubberBounds.left + ratio * scrubberBounds.width,
          top: scrubberBounds.bottom - 16,
        };
      }
    } catch {
      playhead = null;
    }
  }
  return { cursor, playhead };
}

/** Human-visible overlay for the local AI collaborator. */
export function AiPresenceOverlay() {
  const { t } = useTranslation();
  const presence = useSyncExternalStore(subscribeAiPresence, getAiPresence, getAiPresence);
  const visible = useSyncExternalStore(
    subscribeAiPresence,
    isAiPresenceVisible,
    isAiPresenceVisible,
  );
  const roomActive = useSyncExternalStore(
    collaborationActive.subscribe,
    collaborationActive.get,
    collaborationActive.get,
  );
  const focusSequence = useSyncExternalStore(
    subscribeAiPresence,
    aiPresenceFocusSequence,
    aiPresenceFocusSequence,
  );
  const runtime = useEditorRuntime();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!presence) {
      return;
    }
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 120);
    return () => window.clearInterval(timer);
  }, [presence]);

  // The locate action is human-initiated: it moves the local transport to the
  // AI's beat, then the normal playback origin carries the timeline with it.
  useEffect(() => {
    if (focusSequence === 0 || !presence || roomActive) {
      return;
    }
    const beat = presence.beat;
    if (beat === undefined || !runtime) {
      return;
    }
    try {
      runtime.providers.playback.seekBeat(beat, true);
    } catch {
      // A chart replacement between the request and the seek is not an error.
    }
    // Only the latest request matters; the presence snapshot is read at request time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSequence]);

  const geometry = usePresenceGeometry(presence, now);
  if (roomActive || !visible) {
    return null;
  }
  if (!geometry || !presence) {
    return null;
  }
  const label = formatAiPresenceLabel(presence, t);
  return (
    <div className="ai-presence-layer" aria-hidden="true" data-ai-presence>
      {geometry.cursor && (
        <div
          className="ai-presence-cursor"
          data-offscreen={geometry.cursor.offscreen ? "true" : undefined}
          style={{ left: geometry.cursor.left, top: geometry.cursor.top }}
        >
          <PresenceCursorPointer className="ai-presence-pointer" />
          <span className="ai-presence-label">{label}</span>
        </div>
      )}
      {geometry.playhead && (
        <div
          className="ai-presence-playhead"
          style={{ left: geometry.playhead.left, top: geometry.playhead.top }}
        >
          <span className="ai-presence-playhead-bar" />
          <span className="ai-presence-playhead-name">{t("editorPanels.aiPresence.name")}</span>
        </div>
      )}
    </div>
  );
}

/** Reveal the cursor overlay and jump the human view to the AI's current beat. */
export function focusAiPresence(): void {
  requestAiPresenceFocus();
}
