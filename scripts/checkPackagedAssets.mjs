/** Verify that Tauri's frontend output carries the current sandbox and built-in Extension files. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const pairs = [
  ["src/public/extension-sandbox.html", "dist/extension-sandbox.html"],
  [
    "src/assets/extensions/builtin.official/index.js",
    "dist/extensions/builtin.official/index.js",
  ],
  [
    "src/assets/extensions/builtin.official/manifest.json",
    "dist/extensions/builtin.official/manifest.json",
  ],
  ["src/assets/extensions/builtin.official/i18n.json", "dist/extensions/builtin.official/i18n.json"],
];

/** Return a stable digest for one packaged asset. */
async function digest(path) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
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

console.log(`Verified ${pairs.length} packaged Extension assets.`);
