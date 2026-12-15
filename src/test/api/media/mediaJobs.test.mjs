/** The shared media job pipeline: queue, poll, artifact, cancel. */
import assert from "node:assert/strict";
import test from "node:test";
import { createMediaHandle } from "../../../core/api/media.ts";
import { connectPreviewApi } from "../../../core/edit/preview/api.ts";
import { createCodeCellAdapter } from "../../../core/edit/codecell/adapter.ts";
import { connectMediaRecordingHost } from "../../../core/media/mediaRecording.ts";

const image = Object.freeze({
  seconds: 1,
  beat: [0, 1, 1],
  beatValue: 1,
  width: 320,
  height: 180,
  format: "png",
  mimeType: "image/png",
  quality: 0.92,
  dataUrl: "data:image/png;base64,AAAA",
  byteLength: 3,
  chartFingerprint: "chart-1",
});

function handle() {
  return createMediaHandle({
    frame: async () => ({ ok: true, value: image }),
    frameData: async () => ({
      ok: true,
      value: { chartFingerprint: "chart-1", frames: [], echoParams: {} },
    }),
  });
}

async function waitForJob(media, id) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const result = media.job(id);
    assert.equal(result.ok, true);
    if (result.value.status === "completed" || result.value.status === "failed") {
      return result.value;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("media job did not finish");
}

test("a frame render job owns its artifact", async () => {
  const media = handle();
  const rendered = media.render({ kind: "frame", request: { beat: [0, 1, 1] } });
  assert.equal(rendered.ok, true);
  assert.equal(rendered.value.kind, "frame");
  const job = await waitForJob(media, rendered.value.id);
  assert.equal(job.status, "completed");
  assert.ok(job.artifactId);
  const artifact = media.artifact(job.artifactId);
  assert.equal(artifact.ok, true);
  assert.equal(artifact.value.mimeType, "image/png");
  assert.equal(artifact.value.metadata.width, 320);
  assert.match(artifact.value.dataUrl, /^data:image\/png/u);
});

test("a data render job exposes a JSON data URL", async () => {
  const media = handle();
  const rendered = media.render({ kind: "data", request: { seconds: 1 } });
  const job = await waitForJob(media, rendered.value.id);
  assert.equal(job.status, "completed");
  const artifact = media.artifact(job.artifactId);
  assert.equal(artifact.ok, true);
  assert.equal(artifact.value.mimeType, "application/json");
  const text = Buffer.from(artifact.value.dataUrl.split(",")[1], "base64").toString("utf8");
  assert.equal(JSON.parse(text).chartFingerprint, "chart-1");
});

test("cancel and missing ids are explicit", async () => {
  const media = createMediaHandle({
    frame: () => new Promise(() => {}),
    frameData: async () => ({ ok: true, value: {} }),
  });
  const rendered = media.render({ kind: "frame", request: { seconds: 1 } });
  assert.equal(rendered.ok, true);
  assert.equal(media.cancel(rendered.value.id).value, true);
  const cancelled = media.job(rendered.value.id);
  assert.equal(cancelled.value.status, "cancelled");
  assert.equal(media.cancel("missing").value, false);
  assert.equal(media.artifact("missing").ok, false);
  assert.equal(media.job("missing").ok, false);
});

test("the editor bridge queues the same media job", async () => {
  const dispose = connectPreviewApi({
    snapshot: () => null,
    subscribe: () => () => {},
    frame: async () => image,
    frameData: async () => ({ chartFingerprint: "chart-1", frames: [] }),
  });
  const adapter = createCodeCellAdapter({
    state: () => ({
      revisions: { chartFingerprint: "chart-1", diskSnapshot: null, generation: 1 },
    }),
    enabled: () => true,
    hasDocument: () => true,
  });
  try {
    const rendered = await adapter.handle({
      method: "media.render",
      params: { kind: "frame", request: { seconds: 1 } },
    });
    assert.equal(rendered.ok, true);
    let job = rendered.value;
    for (let attempt = 0; attempt < 50 && job.status !== "completed"; attempt += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      const current = await adapter.handle({
        method: "media.job",
        params: { jobId: job.id },
      });
      assert.equal(current.ok, true);
      job = current.value;
    }
    assert.equal(job.status, "completed");
    const artifact = await adapter.handle({
      method: "media.artifact",
      params: { artifactId: job.artifactId },
    });
    assert.equal(artifact.ok, true);
    assert.equal(artifact.value.mimeType, "image/png");
  } finally {
    dispose();
  }
});

test("clip and audio jobs return file-backed artifacts", async () => {
  const dispose = connectMediaRecordingHost({
    record: async (request) => ({
      filePath: `/tmp/redux-media.${request.format ?? "mp4"}`,
      mimeType: request.format === "mp3" ? "audio/mpeg" : "video/mp4",
      byteLength: 1234,
    }),
  });
  const media = handle();
  try {
    for (const kind of ["clip", "audio"]) {
      const rendered = media.render({
        kind,
        request: { format: kind === "audio" ? "mp3" : "mp4", start: 0, end: 1 },
      });
      assert.equal(rendered.ok, true);
      const job = await waitForJob(media, rendered.value.id);
      assert.equal(job.status, "completed");
      const artifact = media.artifact(job.artifactId);
      assert.equal(artifact.ok, true);
      assert.equal(artifact.value.dataUrl, undefined);
      assert.match(artifact.value.filePath, /redux-media/u);
      assert.equal(artifact.value.byteLength, 1234);
    }
  } finally {
    dispose();
  }
});
