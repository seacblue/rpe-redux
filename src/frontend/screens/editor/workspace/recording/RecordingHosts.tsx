/** Application-owned offscreen hosts keep recordings alive across workspace changes. */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { t } from "../../../../../i18n/index.ts";
import { isDesktop } from "../../../../../core/platform/environment.ts";
import { recordingError } from "./recordingErrors.ts";
import { cancelLongTask, startLongTask } from "../../../../../core/state/longTasks.ts";
import { tempDir, join } from "@tauri-apps/api/path";
import {
  connectMediaRecordingHost,
  DEFAULT_MEDIA_RECORDING,
  type MediaRecordingRequest,
} from "../../../../../core/media/mediaRecording.ts";
import {
  RECORDING_FORMATS,
  recordingFormatSpec,
  type RecordingFormat,
} from "../../../../../core/platform/desktop/recording.ts";
import { useEditorRuntime } from "../runtime/composition/EditorRuntime.tsx";
import { canvasPixelRatio } from "../../canvas/canvas2d.ts";
import {
  captureRecording,
  runRecording,
  type RecordingJobOptions,
  type RecordingStage,
} from "./recordingJob.ts";
import type { OffscreenPreviewSurface as RecordingSurface } from "../preview/frame/offscreenPreview.ts";

type Snapshot = ReturnType<typeof captureRecording>;
type Entry = {
  id: string;
  width: number;
  height: number;
  ready(surface: RecordingSurface): void;
  fail(reason: unknown): void;
};
let entries: readonly Entry[] = [];
const listeners = new Set<() => void>();
const pendingUnmountTimers = new Map<string, ReturnType<typeof setTimeout>>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const getSnapshot = () => entries;
/** Publishes one recording host entry to the mounted host list. */
function publish(next: readonly Entry[]) {
  entries = next;
  listeners.forEach((listener) => listener());
}
/** True when `reason` represents an explicit user or signal cancellation. */
function isAbortError(reason: unknown): boolean {
  return (
    (reason instanceof DOMException || reason instanceof Error) && reason.name === "AbortError"
  );
}
/** Wait for an offscreen host surface while remaining cancellable by `signal`. */
function awaitSurface(
  surface: Promise<RecordingSurface>,
  signal: AbortSignal,
): Promise<RecordingSurface> {
  if (signal.aborted) {
    return Promise.reject(new DOMException("Cancelled", "AbortError"));
  }
  return new Promise<RecordingSurface>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException("Cancelled", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    surface.then(
      (host) => {
        signal.removeEventListener("abort", onAbort);
        resolve(host);
      },
      (reason) => {
        signal.removeEventListener("abort", onAbort);
        reject(reason);
      },
    );
  });
}
const stages: Record<RecordingStage, string> = {
  preparing: "editor.recording.preparing",
  audio: "editor.recording.audio",
  frames: "editor.recording.frames",
  encoding: "editor.recording.encoding",
};

const RECORDING_MIME: Record<RecordingFormat, string> = {
  mp4: "video/mp4",
  mkv: "video/x-matroska",
  mov: "video/quicktime",
  webm: "video/webm",
  gif: "image/gif",
  apng: "image/apng",
  webp: "image/webp",
  mp3: "audio/mpeg",
  flac: "audio/flac",
  wav: "audio/wav",
  ogg: "audio/ogg",
};

/** Queue a prepared immutable snapshot and retain its host through cleanup. */
export function startRecordingTask(
  snapshot: Snapshot,
  options: RecordingJobOptions,
  onSettled?: (error: unknown | null) => void,
  externalSignal?: AbortSignal,
): void {
  void snapshot.pending.catch(() => {});
  void snapshot.chart.catch(() => {});
  const id = crypto.randomUUID();
  let settled = false;
  const settle = (error: unknown | null) => {
    if (settled) {
      return;
    }
    settled = true;
    onSettled?.(error);
  };
  let surfaceSettled = false;
  let resolveSurface!: (surface: RecordingSurface) => void;
  let rejectSurface!: (reason: unknown) => void;
  const surface = new Promise<RecordingSurface>((resolve, reject) => {
    resolveSurface = resolve;
    rejectSurface = reject;
  });
  void surface.catch(() => {});
  const ready = (host: RecordingSurface) => {
    if (surfaceSettled) {
      return;
    }
    surfaceSettled = true;
    resolveSurface(host);
  };
  const fail = (reason: unknown) => {
    if (surfaceSettled) {
      return;
    }
    surfaceSettled = true;
    rejectSurface(reason);
  };
  let cancel: (() => void) | null = null;
  const taskId = startLongTask({
    label: "editor.recording.title",
    detail: options.path,
    stage: stages.preparing,
    async run({ signal, report, setDetail }) {
      let handedToRunner = false;
      try {
        const host = await awaitSurface(surface, signal);
        handedToRunner = true;
        await runRecording(
          snapshot,
          host,
          options,
          signal,
          (stage, progress) => report(stages[stage], progress),
          (path) => setDetail(t("editor.recording.partialPath", { path })),
        );
        settle(null);
      } catch (reason) {
        if (isAbortError(reason)) {
          settle(reason);
          throw reason;
        }
        const error = new Error(recordingError(reason), { cause: reason });
        settle(error);
        throw error;
      } finally {
        if (externalSignal && cancel) {
          externalSignal.removeEventListener("abort", cancel);
        }
        const timer = pendingUnmountTimers.get(id);
        if (timer !== undefined) {
          globalThis.clearTimeout(timer);
          pendingUnmountTimers.delete(id);
        }
        if (!handedToRunner) {
          void snapshot.pending.then(
            (captured) => captured[0]?.dispose(),
            () => {},
          );
          snapshot.skin.dispose();
        }
        setDetail(options.path);
        publish(entries.filter((entry) => entry.id !== id));
      }
    },
  });
  cancel = () => cancelLongTask(taskId);
  if (externalSignal) {
    if (externalSignal.aborted) {
      cancel();
      return;
    }
    externalSignal.addEventListener("abort", cancel, { once: true });
  }
  publish([...entries, { id, width: options.width, height: options.height, ready, fail }]);
}

/** Offscreen canvas stack for one recording; resolves the host when mounted. */
function Host({ entry }: { entry: Entry }) {
  const primary = useRef<HTMLCanvasElement>(null);
  const notes = useRef<HTMLCanvasElement>(null);
  const shader = useRef<HTMLCanvasElement>(null);
  const mask = useRef<HTMLCanvasElement>(null);
  const noteFieldMask = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const output = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const pendingTimer = pendingUnmountTimers.get(entry.id);
    if (pendingTimer !== undefined) {
      globalThis.clearTimeout(pendingTimer);
      pendingUnmountTimers.delete(entry.id);
    }
    if (
      primary.current &&
      notes.current &&
      shader.current &&
      mask.current &&
      noteFieldMask.current &&
      overlay.current &&
      output.current
    ) {
      entry.ready({
        primary: primary.current,
        notes: notes.current,
        shader: shader.current,
        mask: mask.current,
        noteFieldMask: noteFieldMask.current,
        overlay: overlay.current,
        output: output.current,
      });
    } else {
      entry.fail(new Error("recording_unavailable"));
    }
    return () => {
      // Defer failure past the current turn so React StrictMode's synchronous
      // unmount/remount probe cancels the timer instead of aborting the task.
      const timer = globalThis.setTimeout(() => {
        pendingUnmountTimers.delete(entry.id);
        entry.fail(new Error("recording_unavailable"));
      }, 0);
      pendingUnmountTimers.set(entry.id, timer);
    };
  }, [entry]);
  // Size the host in CSS pixels that the renderer's capped pixel ratio turns
  // back into exactly `entry.width × entry.height` backing pixels. The capped
  // ratio matters: dividing by the raw DPR made a 250–300% display render at
  // 2/DPR of the requested resolution and then upscale it.
  const ratio = canvasPixelRatio();
  const host: CSSProperties = {
    position: "fixed",
    left: "-100000px",
    top: 0,
    width: entry.width / ratio,
    height: entry.height / ratio,
    opacity: 0,
    pointerEvents: "none",
  };
  const canvas: CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%" };
  return (
    <div style={host} aria-hidden="true">
      <canvas style={canvas} ref={primary} aria-hidden="true" />
      <canvas style={canvas} ref={notes} aria-hidden="true" />
      <canvas style={canvas} ref={shader} aria-hidden="true" />
      <canvas style={canvas} ref={mask} aria-hidden="true" />
      <canvas style={canvas} ref={noteFieldMask} aria-hidden="true" />
      <canvas style={canvas} ref={overlay} aria-hidden="true" />
      <canvas style={canvas} ref={output} aria-hidden="true" />
    </div>
  );
}

/** Hosts are mounted once at the application frame, outside mode-specific workspaces. */
export function RecordingHosts() {
  const active = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const runtime = useEditorRuntime();
  useEffect(() => {
    if (!runtime || !isDesktop()) {
      return;
    }
    return connectMediaRecordingHost({
      async record(request: MediaRecordingRequest, signal: AbortSignal) {
        const format = request.format ?? "mp4";
        if (!RECORDING_FORMATS.some((entry) => entry.id === format)) {
          throw new Error("recording_invalid_options");
        }
        const spec = recordingFormatSpec(format);
        const width = request.width ?? DEFAULT_MEDIA_RECORDING.width;
        const height = request.height ?? DEFAULT_MEDIA_RECORDING.height;
        const fps = request.fps ?? DEFAULT_MEDIA_RECORDING.fps;
        const speed = request.speed ?? DEFAULT_MEDIA_RECORDING.speed;
        const videoBitrate = request.videoBitrate ?? DEFAULT_MEDIA_RECORDING.videoBitrate;
        const videoRateControl =
          request.videoRateControl ?? DEFAULT_MEDIA_RECORDING.videoRateControl;
        const musicVolume = request.musicVolume ?? DEFAULT_MEDIA_RECORDING.musicVolume;
        const effectsVolume = request.effectsVolume ?? DEFAULT_MEDIA_RECORDING.effectsVolume;
        const options = {
          format,
          width,
          height,
          fps,
          speed,
          videoBitrate,
          videoRateControl,
          musicVolume,
          effectsVolume,
          start: request.start,
          end: request.end,
        };
        const snapshot = captureRecording(runtime, options, signal);
        // Attach rejection handlers while preparing the temp destination so a
        // snapshot failure cannot become an unhandled rejection before handoff.
        void snapshot.pending.catch(() => {});
        void snapshot.chart.catch(() => {});
        const releaseSnapshot = async () => {
          const captured = await snapshot.pending.catch(() => null);
          captured?.[0]?.dispose();
          snapshot.skin.dispose();
        };
        let path: string;
        try {
          path = await join(
            await tempDir(),
            `redux-media-${crypto.randomUUID()}.${spec.extension}`,
          );
        } catch {
          await releaseSnapshot();
          throw new Error("recording_unavailable");
        }
        if (signal.aborted) {
          await releaseSnapshot();
          throw new DOMException("Cancelled", "AbortError");
        }
        let handedOff = false;
        try {
          await new Promise<void>((resolve, reject) => {
            startRecordingTask(
              snapshot,
              { ...options, path },
              (error) => {
                if (error) {
                  reject(error);
                } else {
                  resolve();
                }
              },
              signal,
            );
            handedOff = true;
          });
        } catch (error) {
          if (!handedOff) {
            await releaseSnapshot();
          }
          throw error;
        }
        return {
          filePath: path,
          mimeType: RECORDING_MIME[format],
          metadata: {
            format,
            start: request.start,
            end: request.end,
            width,
            height,
            fps,
            speed,
          },
        };
      },
    });
  }, [runtime]);
  if (!isDesktop()) {
    return null;
  }
  return (
    <>
      {active.map((entry) => (
        <Host key={entry.id} entry={entry} />
      ))}
    </>
  );
}
