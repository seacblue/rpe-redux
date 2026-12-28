/** Public, capability-gated audio cues requested by sandboxed Extensions. */

import { ApiProtocolError } from "../contracts/result.ts";
import { createLateBound } from "../utils/lateBound.ts";

/** Short sound cues synthesized by the host; packages cannot provide arbitrary audio. */
export const EXTENSION_SOUND_CUES = ["boop", "sparkle", "pop", "whoosh"] as const;

/** A sound cue an Extension may request from the host. */
export type ExtensionSoundCue = (typeof EXTENSION_SOUND_CUES)[number];

/** Bounded input for one Extension sound request. */
export interface ExtensionSoundRequest {
  readonly cue: ExtensionSoundCue;
  readonly volume?: number;
}

/** Frontend-owned adapter for playing one short Extension sound cue. */
export interface ExtensionAudioHost {
  playSound(request: ExtensionSoundRequest): void;
}

const audioHostBinding = createLateBound<ExtensionAudioHost>();
const cueSet: ReadonlySet<string> = new Set(EXTENSION_SOUND_CUES);

/** Return whether an unknown value is one of the named host-owned cues. */
export function isExtensionSoundCue(value: unknown): value is ExtensionSoundCue {
  return typeof value === "string" && cueSet.has(value);
}

/** Validate and normalize an untrusted sound request crossing the sandbox bridge. */
export function normalizeExtensionSoundRequest(value: unknown): ExtensionSoundRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiProtocolError("invalid_request", "Extension sound request must be an object");
  }
  const record = value as Record<string, unknown>;
  if (!isExtensionSoundCue(record.cue)) {
    throw new ApiProtocolError("invalid_request", "Extension sound cue is not supported");
  }
  const rawVolume = record.volume;
  if (rawVolume === undefined) {
    return { cue: record.cue };
  }
  if (typeof rawVolume !== "number" || !Number.isFinite(rawVolume)) {
    throw new ApiProtocolError("invalid_request", "Extension sound volume must be finite");
  }
  return { cue: record.cue, volume: Math.min(1, Math.max(0, rawVolume)) };
}

/** Attach the frontend audio adapter without making core depend on Web Audio. */
export function connectExtensionAudioHost(host: ExtensionAudioHost): () => void {
  return audioHostBinding.bind(host);
}

/** Return the connected audio adapter or fail before a host can be reached. */
export function requireExtensionAudioHost(): ExtensionAudioHost {
  const host = audioHostBinding.value();
  if (!host) {
    throw new ApiProtocolError("unavailable", "Extension audio host is unavailable");
  }
  return host;
}
