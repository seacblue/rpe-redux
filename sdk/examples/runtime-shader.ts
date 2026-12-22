/**
 * SDK example: compute the next playable note in package code, mark it with a
 * transient runtime note field, and tint that field through a layered shader.
 */
import type {
  ChartNoteReadRef,
  RuntimeShaderPassDefinition,
  TrustedExtensionApi,
  TrustedExtensionDefinition,
} from "@rpe-redux/extension-sdk";

const nextNoteTint: RuntimeShaderPassDefinition = {
  id: "next-note-tint",
  label: "Next note multiply tint",
  mask: { kind: "note-field", field: "next", value: true },
  source: `uniform sampler2D screenTexture;
uniform vec3 tintColor;
void main() {
  vec4 base = texture2D(screenTexture, uv);
  float mask = rpeNoteFieldMask(uv);
  gl_FragColor = vec4(mix(base.rgb, base.rgb * tintColor, mask), base.a);
}`,
  values: { tintColor: [1.0, 0.8, 0.4] },
  order: 10,
};

/** Compare one note head against a numeric chart beat. */
function startBeat(note: ChartNoteReadRef): number {
  const [whole, numerator, denominator] = note.note.startTime;
  return whole + numerator / denominator;
}

/**
 * Package-side next-note rule: the earliest non-fake note at or after `beat`,
 * breaking equal starts by line index and then note index.
 */
export function nextNoteId(notes: readonly ChartNoteReadRef[], beat: number): string | null {
  let best: ChartNoteReadRef | null = null;
  let bestStart = Number.POSITIVE_INFINITY;
  for (const note of notes) {
    if (Number(note.note.isFake) === 1) {
      continue;
    }
    const start = startBeat(note);
    if (start < beat - 1e-9) {
      continue;
    }
    if (
      start < bestStart - 1e-9 ||
      (Math.abs(start - bestStart) <= 1e-9 &&
        best !== null &&
        (note.lineIndex < best.lineIndex ||
          (note.lineIndex === best.lineIndex && note.index < best.index)))
    ) {
      best = note;
      bestStart = start;
    }
  }
  return best?.id ?? null;
}

/** A package that computes the next note itself and tints it via a runtime field. */
const definition: TrustedExtensionDefinition = {
  manifest: {
    id: "example.next-note",
    name: "Next note tint",
    version: "1.0.0",
    engines: { "rpe-redux": 1 },
    entry: "index.js",
    capabilities: ["preview.shader", "chart.read", "playback.read", "events"],
  },
  async activate(redux: TrustedExtensionApi) {
    await redux.shader.register(nextNoteTint);
    let notes: readonly ChartNoteReadRef[] = [];
    const loadNotes = async () => {
      const result = await redux.chart.read("notes");
      if (result.ok) {
        notes = result.value;
      }
    };
    await loadNotes();
    let marked: string | null = null;
    let desired: string | null = null;
    let lastBeat = 0;
    let syncing = false;
    const syncMark = async () => {
      if (syncing) {
        return;
      }
      syncing = true;
      try {
        while (marked !== desired) {
          const target = desired;
          if (marked !== null) {
            await redux.shader.clearNoteField(marked, "next");
          }
          if (target !== null) {
            await redux.shader.setNoteField(target, "next", true);
          }
          marked = target;
        }
      } finally {
        syncing = false;
      }
    };
    const stopPlayback = await redux.playback.subscribe(
      (tick) => {
        lastBeat = tick.beat;
        const next = nextNoteId(notes, tick.beat);
        if (next !== desired) {
          desired = next;
          void syncMark();
        }
      },
      { maxHz: 60 },
    );
    const stopEvents = redux.events.on("chart:changed", () => {
      void loadNotes().then(() => {
        desired = nextNoteId(notes, lastBeat);
        void syncMark();
      });
    });
    redux.addCleanup(stopPlayback);
    redux.addCleanup(stopEvents);
  },
};

export default definition;
