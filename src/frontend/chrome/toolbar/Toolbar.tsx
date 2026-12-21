/**
 * The toolbar frame.
 *
 * The shared host filters registered entries by the authoring surface and hands
 * them to its `toolbarRows` renderer. The default top surface keeps the two
 * registered rows beside the transport card. The `left-rail` surface renders the
 * same entries as a vertical tool rail inside its own column, with the transport
 * card as a separately laid-out part and popover field triggers when requested.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import { Splitter } from "../../../design/components/splitter/Splitter.tsx";
import { toolbar, type ToolbarEntry } from "../../../core/shell/registries/toolbar.ts";
import { values } from "../../../core/state/values.ts";
import { useTranslation } from "../../../i18n/react.ts";
import { useLayoutRegion, useViewportSize } from "../../app/layout/useLayoutProportions.ts";
import { TransportHost } from "../transport/TransportHost.tsx";
import { DefaultToolbarRows } from "./DefaultToolbarRows.tsx";
import { ToolbarScrollControls } from "./ToolbarScrollControls.tsx";
import type { ToolbarOverflowState } from "./toolbarOverflow.ts";
import { ThemeRegion } from "../../platform/ThemeRegion.tsx";
import { ThemeRegionComposer } from "../../platform/ThemeRegionComposer.tsx";
import { useThemeUi } from "../../app/useThemeUi.ts";
import { useToolbarSurface } from "../../platform/themeSurfaces.ts";
import { ToolbarSurfaceProvider } from "./ToolbarSurfaceContext.ts";

/** The surface's own toolbar rows; omitted falls back to the shared action rows. */
type ToolbarRows = ComponentType<{
  entries: readonly ToolbarEntry[];
  flow?: "rows" | "single" | "grid";
}>;

/**
 * The toolbar frame.
 *
 * Rows come from the registry, so a feature or plugin adds to them by
 * registering rather than by editing this file. Commands that live in a menu
 * draw no toolbar node. A top toolbar that overflows scrolls as one surface
 * through the left/right chevrons at its edges; the left rail scrolls vertically.
 */
export function Toolbar({
  hidden = false,
  rows: SurfaceToolbarRows,
}: {
  hidden?: boolean;
  /** The active surface's toolbar rows; omitted uses the default action rows. */
  rows?: ToolbarRows;
}) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [toolbarOverflow, setToolbarOverflow] = useState<ToolbarOverflowState>({
    isNarrow: false,
    canScrollStart: false,
    canScrollEnd: false,
  });
  const entries = useSyncExternalStore(toolbar.subscribe, toolbar.getSnapshot);
  useSyncExternalStore(values.byId.subscribeAll, values.getVersion);
  // A horizontal run has no vertical scroll to give a normal wheel to, so the
  // toolbar maps the wheel onto its own axis. Both rows move together because
  // they are one synchronized scroll surface.
  useEffect(() => {
    const node = toolbarRef.current;
    if (!node) {
      return undefined;
    }
    const onWheel = (event: WheelEvent) => {
      if (node.dataset.toolbarOverflow !== "true") {
        return;
      }
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (delta === 0) {
        return;
      }
      event.preventDefault();
      for (const line of node.querySelectorAll<HTMLElement>(".redux-toolbar-line")) {
        line.scrollLeft += delta;
      }
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, []);
  const row1 = entries.some((entry) => entry.row === 1);
  const row2 = entries.some((entry) => entry.row === 2);
  const rows = Number(row1) + Number(row2);
  const ToolbarRows = SurfaceToolbarRows ?? DefaultToolbarRows;
  const viewport = useViewportSize();
  // The transport card sits inside the toolbar and carries the toolbar's content
  // scale, so its own floor follows that painted factor.
  const toolbarSeam = useLayoutRegion("toolbar", viewport);
  const progressSeam = useLayoutRegion("progress", viewport, toolbarSeam.contentScale);
  const { t } = useTranslation();
  const themeUi = useThemeUi();
  const surface = useToolbarSurface();
  const rail = surface.variant === "left-rail";
  const detachedTransport = surface.transport === "detached";
  const rowsNode = (
    <div className="redux-toolrows" id="toolbar-rows">
      <ToolbarRows entries={entries} />
    </div>
  );
  const policy = themeUi.policies.toolbar;
  const fallback = (
    <>
      {rowsNode}
      <TransportHost />
    </>
  );
  const toolbarParts = {
    rows: rowsNode,
    transport: detachedTransport ? null : <TransportHost />,
  };
  const toolbarCritical = detachedTransport ? ["rows"] : ["rows", "transport"];
  const toolbarFallback = detachedTransport ? rowsNode : fallback;
  if (rail) {
    const railTransport = (
      <div className="redux-rail-transport" data-rail-transport={surface.transport}>
        <TransportHost />
      </div>
    );
    return (
      <ToolbarSurfaceProvider value={surface}>
        <div
          ref={toolbarRef}
          className="redux-toolbar"
          role="toolbar"
          aria-orientation="vertical"
          hidden={hidden || rows === 0}
          data-rows={rows}
          data-surface-variant="left-rail"
          data-surface-labels={surface.labels}
          data-surface-fields={surface.fields}
          data-surface-dividers={surface.dividers}
          data-surface-transport={surface.transport}
          data-surface-overflow={surface.overflow}
          data-surface-cells={surface.cells}
        >
          <div className="redux-rail-scroll">
            {policy ? (
              <ThemeRegionComposer
                region="toolbar"
                parts={toolbarParts}
                critical={toolbarCritical}
                fallback={toolbarFallback}
              />
            ) : (
              <>
                {rowsNode}
                {!detachedTransport && surface.transport === "inline" && railTransport}
              </>
            )}
          </div>
          {!policy && !detachedTransport && surface.transport === "separate" && railTransport}
          <ThemeRegion region="toolbar" />
        </div>
      </ToolbarSurfaceProvider>
    );
  }
  return (
    <ToolbarSurfaceProvider value={surface}>
      <div
        ref={toolbarRef}
        className="redux-toolbar"
        role="toolbar"
        hidden={hidden || rows === 0}
        data-rows={rows}
        data-surface-variant="top"
        data-surface-labels={surface.labels}
        data-surface-dividers={surface.dividers}
        data-surface-transport={surface.transport}
        data-surface-cells={surface.cells}
        data-toolbar-narrow={toolbarOverflow.isNarrow ? "true" : "false"}
        data-toolbar-overflow={toolbarOverflow.isNarrow ? "true" : "false"}
        data-toolbar-scroll-start={toolbarOverflow.canScrollStart ? "true" : "false"}
        data-toolbar-scroll-end={toolbarOverflow.canScrollEnd ? "true" : "false"}
      >
        {policy ? (
          <ThemeRegionComposer
            region="toolbar"
            parts={toolbarParts}
            critical={toolbarCritical}
            fallback={toolbarFallback}
          />
        ) : (
          toolbarFallback
        )}
        {!detachedTransport && (
          <Splitter
            orientation="vertical"
            className="layout-splitter--progress"
            label={t("chrome.splitter.progress")}
            value={progressSeam.value}
            min={progressSeam.min}
            max={progressSeam.max}
            defaultValue={progressSeam.defaultValue}
            onChange={progressSeam.setPixels}
            invert
          />
        )}
        <ToolbarScrollControls toolbarRef={toolbarRef} onStateChange={setToolbarOverflow} />
        <ThemeRegion region="toolbar" />
      </div>
    </ToolbarSurfaceProvider>
  );
}
