/* eslint-disable max-lines -- discovery, package parsing, and live refresh share one host loader. */
/**
 * Loads Extension modules from the active host.
 *
 * Packaged roots and external directories arrive as source text and are handed
 * to the iframe sandbox; this loader never imports package code into the host.
 * It also owns the one-shot safe-mode pass and the startup evidence the failure
 * screen reports.
 */
import { invoke } from "@tauri-apps/api/core";
import {
  extensionRuntime,
  type ExtensionOperationResult,
  type ExtensionSource,
  type SandboxedExtensionLoader,
  type SandboxedExtensionSource,
  type TrustedExtensionManifest,
} from "../../core/extensions/extensionRuntime.ts";
import type { ExtensionAssetResolver } from "../../core/extensions/extensionContract.ts";
import {
  assetDataUrl,
  assetDimensions,
  assetMime,
  type AssetInfo,
  manifestAssetNames,
  manifestAssetPath,
  MAX_ASSET_BYTES,
  MAX_ASSET_TOTAL_BYTES,
} from "../../core/extensions/assets.ts";
import {
  clearExtensionBootMarker,
  consumeExtensionSafeModeRequest,
  EMPTY_EXTENSION_STARTUP_DIAGNOSTICS,
  isSafePackageFilePath,
  pruneRetiredExtensionPreferences,
  readExtensionBootMarker,
  summarizeExtensionStartup,
  writeExtensionBootMarker,
  type ExtensionStartupFailure,
} from "../../core/extensions/extensionRuntimeSupport.ts";
import { preferences } from "../../core/state/preferences.ts";
import { errorMessage } from "../../core/utils/errors.ts";
import { utf8ByteLength } from "../../core/utils/text.ts";
import {
  DEFAULT_ENABLED_BUILTIN_IDS,
  assetDigest,
  builtinTrustFingerprint,
  extensionFingerprint,
  matchesBuiltinTrust,
  type BuiltinTrustRecord,
} from "./extensionTrust.ts";
import {
  clearExtensionReview,
  extensionFileHash,
  setExtensionReview,
  type ExtensionReviewFile,
} from "./extensionReview.ts";
import {
  setExtensionStartupState,
  subscribeExtensionStartupState,
  type ExtensionSafeModeReason,
  type ExtensionStartupState,
} from "../../core/extensions/extensionStartupState.ts";
import {
  ANY_PACKAGE_CONTENT,
  ExtensionContentIndex,
  clearExtensionRemoved,
  clearStaleExtensionRemoved,
  createRefreshQueue,
  isExtensionRemoved,
  markExtensionRemoved,
  packageContentIdentity,
  planPortablePackageRead,
  resolvePortablePackageAfterTrust,
} from "./extensionReconciliation.ts";
import { listWebExtensionPackages, type StoredWebExtensionFile } from "./webExtensionStore.ts";

/** A package discovered in one of the desktop host's Extension roots. */
interface PackagedExtension {
  id: string;
  manifest: TrustedExtensionManifest;
  entry?: string;
  source: string;
  i18n?: unknown;
}

/** The host only reports roots it owns; anything unexpected is external. */
function extensionSource(value: string): ExtensionSource {
  return value === "resource" || value === "source" || value === "portable" || value === "installed"
    ? value
    : "portable";
}

/** A user-selected module whose source is evaluated only on consent. */
export interface DeferredExtensionModule {
  manifest: TrustedExtensionManifest;
  fingerprint: string;
  loadSource: SandboxedExtensionLoader;
}

const bundledJson = import.meta.glob<string>("../../assets/extensions/**/*.json", {
  query: "?raw",
  import: "default",
});
const bundledEntrySources = import.meta.glob<string>("../../assets/extensions/**/*.{js,mjs}", {
  query: "?raw",
  import: "default",
});
const bundledAssetUrls = import.meta.glob<string>(
  "../../assets/extensions/**/*.{png,jpg,jpeg,webp,gif,svg,avif,bmp}",
  { query: "?url", import: "default" },
);

const DEFAULT_I18N_FILE = "i18n.json";

/** Content identities recorded by the last successful registration per package. */
const extensionContent = new ExtensionContentIndex();

export type {
  ExtensionSafeModeReason,
  ExtensionStartupState,
} from "../../core/extensions/extensionStartupState.ts";

let startupState: ExtensionStartupState = Object.freeze({
  safeMode: false,
  reason: null,
  failures: EMPTY_EXTENSION_STARTUP_DIAGNOSTICS.failures,
  activations: EMPTY_EXTENSION_STARTUP_DIAGNOSTICS.activations,
});
let startupComplete = false;
/** True only between the start and end of one `loadPackagedExtensions()` pass. */
let startupPassActive = false;
/** In-flight startup or safe-mode exit pass shared by re-entrant callers. */
let startupPassPromise: Promise<void> | null = null;
let startupResults: ExtensionOperationResult[] = [];
let startupCaughtFailures: ExtensionStartupFailure[] = [];

/** Why the startup pass skipped Extension code, for the settings surface. */
export function getExtensionStartupState(): ExtensionStartupState {
  return startupState;
}

export { subscribeExtensionStartupState };

/** Keep the lightweight failure-screen mirror on the same evidence. */
function updateStartupState(next: ExtensionStartupState): void {
  startupState = next;
  setExtensionStartupState(next);
}

/** Record one operation result while the startup pass is collecting evidence. */
function recordStartupResult(result: ExtensionOperationResult): void {
  if (startupPassActive) {
    startupResults.push(result);
  }
}

/** Record a package load error the runtime did not turn into a result. */
function recordStartupFailure(failure: ExtensionStartupFailure): void {
  if (startupPassActive) {
    startupCaughtFailures.push(failure);
  }
}

/** Freeze one caught failure into the same shape as runtime-derived evidence. */
function caughtStartupFailure(
  id: string,
  name: string | undefined,
  version: string | undefined,
  message: string,
): ExtensionStartupFailure {
  return Object.freeze({
    id,
    name: name ?? id,
    version: version ?? "",
    message,
  });
}

/** Rebuild the startup evidence from the collected results and runtime snapshots. */
function publishStartupDiagnostics(): void {
  const summarized = summarizeExtensionStartup(startupResults, extensionRuntime.list());
  const failures = [...summarized.failures];
  for (const failure of startupCaughtFailures) {
    if (!failures.some((existing) => existing.id === failure.id)) {
      failures.push(failure);
    }
  }
  updateStartupState(
    Object.freeze({
      safeMode: startupState.safeMode,
      reason: startupState.reason,
      failures: Object.freeze(failures),
      activations: summarized.activations,
    }),
  );
}

/** Clear the evidence before one startup pass begins. */
function resetStartupDiagnostics(): void {
  startupResults = [];
  startupCaughtFailures = [];
  updateStartupState(
    Object.freeze({
      safeMode: false,
      reason: null,
      failures: EMPTY_EXTENSION_STARTUP_DIAGNOSTICS.failures,
      activations: EMPTY_EXTENSION_STARTUP_DIAGNOSTICS.activations,
    }),
  );
}

/** Resolves the one declared package file without accepting filesystem syntax. */
export function resolvePackageFile(manifest: TrustedExtensionManifest, field: "i18n"): string {
  const value = (manifest as unknown as Record<string, unknown>)[field];
  const path = value === undefined ? DEFAULT_I18N_FILE : value;
  if (typeof path !== "string" || !isSafePackageFilePath(path)) {
    throw new Error(
      `Extension ${manifest.id} has an invalid ${field} path: ${typeof path === "string" ? path : String(path)}`,
    );
  }
  return path;
}

/** Applies file translations before the runtime considers deprecated inline text. */
export function withPackageTranslations(
  manifest: TrustedExtensionManifest,
  fileTranslations: unknown,
): TrustedExtensionManifest {
  if (fileTranslations === undefined) {
    return manifest;
  }
  if (manifest.translations !== undefined) {
    console.warn(
      `[redux.extensions] ${manifest.id} declares both an i18n file and inline translations; using the file`,
    );
  }
  return {
    ...manifest,
    translations: fileTranslations as TrustedExtensionManifest["translations"],
  };
}

/** Whether the page runs inside the Tauri host. */
function isTauri(): boolean {
  return "__TAURI_INTERNALS__" in window;
}

/** Parses manifest JSON text into the trusted manifest shape. */
function manifestFromText(text: string): TrustedExtensionManifest {
  return JSON.parse(text) as TrustedExtensionManifest;
}

/** Version and fingerprint of one shipped package, used to verify built-ins. */
type BundledTrust = BuiltinTrustRecord;

let bundledTrustPromise: Promise<Map<string, BundledTrust>> | null = null;

/** The shipped packages are the allowlist; their canonical bytes are the key. */
function bundledTrust(): Promise<Map<string, BundledTrust>> {
  bundledTrustPromise ??= (async () => {
    const trust = new Map<string, BundledTrust>();
    for (const [manifestPath, loadManifest] of Object.entries(bundledJson)) {
      if (!manifestPath.endsWith("/manifest.json")) {
        continue;
      }
      try {
        const manifestRaw = await loadManifest();
        const manifest = manifestFromText(manifestRaw);
        const translations = await bundledTranslations(manifest, manifestPath);
        const entryPath =
          manifest.entry === undefined
            ? undefined
            : manifestPath.replace(/manifest\.json$/, manifest.entry);
        const entrySource =
          entryPath === undefined ? undefined : await bundledEntrySources[entryPath]?.();
        if (entryPath !== undefined && entrySource === undefined) {
          continue;
        }
        const assets = bundledAssetResolver(manifest, manifestPath);
        trust.set(manifest.id, {
          version: manifest.version,
          fingerprint: await builtinTrustFingerprint(
            manifest,
            translations?.value,
            entrySource,
            await resolverDigest(assets),
          ),
        });
      } catch (error) {
        console.warn("[redux.extensions] unable to fingerprint a bundled package", error);
      }
    }
    return trust;
  })();
  return bundledTrustPromise;
}

/** Parsed and raw translations of a bundled package. */
interface BundledTranslations {
  value: unknown;
  raw: string;
}

/** Loads and parses a bundled package's declared translation file. */
async function bundledTranslations(
  manifest: TrustedExtensionManifest,
  manifestPath: string,
): Promise<BundledTranslations | undefined> {
  const path = resolvePackageFile(manifest, "i18n");
  const packagePath = manifestPath.replace(/manifest\.json$/, "");
  const translationPath = `${packagePath}${path}`;
  const loadRaw = bundledJson[translationPath];
  if (!loadRaw) {
    if ((manifest as unknown as Record<string, unknown>).i18n === undefined) {
      return undefined;
    }
    throw new Error(`Extension ${manifest.id} i18n file is missing: ${path}`);
  }
  const raw = await loadRaw();
  if (utf8ByteLength(raw) > 256 * 1024) {
    throw new Error(`Extension ${manifest.id} i18n file is too large: ${path}`);
  }
  try {
    return { value: JSON.parse(raw) as unknown, raw };
  } catch (error) {
    throw new Error(
      `Extension ${manifest.id} i18n file is invalid JSON: ${path} (${errorMessage(error)})`,
      { cause: error },
    );
  }
}

/** Read one bundled asset through its Vite URL and return a data URL. */
function bundledAssetResolver(
  manifest: TrustedExtensionManifest,
  manifestPath: string,
): ExtensionAssetResolver | undefined {
  const names = manifestAssetNames(manifest);
  if (!names.length) {
    return undefined;
  }
  const base = manifestPath.replace(/manifest\.json$/, "");
  const cache = new Map<string, Promise<Uint8Array>>();
  let totalBytes = 0;
  const read = (name: string): Promise<Uint8Array> => {
    const relative = manifestAssetPath(manifest, name);
    if (!relative) {
      return Promise.reject(new Error(`Unknown Extension asset: ${name}`));
    }
    const cached = cache.get(relative);
    if (cached) {
      return cached;
    }
    const load = bundledAssetUrls[`${base}${relative}`];
    if (!load) {
      return Promise.reject(new Error(`Extension asset is missing: ${relative}`));
    }
    const pending = (async () => {
      const url = await load();
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Extension asset could not be read: ${relative}`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (
        bytes.byteLength > MAX_ASSET_BYTES ||
        totalBytes + bytes.byteLength > MAX_ASSET_TOTAL_BYTES
      ) {
        throw new Error(`Extension asset is too large: ${relative}`);
      }
      totalBytes += bytes.byteLength;
      return bytes;
    })();
    cache.set(relative, pending);
    return pending;
  };
  return {
    names,
    read,
    async url(name: string) {
      const relative = manifestAssetPath(manifest, name);
      if (!relative) {
        throw new Error(`Unknown Extension asset: ${name}`);
      }
      return assetDataUrl(relative, await read(name));
    },
    async info(name: string) {
      const relative = manifestAssetPath(manifest, name);
      if (!relative) {
        throw new Error(`Unknown Extension asset: ${name}`);
      }
      return packageAssetInfo(manifest, name, relative, await read(name));
    },
  };
}

/** Build the bridge-safe metadata for one declared asset. */
function packageAssetInfo(
  manifest: TrustedExtensionManifest,
  name: string,
  relative: string,
  bytes: Uint8Array,
): AssetInfo {
  const dimensions = assetDimensions(relative, bytes);
  return {
    name,
    type: assetMime(relative),
    bytes: bytes.byteLength,
    width: dimensions?.width ?? null,
    height: dimensions?.height ?? null,
    atlas: manifest.assetMetadata?.[name] ?? null,
  };
}

/** Read one installed or portable asset through the native host. */
function nativeAssetResolver(
  id: string,
  manifest: TrustedExtensionManifest,
): ExtensionAssetResolver | undefined {
  const names = manifestAssetNames(manifest);
  if (!names.length) {
    return undefined;
  }
  const cache = new Map<string, Promise<Uint8Array>>();
  let totalBytes = 0;
  const read = (name: string): Promise<Uint8Array> => {
    const relative = manifestAssetPath(manifest, name);
    if (!relative) {
      return Promise.reject(new Error(`Unknown Extension asset: ${name}`));
    }
    const cached = cache.get(relative);
    if (cached) {
      return cached;
    }
    const pending = (async () => {
      const response = await invoke<ArrayBuffer | number[]>("read_extension_asset", {
        id,
        path: relative,
      });
      const bytes =
        response instanceof ArrayBuffer ? new Uint8Array(response) : Uint8Array.from(response);
      if (
        bytes.byteLength > MAX_ASSET_BYTES ||
        totalBytes + bytes.byteLength > MAX_ASSET_TOTAL_BYTES
      ) {
        throw new Error(`Extension asset is too large: ${relative}`);
      }
      totalBytes += bytes.byteLength;
      return bytes;
    })();
    cache.set(relative, pending);
    return pending;
  };
  return {
    names,
    read,
    async url(name: string) {
      const relative = manifestAssetPath(manifest, name);
      if (!relative) {
        throw new Error(`Unknown Extension asset: ${name}`);
      }
      return assetDataUrl(relative, await read(name));
    },
    async info(name: string) {
      const relative = manifestAssetPath(manifest, name);
      if (!relative) {
        throw new Error(`Unknown Extension asset: ${name}`);
      }
      return packageAssetInfo(manifest, name, relative, await read(name));
    },
  };
}

/** Read one persisted browser asset without exposing package bytes to the host UI. */
function webAssetResolver(
  manifest: TrustedExtensionManifest,
  files: readonly StoredWebExtensionFile[],
): ExtensionAssetResolver | undefined {
  const names = manifestAssetNames(manifest);
  if (!names.length) {
    return undefined;
  }
  const byPath = new Map(files.map((file) => [file.path, file]));
  const cache = new Map<string, Promise<Uint8Array>>();
  let totalBytes = 0;
  const read = (name: string): Promise<Uint8Array> => {
    const relative = manifestAssetPath(manifest, name);
    if (!relative) {
      return Promise.reject(new Error(`Unknown Extension asset: ${name}`));
    }
    const cached = cache.get(relative);
    if (cached) {
      return cached;
    }
    const file = byPath.get(relative);
    if (!file) {
      return Promise.reject(new Error(`Extension asset is missing: ${relative}`));
    }
    const pending = Promise.resolve().then(() => {
      const bytes =
        file.base64 === undefined
          ? new TextEncoder().encode(file.text ?? "")
          : Uint8Array.from(atob(file.base64), (character) => character.charCodeAt(0));
      if (
        bytes.byteLength > MAX_ASSET_BYTES ||
        totalBytes + bytes.byteLength > MAX_ASSET_TOTAL_BYTES
      ) {
        throw new Error(`Extension asset is too large: ${relative}`);
      }
      totalBytes += bytes.byteLength;
      return bytes;
    });
    cache.set(relative, pending);
    return pending;
  };
  return {
    names,
    read,
    async url(name: string) {
      const relative = manifestAssetPath(manifest, name);
      if (!relative) {
        throw new Error(`Unknown Extension asset: ${name}`);
      }
      return assetDataUrl(relative, await read(name));
    },
    async info(name: string) {
      const relative = manifestAssetPath(manifest, name);
      if (!relative) {
        throw new Error(`Unknown Extension asset: ${name}`);
      }
      return packageAssetInfo(manifest, name, relative, await read(name));
    },
  };
}

/** Hash every asset resolved by one package resolver. */
async function resolverDigest(
  resolver: ExtensionAssetResolver | undefined,
): Promise<string | undefined> {
  if (!resolver) {
    return undefined;
  }
  const entries: { name: string; bytes: Uint8Array }[] = [];
  for (const name of resolver.names) {
    entries.push({ name, bytes: await resolver.read(name) });
  }
  return entries.length ? assetDigest(entries) : undefined;
}

/** Records the package files the consent dialog will display. */
async function registerReview(
  manifest: TrustedExtensionManifest,
  source: ExtensionSource,
  sourceLabel: string | null,
  fingerprint: string | null,
  files: readonly { path: string; text: string }[],
): Promise<void> {
  const reviewed: ExtensionReviewFile[] = await Promise.all(
    files.map(async (file) => ({
      path: file.path,
      bytes: utf8ByteLength(file.text),
      hash: await extensionFileHash(file.text),
      text: file.text,
    })),
  );
  setExtensionReview({
    id: manifest.id,
    source,
    sourceLabel,
    fingerprint,
    files: reviewed,
  });
}

/**
 * Enable a verified default built-in package on startup.
 *
 * Verified built-ins are host-owned and read-only, so a stale persisted
 * disable flag (for example from an earlier failed activation or emergency
 * recovery) never locks them out permanently.
 */
async function enableDefaultBuiltin(manifest: TrustedExtensionManifest): Promise<void> {
  if (!DEFAULT_ENABLED_BUILTIN_IDS.has(manifest.id)) {
    return;
  }
  const result = await extensionRuntime.enableAsync(manifest.id, true);
  if (!result.ok) {
    recordStartupFailure(
      caughtStartupFailure(manifest.id, manifest.name, manifest.version, result.reason),
    );
    console.error("[redux.extensions] unable to enable a default built-in", result);
  }
}

/**
 * Registers every bundled package and, unless this is a safe-mode metadata
 * pass, enables the default built-ins for this version.
 */
async function loadBundledExtensions(enableDefaults = true): Promise<void> {
  const trust = await bundledTrust();
  for (const [manifestPath, loadManifest] of Object.entries(bundledJson)) {
    if (!manifestPath.endsWith("/manifest.json")) {
      continue;
    }
    let manifest: TrustedExtensionManifest | undefined;
    try {
      const manifestRaw = await loadManifest();
      const parsedManifest = manifestFromText(manifestRaw);
      if (!parsedManifest) {
        throw new Error("Bundled Extension manifest is empty");
      }
      manifest = parsedManifest;
      const translations = await bundledTranslations(parsedManifest, manifestPath);
      const translationValue = translations?.value;
      const translationRaw = translations?.raw;
      const assets = bundledAssetResolver(manifest, manifestPath);
      const assetsDigest = await resolverDigest(assets);
      const identity = packageContentIdentity(manifest, translationValue, assetsDigest);
      const entryPath =
        manifest.entry === undefined
          ? undefined
          : manifestPath.replace(/manifest\.json$/, manifest.entry);
      const entrySource =
        entryPath === undefined ? undefined : await bundledEntrySources[entryPath]?.();
      if (entryPath !== undefined && entrySource === undefined) {
        throw new Error(`Extension entry source is missing: ${manifest.id}`);
      }
      const fingerprint = await extensionFingerprint(
        manifestRaw,
        translationRaw,
        entrySource,
        assetsDigest,
      );
      const expected = trust.get(manifest.id);
      const verifiedBuiltin = matchesBuiltinTrust(
        expected,
        manifest.version,
        await builtinTrustFingerprint(manifest, translationValue, entrySource, assetsDigest),
      );
      if (verifiedBuiltin) {
        clearExtensionRemoved(preferences, manifest.id);
      } else {
        if (isExtensionRemoved(preferences, manifest.id, identity)) {
          // A browser bundled package removed from the list stays hidden until its
          // manifest bytes change.
          continue;
        }
        clearStaleExtensionRemoved(preferences, manifest.id, identity);
      }
      const manifestId = manifest.id;
      const existing = extensionRuntime.list().find((entry) => entry.manifest.id === manifestId);
      if (existing) {
        if (
          existing.verifiedBuiltin &&
          verifiedBuiltin &&
          enableDefaults &&
          existing.status !== "enabled"
        ) {
          await enableDefaultBuiltin(manifest);
        }
        continue;
      }
      await registerReview(manifest, "bundled", null, fingerprint, [
        { path: "manifest.json", text: manifestRaw },
        ...(translationRaw === undefined
          ? []
          : [
              {
                path: resolvePackageFile(manifest, "i18n"),
                text: translationRaw,
              },
            ]),
        ...(entryPath === undefined
          ? []
          : [{ path: manifest.entry ?? "", text: entrySource ?? "" }]),
      ]);
      const reviewedManifest = withPackageTranslations(manifest, translationValue);
      const result = extensionRuntime.loadManifest(
        reviewedManifest,
        entrySource === undefined
          ? undefined
          : async () => ({
              source: entrySource,
              translations: translationValue as SandboxedExtensionSource["translations"],
              assets,
            }),
        { fingerprint, source: "bundled", verifiedBuiltin },
      );
      if (!result.ok) {
        recordStartupFailure(
          caughtStartupFailure(manifest.id, manifest.name, manifest.version, result.reason),
        );
        console.error("[redux.extensions] unable to register bundled metadata", result);
        continue;
      }
      extensionContent.remember(manifest.id, identity);
      if (verifiedBuiltin && enableDefaults) {
        await enableDefaultBuiltin(manifest);
      }
    } catch (error) {
      // One malformed package must not stop the remaining built-ins.
      if (manifest) {
        recordStartupFailure(
          caughtStartupFailure(manifest.id, manifest.name, manifest.version, errorMessage(error)),
        );
      }
      console.error(`[redux.extensions] unable to load bundled package ${manifestPath}`, error);
    }
  }
}

/** Unload one package whose removal won a race with an in-flight discovery pass. */
function unloadRemovedPortablePackage(extensionId: string): void {
  extensionRuntime.suspendDependents(extensionId, `Dependency ${extensionId} was removed`);
  const unloaded = extensionRuntime.unload(extensionId);
  if (unloaded.ok) {
    clearExtensionReview(extensionId);
    extensionContent.forget(extensionId);
  }
}

/**
 * Registers packages found in the host's writable roots, reloading changed ones
 * on refresh. `enableDefaults` is false during a safe-mode metadata pass.
 */
async function loadPortableExtensions(
  skipExisting = false,
  forceIds: readonly string[] = [],
  enableDefaults = true,
  preloadedPackages?: readonly PackagedExtension[],
): Promise<void> {
  const packages = preloadedPackages ?? (await invoke<PackagedExtension[]>("list_extensions"));
  const trust = await bundledTrust();
  for (const packaged of packages) {
    try {
      const assets = nativeAssetResolver(packaged.id, packaged.manifest);
      const assetsDigest = await resolverDigest(assets);
      const identity = packageContentIdentity(packaged.manifest, packaged.i18n, assetsDigest);
      const existing = extensionRuntime
        .list()
        .find((entry) => entry.manifest.id === packaged.manifest.id);
      const source = extensionSource(packaged.source);
      const expected = trust.get(packaged.manifest.id);
      const canVerifyBuiltin =
        (source === "bundled" || source === "resource" || source === "source") &&
        expected !== undefined;
      const readPlan = planPortablePackageRead(extensionContent, preferences, {
        id: packaged.manifest.id,
        identity,
        existing,
        skipExisting,
        force: forceIds.includes(packaged.manifest.id),
        canVerifyBuiltin,
      });
      if (readPlan.kind === "clear-removed-and-skip") {
        clearExtensionRemoved(preferences, packaged.manifest.id);
        continue;
      }
      if (readPlan.kind === "unload-removed") {
        // A removal that raced an in-flight poll must still win for non-builtins.
        unloadRemovedPortablePackage(packaged.manifest.id);
        continue;
      }
      if (readPlan.kind === "skip") {
        continue;
      }
      const manifestRaw = JSON.stringify(packaged.manifest);
      const translationRaw =
        packaged.i18n === undefined ? undefined : JSON.stringify(packaged.i18n);
      const manifest = withPackageTranslations(packaged.manifest, packaged.i18n);
      const entryBytes =
        packaged.entry === undefined
          ? undefined
          : await invoke<ArrayBuffer | number[]>("read_extension_entry", {
              id: packaged.id,
            });
      const entryData =
        entryBytes === undefined
          ? undefined
          : entryBytes instanceof ArrayBuffer
            ? new Uint8Array(entryBytes)
            : new Uint8Array(entryBytes);
      const entryText = entryData === undefined ? undefined : new TextDecoder().decode(entryData);
      const verifiedBuiltin =
        canVerifyBuiltin &&
        matchesBuiltinTrust(
          expected,
          manifest.version,
          await builtinTrustFingerprint(packaged.manifest, packaged.i18n, entryText, assetsDigest),
        );
      const decision = resolvePortablePackageAfterTrust(preferences, {
        id: manifest.id,
        identity,
        existing: existing !== undefined,
        action: readPlan.action,
        verifiedBuiltin,
      });
      if (decision.kind === "reject-unverified-builtin") {
        // A writable source/portable root must never impersonate a built-in id.
        console.warn(
          `[redux.extensions] ignored unverified package claiming a built-in id: ${manifest.id}`,
        );
        continue;
      }
      if (decision.kind === "unload-removed") {
        unloadRemovedPortablePackage(manifest.id);
        continue;
      }
      if (decision.kind === "skip") {
        continue;
      }
      if (decision.kind === "reload") {
        // A dependency replacement must not leave enabled dependents running
        // against an unloaded package. They keep their persisted enabled flag
        // and return through restorePersisted once the dependency is back.
        extensionRuntime.suspendDependents(manifest.id);
        const unloaded = extensionRuntime.unload(manifest.id);
        if (!unloaded.ok) {
          console.error("[redux.extensions] unable to reload packaged Extension", unloaded);
          continue;
        }
        clearExtensionReview(manifest.id);
        extensionContent.forget(manifest.id);
      }
      const fingerprint = await extensionFingerprint(
        manifestRaw,
        translationRaw,
        entryData,
        assetsDigest,
      );
      await registerReview(manifest, source, packaged.id, fingerprint, [
        { path: "manifest.json", text: manifestRaw },
        ...(translationRaw === undefined
          ? []
          : [
              {
                path: resolvePackageFile(manifest, "i18n"),
                text: translationRaw,
              },
            ]),
        ...(packaged.entry === undefined ? [] : [{ path: packaged.entry, text: entryText ?? "" }]),
      ]);
      const result = extensionRuntime.loadManifest(
        manifest,
        entryText === undefined
          ? undefined
          : // Hand the consented bytes to the sandbox; the entry is not re-read at
            // activation. Even a verified built-in stays deferred until enable.
            async () => ({
              source: entryText,
              translations: packaged.i18n as SandboxedExtensionSource["translations"],
              assets,
            }),
        { fingerprint, source, verifiedBuiltin },
      );
      if (!result.ok) {
        recordStartupFailure(
          caughtStartupFailure(manifest.id, manifest.name, manifest.version, result.reason),
        );
        console.error("[redux.extensions] unable to register packaged metadata", result);
        continue;
      }
      extensionContent.remember(manifest.id, identity);
      if (verifiedBuiltin && enableDefaults) {
        await enableDefaultBuiltin(manifest);
      }
    } catch (error) {
      // A malformed or unreadable package is isolated to its own row.
      const manifest = packaged.manifest as TrustedExtensionManifest | null | undefined;
      recordStartupFailure(
        caughtStartupFailure(
          typeof manifest?.id === "string" ? manifest.id : packaged.id,
          typeof manifest?.name === "string" ? manifest.name : undefined,
          typeof manifest?.version === "string" ? manifest.version : undefined,
          errorMessage(error),
        ),
      );
      console.error(`[redux.extensions] unable to load packaged Extension ${packaged.id}`, error);
    }
  }
}

/** Register packages persisted by the browser host and restore their consented state. */
async function loadWebExtensions(
  skipExisting = false,
  forceIds: readonly string[] = [],
): Promise<void> {
  const packages = await listWebExtensionPackages();
  const present = new Set(packages.map((packaged) => packaged.id));
  for (const snapshot of extensionRuntime.list()) {
    if (snapshot.source !== "installed" || present.has(snapshot.manifest.id)) {
      continue;
    }
    extensionRuntime.suspendDependents(
      snapshot.manifest.id,
      `Dependency ${snapshot.manifest.id} is missing from browser storage`,
    );
    const unloaded = extensionRuntime.unload(snapshot.manifest.id);
    if (unloaded.ok) {
      clearExtensionReview(snapshot.manifest.id);
      extensionContent.forget(snapshot.manifest.id);
    }
  }
  for (const packaged of packages) {
    try {
      const manifest = packaged.manifest as TrustedExtensionManifest;
      const assets = webAssetResolver(manifest, packaged.files);
      const assetsDigest = await resolverDigest(assets);
      const identity = packageContentIdentity(manifest, packaged.i18nText, assetsDigest);
      const existing = extensionRuntime.list().find((entry) => entry.manifest.id === packaged.id);
      const removed = isExtensionRemoved(preferences, packaged.id, identity);
      const action = extensionContent.reconcile(packaged.id, identity, {
        existing: existing !== undefined,
        userManaged: existing?.source === "installed",
        skipExisting,
        force: forceIds.includes(packaged.id),
        removed,
      });
      if (action === "skip") {
        continue;
      }
      if (action === "reload" && existing) {
        extensionRuntime.suspendDependents(packaged.id);
        const unloaded = extensionRuntime.unload(packaged.id);
        if (!unloaded.ok) {
          console.error("[redux.extensions] unable to reload browser Extension", unloaded);
          continue;
        }
        clearExtensionReview(packaged.id);
        extensionContent.forget(packaged.id);
      }
      if (removed) {
        continue;
      }
      const i18nValue =
        packaged.i18nText === null
          ? undefined
          : (JSON.parse(packaged.i18nText) as SandboxedExtensionSource["translations"]);
      await registerReview(manifest, "installed", packaged.source, packaged.fingerprint, [
        { path: "manifest.json", text: packaged.manifestText },
        ...(packaged.i18nPath === null || packaged.i18nText === null
          ? []
          : [{ path: packaged.i18nPath, text: packaged.i18nText }]),
        ...(packaged.entryPath === null || packaged.entryText === null
          ? []
          : [{ path: packaged.entryPath, text: packaged.entryText }]),
      ]);
      const result = extensionRuntime.loadManifest(
        withPackageTranslations(manifest, i18nValue),
        packaged.entryText === null
          ? undefined
          : async () => ({
              source: packaged.entryText ?? "",
              translations: i18nValue,
              assets,
            }),
        {
          fingerprint: packaged.fingerprint,
          source: "installed",
          sourceLabel: packaged.source,
          verifiedBuiltin: false,
        },
      );
      if (!result.ok) {
        recordStartupFailure(
          caughtStartupFailure(manifest.id, manifest.name, manifest.version, result.reason),
        );
        continue;
      }
      extensionContent.remember(packaged.id, identity);
    } catch (error) {
      recordStartupFailure(
        caughtStartupFailure(
          packaged.id,
          packaged.manifest.name,
          packaged.manifest.version,
          errorMessage(error),
        ),
      );
      console.error(`[redux.extensions] unable to load browser Extension ${packaged.id}`, error);
    }
  }
}

/** Advances past whitespace and JavaScript comments. */
function skipTrivia(source: string, start: number): number {
  let index = start;
  while (index < source.length) {
    if (/\s/.test(source[index])) {
      index += 1;
      continue;
    }
    if (source.startsWith("//", index)) {
      const end = source.indexOf("\n", index + 2);
      index = end < 0 ? source.length : end + 1;
      continue;
    }
    if (source.startsWith("/*", index)) {
      const end = source.indexOf("*/", index + 2);
      if (end < 0) {
        throw new Error("Extension metadata contains an unterminated comment");
      }
      index = end + 2;
      continue;
    }
    break;
  }
  return index;
}

/** Reads one quoted string literal and its escape sequences. */
function parseString(source: string, start: number): { value: string; next: number } {
  const quote = source[start];
  let value = "";
  let index = start + 1;
  while (index < source.length) {
    const character = source[index++];
    if (character === quote) {
      return { value, next: index };
    }
    if (character !== "\\") {
      value += character;
      continue;
    }
    if (index >= source.length) {
      break;
    }
    const escaped = source[index++];
    const escapes: Record<string, string> = {
      b: "\b",
      f: "\f",
      n: "\n",
      r: "\r",
      t: "\t",
      v: "\v",
      "0": "\0",
    };
    if (escaped === "x" || escaped === "u") {
      const length = escaped === "x" ? 2 : 4;
      const digits = source.slice(index, index + length);
      if (!new RegExp(`^[0-9a-fA-F]{${length}}$`).test(digits)) {
        throw new Error("Extension metadata contains an invalid string escape");
      }
      value += String.fromCodePoint(parseInt(digits, 16));
      index += length;
    } else {
      value += escapes[escaped] ?? escaped;
    }
  }
  throw new Error("Extension metadata contains an unterminated string");
}

/** Reads a static JSON-like literal without evaluating package code. */
function parseStaticValue(source: string, start: number): { value: unknown; next: number } {
  const index = skipTrivia(source, start);
  const character = source[index];
  if (character === '"' || character === "'") {
    return parseString(source, index);
  }
  if (character === "{") {
    const value: Record<string, unknown> = {};
    let next = skipTrivia(source, index + 1);
    if (source[next] === "}") {
      return { value, next: next + 1 };
    }
    while (next < source.length) {
      next = skipTrivia(source, next);
      let key: string;
      if (source[next] === '"' || source[next] === "'") {
        const parsed = parseString(source, next);
        key = parsed.value;
        next = parsed.next;
      } else {
        const match = /^[A-Za-z_$][\w$]*/.exec(source.slice(next));
        if (!match) {
          throw new Error("Extension metadata has a non-static object key");
        }
        key = match[0];
        next += key.length;
      }
      next = skipTrivia(source, next);
      if (source[next] !== ":") {
        throw new Error("Extension metadata object is missing a colon");
      }
      const parsed = parseStaticValue(source, next + 1);
      value[key] = parsed.value;
      next = skipTrivia(source, parsed.next);
      if (source[next] === "}") {
        return { value, next: next + 1 };
      }
      if (source[next] !== ",") {
        throw new Error("Extension metadata object is missing a comma");
      }
      next = skipTrivia(source, next + 1);
      if (source[next] === "}") {
        return { value, next: next + 1 };
      }
    }
    throw new Error("Extension metadata object is unterminated");
  }
  if (character === "[") {
    const value: unknown[] = [];
    let next = skipTrivia(source, index + 1);
    if (source[next] === "]") {
      return { value, next: next + 1 };
    }
    while (next < source.length) {
      const parsed = parseStaticValue(source, next);
      value.push(parsed.value);
      next = skipTrivia(source, parsed.next);
      if (source[next] === "]") {
        return { value, next: next + 1 };
      }
      if (source[next] !== ",") {
        throw new Error("Extension metadata array is missing a comma");
      }
      next = skipTrivia(source, next + 1);
      if (source[next] === "]") {
        return { value, next: next + 1 };
      }
    }
    throw new Error("Extension metadata array is unterminated");
  }
  const token = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(index));
  if (token) {
    return { value: Number(token[0]), next: index + token[0].length };
  }
  for (const [literal, value] of [
    ["true", true],
    ["false", false],
    ["null", null],
  ] as const) {
    if (source.startsWith(literal, index)) {
      return { value, next: index + literal.length };
    }
  }
  throw new Error("Extension metadata must be a static literal");
}

/** Finds the entry's static `manifest` object without importing the module. */
function readStaticManifest(source: string): TrustedExtensionManifest {
  let index = 0;
  while (index < source.length) {
    index = skipTrivia(source, index);
    if (index >= source.length) {
      break;
    }
    if (source[index] === '"' || source[index] === "'" || source[index] === "`") {
      index = parseString(source, index).next;
      continue;
    }
    const match = /^[A-Za-z_$][\w$]*/.exec(source.slice(index));
    if (!match) {
      index += 1;
      continue;
    }
    index += match[0].length;
    const afterName = skipTrivia(source, index);
    if (match[0] !== "manifest" || source[afterName] !== ":") {
      continue;
    }
    const parsed = parseStaticValue(source, afterName + 1);
    if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
      throw new Error("Extension manifest must be a static object");
    }
    return parsed.value as TrustedExtensionManifest;
  }
  throw new Error("Extension entry must expose a static manifest object");
}

/** Read a user module's manifest without importing or evaluating its code. */
export async function readUserExtension(file: File): Promise<DeferredExtensionModule> {
  const sourceText = await file.text();
  const manifest = readStaticManifest(sourceText);
  const fingerprint = await extensionFingerprint(JSON.stringify(manifest), undefined, sourceText);
  return {
    manifest,
    fingerprint,
    loadSource: async () => ({ source: sourceText }),
  };
}

/**
 * Loads metadata first, then restores only entries already confirmed and enabled.
 *
 * A boot marker wraps the evaluation pass: if an entry hangs or the process is
 * killed, the next launch skips all Extension code and leaves the editor usable.
 * The desktop host can also set the flag through `--extensions-off` or its native
 * watchdog. A one-shot request from the startup failure screen is consumed here
 * and keeps the pass metadata-only.
 */
export function loadPackagedExtensions(): Promise<void> {
  if (startupPassPromise || startupPassActive) {
    return startupPassPromise ?? Promise.resolve();
  }
  const previousSafeMode = startupState.safeMode;
  const previousSafeReason = startupState.reason;
  startupPassActive = true;
  const pass = (async () => {
    try {
      resetStartupDiagnostics();
      pruneRetiredExtensionPreferences(preferences);
      const parameters = new URL(location.href).searchParams;
      // `mods=off` is the legacy spelling of the `extensions=off` safe-mode switch.
      const querySafe = parameters.get("extensions") === "off" || parameters.get("mods") === "off";
      let flagSafe = false;
      if (isTauri()) {
        try {
          flagSafe = await invoke<boolean>("extension_safe_mode");
        } catch {
          flagSafe = false;
        }
      }
      const requested = consumeExtensionSafeModeRequest(preferences) !== null;
      const interrupted = readExtensionBootMarker(preferences) !== null;
      // First match wins: URL, host flag, one-shot request, then the unfinished
      // pass. A retry inside a safe-mode launch stays safe even after the request
      // has been consumed; a page reload starts a new pass with the request gone.
      const reason: ExtensionSafeModeReason = querySafe
        ? "query"
        : flagSafe
          ? "flag"
          : requested
            ? "request"
            : interrupted
              ? "interrupted"
              : previousSafeMode
                ? previousSafeReason
                : null;
      if (reason) {
        updateStartupState(
          Object.freeze({
            safeMode: true,
            reason,
            failures: EMPTY_EXTENSION_STARTUP_DIAGNOSTICS.failures,
            activations: EMPTY_EXTENSION_STARTUP_DIAGNOSTICS.activations,
          }),
        );
        clearExtensionBootMarker(preferences);
        void preferences.flush();
        document.documentElement.dataset.extensionSafeMode = reason;
        try {
          // Metadata only: Settings → Extensions must still list packages so the
          // user can disable the one that broke the previous launch. No entry is
          // evaluated and no default built-in is enabled.
          if (isTauri()) {
            await loadPortableExtensions(false, [], false);
          } else {
            await loadBundledExtensions(false);
            await loadWebExtensions(false, []);
          }
        } catch (error) {
          console.error(
            "Unable to register Extension metadata while all Extensions are disabled",
            error,
          );
        }
        console.warn(
          "[redux.extensions] all Extensions disabled: metadata only; no Extension code was evaluated",
        );
        return;
      }

      updateStartupState(
        Object.freeze({
          safeMode: false,
          reason: null,
          failures: EMPTY_EXTENSION_STARTUP_DIAGNOSTICS.failures,
          activations: EMPTY_EXTENSION_STARTUP_DIAGNOSTICS.activations,
        }),
      );
      writeExtensionBootMarker("startup", preferences);
      try {
        if (isTauri()) {
          await loadPortableExtensions();
        } else {
          await loadBundledExtensions();
          await loadWebExtensions();
        }
        for (const result of await extensionRuntime.restorePersisted()) {
          recordStartupResult(result);
        }
      } catch (error) {
        console.error("Unable to load packaged Extensions", error);
      }
    } finally {
      publishStartupDiagnostics();
      clearExtensionBootMarker(preferences);
      void preferences.flush();
      startupComplete = true;
      startupPassActive = false;
    }
  })().finally(() => {
    if (startupPassPromise === pass) {
      startupPassPromise = null;
    }
  });
  startupPassPromise = pass;
  return pass;
}

/**
 * Leave safe mode for the current session and run a normal Extension startup pass.
 *
 * Clears the safe-mode state and boot marker, re-enables verified built-ins, and
 * restores persisted user-managed packages without requiring an application restart.
 */
export function exitExtensionSafeMode(): Promise<void> {
  if (startupPassPromise || startupPassActive) {
    return startupPassPromise ?? Promise.resolve();
  }
  if (!startupState.safeMode) {
    return Promise.resolve();
  }
  startupPassActive = true;
  const pass = (async () => {
    try {
      clearExtensionBootMarker(preferences);
      void preferences.flush();
      delete document.documentElement.dataset.extensionSafeMode;
      resetStartupDiagnostics();
      writeExtensionBootMarker("startup", preferences);
      if (isTauri()) {
        await loadPortableExtensions(true, [], true);
      } else {
        await loadBundledExtensions(true);
        await loadWebExtensions(true, []);
      }
      for (const snapshot of extensionRuntime.list()) {
        if (snapshot.verifiedBuiltin && snapshot.status !== "enabled") {
          await enableDefaultBuiltin(snapshot.manifest);
        }
      }
      for (const result of await extensionRuntime.restorePersisted()) {
        recordStartupResult(result);
      }
    } catch (error) {
      console.error("Unable to exit Extension safe mode", error);
    } finally {
      publishStartupDiagnostics();
      clearExtensionBootMarker(preferences);
      void preferences.flush();
      startupComplete = true;
      startupPassActive = false;
    }
  })().finally(() => {
    if (startupPassPromise === pass) {
      startupPassPromise = null;
    }
  });
  startupPassPromise = pass;
  return pass;
}

const packagedRefreshQueue = createRefreshQueue(async (batchForceIds) => {
  if (startupState.safeMode || startupPassActive || !startupComplete) {
    return;
  }
  try {
    if (!isTauri()) {
      await loadWebExtensions(true, batchForceIds);
      await extensionRuntime.restorePersisted();
      return;
    }
    const packages = await invoke<PackagedExtension[]>("list_extensions");
    const present = new Set(packages.map((entry) => entry.id));
    for (const snapshot of extensionRuntime.list()) {
      const userManaged = snapshot.source === "portable" || snapshot.source === "installed";
      if (userManaged && !present.has(snapshot.manifest.id)) {
        // A missing package must not leave dependents silently enabled.
        extensionRuntime.suspendDependents(
          snapshot.manifest.id,
          `Dependency ${snapshot.manifest.id} is missing from disk`,
        );
        const unloaded = extensionRuntime.unload(snapshot.manifest.id);
        if (unloaded.ok) {
          clearExtensionReview(snapshot.manifest.id);
          extensionContent.forget(snapshot.manifest.id);
        }
      }
    }
    await loadPortableExtensions(true, batchForceIds, true, packages);
    await extensionRuntime.restorePersisted();
  } catch (error) {
    console.error("Unable to refresh packaged Extensions", error);
  }
});

/**
 * Re-scans the host Extension roots without a page reload.
 *
 * New folders are registered disabled, a missing package is unloaded (its
 * persisted state is kept), and changed manifest/i18n bytes drop the old record
 * so consent is re-evaluated. An explicit removal marker keeps the same bytes
 * hidden until the manifest changes or the package is installed again. Force ids
 * arriving during an active pass are batched into an immediate follow-up pass so
 * callers resolve only once the pass carrying their forced reloads completes.
 */
export function refreshPackagedExtensions(forceIds: readonly string[] = []): Promise<void> {
  if (startupState.safeMode || startupPassActive || !startupComplete) {
    return Promise.resolve();
  }
  return packagedRefreshQueue.schedule(forceIds);
}

/**
 * Re-read one package from disk even when its manifest is unchanged.
 *
 * The automatic poll compares manifest and i18n bytes only. This entry point is
 * the explicit refresh for a package whose entry file changed in place.
 */
export function reloadPackagedExtension(extensionId: string): Promise<void> {
  return refreshPackagedExtensions([extensionId]);
}

/**
 * Remove one folder-backed package and remember the removal.
 *
 * The package files stay on disk, so discovery would otherwise register the
 * same folder again on the next poll. The marker is bound to the manifest and
 * i18n identity; changing either file makes the package visible again.
 */
export function removePackagedExtension(extensionId: string): ExtensionOperationResult {
  const snapshot = extensionRuntime.list().find((entry) => entry.manifest.id === extensionId);
  if (snapshot?.verifiedBuiltin) {
    return {
      ok: false,
      reason: "Built-in Extensions cannot be removed",
      code: "builtinProtected",
      extensionId,
    };
  }
  const identity = extensionContent.identityOf(extensionId);
  const shipped =
    snapshot?.source === "bundled" ||
    snapshot?.source === "source" ||
    snapshot?.source === "resource";
  // A shipped built-in keeps its persisted disable flag so a later application
  // update cannot re-enable it; a user-dropped portable package is purged.
  const result = shipped
    ? extensionRuntime.unload(extensionId)
    : extensionRuntime.uninstall(extensionId);
  if (!result.ok) {
    return result;
  }
  if (
    snapshot?.source === "bundled" ||
    snapshot?.source === "source" ||
    snapshot?.source === "resource" ||
    snapshot?.source === "portable"
  ) {
    markExtensionRemoved(preferences, extensionId, identity ?? ANY_PACKAGE_CONTENT);
  }
  extensionContent.forget(extensionId);
  clearExtensionReview(extensionId);
  return result;
}

/** Drop a removal marker when a package is installed again. */
export function clearPackagedExtensionRemoval(extensionId: string): void {
  clearExtensionRemoved(preferences, extensionId);
}
