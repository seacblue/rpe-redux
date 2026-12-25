/** Render the independent main and procedure root trees inside the canvas. */
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";

import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { FlowDisclosure } from "./ScriptFlowDisclosure.tsx";
import type { BlockLayout, ExpressionPath, StepPath } from "./scriptEditorTypes.ts";
import { countStepsInList, StepBlock, StepList } from "./scriptFlowBlocks.tsx";
import type { ScriptRootFlows } from "./scriptProcedures.ts";

const MAIN_FLOW_COLLAPSE_ID = "main-flow";

/** Render the main root tree and each independent procedure root. */
export function ScriptFlowGroups({
  mainSteps,
  procedureEntries,
  mainFlowLabel,
  readOnly,
  selectedPath,
  layout,
  onEdit,
  groupStyle,
  selectedGroupId,
  pressedGroupId,
  draggingGroupId,
  onGroupPointerDown,
  onGroupPointerMove,
  onGroupPointerUp,
  onGroupPointerCancel,
}: {
  mainSteps: readonly Exclude<ExtensionScriptStep, { readonly op: "procedure" }>[];
  procedureEntries: ScriptRootFlows["procedures"];
  mainFlowLabel: string;
  readOnly: boolean;
  selectedPath: StepPath | null;
  layout: BlockLayout;
  onEdit(path: StepPath, expressionPath?: ExpressionPath): void;
  groupStyle(groupId: string): CSSProperties;
  selectedGroupId: string | null;
  pressedGroupId: string | null;
  draggingGroupId: string | null;
  onGroupPointerDown(groupId: string, event: ReactPointerEvent<HTMLElement>): void;
  onGroupPointerMove(event: ReactPointerEvent<HTMLElement>): void;
  onGroupPointerUp(event: ReactPointerEvent<HTMLElement>): void;
  onGroupPointerCancel(event: ReactPointerEvent<HTMLElement>): void;
}) {
  const { t } = useTranslation();
  const mainCollapsed = layout.collapsedScopeIds.has(MAIN_FLOW_COLLAPSE_ID);
  const mainHiddenCount = mainCollapsed ? countStepsInList(mainSteps) : 0;
  const groupState = (groupId: string): string =>
    `${selectedGroupId === groupId ? " is-selected" : ""}${pressedGroupId === groupId ? " is-pressed" : ""}${draggingGroupId === groupId ? " is-dragging" : ""}`;
  const groupData = (groupId: string) => ({
    "data-script-group-selected": selectedGroupId === groupId ? "true" : undefined,
    "data-script-group-pressed": pressedGroupId === groupId ? "true" : undefined,
    "data-script-group-dragging": draggingGroupId === groupId ? "true" : undefined,
  });
  const groupPointerHandlers = (groupId: string) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => onGroupPointerDown(groupId, event),
    onPointerMove: onGroupPointerMove,
    onPointerUp: onGroupPointerUp,
    onPointerCancel: onGroupPointerCancel,
  });

  return (
    <div className="redux-script-flow-groups">
      <div
        className={`redux-script-flow-group${groupState("main")}`}
        {...groupData("main")}
        data-script-flow-group="main"
        style={groupStyle("main")}
      >
        <div className="redux-script-main-flow-banner-row">
          <FlowDisclosure
            collapsed={mainCollapsed}
            onToggle={() => layout.onToggleScope(MAIN_FLOW_COLLAPSE_ID)}
          />
          <div
            className="redux-script-main-flow-topbar"
            data-script-main-flow-anchor="true"
            role="group"
            aria-label={mainFlowLabel}
            {...groupPointerHandlers("main")}
          >
            <span className="redux-script-banner-grip" aria-hidden="true">
              ⋮⋮
            </span>
            <strong>{mainFlowLabel}</strong>
            {mainCollapsed && mainHiddenCount > 0 && (
              <span className="redux-script-collapse-badge">
                {t("workspace.scripts.studio.collapse.summary" as never, {
                  count: mainHiddenCount,
                })}
              </span>
            )}
          </div>
        </div>
        <div
          className={`redux-script-main-flow-body redux-script-collapsible-body${mainCollapsed ? " is-collapsed" : ""}`}
          aria-hidden={mainCollapsed}
          inert={mainCollapsed || undefined}
        >
          <StepList
            steps={mainSteps}
            readOnly={readOnly}
            selectedPath={selectedPath}
            layout={layout}
            onEdit={onEdit}
          />
        </div>
      </div>
      {procedureEntries.length > 0 && (
        <div className="redux-script-procedure-lane">
          {procedureEntries.map(({ step, index }) => (
            <div
              key={step.id}
              className={`redux-script-flow-group${groupState(step.id)}`}
              {...groupData(step.id)}
              data-script-flow-group={step.id}
              style={groupStyle(step.id)}
            >
              <StepBlock
                step={step}
                readOnly={readOnly}
                path={[{ childListId: "root", index }]}
                selected={false}
                selectedPath={selectedPath}
                onEdit={onEdit}
                layout={layout}
                scopePath={null}
                hasFollowingSibling={false}
                hasConnectorContinuation={false}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
