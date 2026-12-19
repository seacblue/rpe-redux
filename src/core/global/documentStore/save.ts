/**
 * Persists a document into the SQLite documentStore.
 *
 * Assets are staged only when their bytes changed, then one commit replaces the
 * chart and the complete manifest. The documentStore is the source of truth; writing
 * a file is a separate, explicit export.
 */
import type { AssetMap } from "../document/types.ts";
import { assetNames, assetPath, snapshotAssets } from "../document/resources.ts";
import { captureDocumentAssets } from "./document.ts";
import {
  generateDocumentThumbnail,
  isDocumentImageAsset,
  DOCUMENT_THUMBNAIL_ASSET,
} from "../../media/thumbnail.ts";
import type { DocumentCommitResult, ProjectDocumentStore } from "./client.ts";
import type { DocumentViewState } from "./types.ts";
import { throwIfAborted } from "../../utils/abort.ts";

/** Advance progress as the streamed chart text is consumed by the documentStore. */
async function* trackChunkProgress(
  chunks: AsyncIterable<string>,
  totalBytes: number,
  report: (value: number) => void,
): AsyncIterable<string> {
  let sent = 0;
  for await (const chunk of chunks) {
    sent += chunk.length;
    const fraction = totalBytes > 0 ? Math.min(1, sent / totalBytes) : 0;
    report(0.7 + fraction * 0.28);
    yield chunk;
  }
}

/** Input for one documentStore save. */
export interface DocumentSaveInput {
  documentStore: ProjectDocumentStore;
  projectId?: string;
  baseRevision?: number;
  chart: unknown;
  chartJson: string;
  /** Chunked chart text; when present, the save uses the streamed commit. */
  chartChunks?: AsyncIterable<string>;
  /** Approximate chart size, used to report chunk-write progress. */
  chartBytes?: number;
  name: string;
  group?: string;
  assets: AssetMap;
  viewState?: DocumentViewState;
  assetFolders?: readonly string[];
  /** Active editing seconds represented by this commit; added to the project total. */
  editSeconds?: number;
  /** Create a new project for this save and leave the source project unchanged. */
  duplicate?: boolean;
  /** Project name for the copy; defaults to `name`. */
  duplicateName?: string;
  onProgress?: (value: number) => void;
  /** Cooperatively cancel between documentStore requests. */
  signal?: AbortSignal;
}

/** Outcome of a documentStore save, including the committed manifest. */
export interface DocumentSaveResult {
  projectId: string;
  revision: number;
  created: boolean;
  name: string;
  /** Hashes now attached to the project, so the caller can cache them. */
  manifest: readonly { name: string; hash: string }[];
  committed: DocumentCommitResult["document"];
}

/** Read the chart's declared cover without coupling this save boundary to a chart type. */
function chartBackground(chart: unknown): string {
  if (!chart || typeof chart !== "object") {
    return "";
  }
  const value = (chart as { META?: { background?: unknown } }).META?.background;
  return typeof value === "string" ? value.trim() : "";
}

/** Make a save snapshot whose lazy name set includes a generated thumbnail. */
function saveAssetSnapshot(assets: AssetMap): AssetMap {
  const snapshot = snapshotAssets(assets);
  const names = new Set(assetNames(assets));
  snapshot.names = () => names;
  return snapshot;
}

/** Generate or remove the bounded cover used by welcome-page previews. */
async function prepareDocumentAssets(input: DocumentSaveInput): Promise<AssetMap> {
  const assets = input.assets;
  const names = [...assetNames(assets)];
  const hasThumbnail = names.includes(DOCUMENT_THUMBNAIL_ASSET);
  const declared = chartBackground(input.chart);
  const background = declared
    ? assetPath(assets, declared, input.name)
    : (names.find((name) => name !== DOCUMENT_THUMBNAIL_ASSET && isDocumentImageAsset(name)) ??
      null);
  if (!background) {
    if (!hasThumbnail) {
      return assets;
    }
    const snapshot = saveAssetSnapshot(assets);
    const snapshotNames = new Set(assetNames(snapshot));
    snapshot.delete(DOCUMENT_THUMBNAIL_ASSET);
    snapshotNames.delete(DOCUMENT_THUMBNAIL_ASSET);
    snapshot.names = () => snapshotNames;
    return snapshot;
  }
  const bytes = assets.get(background) ?? (await assets.read?.(background)) ?? null;
  if (!bytes) {
    return assets;
  }
  const metadata = assets as AssetMap & {
    original?: Map<string, Uint8Array>;
  };
  const backgroundUnchanged =
    hasThumbnail &&
    metadata.original?.has(background) === true &&
    metadata.original.get(background) === bytes;
  if (backgroundUnchanged) {
    return assets;
  }
  const thumbnail = await generateDocumentThumbnail(bytes);
  if (!thumbnail) {
    return assets;
  }
  const snapshot = saveAssetSnapshot(assets);
  snapshot.set(DOCUMENT_THUMBNAIL_ASSET, thumbnail);
  const snapshotNames = new Set(assetNames(snapshot));
  snapshotNames.add(DOCUMENT_THUMBNAIL_ASSET);
  snapshot.names = () => snapshotNames;
  return snapshot;
}

/**
 * Save a chart snapshot into the documentStore.
 *
 * `chartJson` is used for both the first create and the commit so a large chart
 * is serialized once, in the caller's worker, rather than once per request.
 */
export async function saveDocumentRecord(input: DocumentSaveInput): Promise<DocumentSaveResult> {
  const progress = input.onProgress ?? (() => {});
  let projectId = input.projectId;
  let revision = input.baseRevision;
  let created = false;
  let cleanupProjectId = "";
  const copyName = input.duplicateName ?? input.name;

  try {
    throwIfAborted(input.signal);
    if (projectId && input.duplicate) {
      const copy = await input.documentStore.duplicate(projectId, copyName);
      throwIfAborted(input.signal);
      projectId = copy.document.id;
      revision = copy.document.revision;
      created = true;
      cleanupProjectId = projectId;
    } else if (!projectId) {
      const project = await input.documentStore.createRaw(
        {
          name: input.duplicate ? copyName : input.name,
          group: input.group,
          chartJson: input.chartChunks ? "{}" : input.chartJson,
        },
        { timeoutMs: 30_000 },
      );
      throwIfAborted(input.signal);
      projectId = project.document.id;
      revision = project.document.revision;
      created = true;
      cleanupProjectId = projectId;
    }
    if (!projectId) {
      throw new Error("documentStore save did not produce a project id");
    }
    progress(0.1);

    const preparedAssets = await prepareDocumentAssets(input);
    throwIfAborted(input.signal);
    const capture = await captureDocumentAssets(preparedAssets);
    throwIfAborted(input.signal);
    const manifest = [...capture.manifest];
    const total = Math.max(1, capture.uploads.length);
    for (const [index, upload] of capture.uploads.entries()) {
      const staged = await input.documentStore.stageAsset(projectId, upload.name, upload.bytes);
      throwIfAborted(input.signal);
      manifest.push({ name: staged.asset.name, hash: staged.asset.hash });
      progress(0.1 + ((index + 1) / total) * 0.55);
    }
    manifest.sort((left, right) => left.name.localeCompare(right.name));
    progress(0.7);

    const commitInput = {
      baseRevision: revision,
      ...(input.duplicate ? {} : { name: input.name }),
      assets: manifest,
      ...(input.viewState ? { viewState: input.viewState } : {}),
      ...(input.assetFolders ? { assetFolders: input.assetFolders } : {}),
      ...(input.editSeconds !== undefined
        ? { editSeconds: Math.max(0, Math.floor(input.editSeconds)) }
        : {}),
    };
    const result = input.chartChunks
      ? await input.documentStore.commitStream(
          projectId,
          commitInput,
          trackChunkProgress(input.chartChunks, input.chartBytes ?? 0, progress),
        )
      : await input.documentStore.commit(projectId, { ...commitInput, chartJson: input.chartJson });
    cleanupProjectId = "";
    progress(1);
    return {
      projectId,
      revision: result.document.revision,
      created,
      name: input.duplicate ? copyName : input.name,
      manifest,
      committed: result.document,
    };
  } catch (error) {
    // A failed first save must not leave a partial project behind, especially
    // when disk pressure interrupted asset staging or the commit.
    if (cleanupProjectId) {
      await input.documentStore.remove(cleanupProjectId).catch(() => undefined);
    }
    throw error;
  }
}
