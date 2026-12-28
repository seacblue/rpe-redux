/**
 * Internal write-token header integration for ProjectDocumentStore: mutating requests
 * (including direct-fetch uploads and stream commits) carry the token header and
 * refresh once on HTTP 401, while GET requests never send the write token.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ProjectDocumentStore } from "../../../core/global/documentStore/client.ts";
import { setDocumentWriteCredentialProvider } from "../../../core/global/documentStore/http.ts";

/** Build a JSON HTTP Response for mocked fetch handlers. */
function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("mutating ProjectDocumentStore requests attach the internal token header and refresh once on 401", async () => {
  const previousFetch = globalThis.fetch;
  const seen = [];
  let activeToken = "token-v2";
  let servedToken = "token-v1";
  let refreshCount = 0;

  const disposeProvider = setDocumentWriteCredentialProvider(async (_origin, options) => {
    if (options?.forceRefresh) {
      refreshCount += 1;
      servedToken = activeToken;
    }
    return { header: "X-Redux-Preference-Token", token: servedToken };
  });

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    const headers = init.headers ?? {};
    const token = headers["X-Redux-Preference-Token"] ?? headers["x-redux-preference-token"];
    seen.push({ url, method, token });

    if (method === "GET") {
      return jsonResponse({ projects: [], total: 0 });
    }
    if (token !== activeToken) {
      return jsonResponse({ error: { code: "token_required", message: "unauthorized" } }, 401);
    }
    if (url.includes("/assets?name=")) {
      return jsonResponse({ asset: { name: "a.png", hash: "abc", size: 3 }, staged: true });
    }
    if (url.endsWith("/commit/begin")) {
      return jsonResponse({ sessionId: "sess-1" });
    }
    if (url.endsWith("/chart")) {
      return jsonResponse({ ok: true });
    }
    if (url.endsWith("/finish")) {
      return jsonResponse({ project: { id: "p1", name: "Demo", revision: 2 } });
    }
    return jsonResponse({ deleted: true });
  };

  try {
    const documentStore = new ProjectDocumentStore("http://127.0.0.1:47821");

    // GET must never attach the sensitive write token.
    await documentStore.list();
    assert.equal(seen[0].method, "GET");
    assert.equal(seen[0].token, undefined);

    // DELETE starts with stale token-v1 -> 401 -> forceRefresh -> succeeds with token-v2.
    const removed = await documentStore.remove("p1");
    assert.equal(removed.deleted, true);
    assert.equal(refreshCount, 1);
    assert.deepEqual(
      seen.slice(1, 3).map((entry) => ({ method: entry.method, token: entry.token })),
      [
        { method: "DELETE", token: "token-v1" },
        { method: "DELETE", token: "token-v2" },
      ],
    );

    // Rotate sidecar token again to verify stageAsset direct fetch 401 refresh retry.
    activeToken = "token-v3";
    const staged = await documentStore.stageAsset("p1", "a.png", new Uint8Array([1, 2, 3]));
    assert.equal(staged.staged, true);
    assert.equal(refreshCount, 2);
    assert.deepEqual(
      seen.slice(3, 5).map((entry) => ({ method: entry.method, token: entry.token })),
      [
        { method: "POST", token: "token-v2" },
        { method: "POST", token: "token-v3" },
      ],
    );

    // Rotate token mid-commitStream (after begin) to verify PUT chunk 401 refresh retry.
    async function* chunks() {
      activeToken = "token-v4";
      yield '{"META":{}}';
    }
    const committed = await documentStore.commitStream("p1", { assets: [] }, chunks());
    assert.equal(committed.project.id, "p1");
    assert.equal(refreshCount, 3);
    const putAttempts = seen.filter((entry) => entry.method === "PUT");
    assert.deepEqual(
      putAttempts.map((entry) => entry.token),
      ["token-v3", "token-v4"],
    );
  } finally {
    disposeProvider();
    globalThis.fetch = previousFetch;
  }
});

test("browser development runtime supplies the write token when no desktop provider is registered", async () => {
  const previousFetch = globalThis.fetch;
  const previousDev = globalThis.__REDUX_DEV_RUNTIME__;
  const seen = [];
  const disposeProvider = setDocumentWriteCredentialProvider(null);

  globalThis.__REDUX_DEV_RUNTIME__ = {
    ports: { frontendPort: 4173, backendPort: 47821, aiPort: 47822, collabPort: 47830 },
    preferenceToken: "dev-write-token",
    preferenceHeader: "X-Redux-Preference-Token",
  };
  globalThis.fetch = async (input, init = {}) => {
    seen.push({
      url: String(input),
      method: (init.method ?? "GET").toUpperCase(),
      headers: init.headers ?? {},
    });
    return jsonResponse({ ok: true });
  };

  try {
    const documentStore = new ProjectDocumentStore("http://127.0.0.1:47821");
    await documentStore.health();
    await documentStore.checkpoint();

    assert.equal(seen[0].method, "GET");
    assert.equal(seen[0].headers["X-Redux-Preference-Token"], undefined);
    assert.equal(seen[1].method, "POST");
    assert.equal(seen[1].headers["X-Redux-Preference-Token"], "dev-write-token");
  } finally {
    disposeProvider();
    globalThis.fetch = previousFetch;
    if (previousDev === undefined) {
      delete globalThis.__REDUX_DEV_RUNTIME__;
    } else {
      globalThis.__REDUX_DEV_RUNTIME__ = previousDev;
    }
  }
});
