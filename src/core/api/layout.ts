/**
 * Owns the frozen facade for host layout anchors and package layout presets.
 *
 * Anchors stay read-only geometry. Presets are data-only descriptions of the
 * shell arrangement and region scales; the shell resolves them against the
 * entries that are actually registered and keeps its own bounds.
 */
import { getLayoutApi } from "../edit/layout/api.ts";
import type { LayoutAnchor } from "../edit/layout/api.ts";
import {
  activeLayoutPreset,
  applyLayoutPreset,
  layoutPresetInfos,
  registerLayoutPreset,
  type LayoutPresetDefinition,
  type LayoutPresetInfo,
} from "../shell/layoutPresets.ts";
import type { ApiResult } from "./contract.ts";
import { errorResult, frozenRect, unavailableResult } from "./support.ts";

/** Freeze one anchor and its client rectangle. */
function frozenAnchor(anchor: LayoutAnchor): LayoutAnchor {
  return Object.freeze({
    id: anchor.id,
    kind: anchor.kind,
    label: anchor.label,
    client: frozenRect(anchor.client),
  });
}

/** Host layout anchors exposed to plugins. */
export const layout = Object.freeze({
  /**
   * Read the current visible host regions and form controls.
   *
   * Only geometry and host labels are exposed; input values and DOM nodes never
   * cross this boundary.
   */
  anchors(): ApiResult<readonly LayoutAnchor[]> {
    const api = getLayoutApi();
    if (!api) {
      return unavailableResult<readonly LayoutAnchor[]>("No layout runtime connected");
    }
    try {
      return { ok: true, value: Object.freeze(api.anchors().map(frozenAnchor)) };
    } catch (error) {
      return errorResult(error);
    }
  },
  /** Every registered layout preset, built-ins first. */
  presets(): readonly LayoutPresetInfo[] {
    return layoutPresetInfos();
  },
  /**
   * Add one host-owned preset; a package receives its owner-qualified view
   * through the capability gate. The returned disposer removes that registration.
   */
  register(definition: LayoutPresetDefinition): () => void {
    return registerLayoutPreset(definition);
  },
  /** Apply a registered preset to the saved arrangement and region scales. */
  apply(id: string): void {
    applyLayoutPreset(id);
  },
  /** The preset id last applied, or null when no preset has been applied. */
  active(): string | null {
    return activeLayoutPreset();
  },
});

export type {
  LayoutAnchor,
  LayoutAnchorKind,
  LayoutRect,
  LayoutSnapshot,
} from "../edit/layout/api.ts";
export type { LayoutPresetDefinition, LayoutPresetInfo } from "../shell/layoutPresets.ts";
