/**
 * The package registry.
 *
 * A package is a folder under `src/assets/themes/` with a `package.json` document and,
 * for a glyph set, an `icons/` tree beside it. Bundled packages are imported at
 * build time, so their artwork is part of the frontend bundle; external packages
 * are discovered by the desktop host from the `themes/` folder next to the
 * executable and registered here.
 */
import { setBuiltinIcons } from "../platform/browser/iconOverrides.ts";
import { registerLayoutPreset } from "../shell/layoutPresets.ts";
import { packageName } from "../utils/packageName.ts";
import {
  parseThemePackage,
  type ThemeAppearance,
  type ThemeFontRole,
  type ThemeFonts,
  type ThemeFontSource,
  type ThemePackage,
  type ThemeSource,
} from "./packages.ts";

const documents = import.meta.glob("../../assets/themes/*/package.json", { eager: true }) as Record<
  string,
  { default?: unknown } | unknown
>;

const iconUrls = import.meta.glob("../../assets/themes/*/icons/*.png", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

const backgroundUrls = import.meta.glob("../../assets/themes/*/background.png", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

const fontUrls = import.meta.glob("../../assets/themes/*/fonts/*", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

const packages = new Map<string, ThemePackage>();
const listeners = new Set<() => void>();
let builtinsLoaded = false;
let revision = 0;
const fallbackIcons: Partial<Record<ThemeAppearance, Readonly<Record<string, string>>>> = {};
const layoutPresetDisposers = new Map<string, () => void>();

/** Notify every registered listener once per registry change. */
function notify(): void {
  revision += 1;
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Monotonic snapshot for `useSyncExternalStore` consumers of the package list. */
export function themePackagesRevision(): number {
  return revision;
}

/** `../../assets/themes/dark/package.json` -> `dark` */
function folderOf(key: string): string {
  return key.split("/").at(-2) ?? "";
}

/** Resolves a package-relative icon path to the URL the bundler emitted. */
function resolveIcons(
  folder: string,
  icons: Readonly<Record<string, string>>,
): Record<string, string> {
  const resolved: Record<string, string> = {};
  for (const [name, path] of Object.entries(icons)) {
    resolved[name] = iconUrls[`../../assets/themes/${folder}/${path}`] ?? path;
  }
  return resolved;
}

/** Resolves a package-relative editor backdrop path to the URL the bundler emitted. */
function resolveBackground(folder: string, background: string | undefined): string | undefined {
  if (background === undefined || background.startsWith("data:")) {
    return background;
  }
  return backgroundUrls[`../../assets/themes/${folder}/${background}`] ?? background;
}

/** Resolves package-relative interface fonts to the URLs the bundler emitted. */
function resolveFonts(folder: string, fonts: ThemeFonts): ThemeFonts {
  const resolved: Partial<Record<ThemeFontRole, ThemeFontSource>> = {};
  for (const role of ["sans", "mono"] as const) {
    const font = fonts[role];
    if (font === undefined) {
      continue;
    }
    const source = font.source.startsWith("data:")
      ? font.source
      : (fontUrls[`../../assets/themes/${folder}/${font.source}`] ?? font.source);
    resolved[role] = Object.freeze({ ...font, source });
  }
  return Object.freeze(resolved) as ThemeFonts;
}

/** Remove the inline layout preset owned by one theme, if it registered one. */
function releaseThemeLayout(themeId: string): void {
  const dispose = layoutPresetDisposers.get(themeId);
  if (dispose !== undefined) {
    layoutPresetDisposers.delete(themeId);
    dispose();
  }
}

/** Register the theme's inline preset under its quoted theme namespace. */
function syncThemeLayout(theme: ThemePackage): void {
  releaseThemeLayout(theme.id);
  if (theme.layout === undefined) {
    return;
  }
  try {
    const dispose = registerLayoutPreset(theme.layout, `theme:${theme.id}`);
    layoutPresetDisposers.set(theme.id, dispose);
  } catch (error) {
    console.error(`Unable to register the layout preset for theme ${theme.id}`, error);
  }
}

/** Subscribe to package additions, removals, and replacements. */
export function subscribeThemePackages(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Add or replace a package and return a disposer that removes it only if this
 * registration is still the installed one.
 */
export function registerThemePackage(theme: ThemePackage): () => void {
  packages.set(theme.id, theme);
  syncThemeLayout(theme);
  notify();
  return () => {
    if (packages.get(theme.id) === theme) {
      releaseThemeLayout(theme.id);
      packages.delete(theme.id);
      notify();
    }
  };
}

/** Registers the bundled packages once, before the first paint that needs them. */
export function registerBuiltinThemes(): void {
  if (builtinsLoaded) {
    return;
  }
  builtinsLoaded = true;
  for (const [key, module] of Object.entries(documents)) {
    const value =
      module && typeof module === "object" && "default" in module ? module.default : module;
    const theme = parseThemePackage(value, "builtin");
    if (!theme) {
      continue;
    }
    const folder = folderOf(key);
    const resolved: ThemePackage = {
      ...theme,
      icons: resolveIcons(folder, theme.icons),
      ...(theme.background === undefined
        ? {}
        : { background: resolveBackground(folder, theme.background) }),
      ...(theme.fonts === undefined ? {} : { fonts: resolveFonts(folder, theme.fonts) }),
    };
    packages.set(theme.id, resolved);
    syncThemeLayout(resolved);
    // The dark reference package publishes the complete glyph set. A package
    // without icons inherits it; the legacy light fallback is no longer shipped.
    if (theme.id === "dark") {
      fallbackIcons[theme.appearance] = Object.freeze({ ...resolved.icons });
      setBuiltinIcons(fallbackIcons.dark);
    }
  }
  notify();
}

// Registered at import time: `Icon` reads the built-in set during the first
// render, so the glyphs must be available before the theme effect runs.
registerBuiltinThemes();

/**
 * Glyphs to draw when the active package does not cover a name.
 *
 * The dark reference set is the only shipped glyph set, so every appearance
 * falls back to it when a package has not declared an override.
 */
export function builtinIconFallback(
  appearance: ThemeAppearance = "dark",
): Readonly<Record<string, string>> {
  return fallbackIcons[appearance] ?? fallbackIcons.dark ?? Object.freeze({});
}

/** Every registered package, built-ins first, then by English display name. */
export function getThemePackages(): readonly ThemePackage[] {
  return [...packages.values()].sort(
    (left, right) =>
      Number(right.source === "builtin") - Number(left.source === "builtin") ||
      packageName(left.name, "en").localeCompare(packageName(right.name, "en")),
  );
}

/** Read one package by id, or undefined when it is not registered. */
export function getThemePackage(id: string): ThemePackage | undefined {
  return packages.get(id);
}

/** One package document found on disk, with the root it came from. */
export interface DiscoveredTheme {
  payload: unknown;
  source: ThemeSource;
}

/**
 * Replace the external theme set after a folder scan.
 *
 * Built-in packages always stay; an external package that disappeared from disk
 * is removed so the picker cannot keep offering a package that no longer exists.
 */
export function replaceDiscoveredThemes(entries: readonly DiscoveredTheme[]): void {
  const discovered = entries.flatMap((entry) => {
    const theme = parseThemePackage(entry.payload, entry.source);
    return theme ? [theme] : [];
  });
  const present = new Set(discovered.map((theme) => theme.id));
  for (const [id, theme] of packages) {
    if (theme.source !== "builtin" && theme.source !== "extension" && !present.has(id)) {
      releaseThemeLayout(id);
      packages.delete(id);
    }
  }
  for (const theme of discovered) {
    packages.set(theme.id, theme);
    syncThemeLayout(theme);
  }
  notify();
}
