/**
 * Optional curated introductions shown on the first launch after an update.
 *
 * A version with no entry falls back to the brief updated notice; most releases
 * intentionally have no introduction. Each release lists its highlights as
 * ordered slides; the update intro navigates them with the same footer as the
 * first-run setup.
 */
import type { MessageKey } from "../../../../i18n/index.ts";
import type { Theme } from "../../../../core/theme/themes.ts";
import { compareVersions, isVersion } from "../../../../core/utils/version.ts";

/** One highlight slide; selectable kinds render their shared option cards. */
export type WhatsNewItem =
  | {
      readonly kind: "theme";
      readonly theme: Theme;
      readonly titleKey: MessageKey;
      readonly bodyKey: MessageKey;
    }
  | {
      readonly kind: "grid-colors";
      readonly titleKey: MessageKey;
      readonly bodyKey: MessageKey;
    };

/** A curated release introduction keyed by the installed version. */
export interface WhatsNewRelease {
  readonly version: string;
  readonly items: readonly WhatsNewItem[];
}

/** Curated introductions; only versions listed here show the full intro. */
export const WHATS_NEW_RELEASES: readonly WhatsNewRelease[] = [
  {
    version: "1.0.23",
    items: [
      {
        kind: "theme",
        theme: "rpe-classic",
        titleKey: "chrome.postUpdate.1_0_23.headline",
        bodyKey: "chrome.postUpdate.1_0_23.body",
      },
      {
        kind: "grid-colors",
        titleKey: "chrome.postUpdate.1_0_23.gridHeadline",
        bodyKey: "chrome.postUpdate.1_0_23.gridBody",
      },
    ],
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
        release.items.length > 0,
    ) ?? null
  );
}
