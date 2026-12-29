/**
 * The curve-note endpoint picker, presented in the same floating tool dock as
 * selected-event actions.
 *
 * The dock owns only the compact action surface. Curve capture remains a
 * late-bound command, and the active endpoint is reflected through the pressed
 * state without changing the capture semantics.
 */
import { Fragment } from "react";
import { Divider } from "../../../../../design/components/divider/Divider.tsx";
import { FloatingToolButton } from "../../../../../design/components/floatingToolDock/FloatingToolButton.tsx";
import { FloatingToolDock } from "../../../../../design/components/floatingToolDock/FloatingToolDock.tsx";
import { t } from "../../../../../i18n/index.ts";
import { curveActions } from "./actions.ts";
import type { CurvePickMode } from "./model.ts";

/** Renders the two endpoint capture actions on the shared floating dock. */
export function CurveEndpointDock({ pickMode }: { pickMode: CurvePickMode }) {
  const cells = [
    {
      id: "start",
      label: t("chrome.inspector.curveStartShort"),
      description: t("chrome.inspector.curveStart"),
      pressed: pickMode === "start",
      onClick: () => curveActions.captureCurveStart(),
    },
    {
      id: "end",
      label: t("chrome.inspector.curveEndShort"),
      description: t("chrome.inspector.curveEnd"),
      pressed: pickMode === "end",
      onClick: () => curveActions.captureCurveEnd(),
    },
  ];

  return (
    <FloatingToolDock
      className="curve-endpoint-dock"
      ariaLabel={t("chrome.inspector.curvePickMode")}
    >
      {cells.map((cell, index) => (
        <Fragment key={cell.id}>
          {index > 0 && <Divider axis="y" />}
          <FloatingToolButton
            label={cell.label}
            description={cell.description}
            aria-pressed={cell.pressed}
            onClick={cell.onClick}
          />
        </Fragment>
      ))}
    </FloatingToolDock>
  );
}
