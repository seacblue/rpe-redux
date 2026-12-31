/**
 * Floating curve tool list.
 *
 * It is a flat set of outline-style rows: four creation tools, a divider, three
 * editing tools, a divider, and reverse. There is no library header, description,
 * or close chrome; the whole dock is draggable from its grip/background.
 */
import type { PointerEvent as ReactPointerEvent } from "react";
import { Divider } from "../../../../design/components/divider/Divider.tsx";
import { Icon, type IconName } from "../../../../design/components/icon/Icon.tsx";
import { FloatingToolButton } from "../../../../design/components/floatingToolDock/FloatingToolButton.tsx";
import { FloatingToolDock } from "../../../../design/components/floatingToolDock/FloatingToolDock.tsx";
import { t, type MessageKey } from "../../../../i18n/index.ts";
import { CURVE_CREATION_TOOLS, CURVE_EDIT_TOOLS, type CurveTool } from "./curveTools.ts";

export interface CurveToolDockProps {
  tool: CurveTool;
  position: { x: number; y: number };
  onToolChange(tool: CurveTool): void;
  onDragPointerDown(event: ReactPointerEvent<HTMLDivElement>): void;
  onHoverChange(hovered: boolean): void;
  onReverse(): void;
}

/** One tool button row: icon, localized label, and pressed state. */
function ToolRow({
  id,
  icon,
  label,
  active,
  onSelect,
}: {
  id: CurveTool;
  icon: IconName;
  label: string;
  active: boolean;
  onSelect(): void;
}) {
  return (
    <FloatingToolButton
      className="curve-tool-row"
      data-tool={id}
      aria-pressed={active}
      icon={icon}
      label={t(label as MessageKey)}
      description={t(label as MessageKey)}
      onClick={onSelect}
    />
  );
}

/** Floating tool list; non-button areas drag the dock and rows switch tools. */
export function CurveToolDock({
  tool,
  position,
  onToolChange,
  onDragPointerDown,
  onHoverChange,
  onReverse,
}: CurveToolDockProps) {
  return (
    <FloatingToolDock
      className="curve-tool-dock"
      style={{ left: position.x, top: position.y }}
      ariaLabel={t("editorPanels.curvePreview.authoring.tools")}
      axis="y"
      placement="floating"
      data-tool={tool}
      onPointerDown={onDragPointerDown}
      onPointerEnter={() => onHoverChange(true)}
      onPointerLeave={() => onHoverChange(false)}
    >
      <span className="curve-tool-grip" aria-hidden="true">
        <Icon name="more" size={16} />
      </span>
      <div className="curve-tool-list" onPointerDown={(event) => event.stopPropagation()}>
        {CURVE_CREATION_TOOLS.map((entry) => (
          <ToolRow
            key={entry.id}
            {...entry}
            active={tool === entry.id}
            onSelect={() => onToolChange(entry.id)}
          />
        ))}
        <Divider axis="x" />
        {CURVE_EDIT_TOOLS.map((entry) => (
          <ToolRow
            key={entry.id}
            {...entry}
            active={tool === entry.id}
            onSelect={() => onToolChange(entry.id)}
          />
        ))}
        <Divider axis="x" />
        <FloatingToolButton
          className="curve-tool-row"
          data-action="reverse"
          icon="reverse"
          label={t("editorPanels.curvePreview.tool.reverse")}
          description={t("editorPanels.curvePreview.tool.reverse")}
          onClick={onReverse}
        />
      </div>
    </FloatingToolDock>
  );
}
