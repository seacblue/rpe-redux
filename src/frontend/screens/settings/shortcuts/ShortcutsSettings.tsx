/**
 * The shortcut editor.
 *
 * One list holds every shortcut a feature registered — the shell's toolbar
 * actions and the editor's key table alike — because the registry is the only
 * place a binding lives. The page never names a command: it renders the
 * categories it finds and delegates binding chips and capture recording to the
 * shared `ShortcutBindingControl` and `ShortcutCaptureDialog` primitives.
 */
import { useSyncExternalStore } from "react";
import { useTranslation } from "../../../../i18n/react.ts";
import { CATALOGS } from "../../../../i18n/messages/index.ts";
import { tRaw as translateRaw } from "../../../../i18n/index.ts";
import { registerSettingsPage, type SettingsPageContext } from "../settingsContributions.ts";
import { compareShortcutCategories } from "../../../../core/shortcuts/categories.ts";
import { shortcutMatchesSearch, shortcutPageSearchTerms } from "./shortcutSearch.ts";
import { shortcutRegistry as shortcuts } from "../../../../core/shortcuts/registry.ts";
import { developerMode } from "../../../../core/platform/desktop/developer.ts";
import { developerReveal, isDeveloperRevealed } from "../../../../core/state/developerReveal.ts";
import { useShortcuts } from "./useShortcuts.ts";
import {
  ShortcutBindingControl,
  ShortcutCaptureDialog,
  useShortcutCaptureSession,
} from "./ShortcutBindingControl.tsx";
import type { ShortcutView } from "../../../../core/shortcuts/types.ts";
import { SettingsSection } from "../../../../design/components/section/SettingsSection.tsx";

/** The developer section is open when the host enables it or the About page revealed it. */
const developerAvailableNow = (): boolean => developerMode.get() || isDeveloperRevealed();

/** English catalog text for a host shortcut key; extension literals have none. */
function englishShortcutTitle(key: string): string | undefined {
  return (CATALOGS.en as Record<string, string | undefined>)[key];
}

/** Apply the developer visibility rule to a shortcut list. */
function visibleShortcutViews(
  views: readonly ShortcutView[],
  developerAvailable: boolean,
): readonly ShortcutView[] {
  return developerAvailable ? views : views.filter((view) => view.category !== "developer");
}

/** Combine every developer-availability signal into one subscription. */
const subscribeDeveloperAvailability = (listener: () => void): (() => void) => {
  const disposeMode = developerMode.subscribe(listener);
  const disposeReveal = developerReveal.subscribe(listener);
  return () => {
    disposeMode();
    disposeReveal();
  };
};

/** The shortcut editor for every binding the registry exposes. */
export function ShortcutsSettings({ query }: SettingsPageContext) {
  const { tRaw } = useTranslation();
  const allViews = useShortcuts();
  const developerAvailable = useSyncExternalStore(
    subscribeDeveloperAvailability,
    developerAvailableNow,
    developerAvailableNow,
  );
  const views = visibleShortcutViews(allViews, developerAvailable);
  const captureSession = useShortcutCaptureSession(allViews);

  const filtering = query.trim().length > 0;
  const searchTitles = { text: tRaw, english: englishShortcutTitle };
  const categories = [...shortcuts.categories()].sort(compareShortcutCategories);
  const shownViews = filtering
    ? views.filter((view) => {
        const category = categories.find((entry) => entry.id === view.category);
        return category !== undefined && shortcutMatchesSearch(view, category, query, searchTitles);
      })
    : views;
  const groups = categories
    .map((category) => ({
      category,
      entries: shownViews.filter((view) => view.category === category.id),
    }))
    .filter((group) => group.entries.length > 0);

  return (
    <SettingsSection className="redux-shortcuts">
      {groups.map(({ category, entries }) => (
        <section key={category.id} className="redux-shortcut-category">
          <h3>{tRaw(category.title)}</h3>
          {entries.map((view) => (
            <div className="redux-shortcut-row" key={view.id} data-command={view.id}>
              <span className="redux-shortcut-label">{tRaw(view.title)}</span>
              <ShortcutBindingControl
                shortcutId={view.id}
                allViews={allViews}
                captureSession={captureSession}
              />
            </div>
          ))}
        </section>
      ))}
      <ShortcutCaptureDialog session={captureSession} />
    </SettingsSection>
  );
}

registerSettingsPage("shortcuts", {
  keywords: "settings.search.shortcutsKeywords",
  searchText: () =>
    shortcutPageSearchTerms(
      shortcuts.categories(),
      visibleShortcutViews(shortcuts.shortcuts(), developerAvailableNow()),
      { text: translateRaw, english: englishShortcutTitle },
    ),
  component: ShortcutsSettings,
});
