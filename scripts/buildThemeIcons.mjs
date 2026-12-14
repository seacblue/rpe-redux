/**
 * Synchronises the bundled theme icon packages with the published catalog.
 *
 * Every glyph ships as a pre-rendered 192x192 PNG alpha mask, one per theme
 * package; the icon pipeline keeps no vector sources to rasterise here. The
 * script verifies that each catalog path has an artwork file in both packages,
 * rewrites the `icons` maps in their manifests from the catalog, and prunes
 * PNGs the catalog no longer names.
 *
 * `src/design/components/icon/iconAssets.ts` is the published name/path
 * catalog. This script is the only writer of the `icons` maps in the theme
 * manifests; `npm run icons:check` verifies the resulting pairs.
 *
 * Usage:
 *   npm run build:icons
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../", import.meta.url)));
const SOURCE = join(ROOT, "src", "design", "components", "icon", "iconAssets.ts");
const THEME_IDS = ["dark", "light"];

/** Read the name/path pairs from the icon catalog literal. */
function catalog() {
  const text = readFileSync(SOURCE, "utf8");
  const entries = [...text.matchAll(/^\s*(\w+):\s*"([^"]+)",?$/gm)].map(([, name, path]) => [
    name,
    path,
  ]);
  if (!entries.length) {
    throw new Error(`No icon entries found in ${SOURCE}`);
  }
  return entries;
}

/** List every PNG below a directory as a forward-slash relative path. */
function walkPngs(directory, base = directory) {
  const found = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      found.push(...walkPngs(path, base));
    } else if (entry.toLowerCase().endsWith(".png")) {
      found.push(relative(base, path).replaceAll("\\", "/"));
    }
  }
  return found;
}

/** Remove directories left empty after stale icons were pruned. */
function pruneEmptyDirectories(directory) {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (!statSync(path).isDirectory()) {
      continue;
    }
    pruneEmptyDirectories(path);
    if (readdirSync(path).length === 0) {
      rmSync(path, { recursive: true, force: true });
    }
  }
}

/** Write the catalog's name-to-path map into one theme manifest. */
function writeManifest(id, entries) {
  const path = join(ROOT, "src", "assets", "themes", id, "package.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  manifest.icons = Object.fromEntries(entries);
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
}

const entries = catalog();
const paths = [...new Set(entries.map(([, path]) => path))];
for (const path of paths) {
  if (!path.startsWith("icons/") || !path.endsWith(".png")) {
    throw new Error(`Theme icons must be PNG files under icons/: ${path}`);
  }
  const file = path.replace(/^icons\//, "");
  if (file.includes("/") || file.includes("-")) {
    throw new Error(`Theme icons must be flat snake_case files: ${path}`);
  }
  for (const theme of THEME_IDS) {
    if (!existsSync(join(ROOT, "src", "assets", "themes", theme, "icons", file))) {
      throw new Error(`Missing ${theme} artwork for ${path}`);
    }
  }
}

for (const theme of THEME_IDS) {
  const iconRoot = join(ROOT, "src", "assets", "themes", theme, "icons");
  mkdirSync(iconRoot, { recursive: true });
  const expected = new Set(paths.map((path) => path.replace(/^icons\//, "")));
  for (const file of walkPngs(iconRoot)) {
    if (!expected.has(file)) {
      rmSync(join(iconRoot, file));
    }
  }
  pruneEmptyDirectories(iconRoot);
  writeManifest(theme, entries);
  console.log(JSON.stringify({ theme, names: entries.length, artwork: paths.length }));
}
