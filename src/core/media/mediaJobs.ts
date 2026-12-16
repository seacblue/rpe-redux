/**
 * In-memory render jobs and artifacts shared by the MCP facade, the
 * editor bridge, and MCP.
 *
 * A render call returns a job immediately. The job runner owns the expensive
 * work and publishes a bounded artifact; callers poll the job and then read the
 * artifact by id. Video and other long renders can therefore outlive one cell
 * without keeping a worker or an HTTP request open.
 */
import { errorMessage } from "../utils/errors.ts";
import { utf8ByteLength } from "../utils/text.ts";

/** Render work currently supported by the shared job manager. */
export type MediaJobKind = "frame" | "data" | "clip" | "audio";

/** Lifecycle of one render job. */
export type MediaJobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

/** One encoded render result held in memory. */
export interface MediaArtifact {
  readonly id: string;
  readonly kind: MediaJobKind;
  readonly mimeType: string;
  readonly byteLength: number;
  /** `data:<mime>;base64,...`; omitted for file-backed media artifacts. */
  readonly dataUrl?: string;
  /** Desktop file path for a clip or audio artifact. */
  readonly filePath?: string;
  readonly createdAt: number;
  /** Render-specific facts such as beat, seconds, or frame dimensions. */
  readonly metadata: Readonly<Record<string, unknown>>;
}

/** Stable failure carried by a failed job. */
export interface MediaJobError {
  readonly code: string;
  readonly message: string;
}

/** Public snapshot of one render job. */
export interface MediaJob {
  readonly id: string;
  readonly kind: MediaJobKind;
  readonly status: MediaJobStatus;
  /** Completion fraction from 0 to 1; `0` while queued. */
  readonly progress: number;
  readonly artifactId?: string;
  readonly error?: MediaJobError;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** Data needed to publish one completed artifact. */
export interface MediaArtifactInput {
  readonly mimeType: string;
  readonly dataUrl?: string;
  readonly filePath?: string;
  readonly byteLength?: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** One runner's result; throw to fail the job. */
export type MediaJobRunner = (signal: AbortSignal) => Promise<MediaArtifactInput>;

const MAX_JOBS = 64;
const MAX_ARTIFACT_BYTES = 16 * 1024 * 1024;
const JOB_TTL_MS = 15 * 60 * 1000;

interface JobRecord {
  readonly id: string;
  readonly kind: MediaJobKind;
  readonly createdAt: number;
  status: MediaJobStatus;
  progress: number;
  artifactId?: string;
  error?: MediaJobError;
  updatedAt: number;
  readonly controller: AbortController;
}

let sequence = 0;

/** Generate a process-local, collision-resistant job or artifact id. */
function nextId(prefix: string): string {
  sequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${sequence.toString(36)}`;
}

/** UTF-8 byte length for one data URL payload. */
function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  if (comma < 0 || !dataUrl.slice(0, comma).includes("base64")) {
    return utf8ByteLength(dataUrl);
  }
  const payload = dataUrl.slice(comma + 1).replace(/\s+/gu, "");
  return Math.max(0, Math.floor((payload.length * 3) / 4));
}

/** Freeze one job for callers and for the bridge's structured clone. */
function snapshot(record: JobRecord): MediaJob {
  return Object.freeze({
    id: record.id,
    kind: record.kind,
    status: record.status,
    progress: record.progress,
    ...(record.artifactId === undefined ? {} : { artifactId: record.artifactId }),
    ...(record.error === undefined ? {} : { error: Object.freeze({ ...record.error }) }),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });
}

/** One bounded, process-local render queue. */
class MediaJobStore {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly artifacts = new Map<string, MediaArtifact>();

  /** Drop expired jobs and artifacts before every public read or write. */
  private sweep(now: number): void {
    for (const [id, record] of this.jobs) {
      if (now - record.updatedAt < JOB_TTL_MS) {
        continue;
      }
      record.controller.abort();
      this.jobs.delete(id);
      if (record.artifactId) {
        this.artifacts.delete(record.artifactId);
      }
    }
    while (this.jobs.size > MAX_JOBS) {
      const oldest = [...this.jobs.values()].sort(
        (left, right) => left.createdAt - right.createdAt,
      )[0];
      if (!oldest) {
        break;
      }
      oldest.controller.abort();
      this.jobs.delete(oldest.id);
      if (oldest.artifactId) {
        this.artifacts.delete(oldest.artifactId);
      }
    }
  }

  /** Queue one runner and return its initial snapshot. */
  submit(kind: MediaJobKind, runner: MediaJobRunner): MediaJob {
    const now = Date.now();
    this.sweep(now);
    const record: JobRecord = {
      id: nextId("media"),
      kind,
      createdAt: now,
      status: "queued",
      progress: 0,
      updatedAt: now,
      controller: new AbortController(),
    };
    this.jobs.set(record.id, record);
    queueMicrotask(() => {
      void this.execute(record, runner);
    });
    return snapshot(record);
  }

  /** Run one job, publishing its artifact only while it is still current. */
  private async execute(record: JobRecord, runner: MediaJobRunner): Promise<void> {
    if (record.status !== "queued") {
      return;
    }
    record.status = "running";
    record.progress = 0.05;
    record.updatedAt = Date.now();
    try {
      const result = await runner(record.controller.signal);
      if (record.controller.signal.aborted) {
        return;
      }
      const byteLength = result.dataUrl
        ? dataUrlBytes(result.dataUrl)
        : Math.max(0, result.byteLength ?? 0);
      if (result.dataUrl && byteLength > MAX_ARTIFACT_BYTES) {
        throw new Error(`Render artifact exceeds ${MAX_ARTIFACT_BYTES} bytes`);
      }
      if (!result.dataUrl && !result.filePath) {
        throw new Error("Render artifact has no data or file");
      }
      const artifact: MediaArtifact = Object.freeze({
        id: nextId("artifact"),
        kind: record.kind,
        mimeType: result.mimeType,
        byteLength,
        ...(result.dataUrl ? { dataUrl: result.dataUrl } : {}),
        ...(result.filePath ? { filePath: result.filePath } : {}),
        createdAt: Date.now(),
        metadata: Object.freeze({ ...(result.metadata ?? {}) }),
      });
      this.artifacts.set(artifact.id, artifact);
      record.artifactId = artifact.id;
      record.status = "completed";
      record.progress = 1;
      record.updatedAt = Date.now();
    } catch (error) {
      if (record.controller.signal.aborted) {
        return;
      }
      record.status = "failed";
      record.progress = 1;
      record.error = Object.freeze({
        code:
          typeof (error as { code?: unknown } | null)?.code === "string"
            ? (error as { code: string }).code
            : "render_failed",
        message: errorMessage(error),
      });
      record.updatedAt = Date.now();
    }
  }

  /** Return one job snapshot, or null when it expired or never existed. */
  job(id: string): MediaJob | null {
    this.sweep(Date.now());
    const record = this.jobs.get(id);
    return record ? snapshot(record) : null;
  }

  /** Return one artifact, or null when it expired or never existed. */
  artifact(id: string): MediaArtifact | null {
    this.sweep(Date.now());
    return this.artifacts.get(id) ?? null;
  }

  /** Cancel a queued or running job; false once it has finished. */
  cancel(id: string): boolean {
    this.sweep(Date.now());
    const record = this.jobs.get(id);
    if (!record || record.status === "completed" || record.status === "failed") {
      return false;
    }
    record.controller.abort();
    if (record.status !== "cancelled") {
      record.status = "cancelled";
      record.updatedAt = Date.now();
    }
    return true;
  }
}

/** Process-wide job store; jobs are intentionally not persisted across restarts. */
export const mediaJobs = new MediaJobStore();
