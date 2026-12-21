/**
 * Optional curated introductions shown on the first launch after an update.
 *
 * A version with no entry falls back to the brief updated notice; most releases
 * intentionally have no introduction. Entries are bundled data, so adding a
 * future introduction is a source change with a localized message pair.
 */
import type { MessageKey } from "../../../../i18n/index.ts";
import { compareVersions, isVersion } from "../../../../core/utils/version.ts";

/** One selectable feature card in a version introduction. */
export interface WhatsNewItem {
  readonly icon: string;
  readonly titleKey: MessageKey;
  readonly bodyKey: MessageKey;
}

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
        icon: "layout",
        titleKey: "chrome.postUpdate.highlight.rail.title",
        bodyKey: "chrome.postUpdate.highlight.rail.body",
      },
      {
        icon: "sliders",
        titleKey: "chrome.postUpdate.highlight.transport.title",
        bodyKey: "chrome.postUpdate.highlight.transport.body",
      },
      {
        icon: "palette",
        titleKey: "chrome.postUpdate.highlight.theme.title",
        bodyKey: "chrome.postUpdate.highlight.theme.body",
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
