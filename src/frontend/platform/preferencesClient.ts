/**
 * Desktop preference and internal documentStore write authentication.
 *
 * The sidecar requires a per-process token for durable preference writes and
 * destructive main-port mutations. The token is read from
 * `preferences-endpoint.json` through the native file bridge, never from an
 * HTTP response. Browser development reads the token injected by `scripts/dev.mjs`.
 */
import { invoke } from "@tauri-apps/api/core";
import {
  LocalDocumentError,
  type ProjectDocumentStore,
  type RequestOptions,
} from "../../core/global/documentStore/client.ts";
import { setDocumentWriteCredentialProvider } from "../../core/global/documentStore/http.ts";
import { browserDevRuntime } from "../../core/platform/browser/devRuntime.ts";
import { isDesktop } from "../../core/platform/environment.ts";
import type { PreferenceClient } from "../../core/state/preferences.ts";

const DEFAULT_TOKEN_HEADER = "X-Redux-Preference-Token";

/** The endpoint route's response, before the token file is read. */
interface PreferencesEndpoint {
  path?: unknown;
  header?: unknown;
}

/** A token and the header that carries it for one local service origin. */
export interface WriteCredential {
  readonly origin: string;
  readonly header: string;
  readonly token: string;
}

let cachedCredential: WriteCredential | null = null;
let loadingCredential: Promise<WriteCredential | null> | null = null;
let loadingOrigin: string | null = null;

/** Parse the private endpoint file and return its token. */
function parseCredentialFile(text: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") {
    return null;
  }
  const token = (value as { token?: unknown }).token;
  return typeof token === "string" && token.trim() ? token.trim() : null;
}

/** Read the write credential through the native file bridge, or the browser dev token. */
async function readCredential(origin: string): Promise<WriteCredential | null> {
  if (!isDesktop()) {
    const development = browserDevRuntime();
    if (!development?.preferenceToken) {
      return null;
    }
    return {
      origin,
      header: development.preferenceHeader || DEFAULT_TOKEN_HEADER,
      token: development.preferenceToken,
    };
  }
  try {
    const response = await fetch(`${origin}/api/preferences/endpoint`, { cache: "no-store" });
    if (!response.ok) {
      return null;
    }
    const endpoint = (await response.json()) as PreferencesEndpoint;
    if (typeof endpoint.path !== "string" || !endpoint.path) {
      return null;
    }
    const raw = await invoke<ArrayBuffer | number[]>("read_picked_file", {
      path: endpoint.path,
    });
    const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : Uint8Array.from(raw);
    const token = parseCredentialFile(new TextDecoder().decode(bytes));
    if (!token) {
      return null;
    }
    return {
      origin,
      header:
        typeof endpoint.header === "string" && endpoint.header
          ? endpoint.header
          : DEFAULT_TOKEN_HEADER,
      token,
    };
  } catch {
    return null;
  }
}

/**
 * Load and cache the per-process write credential for `origin`.
 *
 * Pass `forceRefresh = true` after an HTTP 401 to discard a cached token from a
 * restarted sidecar and re-read `preferences-endpoint.json`.
 */
export async function loadWriteCredential(
  origin: string,
  forceRefresh = false,
): Promise<WriteCredential | null> {
  if (forceRefresh) {
    if (cachedCredential?.origin === origin) {
      cachedCredential = null;
    }
    if (loadingOrigin === origin) {
      loadingCredential = null;
      loadingOrigin = null;
    }
  } else if (cachedCredential?.origin === origin) {
    return cachedCredential;
  }
  if (!loadingCredential || loadingOrigin !== origin) {
    const request = readCredential(origin)
      .then((next) => {
        if (loadingCredential === request) {
          cachedCredential = next;
        }
        return next;
      })
      .finally(() => {
        if (loadingCredential === request) {
          loadingCredential = null;
          loadingOrigin = null;
        }
      });
    loadingCredential = request;
    loadingOrigin = origin;
  }
  return loadingCredential;
}

/**
 * Register the shared write-credential loader with `ProjectDocumentStore` transport so
 * every mutating main-port request carries the internal token header.
 */
export function installDesktopDocumentStoreAuth(): () => void {
  return setDocumentWriteCredentialProvider(async (origin, options) => {
    const credential = await loadWriteCredential(origin, options?.forceRefresh === true);
    return credential ? { header: credential.header, token: credential.token } : null;
  });
}

/**
 * Wrap one documentStore client with the preference-write credential.
 *
 * The token is cached per origin and refreshed once when the service reports
 * that a restarted sidecar no longer recognizes it.
 */
export function createDesktopPreferenceClient(
  documentStore: ProjectDocumentStore,
): PreferenceClient {
  const write = (values: Record<string, unknown>, current: WriteCredential) => {
    const options: RequestOptions = {
      headers: { [current.header]: current.token },
    };
    return documentStore.savePreferences(values, options);
  };

  return {
    preferences: () => documentStore.preferences(),
    savePreferences: async (values) => {
      const current = await loadWriteCredential(documentStore.origin, false);
      if (!current) {
        if (!isDesktop()) {
          return documentStore.savePreferences(values);
        }
        throw new Error("Preference write credential is unavailable");
      }
      try {
        return await write(values, current);
      } catch (error) {
        if (!(error instanceof LocalDocumentError) || error.status !== 401) {
          throw error;
        }
        const refreshed = await loadWriteCredential(documentStore.origin, true);
        if (!refreshed) {
          throw error;
        }
        return write(values, refreshed);
      }
    },
  };
}
