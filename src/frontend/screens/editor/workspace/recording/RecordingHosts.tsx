/** Application-owned offscreen hosts keep recordings alive across workspace changes. */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { t } from "../../../../../i18n/index.ts";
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
type Entry = { id: string; width: number; height: number; ready(surface: RecordingSurface): void };
let entries: readonly Entry[] = [];
const listeners = new Set<() => void>();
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
  const id = crypto.randomUUID();
  let settled = false;
  const settle = (error: unknown | null) => {
    if (settled) {
      return;
    }
    settled = true;
    onSettled?.(error);
  };
  let ready!: (surface: RecordingSurface) => void;
  const surface = new Promise<RecordingSurface>((resolve) => {
    ready = resolve;
  });
  const taskId = startLongTask({
    label: "editor.recording.title",
    detail: options.path,
    stage: stages.preparing,
    async run({ signal, report, setDetail }) {
      try {
        const host = await surface;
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
        const error = new Error(recordingError(reason), { cause: reason });
        settle(error);
        throw error;
      } finally {
        setDetail(options.path);
        publish(entries.filter((entry) => entry.id !== id));
      }
    },
  });
  const cancel = () => cancelLongTask(taskId);
  if (externalSignal) {
    if (externalSignal.aborted) {
      cancel();
    } else {
      externalSignal.addEventListener("abort", cancel, { once: true });
    }
  }
  publish([...entries, { id, width: options.width, height: options.height, ready }]);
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
    }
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
    if (!runtime) {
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
        let path: string;
        try {
          path = await join(
            await tempDir(),
            `redux-media-${crypto.randomUUID()}.${spec.extension}`,
          );
        } catch {
          throw new Error("recording_unavailable");
        }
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
        });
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
  return (
    <>
      {active.map((entry) => (
        <Host key={entry.id} entry={entry} />
      ))}
    </>
  );
}
