/**
 * Hosts Extension theme registration against the live theme registry.
 *
 * Registration uses the same parser as bundled and dropped-in themes. The
 * capability gate qualifies package ids before they reach this host and owns
 * the per-activation disposer; this layer only stores, applies, and restores
 * the active preference when the last registered copy of a theme disappears.
 */
import { connectExtensionThemeControl } from "../../core/api/theme.ts";
import { ApiProtocolError } from "../../core/contracts/result.ts";
import { activeTheme, setActiveTheme } from "../../core/theme/activeTheme.ts";
import { applyTheme } from "../../core/theme/applyTheme.ts";
import { parseThemePackage, THEME_SCHEMA_VERSION } from "../../core/theme/packages.ts";
import {
  getThemePackage,
  getThemePackages,
  registerThemePackage,
} from "../../core/theme/registry.ts";
import { DEFAULT_THEME } from "../../core/theme/themes.ts";

/** Install the Extension theme control host; returns its disconnect disposer. */
export function installExtensionThemeControl(): () => void {
  return connectExtensionThemeControl({
    register(definition) {
      const input =
        definition !== null && typeof definition === "object" && !Array.isArray(definition)
          ? {
              schemaVersion: THEME_SCHEMA_VERSION,
              kind: "theme",
              ...(definition as Record<string, unknown>),
            }
          : definition;
      const parsed = parseThemePackage(input, "extension");
      if (!parsed) {
        throw new ApiProtocolError("invalid_request", "Theme contribution is invalid");
      }
      const dispose = registerThemePackage(parsed);
      return () => {
        dispose();
        if (activeTheme() === parsed.id && getThemePackage(parsed.id) === undefined) {
          setActiveTheme(DEFAULT_THEME);
          applyTheme(DEFAULT_THEME);
        }
      };
    },
    apply(id) {
      if (getThemePackage(id) === undefined) {
        throw new ApiProtocolError("not_found", `Theme is not registered: ${id}`);
      }
      setActiveTheme(id);
      applyTheme(id);
    },
    list() {
      return getThemePackages().map((theme) =>
        Object.freeze({
          id: theme.id,
          name: theme.name,
          appearance: theme.appearance,
          source: theme.source,
        }),
      );
    },
  });
}
