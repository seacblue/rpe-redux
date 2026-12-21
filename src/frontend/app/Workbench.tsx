/**
 * Middle window seam: the editor workspace, the inspector, and the sidebar rail.
 *
 * The frame renders one surface's slots and names no page. Document-wide pages
 * are an inspector content mode, so this frame never mounts a second surface
 * beside the stage. The rail occupies the trailing column unless the user's
 * hide-sidebar setting removes it; its placement is host-owned, not a theme choice.
 */
import { Sidebar } from "../chrome/sidebar/Sidebar.tsx";
import "../screens/global/pages.ts";
import { activeSurface } from "./modeRegistry.ts";
import { useActiveWorkspaceModeId } from "../screens/editor/workspace/container/workspaceModes.ts";
import { Splitter } from "../../design/components/splitter/Splitter.tsx";
import { useTranslation } from "../../i18n/react.ts";
import { useLayoutRegion, useViewportSize } from "./layout/useLayoutProportions.ts";
import { useEffect, useRef } from "react";
import { setEditorEntranceSettled } from "./editorEntrance.ts";
import { LAYOUT_SIDEBAR_HIDDEN_KEY } from "../../core/shell/layoutProportions.ts";
import { useSetting } from "../screens/settings/useSetting.ts";
import { ThemeRegion } from "../platform/ThemeRegion.tsx";
import { ThemeRegionComposer } from "../platform/ThemeRegionComposer.tsx";
import { useThemeUi } from "./useThemeUi.ts";

/**
 * Composes the middle window seam. The `atHome` input hides the assembled
 * region without disposing the mounted editor.
 */
export function Workbench({ atHome }: { atHome: boolean }) {
  const { t } = useTranslation();
  const surface = activeSurface;
  const workspaceMode = useActiveWorkspaceModeId();
  const viewport = useViewportSize();
  const inspectorSeam = useLayoutRegion("inspector", viewport);
  const sidebarSeam = useLayoutRegion("sidebar", viewport);
  const sidebarHidden = useSetting<boolean>(LAYOUT_SIDEBAR_HIDDEN_KEY, false);
  const themeUi = useThemeUi();
  const WorkspaceSurface = surface.workspace;
  const InspectorSurface = surface.inspector;
  const workspace = useRef<HTMLDivElement>(null);
  const inspector = useRef<HTMLDivElement>(null);

  // Revealing the frame starts the theme entrance from a transparent first
  // frame. The loading card waits for this signal, so it has to report the end
  // of that entrance rather than the reveal itself.
  useEffect(() => {
    if (atHome) {
      setEditorEntranceSettled(false);
      return undefined;
    }
    const nodes = [workspace.current, inspector.current].filter((node) => node !== null);
    const running = nodes.flatMap((node) => node.getAnimations());
    if (!running.length) {
      setEditorEntranceSettled(true);
      return undefined;
    }
    let cancelled = false;
    const finish = () => {
      if (!cancelled) {
        setEditorEntranceSettled(true);
      }
    };
    for (const animation of running) {
      void animation.finished.then(finish, finish);
    }
    // A paused or replaced animation must not strand the loading card.
    const timer = window.setTimeout(finish, 800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [atHome]);

  return (
    <div
      className="workbench"
      hidden={atHome}
      data-workspace-mode={workspaceMode ? "true" : undefined}
      data-sidebar-hidden={sidebarHidden ? "true" : undefined}
    >
      <div className="workbench-body">
        <div
          className="workbench-workspace"
          ref={workspace}
          aria-hidden={workspaceMode ? true : undefined}
          inert={workspaceMode ? true : undefined}
        >
          {themeUi.policies.workspace ? (
            <ThemeRegionComposer
              region="workspace"
              parts={{ stage: <WorkspaceSurface /> }}
              critical={["stage"]}
              fallback={null}
            />
          ) : (
            <WorkspaceSurface />
          )}
          <ThemeRegion region="workspace" />
        </div>
        {InspectorSurface && (
          <div className="workbench-inspector" ref={inspector}>
            {themeUi.policies.inspector ? (
              <ThemeRegionComposer
                region="inspector"
                parts={{ inspector: <InspectorSurface /> }}
                critical={["inspector"]}
                fallback={null}
              />
            ) : (
              <InspectorSurface />
            )}
            <ThemeRegion region="inspector" />
          </div>
        )}
        {!sidebarHidden && <Sidebar sidebar={surface.sidebar} />}
        <Splitter
          orientation="vertical"
          className="layout-splitter--inspector"
          label={t("chrome.splitter.inspector")}
          value={inspectorSeam.value}
          min={inspectorSeam.min}
          max={inspectorSeam.max}
          defaultValue={inspectorSeam.defaultValue}
          onChange={inspectorSeam.setPixels}
          invert
        />
        {!sidebarHidden && (
          <Splitter
            orientation="vertical"
            className="layout-splitter--sidebar"
            label={t("chrome.splitter.sidebar")}
            value={sidebarSeam.value}
            min={sidebarSeam.min}
            max={sidebarSeam.max}
            defaultValue={sidebarSeam.defaultValue}
            onChange={sidebarSeam.setPixels}
            invert
          />
        )}
      </div>
    </div>
  );
}
