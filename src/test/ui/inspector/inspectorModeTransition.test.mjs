/** Inspector workspace modes morph the mounted page; no copy is handed over. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const inspectorSource = read("frontend/screens/editor/inspector/InspectorPanel.tsx");
const workspaceModesSource = read("frontend/screens/editor/workspace/container/workspaceModes.ts");
const timingPage = read("frontend/screens/global/sections/timing/page.tsx");
const linesPage = read("frontend/screens/global/sections/lines/page.tsx");
const assetsPage = read("frontend/screens/global/sections/assets/page.tsx");
const timingLayout = read("frontend/screens/global/sections/timing/TimingPageLayout.tsx");
const assetModelSource = read("frontend/screens/global/sections/assets/model.ts");
const assetViewSource = read("frontend/screens/global/sections/assets/AssetLibraryView.tsx");
const catalogSource = read("design/components/icon/iconAssets.ts");
const sidebarSource = read("frontend/chrome/sidebar/Sidebar.tsx");
const sidebarEntryStateSource = read("frontend/chrome/sidebar/sidebarEntryState.ts");
const modeActionsSource = read(
  "frontend/screens/editor/workspace/container/workspaceModeActions.ts",
);
const inspectorShellSource = read("frontend/screens/editor/inspector/inspectorShell.ts");

test("rail and toolbar pane routes leave an expanded mode before opening", () => {
  assert.match(
    inspectorShellSource,
    /import \{[\s\S]*?closeWorkspaceMode,[\s\S]*?requestWorkspaceModeLeave,[\s\S]*?\} from "\.\.\/workspace\/container\/workspaceModes\.ts";/u,
  );
  assert.match(
    inspectorShellSource,
    /onActivate: \(\) => \{[\s\S]*?closeWorkspaceMode\(\);[\s\S]*?openPane\(definition\.panelId\);[\s\S]*?requestWorkspaceModeLeave/u,
  );
  assert.match(
    inspectorShellSource,
    /run: \(\) => \{[\s\S]*?closeWorkspaceMode\(\);[\s\S]*?openPane\(definition\.panelId\);[\s\S]*?requestWorkspaceModeLeave/u,
  );
});

test("an expanded mode is the mounted page, not a second page copy", () => {
  assert.match(
    inspectorSource,
    /const shownPane = modeSurface && modeDefinition \? modeDefinition\.id : activePane;/u,
  );
  assert.match(
    inspectorSource,
    /const modeSurface = activeWorkspaceMode !== null \|\| modePhase !== "compact";/u,
  );
  assert.match(inspectorSource, /const startCollapse = useCallback/u);
  assert.match(inspectorSource, /collapseWorkspaceMode\(runtime\);/u);
  assert.match(inspectorSource, /setModePhase\("compact"\);/u);
  assert.doesNotMatch(
    inspectorSource,
    /modeDefinition\?\.component|activeWorkspaceMode\?\.component/u,
  );
  assert.match(inspectorSource, /panels\.map\(/u);
  assert.doesNotMatch(inspectorSource, /displayedMode|inspector-mode-surface|mode-handoff/u);
  assert.doesNotMatch(inspectorSource, /data-mode-underlay|carryHandoffScroll|handoffScrollers/u);
  assert.doesNotMatch(inspectorSource, /inert=\{locked \|\| modeSurface/u);
  assert.match(inspectorSource, /inert=\{locked \|\| undefined\}/u);
});

test("pages register a mode, not a studio component", () => {
  for (const [name, source] of [
    ["timing", timingPage],
    ["lines", linesPage],
    ["assets", assetsPage],
  ]) {
    assert.match(source, /registerWorkspaceMode/u, name);
    assert.match(source, /workspaceMode: "/u, name);
    assert.doesNotMatch(source, /modeDetailShare/u, name);
    assert.doesNotMatch(source, /Studio\(\)|className="(?:lines|assets|timing)-studio"/u, name);
  }
  assert.match(timingPage, /component: TimingPageLayout/u);
  assert.doesNotMatch(timingLayout, /layout="expanded"|timing-studio/u);
  assert.match(timingLayout, /InspectorPageSplit/u);
  assert.doesNotMatch(workspaceModesSource, /component: ComponentType|component: ComponentType;/u);
});

test("a motion interrupted at any point reverses in place on its own path", () => {
  assert.match(inspectorSource, /const \[modeReverse, setModeReverse\] = useState\(false\);/u);
  assert.match(
    inspectorSource,
    /const \[modeGeometry, setModeGeometry\] = useState<InspectorGeometry>\("blend"\);/u,
  );
  assert.match(inspectorSource, /data-mode-reverse=\{modeReverse \? "true" : undefined\}/u);
  assert.match(inspectorSource, /data-mode-geometry=\{modeSurface \? modeGeometry : undefined\}/u);
  assert.match(
    inspectorSource,
    /const interrupted =\s*Number\.isFinite\(shift\) && Number\.isFinite\(grow\) && \(shift < 0\.999 \|\| grow < 0\.999\);/u,
  );
  assert.match(inspectorSource, /if \(!interrupted\) \{[\s\S]*?setModeGeometry\("joined"\);/u);
  assert.match(
    inspectorSource,
    /const startExpand = useCallback\(\(\) => \{[\s\S]*?setModePhase\(\(phase\) => \(phase === "closing" \? "opening" : phase\)\);/u,
  );
  assert.match(
    inspectorSource,
    /if \(modePhase === "closing"\) \{\s*startExpand\(\);\s*return;\s*\}/u,
  );
  assert.doesNotMatch(inspectorSource, /disabled=\{modePhase === "closing"\}/u);
  assert.match(inspectorSource, /icon=\{modeSurface \? "inspectorCollapse" : "inspectorExpand"\}/u);
});

test("closing from the task lands on the compact rectangle in one frame", () => {
  assert.doesNotMatch(inspectorSource, /closeAfterCollapse/u);
  assert.match(inspectorSource, /const landCompact = useCallback\(\(\) => \{/u);
  assert.match(
    inspectorSource,
    /if \(activeWorkspaceMode \|\| modePhase !== "compact"\) \{[\s\S]*?landCompact\(\);[\s\S]*?closeInspector\(runtime\.ui\.activeInspector\);/u,
  );
});

test("the asset page swaps between one list face and one detail face", () => {
  assert.doesNotMatch(assetModelSource, /assetPageHasDetails/u);
  assert.match(assetModelSource, /onLeaveDetails\(\): void;/u);
  assert.match(assetViewSource, /<InspectorPage key=\{selected \? "detail" : "list"\}>/u);
  assert.doesNotMatch(assetViewSource, /InspectorPageSplit/u);
});

test("the icon controls keep their own grow and collapse glyphs", () => {
  assert.match(catalogSource, /inspectorExpand: "icons\/inspector_expand\.png",/u);
  assert.match(catalogSource, /inspectorCollapse: "icons\/inspector_collapse\.png",/u);
  for (const theme of ["dark"]) {
    for (const file of ["inspector_expand.png", "inspector_collapse.png"]) {
      assert.ok(existsSync(new URL(`assets/themes/${theme}/icons/${file}`, root)));
    }
  }
});

test("another route lands the frame without an exit of its own", () => {
  assert.doesNotMatch(sidebarSource, /closeWorkspaceMode/u);
  assert.match(sidebarSource, /useSidebarEntryState/u);
  assert.match(sidebarEntryStateSource, /useActiveWorkspaceModeId/u);
  assert.match(inspectorSource, /workspacePaneForMode/u);
  assert.match(inspectorSource, /workspaceModeForPane/u);
  assert.match(inspectorSource, /if \(!owner \|\| activePane === owner\) \{\s*return;\s*\}/u);
  assert.match(inspectorSource, /switchWorkspaceMode\(nextMode, modeState\.returnPane\);/u);
  assert.match(
    inspectorSource,
    /if \(modePhase === "opening" \|\| modePhase === "expanded"\) \{\s*switchWorkspaceMode\(nextMode, modeState\.returnPane\);/u,
  );
  assert.doesNotMatch(
    inspectorSource,
    /if \(modePhase !== "opening" && modePhase !== "expanded"\) \{\s*return;\s*\}/u,
  );
  assert.match(
    inspectorSource,
    /const nextMode = workspaceModeForPane\(activePane\);[\s\S]*?landCompact\(\);/u,
  );
  assert.match(inspectorSource, /getDrawerState\(\)\.open/u);
  assert.match(
    inspectorSource,
    /if \(!requestWorkspaceModeLeave\(modeState\.id, leaveForRoute\)\) \{[\s\S]*?openInspector\(owner, runtime\.ui\.activeInspector\);[\s\S]*?return;/u,
  );
  assert.match(
    inspectorSource,
    /if \(!requestWorkspaceModeLeave\(activeWorkspaceMode\.id, proceedToDrawer\)\) \{[\s\S]*?closeDrawer\(\);[\s\S]*?return;/u,
  );
  assert.match(inspectorSource, /layout === "split" \|\| layout === "custom"/u);
  for (const name of ["workspacePaneForMode", "workspaceModeForPane", "switchWorkspaceMode"]) {
    assert.match(modeActionsSource, new RegExp(`export function ${name}`, "u"), name);
  }
  assert.match(modeActionsSource, /inspectorPanels\.get\(\)\.find/u);
});
