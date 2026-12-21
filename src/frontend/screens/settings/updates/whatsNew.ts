/**
 * Optional curated introductions shown on the first launch after an update.
 *
 * A version with no entry falls back to the brief updated notice; most releases
 * intentionally have no introduction. Entries are bundled data, so adding a
 * future introduction is a source change with a localized message pair. An
 * entry may feature a built-in theme with a preview and an apply action.
 */
import type { MessageKey } from "../../../../i18n/index.ts";
import type { Theme } from "../../../../core/theme/themes.ts";
import { compareVersions, isVersion } from "../../../../core/utils/version.ts";

/** A curated release introduction keyed by the installed version. */
export interface WhatsNewRelease {
  readonly version: string;
  /** Headline shown above the release body. */
  readonly headlineKey: MessageKey;
  readonly bodyKey: MessageKey;
  /** Optional theme to preview and offer directly from the introduction. */
  readonly theme?: Theme;
}

/** Curated introductions; only versions listed here show the full intro. */
export const WHATS_NEW_RELEASES: readonly WhatsNewRelease[] = [
  {
    version: "1.0.23",
    theme: "rpe-classic",
    headlineKey: "chrome.postUpdate.1_0_23.headline",
    bodyKey: "chrome.postUpdate.1_0_23.body",
  },
];

/** Find the curated introduction for one installed version. */
export function whatsNewForVersion(version: string): WhatsNewRelease | null {
  if (!isVersion(version)) {
    return null;
  }
  return (
    WHATS_NEW_RELEASES.find(
      (release) =>
        isVersion(release.version) &&
        compareVersions(release.version, version) === 0 &&
        release.headlineKey.length > 0,
    ) ?? null
  );
}
