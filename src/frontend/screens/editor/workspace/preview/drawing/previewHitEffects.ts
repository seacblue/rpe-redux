/**
 * Draws the skin's hit animation and Phira's four-square burst at recent hits.
 * Hit timing and particle state come from the sibling `hitEffects` and
 * `hitParticles` readers; this module owns only the canvas pass.
 */
import { HIT_FX_DURATION_DEFAULT, HIT_FRAME_COUNT, hitFrame } from "../../../canvas/hitFrame.ts";
import { isPlayableNoteRange } from "../../../../../../core/global/chart/chart.ts";
import { noteIsAbove } from "../../../../../../core/global/chart/noteDirection.ts";
import { isNoiseLine } from "../../../../../../core/global/chart/noise/noiseLineSettings.ts";
import { noteIsFake } from "../../../../../../core/global/chart/optionalFeatures.ts";
import { PHIRA_HIT_FX_WIDTH_RATIO, previewNoteWidth } from "../scene/constants.ts";
import type { PreviewFrame, PreviewSkin } from "../scene/previewTypes.ts";
import type {
  LineRuntime,
  NoteEntry,
  SampledLineState,
} from "../../../../../../core/global/chart/runtime/scene.ts";
import { recentHitsInto, type Hit } from "./hitEffects.ts";
import { hitParticleAlpha, hitParticlesInto, type HitParticle } from "./hitParticles.ts";

type SampleAt = (index: number) => SampledLineState;

/** One resolved hit colour: its CSS form and its channels. */
interface ResolvedHitColor {
  readonly source: readonly number[];
  readonly css: string;
  readonly alpha: number;
}

/** Phira's untinted hit-effect colour. */
const UNTINTED_HIT_COLOR = [255, 255, 255] as const;

/** Resolve a hit colour array to CSS and channels once per distinct array. */
function resolveHitColor(
  color: readonly number[],
  cache: WeakMap<object, ResolvedHitColor>,
): ResolvedHitColor {
  const cached = cache.get(color);
  if (cached) {
    return cached;
  }
  const red = Math.min(255, Math.max(0, Math.round(color[0] ?? 0)));
  const green = Math.min(255, Math.max(0, Math.round(color[1] ?? 0)));
  const blue = Math.min(255, Math.max(0, Math.round(color[2] ?? 0)));
  const resolved: ResolvedHitColor = {
    source: color,
    css: `rgb(${red},${green},${blue})`,
    alpha: Math.max(0, Math.min(1, color[3] ?? 1)),
  };
  cache.set(color, resolved);
  return resolved;
}

/** Cached hit colours; skin tints reuse the same arrays frame after frame. */
const hitColorCache = new WeakMap<object, ResolvedHitColor>();

/** Skin and timing state required by hit effects. */
export interface PreviewHitEffectSurface {
  skin?: PreviewSkin | null;
  noteSize: number;
  hitEffectScale: number;
  effectsSince: number;
  /** Whether the programmatic square burst is enabled by the editor setting. */
  showHitParticles?: boolean;
  /** True when the authoring timeline shares the stage with the preview. */
  authoringRegionVisible?: boolean;
  defaultParticleColor: readonly number[];
  hitStateCache?: Map<number, SampleAt>;
  /** Increments for a real seek; active effects survive an epoch change. */
  hitEffectEpoch?: number;
  /** Increments when the preview document is replaced. */
  hitEffectReset?: number;
}

interface ActiveHit {
  lineIndex: number;
  hit: Hit;
}

interface HitEffectScratch {
  hits: Hit[];
  particles: HitParticle[];
  hitStates: Map<number, SampleAt>;
  hitStartedAt: Map<string, number>;
  activeHits: Map<string, ActiveHit>;
  completedHits: Set<string>;
  resetToken: number;
}

const hitEffectScratch = new WeakMap<object, HitEffectScratch>();

/** Return the per-surface buffers reused by the hit-effect pass. */
function scratchFor(surface: object): HitEffectScratch {
  const cached = hitEffectScratch.get(surface);
  if (cached) {
    return cached;
  }
  const scratch: HitEffectScratch = {
    hits: [],
    particles: [],
    hitStates: new Map(),
    hitStartedAt: new Map(),
    activeHits: new Map(),
    completedHits: new Set(),
    resetToken: Number.NaN,
  };
  hitEffectScratch.set(surface, scratch);
  return scratch;
}

/** Phira's hit-effect colour: an explicit note tint wins over the skin policy. */
function hitEffectColor(
  tint: unknown,
  defaultParticleColor: readonly number[],
  tinted: boolean,
): readonly number[] {
  if (Array.isArray(tint)) {
    return tint;
  }
  return tinted ? defaultParticleColor : UNTINTED_HIT_COLOR;
}

/** True when a hit entry has invalid timing or authored range fields. */
function hasInvalidHitEntry(entry: NoteEntry): boolean {
  if (!entry || !entry.note || typeof entry.note !== "object" || !Number.isFinite(entry.start)) {
    return true;
  }
  const isHold = Number(entry.note.type) === 2;
  const hasAuthoredRange = isHold
    ? entry.note.startTime !== undefined || entry.note.endTime !== undefined
    : entry.note.startTime !== undefined;
  if (hasAuthoredRange && !isPlayableNoteRange(entry.note)) {
    return true;
  }
  return isHold && (!Number.isFinite(entry.end) || entry.end <= entry.start);
}

/** True when two hit entries refer to the same chart note by id or object identity. */
function matchesActiveNote(existing: NoteEntry, incoming: NoteEntry): boolean {
  const existingId = existing.note.id;
  const incomingId = incoming.note.id;
  if (
    existingId !== undefined &&
    existingId !== null &&
    incomingId !== undefined &&
    incomingId !== null
  ) {
    return existingId === incomingId;
  }
  return existing.note === incoming.note;
}

/** Resolve the live, non-noise, playable note entry for an in-flight hit, or `null` to evict. */
function resolveActiveHitEntry(runtime: LineRuntime, entry: NoteEntry): NoteEntry | null {
  if (isNoiseLine(runtime.line) || noteIsFake(entry.note) || hasInvalidHitEntry(entry)) {
    return null;
  }
  const hasIndexLookup = Array.isArray(runtime.noteEntriesByIndex);
  const hasNotesList = Array.isArray(runtime.notes);
  if (!hasIndexLookup && !hasNotesList) {
    return entry;
  }
  const positional =
    hasIndexLookup &&
    entry.noteIndex !== undefined &&
    Number.isInteger(entry.noteIndex) &&
    entry.noteIndex >= 0 &&
    Object.hasOwn(runtime.noteEntriesByIndex, entry.noteIndex)
      ? runtime.noteEntriesByIndex[entry.noteIndex]
      : undefined;
  const noteId = entry.note.id;
  if (noteId !== undefined && noteId !== null) {
    if (positional?.note?.id === noteId) {
      return !noteIsFake(positional.note) && !hasInvalidHitEntry(positional) ? positional : null;
    }
    if (hasNotesList) {
      for (let index = 0; index < runtime.notes.length; index += 1) {
        if (!Object.hasOwn(runtime.notes, index)) {
          continue;
        }
        const candidate = runtime.notes[index];
        if (candidate?.note?.id === noteId) {
          return !noteIsFake(candidate.note) && !hasInvalidHitEntry(candidate) ? candidate : null;
        }
      }
    }
    return null;
  }
  if (positional?.note === entry.note) {
    return !noteIsFake(positional.note) && !hasInvalidHitEntry(positional) ? positional : null;
  }
  if (hasNotesList) {
    for (let index = 0; index < runtime.notes.length; index += 1) {
      if (!Object.hasOwn(runtime.notes, index)) {
        continue;
      }
      const candidate = runtime.notes[index];
      if (candidate?.note === entry.note) {
        return !noteIsFake(candidate.note) && !hasInvalidHitEntry(candidate) ? candidate : null;
      }
    }
  }
  if (
    positional &&
    (positional.note?.id === undefined || positional.note?.id === null) &&
    Number(positional.note?.type) === Number(entry.note.type) &&
    positional.start === entry.start
  ) {
    return !noteIsFake(positional.note) && !hasInvalidHitEntry(positional) ? positional : null;
  }
  return null;
}

/** Draws the skin-owned hit frame and the four-square burst at each recent note hit. */
export function drawHitEffects(surface: PreviewHitEffectSurface, frame: PreviewFrame): boolean {
  if (
    surface.authoringRegionVisible ||
    !Number.isFinite(surface.effectsSince) ||
    !Number.isFinite(frame.seconds)
  ) {
    return false;
  }
  const { context, order, seconds, width, height, centerX, centerY, scaleX, scaleY } = frame;
  const originX = centerX ?? width / 2;
  const originY = centerY ?? height / 2;
  const scratch = scratchFor(surface);
  const hitStates = surface.hitStateCache ?? scratch.hitStates;
  const resetToken = surface.hitEffectReset ?? 0;
  if (scratch.resetToken !== resetToken) {
    scratch.resetToken = resetToken;
    scratch.activeHits.clear();
    scratch.completedHits.clear();
    scratch.hitStartedAt.clear();
    hitStates.clear();
  }
  if (!surface.hitStateCache) {
    // Optional test/minimal surfaces do not promise sampler stability across frames.
    hitStates.clear();
  }
  const { hits, particles } = scratch;
  const effectTime = Number.isFinite(frame.effectTime)
    ? frame.effectTime
    : performance.now() / 1000;
  const frameCount = surface.skin?.particleFrameCount ?? HIT_FRAME_COUNT;
  const duration = Math.max(1e-6, surface.skin?.hitFxDuration ?? HIT_FX_DURATION_DEFAULT);
  const lifetime = Math.max(duration, 1e-6);
  const drawParticles = surface.showHitParticles !== false && surface.skin?.hideParticles !== true;
  const epoch = surface.hitEffectEpoch ?? 0;
  const lines = frame.scene?.lines;
  if (Array.isArray(order) && lines) {
    for (let orderIndex = 0; orderIndex < order.length; orderIndex += 1) {
      if (!Object.hasOwn(order, orderIndex)) {
        continue;
      }
      const index = order[orderIndex];
      if (
        typeof index !== "number" ||
        !Number.isInteger(index) ||
        index < 0 ||
        !Object.hasOwn(lines, index)
      ) {
        continue;
      }
      const runtime = lines[index];
      if (!runtime || isNoiseLine(runtime.line)) {
        continue;
      }
      const hitCount = recentHitsInto(runtime, seconds, surface.effectsSince, hits, lifetime);
      const epochPrefix = `${epoch}:`;
      for (let hitIndex = 0; hitIndex < hitCount; hitIndex += 1) {
        const hit = hits[hitIndex];
        const { entry, time } = hit;
        const hitKind = Number(entry.note.type) === 2 ? "h" : "n";
        const key = `${epoch}:${index}:${hitKind}:${hit.seed}:${time}`;
        if (scratch.completedHits.has(key)) {
          continue;
        }
        if (!scratch.activeHits.has(key)) {
          let migratedKey: string | undefined;
          for (const [existingKey, existing] of scratch.activeHits) {
            if (
              !existingKey.startsWith(epochPrefix) ||
              existing.lineIndex !== index ||
              existing.hit.time !== time
            ) {
              continue;
            }
            const existingKind = Number(existing.hit.entry.note.type) === 2 ? "h" : "n";
            if (existingKind !== hitKind || !matchesActiveNote(existing.hit.entry, entry)) {
              continue;
            }
            let oldKeyStillEmitted = false;
            for (let other = 0; other < hitCount; other += 1) {
              const candidate = hits[other];
              const candidateKind = Number(candidate.entry.note.type) === 2 ? "h" : "n";
              if (
                candidateKind === existingKind &&
                candidate.seed === existing.hit.seed &&
                candidate.time === existing.hit.time
              ) {
                oldKeyStillEmitted = true;
                break;
              }
            }
            if (!oldKeyStillEmitted) {
              migratedKey = existingKey;
              break;
            }
          }
          if (migratedKey !== undefined) {
            const existing = scratch.activeHits.get(migratedKey)!;
            const existingStartedAt = scratch.hitStartedAt.get(migratedKey);
            scratch.activeHits.delete(migratedKey);
            scratch.hitStartedAt.delete(migratedKey);
            existing.hit.entry = entry;
            existing.hit.seed = hit.seed;
            scratch.activeHits.set(key, existing);
            scratch.hitStartedAt.set(
              key,
              existingStartedAt ?? effectTime - Math.max(0, seconds - time),
            );
          } else {
            scratch.hitStartedAt.set(key, effectTime - Math.max(0, seconds - time));
            scratch.activeHits.set(key, {
              lineIndex: index,
              hit: { entry, time, seed: hit.seed },
            });
          }
        }
      }
    }
  }

  let active = false;
  for (const [key, activeHit] of scratch.activeHits) {
    const { lineIndex, hit } = activeHit;
    const runtime = lines && Object.hasOwn(lines, lineIndex) ? lines[lineIndex] : undefined;
    const startedAt = scratch.hitStartedAt.get(key);
    const liveEntry =
      runtime && startedAt !== undefined ? resolveActiveHitEntry(runtime, hit.entry) : null;
    if (!runtime || startedAt === undefined || !liveEntry) {
      scratch.activeHits.delete(key);
      scratch.hitStartedAt.delete(key);
      scratch.completedHits.add(key);
      continue;
    }
    hit.entry = liveEntry;
    const { entry, time } = hit;
    const age = Math.max(0, effectTime - startedAt);
    const effectFrame = hitFrame(age, frameCount, duration);
    if (effectFrame === null) {
      scratch.activeHits.delete(key);
      scratch.hitStartedAt.delete(key);
      scratch.completedHits.add(key);
      continue;
    }
    // An explicit chart tint wins; otherwise the skin policy decides between
    // the user's particle colour and Phira's untinted white.
    const hitColor = resolveHitColor(
      hitEffectColor(
        entry.note.tintHitEffects,
        surface.defaultParticleColor,
        surface.skin?.hitFxTinted !== false,
      ),
      hitColorCache,
    );
    const picture = surface.skin?.tinted(`img-${effectFrame}`, hitColor.source as number[]);
    let sampleAt = hitStates.get(time);
    if (!sampleAt) {
      // Event tracks retain the preceding event at the exact boundary. The
      // smallest practical forward step selects events starting at the hit without
      // advancing the note or visibly moving continuously animated lines.
      const afterHit = time + Math.max(Number.MIN_VALUE, Math.abs(time) * Number.EPSILON);
      sampleAt = frame.scene.sampler(afterHit);
      hitStates.set(time, sampleAt);
    }
    const state = sampleAt(lineIndex);
    const position = runtime.noteState(entry, state, time);
    const angle = (state.rotation * Math.PI) / 180;
    const horizontal =
      originX + (state.x + position.x * Math.cos(angle) + position.y * Math.sin(angle)) * scaleX;
    const vertical =
      originY + (-state.y + position.x * Math.sin(angle) - position.y * Math.cos(angle)) * scaleY;
    const noteWidth = previewNoteWidth(surface.noteSize) * scaleX;
    const sizeScale = (surface.skin?.hitFxScale ?? 1) * surface.hitEffectScale;
    const fade = hitParticleAlpha(age / duration);
    // The skin supplies its own animation; the burst stays correct without one.
    if (picture) {
      const size = noteWidth * PHIRA_HIT_FX_WIDTH_RATIO * sizeScale;
      context.globalAlpha = hitColor.alpha * fade;
      if (surface.skin?.hitFxRotate) {
        context.save();
        context.translate(horizontal, vertical);
        context.rotate(angle + (noteIsAbove(entry.note) ? 0 : Math.PI));
        context.drawImage(picture, -size / 2, -size / 2, size, size);
        context.restore();
      } else {
        // Without the skin switch, the hit effect remains an unrotated
        // screen-space sprite while its centre follows the note.
        context.drawImage(picture, horizontal - size / 2, vertical - size / 2, size, size);
      }
      active = true;
    }
    if (drawParticles) {
      context.fillStyle = hitColor.css;
      const particleCount = hitParticlesInto(
        age,
        duration,
        lineIndex * 65537 + hit.seed,
        noteWidth,
        sizeScale,
        surface.hitEffectScale,
        particles,
      );
      for (let particleIndex = 0; particleIndex < particleCount; particleIndex += 1) {
        const particle = particles[particleIndex];
        context.globalAlpha = particle.alpha * hitColor.alpha;
        context.fillRect(
          horizontal + particle.x - particle.radius,
          vertical + particle.y - particle.radius,
          particle.radius * 2,
          particle.radius * 2,
        );
      }
      active ||= particleCount > 0;
    }
  }
  // Do not leak burst transparency into later draw passes.
  context.globalAlpha = 1;
  const oldestChartHit = seconds - lifetime;
  for (const time of hitStates.keys()) {
    if (time < oldestChartHit) {
      hitStates.delete(time);
    }
  }
  return active;
}
