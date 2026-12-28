/** Verify that Tauri's frontend output carries the current sandbox and bundled Extension files. */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const extensionRoot = "src/assets/extensions";

/** Return every bundled Extension file, excluding the directory's documentation. */
async function extensionFiles(directory) {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(await extensionFiles(path)));
    } else if (entry.isFile() && path !== `${extensionRoot}/README.md`) {
      files.push(path);
    }
  }
  return files;
}

const pairs = [
  ["src/public/extension-sandbox.html", "dist/extension-sandbox.html"],
  ...(await extensionFiles(extensionRoot)).map((path) => [
    path,
    `dist/extensions/${path.slice(extensionRoot.length + 1)}`,
  ]),
];

/** Return a stable digest for one packaged asset. */
async function digest(path) {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
}

for (const [source, output] of pairs) {
  const sourcePath = join(root, source);
  const outputPath = join(root, output);
  let sourceDigest;
  let outputDigest;
  try {
    sourceDigest = await digest(sourcePath);
    outputDigest = await digest(outputPath);
  } catch (error) {
    throw new Error(`Packaged asset is missing: ${output}`, { cause: error });
  }
  if (sourceDigest !== outputDigest) {
    throw new Error(
      `Packaged asset is stale: ${output}. Run "npm run build:web" before the Tauri build.`,
    );
  }
}

console.log(
  `Verified ${pairs.length} packaged Extension ${pairs.length === 1 ? "asset" : "assets"}.`,
);
