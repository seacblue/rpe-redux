/**
 * Host seam for clip and audio renders.
 *
 * The renderer and native encoder live in the editor host; this module only
 * carries the validated request and lets the shared media job manager await a
 * file-backed result.
 */

/** Output containers supported by the recording host. */
export type MediaRecordingFormat =
  "mp4" | "mkv" | "mov" | "webm" | "gif" | "apng" | "webp" | "mp3" | "flac" | "wav" | "ogg";

/** One clip or audio render request. Times are song seconds. */
export interface MediaRecordingRequest {
  readonly format?: MediaRecordingFormat;
  readonly start: number;
  readonly end: number;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly speed?: number;
  readonly videoBitrate?: number;
  readonly videoRateControl?: "standard" | "vbr2";
  readonly musicVolume?: number;
  readonly effectsVolume?: number;
}

/** File-backed result returned by the mounted recording host. */
export interface MediaRecordingResult {
  readonly filePath: string;
  readonly mimeType: string;
  readonly byteLength?: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Host that can encode one clip or audio request. */
export interface MediaRecordingHost {
  record(request: MediaRecordingRequest, signal: AbortSignal): Promise<MediaRecordingResult>;
}

let host: MediaRecordingHost | null = null;

/** Install the mounted editor recording host; returns a disposer. */
export function connectMediaRecordingHost(next: MediaRecordingHost | null): () => void {
  host = next;
  return () => {
    if (host === next) {
      host = null;
    }
  };
}

/** The current recording host, or null outside a desktop editor window. */
export function getMediaRecordingHost(): MediaRecordingHost | null {
  return host;
}

/** Defaults shared with the recording panel. */
export const DEFAULT_MEDIA_RECORDING = Object.freeze({
  width: 960,
  height: 540,
  fps: 30,
  speed: 1,
  videoBitrate: 8,
  videoRateControl: "standard" as const,
  musicVolume: 1,
  effectsVolume: 1,
});
