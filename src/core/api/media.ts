/**
 * Public media facade: one render pipeline for MCPs and MCP.
 *
 * `render` queues a frame or frame-data render and returns a job immediately;
 * `job`, `cancel`, and `artifact` address that job by id. The actual rendering
 * stays behind the preview facade, so a cell and the editor bridge share the
 * same validation, capability checks, and presence recording.
 */
import type { ApiResult } from "./contract.ts";
import type { PreviewFrameDataRequest, PreviewFrameDataResult } from "../edit/preview/frameData.ts";
import type { PreviewFrameImage, PreviewFrameRequest } from "../edit/preview/frame.ts";
import { mediaJobs, type MediaArtifact, type MediaJob } from "../media/mediaJobs.ts";
import { getMediaRecordingHost, type MediaRecordingRequest } from "../media/mediaRecording.ts";
import { bytesToBase64 } from "../utils/base64.ts";
import { preview } from "./preview.ts";

/** The render operations one media handle needs from a preview facade. */
export interface MediaPreviewSource {
  frame(request: PreviewFrameRequest): Promise<ApiResult<PreviewFrameImage>>;
  frameData(request: PreviewFrameDataRequest): Promise<ApiResult<PreviewFrameDataResult>>;
}

/** One render request; the kind selects the preview operation. */
export type MediaRenderRequest =
  | { readonly kind: "frame"; readonly request: PreviewFrameRequest }
  | { readonly kind: "data"; readonly request: PreviewFrameDataRequest }
  | { readonly kind: "clip"; readonly request: MediaRecordingRequest }
  | { readonly kind: "audio"; readonly request: MediaRecordingRequest };

/** Public contract of `redux.media`. */
export interface MediaHandle {
  /** Queue one render and return its initial job snapshot. */
  render(request: MediaRenderRequest): ApiResult<MediaJob>;
  /** Read the current job state. */
  job(id: string): ApiResult<MediaJob>;
  /** Cancel a queued or running job. */
  cancel(id: string): ApiResult<boolean>;
  /** Read a completed artifact by id. */
  artifact(id: string): ApiResult<MediaArtifact>;
}

/** One controlled failure raised while rendering; the manager preserves its code. */
class MediaRenderFailure extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "MediaRenderFailure";
    this.code = code;
  }
}

/** Encode a UTF-8 JSON payload as a data URL without a DOM Buffer dependency. */
function jsonDataUrl(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return `data:application/json;base64,${bytesToBase64(bytes)}`;
}

/** Build a media handle around one preview source. */
export function createMediaHandle(source: MediaPreviewSource): MediaHandle {
  return Object.freeze({
    render(request: MediaRenderRequest): ApiResult<MediaJob> {
      if (
        !request ||
        (request.kind !== "frame" &&
          request.kind !== "data" &&
          request.kind !== "clip" &&
          request.kind !== "audio")
      ) {
        return {
          ok: false,
          error: {
            code: "invalid_request",
            message: "Media render kind must be frame, data, clip, or audio",
          },
        };
      }
      if (!request.request || typeof request.request !== "object") {
        return {
          ok: false,
          error: {
            code: "invalid_request",
            message: "Media render request must be an object",
          },
        };
      }
      const job = mediaJobs.submit(request.kind, async (signal) => {
        if (request.kind === "clip" || request.kind === "audio") {
          const host = getMediaRecordingHost();
          if (!host) {
            throw new MediaRenderFailure(
              "unavailable",
              "Clip and audio rendering is unavailable in this host",
            );
          }
          const recording = await host.record(request.request, signal);
          return {
            mimeType: recording.mimeType,
            filePath: recording.filePath,
            ...(recording.byteLength !== undefined ? { byteLength: recording.byteLength } : {}),
            metadata: {
              kind: request.kind,
              format: request.request.format ?? "mp4",
              start: request.request.start,
              end: request.request.end,
              ...(recording.metadata ?? {}),
            },
          };
        }
        if (request.kind === "frame") {
          const result = await source.frame(request.request);
          if (!result.ok) {
            throw new MediaRenderFailure(
              result.error.code ?? "runtime",
              result.error.message ?? "Media frame render failed",
            );
          }
          const image = result.value;
          return {
            mimeType: image.mimeType,
            dataUrl: image.dataUrl,
            metadata: {
              seconds: image.seconds,
              beat: image.beat,
              beatValue: image.beatValue,
              width: image.width,
              height: image.height,
              format: image.format,
              ...(image.chartFingerprint ? { chartFingerprint: image.chartFingerprint } : {}),
            },
          };
        }
        const result = await source.frameData(request.request);
        if (!result.ok) {
          throw new MediaRenderFailure(
            result.error.code ?? "runtime",
            result.error.message ?? "Media frame-data render failed",
          );
        }
        return {
          mimeType: "application/json",
          dataUrl: jsonDataUrl(result.value),
          metadata: { kind: "frameData" },
        };
      });
      return { ok: true, value: job };
    },
    job(id: string): ApiResult<MediaJob> {
      if (!id || typeof id !== "string") {
        return {
          ok: false,
          error: {
            code: "invalid_request",
            message: "A media job id is required",
          },
        };
      }
      const job = mediaJobs.job(id);
      return job
        ? { ok: true, value: job }
        : {
            ok: false,
            error: { code: "unavailable", message: "Media job was not found" },
          };
    },
    cancel(id: string): ApiResult<boolean> {
      if (!id || typeof id !== "string") {
        return {
          ok: false,
          error: {
            code: "invalid_request",
            message: "A media job id is required",
          },
        };
      }
      return { ok: true, value: mediaJobs.cancel(id) };
    },
    artifact(id: string): ApiResult<MediaArtifact> {
      if (!id || typeof id !== "string") {
        return {
          ok: false,
          error: {
            code: "invalid_request",
            message: "A media artifact id is required",
          },
        };
      }
      const artifact = mediaJobs.artifact(id);
      return artifact
        ? { ok: true, value: artifact }
        : {
            ok: false,
            error: {
              code: "unavailable",
              message: "Media artifact was not found",
            },
          };
    },
  });
}

/** Host handle used by the public API and the editor bridge. */
export const media: MediaHandle = createMediaHandle(preview);
