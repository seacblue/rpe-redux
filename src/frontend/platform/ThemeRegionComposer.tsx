/**
 * Composes a stable host region from theme layout policy and host-owned parts.
 *
 * Without a policy the original host content renders unchanged. With a policy,
 * every referenced part must exist and appear at most once, and every critical
 * part must appear exactly once; otherwise the entire policy is ignored and the
 * original content is the fallback. Theme nodes only place host-supplied React
 * parts; they never own their markup, callbacks, or state.
 */
import type { ReactNode } from "react";
import type { ThemeUiNode, ThemeUiPolicyRegionId } from "../../core/theme/ui.ts";
import { useThemeUi } from "../app/useThemeUi.ts";
import { ThemeUiNodeView } from "./themeUi.tsx";

/** Collect the host part names referenced by one policy tree. */
function collectParts(node: ThemeUiNode, names: string[]): void {
  if (node.kind === "part" && node.part) {
    names.push(node.part);
  }
  for (const child of node.children ?? []) {
    collectParts(child, names);
  }
}

/** Render a theme layout policy when valid, otherwise the untouched default. */
export function ThemeRegionComposer({
  region,
  parts,
  critical,
  fallback,
}: {
  region: ThemeUiPolicyRegionId;
  parts: Readonly<Record<string, ReactNode>>;
  critical: readonly string[];
  fallback: ReactNode;
}) {
  const policy = useThemeUi().policies[region];
  if (!policy) {
    return <>{fallback}</>;
  }
  const names: string[] = [];
  collectParts(policy, names);
  const seen = new Set<string>();
  for (const name of names) {
    if (!(name in parts) || seen.has(name)) {
      return <>{fallback}</>;
    }
    seen.add(name);
  }
  if (critical.some((name) => !seen.has(name))) {
    return <>{fallback}</>;
  }
  return <ThemeUiNodeView tree={policy} bindings={{ parts, expanded: true }} />;
}
