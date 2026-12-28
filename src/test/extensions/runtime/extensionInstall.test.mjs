/** Verifies host-version ranges, GitHub links, marketplace catalogs, and package download limits. */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { isVersionRange, satisfiesVersionRange } from "../../../core/utils/version.ts";
import {
  manifestEngineRequirement,
  marketplaceSource,
  parseGitHubSource,
  parseMarketplaceCatalog,
  validateMarketplaceCatalog,
} from "../../../core/extensions/install.ts";
import { validateManifest } from "../../../core/extensions/extensionRuntimeSupport.ts";

// The installer reaches Vite-only loader globals through extensionLoader; stub
// that module so Node can import the real download path through the installer.
const loaderStub = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith("/src/frontend/platform/extensionLoader.ts")) {
      return {
        format: "module",
        shortCircuit: true,
        source: [
          "export function clearPackagedExtensionRemoval() {}",
          "export function getExtensionStartupState() { return { safeMode: false }; }",
          "export async function refreshPackagedExtensions() {}",
        ].join("\n"),
      };
    }
    return nextLoad(url, context);
  },
});
let resolveGitHubExtension;
try {
  ({ resolveGitHubExtension } = await import("../../../frontend/platform/extensionInstaller.ts"));
} finally {
  loaderStub.deregister();
}

const baseManifest = {
  kind: "extension",
  id: "test.install",
  name: "Install",
  version: "1.0.0",
  engines: { "rpe-redux": 1 },
  capabilities: ["scripts"],
  entry: "index.js",
};

test("semver ranges accept the forms Extension authors use", () => {
  assert.equal(satisfiesVersionRange("1.0.0-a1", ">=1.0.0-a1 <2.0.0"), true);
  assert.equal(satisfiesVersionRange("1.0.0-a1", ">=1.0.0"), false);
  assert.equal(satisfiesVersionRange("1.4.2", "^1.2.0"), true);
  assert.equal(satisfiesVersionRange("2.0.0", "^1.2.0"), false);
  assert.equal(satisfiesVersionRange("1.2.9", "~1.2.3"), true);
  assert.equal(satisfiesVersionRange("1.3.0", "~1.2.3"), false);
  assert.equal(satisfiesVersionRange("0.2.5", "^0.2.3"), true);
  assert.equal(satisfiesVersionRange("0.3.0", "^0.2.3"), false);
  assert.equal(satisfiesVersionRange("0.0.4", "^0.0.3"), false);
  assert.equal(satisfiesVersionRange("1.2.3", "1.x"), true);
  assert.equal(satisfiesVersionRange("2.0.0", "1.x"), false);
  assert.equal(satisfiesVersionRange("1.2.4", "1.2"), true);
  assert.equal(satisfiesVersionRange("1.3.0", "1.2"), false);
  assert.equal(satisfiesVersionRange("1.4.9", "1.2 - 1.4"), true);
  assert.equal(satisfiesVersionRange("1.5.0", "1.2 - 1.4"), false);
  assert.equal(satisfiesVersionRange("2.0.0", "^1.0.0 || ^2.0.0"), true);
  assert.equal(satisfiesVersionRange("1.5.0", ">=1.0.0 <2.0.0"), true);
  assert.equal(isVersionRange("*"), true);
  assert.equal(isVersionRange("nope"), false);
  assert.equal(satisfiesVersionRange("1.0.0", "nope"), false);
});

test("the legacy mod kind remains a valid manifest alias", () => {
  assert.equal(validateManifest({ ...baseManifest, kind: "mod" }, 1), null);
  assert.equal(validateManifest({ ...baseManifest, kind: "extension" }, 1), null);
});

test("extension collaboration scope defaults locally and validates peer requirements", () => {
  assert.equal(baseManifest.collaboration ?? "local", "local");
  assert.equal(validateManifest({ ...baseManifest, collaboration: "chart" }, 1), null);
  const shared = { ...baseManifest, collaboration: "shared-service" };
  assert.equal(validateManifest(shared, 1), null);
  assert.equal(shared.collaboration, "shared-service");
  assert.equal(
    validateManifest({ ...baseManifest, collaboration: "server" }, 1)?.code,
    "invalidCollaboration",
  );
});

test("a manifest string range is checked against the full host version", () => {
  const compatible = {
    ...baseManifest,
    engines: { "rpe-redux": ">=1.0.0-a1 <2.0.0" },
  };
  assert.equal(validateManifest(compatible, "1.0.0-a1"), null);

  const incompatible = {
    ...baseManifest,
    engines: { "rpe-redux": ">=2.0.0" },
  };
  assert.equal(validateManifest(incompatible, "1.0.0-a1")?.code, "incompatibleHostVersion");

  const malformed = {
    ...baseManifest,
    engines: { "rpe-redux": "not a range" },
  };
  assert.equal(validateManifest(malformed, "1.0.0-a1")?.code, "invalidHostVersionRange");

  assert.equal(validateManifest(baseManifest, "1.0.0-a1"), null);
  assert.equal(validateManifest(baseManifest, "2.0.0")?.code, "incompatibleHostVersion");
  assert.equal(manifestEngineRequirement(baseManifest), "1");
  assert.equal(manifestEngineRequirement(compatible), ">=1.0.0-a1 <2.0.0");
});

test("GitHub links normalize repository, ref, and package path", () => {
  const shorthand = parseGitHubSource("owner/repo");
  assert.equal(shorthand.owner, "owner");
  assert.equal(shorthand.repo, "repo");
  assert.equal(shorthand.ref, null);
  assert.equal(shorthand.path, null);
  assert.equal(shorthand.canonicalUrl, "https://github.com/owner/repo");

  const tree = parseGitHubSource("https://github.com/owner/repo/tree/main/extensions/demo");
  assert.equal(tree.ref, "main");
  assert.equal(tree.path, "extensions/demo");
  assert.equal(tree.canonicalUrl, "https://github.com/owner/repo/tree/main/extensions/demo");

  const blob = parseGitHubSource(
    "https://github.com/owner/repo/blob/v1.2.0/extensions/demo/manifest.json",
  );
  assert.equal(blob.ref, "v1.2.0");
  assert.equal(blob.path, "extensions/demo");

  const raw = parseGitHubSource(
    "https://raw.githubusercontent.com/owner/repo/v1.2.0/extensions/demo/manifest.json",
  );
  assert.equal(raw.ref, "v1.2.0");
  assert.equal(raw.path, "extensions/demo");

  const rawFile = parseGitHubSource(
    "https://raw.githubusercontent.com/owner/repo/v1.2.0/extensions/demo/index.js",
  );
  assert.equal(rawFile.path, "extensions/demo");

  const git = parseGitHubSource("https://github.com/owner/repo.git");
  assert.equal(git.repo, "repo");

  const bareHost = parseGitHubSource("github.com/owner/repo");
  assert.equal(bareHost.owner, "owner");
  assert.equal(bareHost.repo, "repo");

  assert.throws(
    () => parseGitHubSource("https://gitlab.com/owner/repo"),
    (error) => error.code === "unsupportedSource",
  );
  assert.throws(
    () => parseGitHubSource("https://github.com/owner/repo/tree/main/foo%5Cbar"),
    (error) => error.code === "invalidUrl",
  );
  assert.throws(
    () => parseGitHubSource(""),
    (error) => error.code === "invalidUrl",
  );
});

const catalog = {
  schemaVersion: 1,
  name: "Test marketplace",
  extensions: [
    {
      id: "test.install",
      name: "Install",
      author: "Author",
      description: "A package",
      source: "owner/repo",
      path: "extensions/demo",
      ref: "main",
      tags: ["notes", "notes"],
    },
  ],
};

test("marketplace catalogs validate and expose source overrides", () => {
  const parsed = parseMarketplaceCatalog(JSON.stringify(catalog));
  assert.equal(parsed.name, "Test marketplace");
  assert.equal(parsed.extensions[0].id, "test.install");
  assert.deepEqual(parsed.extensions[0].tags, ["notes"]);
  const source = marketplaceSource(parsed.extensions[0]);
  assert.equal(source.ref, "main");
  assert.equal(source.path, "extensions/demo");
  assert.equal(source.canonicalUrl, "https://github.com/owner/repo/tree/main/extensions/demo");

  const duplicated = {
    ...catalog,
    extensions: [catalog.extensions[0], catalog.extensions[0]],
  };
  assert.throws(
    () => validateMarketplaceCatalog(duplicated),
    (error) => error.code === "marketplaceSchema",
  );

  const badSource = {
    ...catalog,
    extensions: [{ ...catalog.extensions[0], source: "https://gitlab.com/owner/repo" }],
  };
  assert.throws(
    () => validateMarketplaceCatalog(badSource),
    (error) => error.code === "marketplaceEntry",
  );

  assert.throws(
    () => validateMarketplaceCatalog({ ...catalog, schemaVersion: 2 }),
    (error) => error.code === "marketplaceSchema",
  );
  assert.throws(
    () => parseMarketplaceCatalog("{"),
    (error) => error.code === "marketplaceInvalid",
  );
});

const DOWNLOAD_SOURCE_URL = "https://github.com/owner/repo/tree/main/extensions/demo";
const DOWNLOAD_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const DOWNLOAD_DIRECTORY = "extensions/demo";
const RAW_PREFIX = `https://raw.githubusercontent.com/owner/repo/${DOWNLOAD_COMMIT}/`;
const MANIFEST_LIMIT_BYTES = 64 * 1024;
const ASSET_LIMIT_BYTES = 4 * 1024 * 1024;

const downloadSource = {
  owner: "owner",
  repo: "repo",
  ref: "main",
  path: DOWNLOAD_DIRECTORY,
  canonicalUrl: DOWNLOAD_SOURCE_URL,
  label: "owner/repo/extensions/demo",
};

/** A valid code package manifest for download fixtures. */
function downloadManifest(overrides = {}) {
  return {
    kind: "extension",
    id: "test.download",
    name: "Démo",
    version: "1.0.0",
    engines: { "rpe-redux": ">=0.0.0" },
    entry: "index.js",
    capabilities: ["scripts"],
    ...overrides,
  };
}

/** GitHub tree entries for the given blob paths. */
function blobEntries(...paths) {
  return paths.map((path) => ({ path, type: "blob" }));
}

/** Raw-host URL for one repository path at the fixed fixture commit. */
function rawFileUrl(repoPath) {
  const encoded = repoPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `${RAW_PREFIX}${encoded}`;
}

/**
 * Serves fixed GitHub metadata and raw-host response factories.
 *
 * `rawFiles` maps raw URLs to lazy Response factories so every request gets a
 * fresh body; `run` receives the recorded URLs and Accept headers.
 */
async function withGitHubDownload({ tree, rawFiles }, run) {
  const api = "https://api.github.com/repos/owner/repo";
  const requests = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, accept: new Headers(init.headers).get("accept") });
    if (url === api) {
      return Response.json({ default_branch: "main" });
    }
    if (url === `${api}/commits/main`) {
      return Response.json({ sha: DOWNLOAD_COMMIT });
    }
    if (url === `${api}/git/trees/${DOWNLOAD_COMMIT}?recursive=1`) {
      return Response.json({ sha: DOWNLOAD_COMMIT, tree });
    }
    const respond = rawFiles[url];
    if (respond) {
      return respond();
    }
    return new Response("not found", { status: 404 });
  };
  try {
    return await run(requests);
  } finally {
    globalThis.fetch = previousFetch;
  }
}

/** Assert the stable fields of one ExtensionInstallFailure. */
async function expectInstallFailure(promise, expected) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.name, "ExtensionInstallFailure");
    assert.deepEqual(
      {
        code: error.code,
        phase: error.phase,
        message: error.message,
        detail: error.detail,
        source: error.source,
      },
      expected,
    );
    return true;
  });
}

test("package downloads keep raw asset bytes and decoded UTF-8 text", async () => {
  const manifestText = JSON.stringify(downloadManifest({ assets: { icon: "images/my icon.png" } }));
  const manifestPath = `${DOWNLOAD_DIRECTORY}/manifest.json`;
  const entryPath = `${DOWNLOAD_DIRECTORY}/index.js`;
  const iconPath = `${DOWNLOAD_DIRECTORY}/images/my icon.png`;
  const entryText = "export function activate() {}\n";
  const iconBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  await withGitHubDownload(
    {
      tree: blobEntries(manifestPath, entryPath, iconPath),
      rawFiles: {
        [rawFileUrl(manifestPath)]: () => new Response(manifestText),
        [rawFileUrl(entryPath)]: () => new Response(entryText),
        [rawFileUrl(iconPath)]: () => new Response(iconBytes),
      },
    },
    async (requests) => {
      const resolved = await resolveGitHubExtension(DOWNLOAD_SOURCE_URL);
      assert.equal(resolved.manifestText, manifestText);
      assert.equal(resolved.entryPath, "index.js");
      assert.equal(resolved.entryText, entryText);
      assert.equal(resolved.i18nPath, null);
      const asset = resolved.files.find((file) => file.path === "images/my icon.png");
      assert.equal(asset?.bytes, iconBytes.byteLength);
      assert.equal(asset?.base64, Buffer.from(iconBytes).toString("base64"));
      const rawRequests = requests.filter((request) => request.url.startsWith(RAW_PREFIX));
      assert.deepEqual(
        rawRequests.map((request) => [request.url.slice(RAW_PREFIX.length), request.accept]),
        [
          ["extensions/demo/manifest.json", "text/plain"],
          ["extensions/demo/index.js", "text/plain"],
          ["extensions/demo/images/my%20icon.png", "application/octet-stream"],
        ],
      );
    },
  );
});

test("asset downloads reject a declared Content-Length above the asset limit", async () => {
  const manifestText = JSON.stringify(downloadManifest({ assets: { icon: "icon.png" } }));
  const manifestPath = `${DOWNLOAD_DIRECTORY}/manifest.json`;
  const entryPath = `${DOWNLOAD_DIRECTORY}/index.js`;
  const assetPath = `${DOWNLOAD_DIRECTORY}/icon.png`;
  const assetUrl = rawFileUrl(assetPath);
  const declared = ASSET_LIMIT_BYTES + 1;
  await withGitHubDownload(
    {
      tree: blobEntries(manifestPath, entryPath, assetPath),
      rawFiles: {
        [rawFileUrl(manifestPath)]: () => new Response(manifestText),
        [rawFileUrl(entryPath)]: () => new Response("export function activate() {}\n"),
        [assetUrl]: () =>
          new Response(new Uint8Array(1), {
            headers: { "content-length": String(declared) },
          }),
      },
    },
    async (requests) => {
      await expectInstallFailure(resolveGitHubExtension(DOWNLOAD_SOURCE_URL), {
        code: "packageFileTooLarge",
        phase: "download",
        message: `Extension asset exceeds ${ASSET_LIMIT_BYTES} bytes.`,
        detail: `${assetPath} declares ${declared} bytes.`,
        source: assetUrl,
      });
      const rawRequests = requests.filter((request) => request.url.startsWith(RAW_PREFIX));
      assert.deepEqual(
        rawRequests.map((request) => [request.url, request.accept]),
        [
          [rawFileUrl(manifestPath), "text/plain"],
          [rawFileUrl(entryPath), "text/plain"],
          [assetUrl, "application/octet-stream"],
        ],
      );
    },
  );
});

test("asset downloads reject a body above the raw byte limit without Content-Length", async () => {
  const manifestText = JSON.stringify(downloadManifest({ assets: { icon: "icon.png" } }));
  const manifestPath = `${DOWNLOAD_DIRECTORY}/manifest.json`;
  const entryPath = `${DOWNLOAD_DIRECTORY}/index.js`;
  const assetPath = `${DOWNLOAD_DIRECTORY}/icon.png`;
  const assetUrl = rawFileUrl(assetPath);
  const bodyBytes = ASSET_LIMIT_BYTES + 1;
  await withGitHubDownload(
    {
      tree: blobEntries(manifestPath, entryPath, assetPath),
      rawFiles: {
        [rawFileUrl(manifestPath)]: () => new Response(manifestText),
        [rawFileUrl(entryPath)]: () => new Response("export function activate() {}\n"),
        [assetUrl]: () => new Response(new Uint8Array(bodyBytes)),
      },
    },
    async (requests) => {
      await expectInstallFailure(resolveGitHubExtension(DOWNLOAD_SOURCE_URL), {
        code: "packageFileTooLarge",
        phase: "download",
        message: `Extension asset exceeds ${ASSET_LIMIT_BYTES} bytes.`,
        detail: `${assetPath} is ${bodyBytes} bytes.`,
        source: assetUrl,
      });
      const rawRequests = requests.filter((request) => request.url.startsWith(RAW_PREFIX));
      assert.equal(rawRequests.at(-1)?.url, assetUrl);
      assert.equal(rawRequests.at(-1)?.accept, "application/octet-stream");
    },
  );
});

test("text downloads reject a declared Content-Length above the manifest limit", async () => {
  const manifestPath = `${DOWNLOAD_DIRECTORY}/manifest.json`;
  const manifestUrl = rawFileUrl(manifestPath);
  const declared = MANIFEST_LIMIT_BYTES + 1;
  await withGitHubDownload(
    {
      tree: blobEntries(manifestPath),
      rawFiles: {
        [manifestUrl]: () =>
          new Response("{}", {
            headers: { "content-length": String(declared) },
          }),
      },
    },
    async (requests) => {
      await expectInstallFailure(resolveGitHubExtension(DOWNLOAD_SOURCE_URL), {
        code: "packageFileTooLarge",
        phase: "download",
        message: `Extension manifest file exceeds ${MANIFEST_LIMIT_BYTES} bytes.`,
        detail: `${manifestPath} declares ${declared} bytes.`,
        source: manifestUrl,
      });
      const rawRequests = requests.filter((request) => request.url.startsWith(RAW_PREFIX));
      assert.deepEqual(
        rawRequests.map((request) => [request.url, request.accept]),
        [[manifestUrl, "text/plain"]],
      );
    },
  );
});

test("text downloads count UTF-8 bytes of the decoded body against the limit", async () => {
  const manifestPath = `${DOWNLOAD_DIRECTORY}/manifest.json`;
  const manifestUrl = rawFileUrl(manifestPath);
  // Each "é" is one UTF-16 code unit but two UTF-8 bytes, so the string length
  // stays below the limit while its encoded byte count crosses it.
  const body = "é".repeat(MANIFEST_LIMIT_BYTES / 2 + 1);
  const utf8Bytes = MANIFEST_LIMIT_BYTES + 2;
  assert.ok(body.length < MANIFEST_LIMIT_BYTES);
  await withGitHubDownload(
    {
      tree: blobEntries(manifestPath),
      rawFiles: { [manifestUrl]: () => new Response(body) },
    },
    async (requests) => {
      await expectInstallFailure(resolveGitHubExtension(DOWNLOAD_SOURCE_URL), {
        code: "packageFileTooLarge",
        phase: "download",
        message: `Extension manifest file exceeds ${MANIFEST_LIMIT_BYTES} bytes.`,
        detail: `${manifestPath} is ${utf8Bytes} bytes.`,
        source: manifestUrl,
      });
      const rawRequests = requests.filter((request) => request.url.startsWith(RAW_PREFIX));
      assert.deepEqual(
        rawRequests.map((request) => [request.url, request.accept]),
        [[manifestUrl, "text/plain"]],
      );
    },
  );
});

test("text downloads accept a body exactly at the manifest byte limit", async () => {
  const manifest = {
    kind: "extension",
    id: "test.boundary",
    name: "Boundary",
    version: "1.0.0",
    engines: { "rpe-redux": ">=0.0.0" },
    capabilities: ["scripts"],
    entry: "index.js",
  };
  const manifestPath = `${DOWNLOAD_DIRECTORY}/manifest.json`;
  const manifestUrl = rawFileUrl(manifestPath);
  const entryPath = `${DOWNLOAD_DIRECTORY}/index.js`;
  const entryUrl = rawFileUrl(entryPath);
  const manifestText = JSON.stringify(manifest).padEnd(MANIFEST_LIMIT_BYTES, " ");
  assert.equal(new TextEncoder().encode(manifestText).byteLength, MANIFEST_LIMIT_BYTES);
  await withGitHubDownload(
    {
      tree: blobEntries(manifestPath, entryPath),
      rawFiles: {
        [manifestUrl]: () => new Response(manifestText),
        [entryUrl]: () => new Response("export function activate() {}\n"),
      },
    },
    async () => {
      const resolved = await resolveGitHubExtension(DOWNLOAD_SOURCE_URL);
      assert.equal(resolved.manifestText, manifestText);
      assert.equal(resolved.entryPath, "index.js");
      assert.equal(resolved.i18nPath, null);
    },
  );
});

test("asset downloads reject an unsafe combined path before any raw request", async () => {
  const unsafeAsset = "icon\0.png";
  const manifestText = JSON.stringify(downloadManifest({ assets: { icon: unsafeAsset } }));
  const manifestPath = `${DOWNLOAD_DIRECTORY}/manifest.json`;
  const entryPath = `${DOWNLOAD_DIRECTORY}/index.js`;
  const unsafePath = `${DOWNLOAD_DIRECTORY}/${unsafeAsset}`;
  await withGitHubDownload(
    {
      tree: blobEntries(manifestPath, entryPath, unsafePath),
      rawFiles: {
        [rawFileUrl(manifestPath)]: () => new Response(manifestText),
        [rawFileUrl(entryPath)]: () => new Response("export function activate() {}\n"),
      },
    },
    async (requests) => {
      await expectInstallFailure(resolveGitHubExtension(DOWNLOAD_SOURCE_URL), {
        code: "manifestInvalid",
        phase: "validate",
        message: `Extension asset path is unsafe: ${unsafePath}`,
        detail: undefined,
        source: DOWNLOAD_SOURCE_URL,
      });
      const rawRequests = requests.filter((request) => request.url.startsWith(RAW_PREFIX));
      assert.deepEqual(
        rawRequests.map((request) => request.url),
        [rawFileUrl(manifestPath), rawFileUrl(entryPath)],
      );
    },
  );
});

test("text downloads reject an unsafe manifest path before any raw request", async () => {
  const unsafeDirectory = "extensions/../demo";
  const manifestPath = `${unsafeDirectory}/manifest.json`;
  const canonicalUrl = "https://github.com/owner/repo/tree/main/extensions/../demo";
  const source = { ...downloadSource, path: unsafeDirectory, canonicalUrl };
  await withGitHubDownload({ tree: blobEntries(manifestPath), rawFiles: {} }, async (requests) => {
    await expectInstallFailure(resolveGitHubExtension(source), {
      code: "manifestInvalid",
      phase: "validate",
      message: `Extension manifest path is unsafe: ${manifestPath}`,
      detail: undefined,
      source: canonicalUrl,
    });
    assert.equal(
      requests.some((request) => request.url.startsWith(RAW_PREFIX)),
      false,
    );
  });
});

test("text downloads map an interrupted body to a download network failure", async () => {
  const manifestPath = `${DOWNLOAD_DIRECTORY}/manifest.json`;
  const manifestUrl = rawFileUrl(manifestPath);
  await withGitHubDownload(
    {
      tree: blobEntries(manifestPath),
      rawFiles: {
        [manifestUrl]: () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("{"));
                controller.error(new Error("stream lost"));
              },
            }),
          ),
      },
    },
    async () => {
      await expectInstallFailure(resolveGitHubExtension(DOWNLOAD_SOURCE_URL), {
        code: "network",
        phase: "download",
        message: "The response body was interrupted while reading it.",
        detail: manifestUrl,
        source: DOWNLOAD_SOURCE_URL,
      });
    },
  );
});
