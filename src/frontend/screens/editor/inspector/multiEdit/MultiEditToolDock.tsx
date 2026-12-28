/**
 * Pure-text tool dock for multi-edit Inspector actions.
 *
 * The dock forwards tool intent to the multi-edit owner so the cells never
 * become silent no-op buttons.
 */
import { Fragment } from "react";
import { Divider } from "../../../../../design/components/divider/Divider.tsx";
import { FloatingToolDock } from "../../../../../design/components/floatingToolDock/FloatingToolDock.tsx";
import { FloatingToolButton } from "../../../../../design/components/floatingToolDock/FloatingToolButton.tsx";
import { t, type MessageKey } from "../../../../../i18n/index.ts";

const TOOL_DEFINITIONS = [
  {
    id: "tangent",
    label: "editorPanels.multiEdit.tools.tangentShort",
    description: "editorPanels.multiEdit.tools.tangentTooltip",
    hint: "editorPanels.multiEdit.tools.tangentHint",
  },
  {
    id: "trace",
    label: "editorPanels.multiEdit.tools.traceShort",
    description: "editorPanels.multiEdit.tools.traceTooltip",
    hint: "editorPanels.multiEdit.tools.traceHint",
  },
  {
    id: "fit",
    label: "editorPanels.multiEdit.tools.fitShort",
    description: "editorPanels.multiEdit.tools.fitTooltip",
    hint: "editorPanels.multiEdit.tools.fitHint",
  },
  {
    id: "bond",
    label: "editorPanels.multiEdit.tools.bondShort",
    description: "editorPanels.multiEdit.tools.bondTooltip",
    hint: "editorPanels.multiEdit.tools.bondHint",
  },
] as const satisfies ReadonlyArray<{
  id: string;
  label: MessageKey;
  description: MessageKey;
  hint: MessageKey;
}>;

export type MultiEditToolAction = "tangent" | "trace" | "fit" | "bond";

interface MultiEditToolDockProps {
  onAction(action: MultiEditToolAction): void;
}

/** Renders the four-button dock above multi-edit history/actions. */
export function MultiEditToolDock({ onAction }: MultiEditToolDockProps) {
  return (
    <FloatingToolDock
      className="multi-edit-tool-dock"
      ariaLabel={t("editorPanels.multiEdit.tools")}
    >
      {TOOL_DEFINITIONS.map((tool, index) => (
        <Fragment key={tool.id}>
          {index > 0 && <Divider axis="y" />}
          <FloatingToolButton
            label={t(tool.label)}
            description={t(tool.description)}
            data-tip-desc={t(tool.hint)}
            data-tool-action={tool.id}
            onClick={() => onAction(tool.id)}
          />
        </Fragment>
      ))}
    </FloatingToolDock>
  );
}
