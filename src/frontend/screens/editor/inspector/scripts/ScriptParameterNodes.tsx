/** Render the parameter roots shown above the main script flow. */
import type { ExtensionParameter } from "../../../../../core/scripts/parameters.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { resolveScriptUiText } from "./scriptFallbackText.ts";
import { SummaryGroup } from "./scriptFlowNodes.tsx";

/** Parameter-node props keep canvas state transitions outside the visual list. */
export function ScriptParameterNodes({
  entries,
  activeName,
  pressedName,
  onClearGroupSelection,
  onPress,
  onActivate,
  onClose,
}: {
  entries: readonly (readonly [string, ExtensionParameter])[];
  activeName?: string;
  pressedName: string | null;
  onClearGroupSelection(): void;
  onPress(name: string | null): void;
  onActivate(name: string, index: number, anchor: HTMLElement): void;
  onClose(): void;
}) {
  const { t, tRaw } = useTranslation();
  if (entries.length === 0) {
    return null;
  }
  return (
    <div
      className="redux-script-parameter-flow"
      role="group"
      aria-label={t("workspace.scripts.studio.parameters.title" as never)}
    >
      {entries.map(([name, parameter], index) => (
        <div
          key={name}
          className="redux-script-parameter-flow-row"
          data-script-parameter-root={name}
        >
          <Button
            type="button"
            variant="plain"
            className={`redux-script-flow-node redux-script-parameter-node${activeName === name ? " is-selected" : ""}`}
            aria-haspopup="dialog"
            aria-expanded={activeName === name}
            data-script-parameter-node={name}
            onPointerDown={(event) => {
              event.stopPropagation();
              onClearGroupSelection();
              onPress(name);
            }}
            onPointerUp={() => onPress(null)}
            onPointerCancel={() => onPress(null)}
            onClick={(event) => {
              event.stopPropagation();
              if (activeName === name) {
                onClose();
                return;
              }
              onActivate(name, index, event.currentTarget);
            }}
            data-script-parameter-pressed={pressedName === name ? "true" : undefined}
          >
            <SummaryGroup>
              <span>{tRaw("workspace.scripts.studio.node.defineParameter")}</span>{" "}
              <code className="redux-script-code-label" translate="no">
                {name} ·{" "}
                {parameter.kind === "blockArea"
                  ? resolveScriptUiText(
                      tRaw,
                      "workspace.scripts.studio.parameters.kind.blockArea",
                      "Noise area",
                      "噪域",
                    )
                  : tRaw(`workspace.scripts.studio.parameters.kind.${parameter.kind}`)}
              </code>
            </SummaryGroup>
          </Button>
        </div>
      ))}
    </div>
  );
}
