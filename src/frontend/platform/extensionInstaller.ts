/* eslint-disable max-lines -- GitHub resolution, package validation, and install phases share one module. */
/**
 * Resolves, validates, installs, and live-loads Extensions from GitHub.
 *
 * Package text is fetched through the host WebView and validated with the same
 * manifest rules as discovery before the active host stores and loads the package.
 */
import { invoke } from "@tauri-apps/api/core";
import { BUILD_APP_VERSION } from "../../core/platform/buildInfo.ts";
import {
  ExtensionInstallFailure,
  asExtensionInstallFailure,
  isSafePackageRelativePath,
  parseGitHubSource,
  parseMarketplaceCatalog,
  resolveTranslationInstallPaths,
  type ExtensionInstallPhase,
  type GitHubPackageSource,
  type MarketplaceCatalog,
} from "../../core/extensions/install.ts";
import {
  materializeManifest,
  validateDataOnlyManifest,
  validateManifest,
} from "../../core/extensions/extensionRuntimeSupport.ts";
import type {
  MaterializedExtensionManifest,
  TrustedExtensionManifest,
} from "../../core/extensions/extensionContract.ts";
import { resolveExtensionText, type ExtensionTranslations } from "../../core/extensions/i18n.ts";
import { extensionRuntime } from "../../core/extensions/extensionRuntime.ts";
import { clearExtensionReview } from "./extensionReview.ts";
import { assetDigest, extensionFingerprint } from "./extensionTrust.ts";
import {
  isSafeAssetPath,
  manifestAssetNames,
  MAX_ASSET_BYTES,
  MAX_ASSET_TOTAL_BYTES,
} from "../../core/extensions/assets.ts";
import { readZip } from "../../core/utils/zip.ts";
import { bytesToBase64 } from "../../core/utils/base64.ts";
import { errorMessage } from "../../core/utils/errors.ts";
import {
  clearPackagedExtensionRemoval,
  getExtensionStartupState,
  refreshPackagedExtensions,
} from "./extensionLoader.ts";
import { deleteWebExtensionPackage, putWebExtensionPackage } from "./webExtensionStore.ts";
import { utf8ByteLength } from "../../core/utils/text.ts";

const GITHUB_API = "https://api.github.com";
const RAW_HOST = "https://raw.githubusercontent.com";
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_I18N_BYTES = 256 * 1024;
const MAX_ENTRY_BYTES = 2_000_000;
const MAX_MARKETPLACE_BYTES = 1_000_000;

/** Subset of the GitHub repository response the resolver reads. */
interface GitHubRepository {
  default_branch: string;
  private?: boolean;
  archived?: boolean;
}

/** One entry of a GitHub tree listing. */
interface GitHubTreeEntry {
  path: string;
  type: "blob" | "tree" | "commit";
  size?: number;
}

/** Recursive GitHub tree response for one commit. */
interface GitHubTree {
  sha: string;
  tree: GitHubTreeEntry[];
  truncated?: boolean;
}

interface GitHubCommit {
  sha: string;
}

interface FetchedFile {
  path: string;
  text: string;
}

/** A user-selected local folder or ZIP reviewed before a managed install. */
export interface LocalPackageSource {
  readonly kind: "local";
  readonly path: string;
  readonly canonicalUrl: string;
  readonly label: string;
}

/** Where one reviewed package came from. */
export type ResolvedPackageSource = GitHubPackageSource | LocalPackageSource;

/** One file returned by the native local-package reader. */
interface LocalExtensionFile {
  path: string;
  text?: string;
  base64?: string;
  bytes: number;
}

/** Exact allowlisted files read from a local package. */
interface LocalExtensionPackage {
  files: LocalExtensionFile[];
}

/** One package resolved from a repository or local path, with its exact bytes. */
export interface ResolvedExtensionPackage {
  source: ResolvedPackageSource;
  commit: string;
  manifest: MaterializedExtensionManifest;
  manifestText: string;
  i18nPath: string | null;
  i18nText: string | null;
  entryPath: string | null;
  entryText: string | null;
  fingerprint: string;
  files: readonly {
    path: string;
    text?: string;
    base64?: string;
    bytes?: number;
  }[];
}

/** Install one resolved package; an updated package keeps its previous enablement. */
export async function installResolvedExtension(
  resolved: ResolvedExtensionPackage,
): Promise<{ enabled: boolean }> {
  const desktop = isDesktopHost();
  if (getExtensionStartupState().safeMode) {
    throw new ExtensionInstallFailure({
      code: "safeMode",
      phase: "load",
      message: "Extension installation is disabled while all Extensions are disabled.",
      hint: "Restart normally and resolve the last startup failure first.",
      source: resolved.source.canonicalUrl,
    });
  }
  if (resolved.manifest.id.startsWith("builtin.")) {
    throw new ExtensionInstallFailure({
      code: "shadowed",
      phase: "validate",
      message: `A managed install cannot claim the built-in id ${resolved.manifest.id}.`,
      hint: "Rename the Extension id in its manifest before installing it.",
      source: resolved.source.canonicalUrl,
    });
  }
  const existing = extensionRuntime
    .list()
    .find((entry) => entry.manifest.id === resolved.manifest.id);
  // An update must not override the user's disabled state; a fresh install is
  // enabled after review.
  const wasEnabled = existing?.status === "enabled";
  if (existing && existing.source !== "installed") {
    throw new ExtensionInstallFailure({
      code: "shadowed",
      phase: "validate",
      message: `Extension ${resolved.manifest.id} is already provided by its ${existing.source} copy.`,
      detail: "A shipped, portable, or development copy takes precedence over the managed root.",
      hint: "Remove the other copy or choose an Extension with a different id.",
      source: resolved.source.canonicalUrl,
    });
  }
  if (existing?.status === "enabled") {
    const dependents = extensionRuntime
      .list()
      .filter(
        (entry) =>
          entry.status === "enabled" &&
          (entry.manifest.dependencies ?? []).includes(resolved.manifest.id),
      );
    if (dependents.length > 0) {
      throw new ExtensionInstallFailure({
        code: "removeFailed",
        phase: "validate",
        message: `Extension ${resolved.manifest.id} is required by an enabled Extension.`,
        detail: dependents.map((entry) => entry.manifest.id).join(", "),
        hint: "Disable the dependent Extensions before updating this package.",
        source: resolved.source.canonicalUrl,
      });
    }
  }
  const files = resolved.files.map((file) => ({
    path: file.path,
    contents: file.text ?? "",
    ...(file.base64 === undefined ? {} : { base64: file.base64 }),
  }));
  const storedFiles = resolved.files.map((file) => ({
    path: file.path,
    ...(file.text === undefined ? {} : { text: file.text }),
    ...(file.base64 === undefined ? {} : { base64: file.base64 }),
    ...(file.bytes === undefined ? {} : { bytes: file.bytes }),
  }));
  if (desktop) {
    try {
      await invoke<string>("install_extension", {
        id: resolved.manifest.id,
        files,
        source: resolved.source.canonicalUrl,
      });
    } catch (error) {
      throw asExtensionInstallFailure(error, {
        code: "writeFailed",
        phase: "persist",
        message: `Unable to write Extension ${resolved.manifest.id} into the managed package folder.`,
        source: resolved.source.canonicalUrl,
        hint: "Check that the application data folder is writable.",
      });
    }
  } else {
    try {
      await putWebExtensionPackage({
        id: resolved.manifest.id,
        source: resolved.source.canonicalUrl,
        commit: resolved.commit,
        manifest: resolved.manifest,
        manifestText: resolved.manifestText,
        i18nPath: resolved.i18nPath,
        i18nText: resolved.i18nText,
        entryPath: resolved.entryPath,
        entryText: resolved.entryText,
        fingerprint: resolved.fingerprint,
        files: storedFiles,
      });
    } catch (error) {
      throw asExtensionInstallFailure(error, {
        code: "writeFailed",
        phase: "persist",
        message: `Unable to persist Extension ${resolved.manifest.id} in browser storage.`,
        source: resolved.source.canonicalUrl,
        hint: "Allow browser storage for this site and try again.",
      });
    }
  }
  clearPackagedExtensionRemoval(resolved.manifest.id);
  await refreshPackagedExtensions([resolved.manifest.id]);
  const snapshot = extensionRuntime
    .list()
    .find((entry) => entry.manifest.id === resolved.manifest.id);
  if (!snapshot) {
    throw new ExtensionInstallFailure({
      code: "loadFailed",
      phase: "load",
      message: `Extension ${resolved.manifest.id} was written but the runtime did not register it.`,
      detail: "The package may be malformed, shadowed by another root, or removed by the watcher.",
      source: resolved.source.canonicalUrl,
    });
  }
  if (snapshot.source !== "installed") {
    throw new ExtensionInstallFailure({
      code: "shadowed",
      phase: "load",
      message: `Extension ${resolved.manifest.id} is shadowed by its ${snapshot.source} copy.`,
      detail: "A shipped, portable, or development copy with the same id takes precedence.",
      hint: "Remove the other copy or choose an Extension with a different id.",
      source: resolved.source.canonicalUrl,
    });
  }
  if (existing !== undefined && !wasEnabled) {
    return { enabled: false };
  }
  const enabled = await extensionRuntime.enableAsync(resolved.manifest.id, true);
  if (!enabled.ok) {
    throw new ExtensionInstallFailure({
      code: "enableFailed",
      phase: "enable",
      message: `Extension ${resolved.manifest.id} was installed but could not be enabled.`,
      detail: `${enabled.code ?? "unknown"}: ${enabled.reason}`,
      hint: "The package stays installed; resolve the reported dependency, conflict, or entry error and enable it from the list.",
      source: resolved.source.canonicalUrl,
    });
  }
  return { enabled: true };
}

/** Delete a managed package and remove its live runtime record and saved state. */
export async function removeInstalledExtension(id: string): Promise<void> {
  if (!isDesktopHost()) {
    const unloaded = extensionRuntime.uninstall(id);
    if (!unloaded.ok && unloaded.code !== "notLoaded") {
      throw new ExtensionInstallFailure({
        code: "removeFailed",
        phase: "load",
        message: `Extension ${id} is still in use and was not removed.`,
        detail: `${unloaded.code ?? "unknown"}: ${unloaded.reason}`,
        hint: "Disable or remove an Extension that depends on this package first.",
      });
    }
    try {
      await deleteWebExtensionPackage(id);
    } catch (error) {
      throw asExtensionInstallFailure(error, {
        code: "writeFailed",
        phase: "persist",
        message: `Unable to remove Extension ${id} from browser storage.`,
        hint: "Allow browser storage for this site and try again.",
      });
    }
    clearPackagedExtensionRemoval(id);
    clearExtensionReview(id);
    return;
  }
  ensureDesktop();
  const unloaded = extensionRuntime.uninstall(id);
  if (!unloaded.ok && unloaded.code !== "notLoaded") {
    throw new ExtensionInstallFailure({
      code: "removeFailed",
      phase: "load",
      message: `Extension ${id} is still in use and was not removed.`,
      detail: `${unloaded.code ?? "unknown"}: ${unloaded.reason}`,
      hint: "Disable or remove an Extension that depends on this package first.",
    });
  }
  try {
    await invoke("remove_extension", { id });
  } catch (error) {
    throw asExtensionInstallFailure(error, {
      code: "writeFailed",
      phase: "persist",
      message: `Unable to remove Extension ${id} from the managed package folder.`,
      hint: "Close the application and remove the folder from the user-data extensions directory.",
    });
  }
  await refreshPackagedExtensions();
}

/** Loads and validates a marketplace JSON document from a configured HTTPS URL. */
export async function loadMarketplaceCatalog(url: string): Promise<MarketplaceCatalog> {
  const trimmed = url.trim();
  if (!trimmed || !/^https:\/\/\S+$/iu.test(trimmed)) {
    throw new ExtensionInstallFailure({
      code: "marketplaceInvalid",
      phase: "marketplace",
      message: "Marketplace URL must be an HTTPS URL.",
      hint: "Paste the raw HTTPS URL of a marketplace JSON document.",
      source: trimmed,
    });
  }
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(trimmed, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    throw new ExtensionInstallFailure({
      code: timedOut ? "timeout" : "network",
      phase: "marketplace",
      message: timedOut
        ? "The marketplace did not answer before the load timeout."
        : "The network request for the marketplace failed.",
      detail: trimmed,
      hint: "Check the connection or the catalog URL and try again.",
      source: trimmed,
      cause: errorMessage(error),
    });
  } finally {
    globalThis.clearTimeout(timer);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new ExtensionInstallFailure({
      code: "httpError",
      phase: "marketplace",
      message: `Marketplace returned HTTP ${response.status}.`,
      detail: [response.statusText, body.slice(0, 400)].filter(Boolean).join(", "),
      hint: "Check that the URL points at a public JSON document.",
      source: trimmed,
      status: response.status,
    });
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_MARKETPLACE_BYTES) {
    throw new ExtensionInstallFailure({
      code: "catalogTooLarge",
      phase: "marketplace",
      message: `Marketplace catalog exceeds ${MAX_MARKETPLACE_BYTES} bytes.`,
      source: trimmed,
    });
  }
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    throw new ExtensionInstallFailure({
      code: "network",
      phase: "marketplace",
      message: "The marketplace response was interrupted while reading it.",
      detail: trimmed,
      source: trimmed,
      cause: errorMessage(error),
    });
  }
  if (utf8ByteLength(text) > MAX_MARKETPLACE_BYTES) {
    throw new ExtensionInstallFailure({
      code: "catalogTooLarge",
      phase: "marketplace",
      message: `Marketplace catalog exceeds ${MAX_MARKETPLACE_BYTES} bytes.`,
      source: trimmed,
    });
  }
  try {
    return parseMarketplaceCatalog(text);
  } catch (error) {
    throw asExtensionInstallFailure(error, {
      code: "marketplaceInvalid",
      phase: "marketplace",
      message: "The marketplace document is invalid.",
      source: trimmed,
    });
  }
}

/**
 * Resolves one GitHub link into validated package bytes without writing or
 * executing it; the result is what the confirmation dialog displays.
 */
export async function resolveGitHubExtension(
  input: string | GitHubPackageSource,
): Promise<ResolvedExtensionPackage> {
  if (typeof input !== "string") {
    return resolveSource(input);
  }
  try {
    return await resolveSource(parseGitHubSource(input));
  } catch (error) {
    throw asExtensionInstallFailure(error, {
      code: "unknown",
      phase: "resolve",
      message: "Unable to resolve the Extension repository.",
      source: input,
    });
  }
}

/**
 * Reads one user-selected folder or ZIP into the same review shape as a GitHub
 * package. The native reader returns only manifest-allowlisted files; this
 * layer validates the manifest and computes the exact install fingerprint.
 */
export async function resolveLocalExtension(path: string): Promise<ResolvedExtensionPackage> {
  ensureDesktop();
  if (!path.trim()) {
    throw new ExtensionInstallFailure({
      code: "unknown",
      phase: "input",
      message: "Choose an Extension folder or ZIP.",
    });
  }
  let payload: LocalExtensionPackage;
  try {
    payload = await invoke<LocalExtensionPackage>("read_extension_package", {
      path,
    });
  } catch (error) {
    throw asExtensionInstallFailure(error, {
      code: "packageFileInvalid",
      phase: "resolve",
      message: "Unable to read the local Extension package.",
      source: path,
    });
  }
  return reviewLocalPackage(path, payload);
}

/** Read a browser-selected ZIP without granting the package filesystem access. */
export async function resolveLocalExtensionFile(file: File): Promise<ResolvedExtensionPackage> {
  if (!file.name.trim()) {
    throw new ExtensionInstallFailure({
      code: "unknown",
      phase: "input",
      message: "Choose an Extension ZIP.",
    });
  }
  let entries: Map<string, Uint8Array>;
  try {
    entries = await readZip(new Uint8Array(await file.arrayBuffer()), {
      maxEntries: 512,
      maxTotalBytes: MAX_ENTRY_BYTES + MAX_I18N_BYTES + MAX_MANIFEST_BYTES + MAX_ASSET_TOTAL_BYTES,
      maxEntryBytes: Math.max(MAX_ENTRY_BYTES, MAX_ASSET_BYTES),
    });
  } catch (error) {
    throw asExtensionInstallFailure(error, {
      code: "packageFileInvalid",
      phase: "resolve",
      message: "Unable to read the local Extension ZIP.",
      source: file.name,
    });
  }
  const manifestPaths = entries.has("manifest.json")
    ? ["manifest.json"]
    : [...entries.keys()].filter((path) => path.endsWith("/manifest.json"));
  if (manifestPaths.length === 0) {
    throw new ExtensionInstallFailure({
      code: "manifestMissing",
      phase: "resolve",
      message: "The local package has no manifest.json.",
      source: file.name,
    });
  }
  if (manifestPaths.length > 1) {
    throw new ExtensionInstallFailure({
      code: "manifestMultiple",
      phase: "resolve",
      message: "The local ZIP contains multiple Extension packages.",
      detail: manifestPaths.join(", "),
      source: file.name,
    });
  }
  const manifestPath = manifestPaths[0];
  const prefix = manifestPath.slice(0, -"manifest.json".length);
  const payload: LocalExtensionPackage = {
    files: [...entries].flatMap(([path, bytes]) => {
      if (prefix && !path.startsWith(prefix)) {
        return [];
      }
      const relative = prefix ? path.slice(prefix.length) : path;
      if (!relative) {
        return [];
      }
      return [
        {
          path: relative,
          base64: bytesToBase64(bytes),
          bytes: bytes.byteLength,
        },
      ];
    }),
  };
  return reviewLocalPackage(file.name, payload);
}

/** Resolve a local package payload into validated, reviewable bytes. */
async function reviewLocalPackage(
  path: string,
  payload: LocalExtensionPackage,
): Promise<ResolvedExtensionPackage> {
  const source: LocalPackageSource = {
    kind: "local",
    path,
    canonicalUrl: path,
    label: path,
  };
  const files = new Map<string, LocalExtensionFile>();
  for (const file of payload.files) {
    if (files.has(file.path)) {
      throw new ExtensionInstallFailure({
        code: "packageFileInvalid",
        phase: "validate",
        message: `The local package repeats a file: ${file.path}`,
        source: path,
      });
    }
    files.set(file.path, file);
  }
  const manifestFile = files.get("manifest.json");
  if (!manifestFile) {
    throw new ExtensionInstallFailure({
      code: "manifestMissing",
      phase: "resolve",
      message: "The local package has no manifest.json.",
      source: path,
    });
  }
  const manifestText = localText(manifestFile, path);
  const manifest = parseManifest({ path: "manifest.json", text: manifestText }, source);
  const declaredI18n =
    typeof (manifest as unknown as { i18n?: unknown }).i18n === "string"
      ? (manifest as unknown as { i18n: string }).i18n
      : null;
  const i18nPath = declaredI18n ?? "i18n.json";
  const i18nFile = files.get(i18nPath);
  if (declaredI18n !== null && !i18nFile) {
    throw new ExtensionInstallFailure({
      code: "packageFileMissing",
      phase: "validate",
      message: `Extension ${manifest.id} declares a missing i18n file: ${declaredI18n}`,
      source: path,
    });
  }
  const i18nText = i18nFile ? localText(i18nFile, path) : null;
  let i18nValue: ExtensionTranslations | null = null;
  if (i18nText !== null) {
    try {
      i18nValue = JSON.parse(i18nText) as ExtensionTranslations;
    } catch (cause) {
      throw new ExtensionInstallFailure({
        code: "packageFileInvalid",
        phase: "validate",
        message: `Extension ${manifest.id} i18n file is not valid JSON.`,
        detail: i18nPath,
        source: path,
        cause: errorMessage(cause),
      });
    }
  }
  const materialized = materializeManifest(manifest, i18nValue ?? undefined);
  const manifestError = validateManifest(materialized, BUILD_APP_VERSION);
  if (manifestError) {
    throw new ExtensionInstallFailure({
      code: "manifestInvalid",
      phase: "validate",
      message: `Extension ${String(materialized.id ?? "?")} has an invalid manifest.`,
      detail: `${manifestError.code ?? "manifestInvalid"}: ${manifestError.reason}`,
      source: path,
    });
  }
  const entryPath = materialized.entry ?? null;
  const entryFile = entryPath === null ? undefined : files.get(entryPath);
  if (entryPath !== null && !entryFile) {
    throw new ExtensionInstallFailure({
      code: "packageFileMissing",
      phase: "validate",
      message: `Extension ${materialized.id} declares a missing entry file: ${entryPath}`,
      source: path,
    });
  }
  const entryText = entryFile ? localText(entryFile, path) : null;
  if (entryPath !== null && !entryText?.trim()) {
    throw new ExtensionInstallFailure({
      code: "packageFileInvalid",
      phase: "validate",
      message: `Extension ${materialized.id} entry file is empty.`,
      detail: entryPath,
      source: path,
    });
  }
  if (entryPath === null) {
    const dataError = validateDataOnlyManifest(materialized);
    if (dataError) {
      throw new ExtensionInstallFailure({
        code: "manifestInvalid",
        phase: "validate",
        message: `Extension ${materialized.id} has no code entry and no declarative scripts.`,
        detail: `${dataError.code ?? "entryActivateRequired"}: ${dataError.reason}`,
        source: path,
      });
    }
  }
  const assetData: { name: string; bytes: Uint8Array }[] = [];
  for (const [name, relative] of Object.entries(materialized.assets ?? {})) {
    const file = files.get(relative);
    if (!file) {
      throw new ExtensionInstallFailure({
        code: "packageFileMissing",
        phase: "validate",
        message: `Extension ${materialized.id} declares a missing asset: ${relative}`,
        source: path,
      });
    }
    assetData.push({ name, bytes: localBytes(file) });
  }
  const assetsDigest = assetData.length ? await assetDigest(assetData) : undefined;
  const fingerprint = await extensionFingerprint(
    manifestText,
    i18nText ?? undefined,
    entryText ?? undefined,
    assetsDigest,
  );
  return {
    source,
    commit: "local",
    manifest: materialized as MaterializedExtensionManifest,
    manifestText,
    i18nPath: i18nFile ? i18nPath : null,
    i18nText,
    entryPath,
    entryText,
    fingerprint,
    files: payload.files.map((file) => ({
      path: file.path,
      ...(file.text === undefined ? {} : { text: file.text }),
      ...(file.base64 === undefined ? {} : { base64: file.base64 }),
      bytes: file.bytes,
    })),
  };
}

/** Decode one review file as UTF-8 text. */
function localText(file: LocalExtensionFile, source: string): string {
  if (file.text !== undefined) {
    return file.text;
  }
  if (file.base64) {
    return new TextDecoder().decode(base64Bytes(file.base64));
  }
  throw new ExtensionInstallFailure({
    code: "packageFileInvalid",
    phase: "validate",
    message: `The local package file has no readable contents: ${file.path}`,
    source,
  });
}

/** Decode one review file into bytes. */
function localBytes(file: LocalExtensionFile): Uint8Array {
  if (file.base64) {
    return base64Bytes(file.base64);
  }
  return new TextEncoder().encode(file.text ?? "");
}

/** Decode standard base64 without relying on Node's Buffer. */
function base64Bytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** Resolves a parsed source into validated package files without writing anything. */
async function resolveSource(source: GitHubPackageSource): Promise<ResolvedExtensionPackage> {
  const repositoryUrl = `${GITHUB_API}/repos/${source.owner}/${source.repo}`;
  const repository = await githubJson<GitHubRepository>(repositoryUrl, "resolve", source);
  if (!repository || typeof repository.default_branch !== "string") {
    throw new ExtensionInstallFailure({
      code: "httpError",
      phase: "resolve",
      message: "GitHub returned an incomplete repository response.",
      detail: repositoryUrl,
      source: source.canonicalUrl,
    });
  }
  if (repository.private) {
    throw new ExtensionInstallFailure({
      code: "httpError",
      phase: "resolve",
      message: `GitHub repository ${source.owner}/${source.repo} is private.`,
      hint: "Install from a public repository, or download the package and add it to the extensions folder manually.",
      source: source.canonicalUrl,
    });
  }
  const ref = source.ref ?? repository.default_branch;
  if (!ref) {
    throw new ExtensionInstallFailure({
      code: "httpError",
      phase: "resolve",
      message: `GitHub did not report a default branch for ${source.owner}/${source.repo}.`,
      hint: "Use a /tree/<ref>/<path> link that names a branch, tag, or commit.",
      source: source.canonicalUrl,
    });
  }
  const commit = await githubJson<GitHubCommit>(
    `${repositoryUrl}/commits/${encodeURIComponent(ref)}`,
    "resolve",
    source,
  );
  if (!commit || typeof commit.sha !== "string" || !commit.sha) {
    throw new ExtensionInstallFailure({
      code: "httpError",
      phase: "resolve",
      message: `GitHub did not resolve ref ${ref} to a commit.`,
      hint: "Check the branch, tag, or commit in the /tree link.",
      source: source.canonicalUrl,
    });
  }
  const tree = await githubJson<GitHubTree>(
    `${repositoryUrl}/git/trees/${encodeURIComponent(commit.sha)}?recursive=1`,
    "resolve",
    source,
  );
  if (!tree || !Array.isArray(tree.tree)) {
    throw new ExtensionInstallFailure({
      code: "httpError",
      phase: "resolve",
      message: "GitHub returned an incomplete file-tree response.",
      source: source.canonicalUrl,
    });
  }
  if (tree.truncated) {
    throw new ExtensionInstallFailure({
      code: "repoTooLarge",
      phase: "resolve",
      message: `GitHub truncated the file tree for ${source.owner}/${source.repo}.`,
      hint: "Use a /tree/<ref>/<path> link that points at the Extension subdirectory of a smaller repository.",
      source: source.canonicalUrl,
    });
  }
  const blobs = new Set(
    tree.tree.filter((entry) => entry.type === "blob").map((entry) => entry.path),
  );
  const manifestPath = chooseManifestPath(source, [...blobs]);
  const packageDirectory = manifestPath.replace(/\/?manifest\.json$/u, "");
  const manifestFile = await downloadFile(
    source,
    commit.sha,
    manifestPath,
    MAX_MANIFEST_BYTES,
    "manifest",
  );
  const manifest = parseManifest(manifestFile, source);
  const i18n = await resolveTranslations(source, commit.sha, packageDirectory, manifest, blobs);
  const materialized = materializeManifest(manifest, i18n.value ?? undefined);
  const manifestError = validateManifest(materialized, BUILD_APP_VERSION);
  if (manifestError) {
    throw new ExtensionInstallFailure({
      code: "manifestInvalid",
      phase: "validate",
      message: `Extension ${String(materialized.id ?? "?")} has an invalid manifest.`,
      detail: `${manifestError.code ?? "manifestInvalid"}: ${manifestError.reason}`,
      hint: "Fix the manifest in the repository and inspect the link again.",
      source: source.canonicalUrl,
    });
  }
  const entry = await resolveEntry(source, commit.sha, packageDirectory, materialized, blobs);
  if (entry.path === null) {
    const dataError = validateDataOnlyManifest(materialized);
    if (dataError) {
      throw new ExtensionInstallFailure({
        code: "manifestInvalid",
        phase: "validate",
        message: `Extension ${materialized.id} has no code entry and no declarative scripts.`,
        detail: `${dataError.code ?? "entryActivateRequired"}: ${dataError.reason}`,
        source: source.canonicalUrl,
      });
    }
  }
  const assets = await resolveAssets(source, commit.sha, packageDirectory, materialized, blobs);
  const assetsDigest = assets.length
    ? await assetDigest(assets.map((asset) => ({ name: asset.name, bytes: asset.data })))
    : undefined;
  const fingerprint = await extensionFingerprint(
    manifestFile.text,
    i18n.text ?? undefined,
    entry.text ?? undefined,
    assetsDigest,
  );
  const files = [
    { path: "manifest.json", text: manifestFile.text },
    ...(i18n.path === null ? [] : [{ path: i18n.path, text: i18n.text ?? "" }]),
    ...(entry.path === null ? [] : [{ path: entry.path, text: entry.text ?? "" }]),
    ...assets.map((asset) => ({
      path: asset.path,
      base64: asset.base64,
      bytes: asset.bytes,
    })),
  ];
  return {
    source,
    commit: commit.sha,
    manifest: materialized as MaterializedExtensionManifest,
    manifestText: manifestFile.text,
    i18nPath: i18n.path,
    i18nText: i18n.text,
    entryPath: entry.path,
    entryText: entry.text,
    fingerprint,
    files,
  };
}

/** Reject non-desktop hosts before any network or filesystem work. */
function ensureDesktop(): void {
  if (!isDesktopHost()) {
    throw new ExtensionInstallFailure({
      code: "desktopOnly",
      phase: "input",
      message: "Extension installation requires the desktop application.",
      hint: "Run the packaged desktop build; the browser preview can discover packages but cannot write them.",
    });
  }
}

/** Identify the desktop adapter without importing native APIs into browser code. */
function isDesktopHost(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Picks the package's manifest path from the tree, rejecting ambiguous repositories. */
function chooseManifestPath(source: GitHubPackageSource, paths: readonly string[]): string {
  if (source.path !== null) {
    const candidate = `${source.path}/manifest.json`;
    if (paths.includes(candidate)) {
      return candidate;
    }
    throw new ExtensionInstallFailure({
      code: "manifestMissing",
      phase: "resolve",
      message: `No manifest.json exists under ${source.path} in ${source.owner}/${source.repo}.`,
      detail: `Looked for ${candidate}.`,
      hint: "Open the package folder itself and copy the repository URL shown in the address bar.",
      source: source.canonicalUrl,
    });
  }
  if (paths.includes("manifest.json")) {
    return "manifest.json";
  }
  const candidates = paths
    .filter((path) => path.endsWith("/manifest.json"))
    .filter((path) => !path.split("/").some((segment) => segment === "node_modules"))
    .sort((left, right) => left.length - right.length || left.localeCompare(right));
  if (candidates.length === 1) {
    return candidates[0];
  }
  if (candidates.length === 0) {
    throw new ExtensionInstallFailure({
      code: "manifestMissing",
      phase: "resolve",
      message: `No manifest.json was found in ${source.owner}/${source.repo}.`,
      hint: "The repository must contain an Extension package with manifest.json.",
      source: source.canonicalUrl,
    });
  }
  throw new ExtensionInstallFailure({
    code: "manifestMultiple",
    phase: "resolve",
    message: `Repository ${source.owner}/${source.repo} contains ${candidates.length} Extension packages.`,
    detail: candidates.slice(0, 8).join(", "),
    hint: "Use a /tree/<ref>/<path> link that points at one package.",
    source: source.canonicalUrl,
  });
}

/** Downloads and parses the declared translations file, if the package has one. */
async function resolveTranslations(
  source: GitHubPackageSource,
  commit: string,
  packageDirectory: string,
  manifest: TrustedExtensionManifest,
  blobs: ReadonlySet<string>,
): Promise<{
  path: string | null;
  text: string | null;
  value: ExtensionTranslations | null;
}> {
  const declared =
    typeof (manifest as unknown as { i18n?: unknown }).i18n === "string"
      ? (manifest as unknown as { i18n: string }).i18n
      : null;
  if (declared !== null && !isSafePackageRelativePath(declared)) {
    throw new ExtensionInstallFailure({
      code: "manifestInvalid",
      phase: "validate",
      message: `Extension ${manifest.id} declares an unsafe i18n path: ${declared}`,
      source: source.canonicalUrl,
    });
  }
  const { repoPath: path, packagePath: relative } = resolveTranslationInstallPaths(
    packageDirectory,
    declared,
  );
  if (!blobs.has(path)) {
    if (declared !== null) {
      throw new ExtensionInstallFailure({
        code: "packageFileMissing",
        phase: "download",
        message: `Extension ${manifest.id} declares a missing i18n file: ${declared}`,
        source: source.canonicalUrl,
      });
    }
    return { path: null, text: null, value: null };
  }
  const file = await downloadFile(source, commit, path, MAX_I18N_BYTES, "i18n");
  let value: unknown;
  try {
    value = JSON.parse(file.text) as unknown;
  } catch (cause) {
    throw new ExtensionInstallFailure({
      code: "packageFileInvalid",
      phase: "validate",
      message: `Extension ${manifest.id} i18n file is not valid JSON.`,
      detail: file.path,
      source: source.canonicalUrl,
      cause: errorMessage(cause),
    });
  }
  return {
    path: relative,
    text: file.text,
    value: value as ExtensionTranslations,
  };
}

/** Downloads the declared entry file and checks that it is non-empty. */
async function resolveEntry(
  source: GitHubPackageSource,
  commit: string,
  packageDirectory: string,
  manifest: TrustedExtensionManifest,
  blobs: ReadonlySet<string>,
): Promise<{ path: string | null; text: string | null }> {
  if (manifest.entry === undefined) {
    return { path: null, text: null };
  }
  if (typeof manifest.entry !== "string" || !isSafePackageRelativePath(manifest.entry)) {
    throw new ExtensionInstallFailure({
      code: "manifestInvalid",
      phase: "validate",
      message: `Extension ${manifest.id} declares an unsafe entry path.`,
      detail: String(manifest.entry),
      source: source.canonicalUrl,
    });
  }
  const path = packagePath(packageDirectory, manifest.entry);
  if (!blobs.has(path)) {
    throw new ExtensionInstallFailure({
      code: "packageFileMissing",
      phase: "download",
      message: `Extension ${manifest.id} declares a missing entry file: ${manifest.entry}`,
      source: source.canonicalUrl,
    });
  }
  const file = await downloadFile(source, commit, path, MAX_ENTRY_BYTES, "entry");
  if (!file.text.trim()) {
    throw new ExtensionInstallFailure({
      code: "packageFileInvalid",
      phase: "validate",
      message: `Extension ${manifest.id} entry file is empty.`,
      detail: manifest.entry,
      source: source.canonicalUrl,
    });
  }
  return { path: manifest.entry, text: file.text };
}

/** Download one declared media asset without decoding it as text. */
async function downloadAsset(
  source: GitHubPackageSource,
  commit: string,
  path: string,
): Promise<{ path: string; bytes: Uint8Array }> {
  return downloadPackageFile(source, commit, path, {
    mode: "bytes",
    limit: MAX_ASSET_BYTES,
  });
}

/** Resolve every manifest-declared asset into the install payload. */
async function resolveAssets(
  source: GitHubPackageSource,
  commit: string,
  packageDirectory: string,
  manifest: TrustedExtensionManifest,
  blobs: ReadonlySet<string>,
): Promise<
  readonly {
    name: string;
    path: string;
    base64: string;
    bytes: number;
    data: Uint8Array;
  }[]
> {
  const names = manifestAssetNames(manifest);
  if (!names.length) {
    return [];
  }
  const resolved: {
    name: string;
    path: string;
    base64: string;
    bytes: number;
    data: Uint8Array;
  }[] = [];
  let total = 0;
  for (const name of names) {
    const relative = manifest.assets?.[name];
    if (!relative || !isSafeAssetPath(relative)) {
      throw new ExtensionInstallFailure({
        code: "manifestInvalid",
        phase: "validate",
        message: `Extension ${manifest.id} declares an invalid asset: ${name}`,
        source: source.canonicalUrl,
      });
    }
    const path = packagePath(packageDirectory, relative);
    if (!blobs.has(path)) {
      throw new ExtensionInstallFailure({
        code: "packageFileMissing",
        phase: "download",
        message: `Extension ${manifest.id} declares a missing asset: ${relative}`,
        source: source.canonicalUrl,
      });
    }
    const file = await downloadAsset(source, commit, path);
    total += file.bytes.byteLength;
    if (total > MAX_ASSET_TOTAL_BYTES) {
      throw new ExtensionInstallFailure({
        code: "packageFileTooLarge",
        phase: "download",
        message: `Extension ${manifest.id} assets exceed ${MAX_ASSET_TOTAL_BYTES} bytes.`,
        source: source.canonicalUrl,
      });
    }
    resolved.push({
      name,
      path: relative,
      base64: bytesToBase64(file.bytes),
      bytes: file.bytes.byteLength,
      data: file.bytes,
    });
  }
  return resolved;
}

/** Joins a package directory with a path relative to it. */
function packagePath(directory: string, relative: string): string {
  return directory ? `${directory}/${relative}` : relative;
}

/** Parses downloaded manifest text, rejecting non-object JSON. */
function parseManifest(
  file: FetchedFile,
  source: { readonly canonicalUrl: string },
): TrustedExtensionManifest {
  let value: unknown;
  try {
    value = JSON.parse(file.text) as unknown;
  } catch (cause) {
    throw new ExtensionInstallFailure({
      code: "manifestParse",
      phase: "validate",
      message: "Extension manifest is not valid JSON.",
      detail: file.path,
      source: source.canonicalUrl,
      cause: errorMessage(cause),
    });
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ExtensionInstallFailure({
      code: "manifestInvalid",
      phase: "validate",
      message: "Extension manifest must be a JSON object.",
      detail: file.path,
      source: source.canonicalUrl,
    });
  }
  return value as TrustedExtensionManifest;
}

/** Inputs for downloading one declared asset as raw response bytes. */
interface AssetDownloadOptions {
  readonly mode: "bytes";
  readonly limit: number;
}

/** Inputs for downloading one package text file and naming it in failures. */
interface TextDownloadOptions {
  readonly mode: "text";
  readonly limit: number;
  readonly kind: string;
}

/** Inputs for downloading one package file from the raw host. */
type PackageDownloadOptions = AssetDownloadOptions | TextDownloadOptions;

/**
 * Downloads one package file from the raw host and enforces its byte limit.
 *
 * Bytes mode requests `application/octet-stream` and counts raw response bytes.
 * Text mode requests `text/plain`, decodes the body, and counts the UTF-8 bytes
 * of the decoded text. Both modes reject unsafe paths before requesting, check
 * Content-Length first, and check the body again after reading it.
 */
async function downloadPackageFile(
  source: GitHubPackageSource,
  commit: string,
  path: string,
  options: AssetDownloadOptions,
): Promise<{ path: string; bytes: Uint8Array }>;
/** Downloads one text file, naming it `kind` in unsafe-path and oversize failures. */
async function downloadPackageFile(
  source: GitHubPackageSource,
  commit: string,
  path: string,
  options: TextDownloadOptions,
): Promise<FetchedFile>;
async function downloadPackageFile(
  source: GitHubPackageSource,
  commit: string,
  path: string,
  options: PackageDownloadOptions,
): Promise<FetchedFile | { path: string; bytes: Uint8Array }> {
  const label = options.mode === "bytes" ? "asset" : options.kind;
  const sizeLabel = options.mode === "bytes" ? label : `${options.kind} file`;
  if (!isSafePackageRelativePath(path)) {
    throw new ExtensionInstallFailure({
      code: "manifestInvalid",
      phase: "validate",
      message: `Extension ${label} path is unsafe: ${path}`,
      source: source.canonicalUrl,
    });
  }
  const encoded = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const url = `${RAW_HOST}/${source.owner}/${source.repo}/${commit}/${encoded}`;
  const response = await request(
    url,
    "download",
    source,
    options.mode === "bytes" ? "application/octet-stream" : "text/plain",
  );
  const tooLarge = (detail: string): never => {
    throw new ExtensionInstallFailure({
      code: "packageFileTooLarge",
      phase: "download",
      message: `Extension ${sizeLabel} exceeds ${options.limit} bytes.`,
      detail,
      source: url,
    });
  };
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > options.limit) {
    tooLarge(`${path} declares ${declared} bytes.`);
  }
  if (options.mode === "bytes") {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > options.limit) {
      tooLarge(`${path} is ${bytes.byteLength} bytes.`);
    }
    return { path, bytes };
  }
  const text = await readText(response, url, source);
  const bytes = utf8ByteLength(text);
  if (bytes > options.limit) {
    tooLarge(`${path} is ${bytes} bytes.`);
  }
  return { path, text };
}

/** Downloads one package file from the raw host and enforces its byte limit. */
async function downloadFile(
  source: GitHubPackageSource,
  commit: string,
  path: string,
  limit: number,
  kind: string,
): Promise<FetchedFile> {
  return downloadPackageFile(source, commit, path, {
    mode: "text",
    limit,
    kind,
  });
}

/** Requests a GitHub API document and parses it as JSON. */
async function githubJson<T>(
  url: string,
  phase: ExtensionInstallPhase,
  source: GitHubPackageSource,
): Promise<T> {
  const response = await request(url, phase, source, "application/vnd.github+json");
  const text = await readText(response, url, source);
  try {
    return JSON.parse(text) as T;
  } catch (cause) {
    throw new ExtensionInstallFailure({
      code: "httpError",
      phase,
      message: "GitHub returned a response that is not JSON.",
      detail: url,
      source: source.canonicalUrl,
      cause: errorMessage(cause),
    });
  }
}

/** Fetches one URL with the install timeout and maps failures to install phases. */
async function request(
  url: string,
  phase: ExtensionInstallPhase,
  source: GitHubPackageSource,
  accept: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  // Only safelisted headers are sent: the API and raw host both answer a
  // simple request, so no preflight can fail on a header they do not advertise.
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: accept },
      signal: controller.signal,
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    throw new ExtensionInstallFailure({
      code: timedOut ? "timeout" : "network",
      phase,
      message: timedOut
        ? "GitHub did not answer before the install timeout."
        : "The network request to GitHub failed.",
      detail: url,
      hint: "Check the connection, proxy, or GitHub availability and try again.",
      source: source.canonicalUrl,
      cause: errorMessage(error),
    });
  } finally {
    globalThis.clearTimeout(timer);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    const remaining = response.headers.get("x-ratelimit-remaining");
    const rateLimited = response.status === 429 || (response.status === 403 && remaining === "0");
    throw new ExtensionInstallFailure({
      code: rateLimited ? "rateLimited" : "httpError",
      phase,
      message: rateLimited
        ? "GitHub rate limit reached while resolving the Extension."
        : `GitHub returned HTTP ${response.status} for ${url}.`,
      detail: [response.statusText, body.slice(0, 400)].filter(Boolean).join(", "),
      hint: rateLimited
        ? "Wait for the rate-limit window to reset, or install from a downloaded package."
        : response.status === 404
          ? "Check that the repository, ref, and package path exist and are public."
          : undefined,
      source: source.canonicalUrl,
      status: response.status,
    });
  }
  return response;
}

/** Reads a response body, reporting an interrupted stream as a network failure. */
async function readText(
  response: Response,
  url: string,
  source: GitHubPackageSource,
): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    throw new ExtensionInstallFailure({
      code: "network",
      phase: "download",
      message: "The response body was interrupted while reading it.",
      detail: url,
      source: source.canonicalUrl,
      cause: errorMessage(error),
    });
  }
}

/** The manifest description in the active language, or an empty string. */
export function manifestDescription(manifest: MaterializedExtensionManifest): string {
  const text = resolveExtensionText(manifest.id, manifest.translations, {
    key: "description",
  });
  return text === "description" ? "" : text;
}
