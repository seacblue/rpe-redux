/** Web Audio implementation for the named, capability-gated Extension cues. */

import { audioMixer } from "../../core/media/audioMixer.ts";
import type {
  ExtensionAudioHost,
  ExtensionSoundRequest,
} from "../../core/extensions/extensionAudio.ts";

let sharedContext: AudioContext | null = null;

/** Return the shared Web Audio context, or null when the browser cannot create one. */
function getContext(): AudioContext | null {
  if (typeof AudioContext === "undefined") {
    return null;
  }
  try {
    sharedContext ??= new AudioContext();
    return sharedContext;
  } catch {
    return null;
  }
}

/** Schedule one short envelope-shaped oscillator tone. */
function scheduleTone(
  context: AudioContext,
  frequency: number,
  start: number,
  duration: number,
  gainAmount: number,
  type: OscillatorType,
  endFrequency?: number,
): void {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  if (endFrequency !== undefined) {
    oscillator.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
  }
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(gainAmount, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}

/** Schedule one named cue using a deliberately small host-owned sound palette. */
function scheduleCue(context: AudioContext, request: ExtensionSoundRequest): void {
  const start = context.currentTime + 0.01;
  const volume = (request.volume ?? 1) * audioMixer.snapshot().values.external * 0.14;
  if (volume <= 0) {
    return;
  }
  switch (request.cue) {
    case "boop":
      scheduleTone(context, 520, start, 0.14, volume, "triangle", 380);
      return;
    case "sparkle":
      scheduleTone(context, 880, start, 0.16, volume * 0.75, "sine");
      scheduleTone(context, 1320, start + 0.08, 0.22, volume * 0.65, "sine");
      return;
    case "pop":
      scheduleTone(context, 360, start, 0.09, volume, "square", 180);
      return;
    case "whoosh":
      scheduleTone(context, 220, start, 0.24, volume * 0.55, "sine", 640);
      return;
  }
}

/** Create the frontend adapter used by the core Extension capability seam. */
export function createExtensionAudioHost(): ExtensionAudioHost {
  return {
    playSound(request) {
      const context = getContext();
      if (!context || context.state === "closed") {
        return;
      }
      const play = () => {
        try {
          scheduleCue(context, request);
        } catch {
          // Audio is optional feedback; an unavailable output must not fail an Extension.
        }
      };
      if (context.state === "suspended") {
        void context
          .resume()
          .then(play)
          .catch(() => undefined);
        return;
      }
      play();
    },
  };
}
