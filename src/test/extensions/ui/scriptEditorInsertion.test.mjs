/** The script editor inserts nodes into the selected AST list, not only its root. */
/* eslint-disable max-lines -- the UI contract suite keeps related editor surface assertions together. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  expressionConnectorPath,
  placeExpressionPopup,
} from "../../../frontend/screens/editor/inspector/scripts/expressionPopupPlacement.ts";
import {
  clientRectToCanvasPoint,
  chooseDropSlotGeometry,
  connectorEndpoints,
  editorConnectorPath,
  editorConnectorPathWithRoute,
  insertStepAtTarget,
  isStepSurfacePointerTarget,
  insertionTargetAfter,
  insertionTargetsForStep,
  positionEditorBesideNode,
  positionEditorOnCanvas,
} from "../../../frontend/screens/editor/inspector/scripts/scriptEditorModel.ts";
const notice = (message) => ({ op: "notice", message });
const expressionTreeSource = readFileSync(
  new URL("../../../frontend/screens/editor/inspector/scripts/ExpressionTree.tsx", import.meta.url),
  "utf8",
).replace(/\r\n/gu, "\n");
const editorStyles = readFileSync(
  new URL("../../../frontend/screens/editor/inspector/scripts/scriptsEditor.less", import.meta.url),
  "utf8",
).replace(/\r\n/gu, "\n");
const flowBlocksSource = readFileSync(
  new URL(
    "../../../frontend/screens/editor/inspector/scripts/scriptFlowBlocks.tsx",
    import.meta.url,
  ),
  "utf8",
).replace(/\r\n/gu, "\n");
const flowStyles = readFileSync(
  new URL("../../../frontend/screens/editor/inspector/scripts/scriptsFlow.less", import.meta.url),
  "utf8",
).replace(/\r\n/gu, "\n");
const flowNodesSource = readFileSync(
  new URL(
    "../../../frontend/screens/editor/inspector/scripts/scriptFlowNodes.tsx",
    import.meta.url,
  ),
  "utf8",
).replace(/\r\n/gu, "\n");
const blockEditorSource = readFileSync(
  new URL(
    "../../../frontend/screens/editor/inspector/scripts/ScriptBlockEditor.tsx",
    import.meta.url,
  ),
  "utf8",
).replace(/\r\n/gu, "\n");
const applyPanelSource = blockEditorSource.slice(
  blockEditorSource.indexOf("const applyPanel"),
  blockEditorSource.indexOf("const closePanel"),
);
const expressionInspectorSource = readFileSync(
  new URL(
    "../../../frontend/screens/editor/inspector/scripts/ExpressionInspector.tsx",
    import.meta.url,
  ),
  "utf8",
).replace(/\r\n/gu, "\n");
const expressionEditorSource = readFileSync(
  new URL(
    "../../../frontend/screens/editor/inspector/scripts/ExpressionEditor.tsx",
    import.meta.url,
  ),
  "utf8",
).replace(/\r\n/gu, "\n");
const scriptEquationModalSource = readFileSync(
  new URL(
    "../../../frontend/screens/editor/inspector/scripts/ScriptEquationEditorModal.tsx",
    import.meta.url,
  ),
  "utf8",
).replace(/\r\n/gu, "\n");
const equationEditorSource = readFileSync(
  new URL("../../../frontend/screens/editor/curveEvents/EquationEditor.tsx", import.meta.url),
  "utf8",
).replace(/\r\n/gu, "\n");
const nodeEditorsSource = readFileSync(
  new URL(
    "../../../frontend/screens/editor/inspector/scripts/scriptNodeEditors.tsx",
    import.meta.url,
  ),
  "utf8",
).replace(/\r\n/gu, "\n");
const assignmentTargetEditorSource = readFileSync(
  new URL(
    "../../../frontend/screens/editor/inspector/scripts/AssignmentTargetEditor.tsx",
    import.meta.url,
  ),
  "utf8",
).replace(/\r\n/gu, "\n");
const actionLibrarySource = readFileSync(
  new URL(
    "../../../frontend/screens/editor/inspector/scripts/ScriptActionLibrary.tsx",
    import.meta.url,
  ),
  "utf8",
).replace(/\r\n/gu, "\n");
const ifBlockSource = flowBlocksSource.slice(
  flowBlocksSource.indexOf('if (step.op === "if")'),
  flowBlocksSource.indexOf('if (step.op === "repeat"'),
);
test("leaf expression previews do not paint a duplicate root selection", () => {
  assert.match(expressionTreeSource, /showSelected=\{!isDirectlySelectableExpression\(value\)\}/u);
});
test("assignment fields keep their label and editor on one right-aligned row", () => {
  assert.match(
    editorStyles,
    /\.redux-script-assignment-editor > \.redux-script-form-field \{[\s\S]*?grid-template-columns: minmax\(8rem, 0\.36fr\) minmax\(0, 1fr\);/u,
  );
  assert.match(
    editorStyles,
    /\.redux-script-assignment-editor > \.redux-script-form-field > :not\(\.redux-script-form-label\) \{[\s\S]*?justify-self: end;/u,
  );
});
test("all editor form rows share the label-and-control layout", () => {
  assert.match(
    editorStyles,
    /\.redux-script-form-field,[\s\S]*?grid-template-columns: minmax\(8rem, 0\.36fr\) minmax\(0, 1fr\);/u,
  );
  assert.match(
    editorStyles,
    /\.redux-script-form-field > :not\(\.redux-script-form-label\),[\s\S]*?justify-self: end;/u,
  );
  assert.match(editorStyles, /\.redux-script-condition-editor label/u);
  assert.match(editorStyles, /\.redux-script-schema-field/u);
});
test("for-each source does not duplicate the selected collection label", () => {
  const nodeEditorsSource = readFileSync(
    new URL(
      "../../../frontend/screens/editor/inspector/scripts/scriptNodeEditors.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.doesNotMatch(nodeEditorsSource, /redux-script-for-each-source-summary/u);
});
test("modify actions open their inner field-assignment editor", () => {
  assert.match(
    blockEditorSource,
    /inlineEditorStep\.op === "assign"[\s\S]*?inlineEditorStep\.op === "update"/u,
  );
  assert.match(
    blockEditorSource,
    /editorPath.*\[\.\.\.insertedPath, \{ branch: "steps", index: 0 \}\]/su,
  );
});
test("palette drag does not replay as a second click insertion", () => {
  assert.match(blockEditorSource, /suppressPaletteClickRef/u);
  assert.match(blockEditorSource, /if \(suppressPaletteClickRef\.current\)/u);
  assert.match(blockEditorSource, /suppressPaletteClickRef\.current = true/u);
});
test("FX uses the curve-style formula popup instead of the AST popup", () => {
  assert.match(expressionEditorSource, /ScriptEquationEditorPopup/u);
  assert.match(expressionEditorSource, /createPortal/u);
  assert.match(expressionEditorSource, /reduxScriptExpressionFxButton[\s\S]*?<Icon name="fx"/u);
  assert.doesNotMatch(expressionEditorSource, /reduxScriptExpressionFxWindow/u);
  assert.match(
    scriptEquationModalSource,
    /<EquationEditor[\s\S]*tokenize=\{tokenizeScriptFormula\}/u,
  );
  assert.doesNotMatch(scriptEquationModalSource, /from .*Modal/u);
});
test("clicking any configurable step opens its primary editor card", () => {
  assert.match(
    flowBlocksSource,
    /export function stepNeedsEditor\(step: ExtensionScriptStep\): boolean \{[\s\S]*?return true;\s*\}/u,
  );
});
test("compact FX controls occupy the right edge of their form row", () => {
  assert.match(
    editorStyles,
    /\.redux-script-expression-composer\.is-compact \{[\s\S]*?width: 100%;[\s\S]*?margin-inline-start: auto;/u,
  );
  assert.match(
    editorStyles,
    /\.redux-script-expression-composer\.is-compact \.reduxScriptExpressionInputRow \{[\s\S]*?justify-content: flex-end;/u,
  );
});
test("action groups use settings-style short accent headings without counts", () => {
  assert.match(
    editorStyles +
      readFileSync(
        new URL(
          "../../../frontend/screens/editor/inspector/scripts/scriptsLibrary.less",
          import.meta.url,
        ),
        "utf8",
      ),
    /redux-script-node-palette-group h3[\s\S]*redux-compact-section-heading\(\)[\s\S]*h3::after[\s\S]*redux-compact-section-heading-rule\(\)/u,
  );
  assert.doesNotMatch(actionLibrarySource, /redux-script-node-palette-group-count/u);
  assert.doesNotMatch(
    actionLibrarySource,
    /redux-script-library-toolbar|redux-script-action-history/u,
  );
});
test("step deletion and script history share keyboard and multi-select paths", () => {
  assert.match(blockEditorSource, /event\.key === "Delete" \|\| event\.key === "Backspace"/u);
  assert.match(blockEditorSource, /selectedIds\][\s\S]*removeStepAtPath/u);
  assert.match(blockEditorSource, /canUndo[\s\S]*onUndo[\s\S]*canRedo[\s\S]*onRedo/u);
  const scriptsPanelSource = readFileSync(
    new URL("../../../frontend/screens/editor/inspector/scripts/ScriptsPanel.tsx", import.meta.url),
    "utf8",
  ).replace(/\r\n/gu, "\n");
  assert.match(scriptsPanelSource, /undo: \[\.\.\.history\.undo, baseSteps\]\.slice\(-100\)/u);
  assert.match(scriptsPanelSource, /redo: \[\]/u);
});
test("if branches own continuation connectors instead of a parent rail through else", () => {
  assert.match(
    flowBlocksSource,
    /<StepConnectorPair[\s\S]*?showBottom=\{steps\.length > 0 \|\| hasFollowingSibling \|\| !collapsed\}/u,
  );
  assert.match(
    ifBlockSource,
    /\{nested && \([\s\S]*?StepConnectorPair[\s\S]*?redux-script-scope-header-row/u,
  );
  assert.match(flowBlocksSource, /redux-script-branch/u);
  assert.match(flowBlocksSource, /label !== null/u);
  assert.match(flowBlocksSource, /label: null/u);
  assert.match(flowBlocksSource, /onClick=\{onParentClick\}/u);
  assert.doesNotMatch(flowBlocksSource, /redux-script-branch-header/u);
  assert.doesNotMatch(flowBlocksSource, /data-connector-mode/u);
  assert.doesNotMatch(flowStyles, /data-connector-mode|redux-script-tree-connector-branch/u);
  assert.doesNotMatch(flowBlocksSource, /showLabel|is-\$\{branch\}/u);
  assert.doesNotMatch(flowStyles, /redux-script-multi-step/u);
});
test("nested flow bodies keep recursive indentation at every depth", () => {
  assert.doesNotMatch(
    flowStyles,
    /\.redux-script-step-children \.redux-script-step-children\s*\{[\s\S]*?margin-inline-start:\s*0;/u,
  );
  assert.match(
    flowStyles,
    /\.redux-script-step-children\s*\{[\s\S]*?margin-inline-start:\s*var\(--space-4\);/u,
  );
  assert.match(flowBlocksSource, /<StepList[\s\S]*?branch=\{branch\}[\s\S]*?pathPrefix=\{path\}/u);
  assert.match(
    flowBlocksSource,
    /<ScriptBranchView[\s\S]*?path=\{path\}[\s\S]*?hasFollowingSibling=/u,
  );
});
test("branch connectors join the shared rail without opening a second vertical rail", () => {
  assert.match(flowBlocksSource, /redux-script-branch-body/u);
  assert.match(flowBlocksSource, /redux-script-branch-content redux-script-collapsible-body/u);
  assert.match(flowStyles, /\.redux-script-branch\s*\{[\s\S]*?display:\s*contents;/u);
  assert.match(
    flowBlocksSource,
    /label !== null[\s\S]*?<div className="redux-script-block-row redux-script-scope-header-row">[\s\S]*?<StepConnectorPair[\s\S]*?redux-script-scope-header/u,
  );
  assert.doesNotMatch(flowBlocksSource, /redux-script-branch-header/u);
  assert.doesNotMatch(flowStyles, /redux-script-branch-header/u);
  assert.match(
    flowStyles,
    /\.redux-script-step-surface,[\s\S]*?border-inline-start:\s*2px solid var\(--redux-script-step-border-color/u,
  );
  assert.doesNotMatch(flowBlocksSource, /BranchConnectorPair/u);
  assert.doesNotMatch(flowStyles, /redux-script-branch-connector/u);
});
test("branch scopes and empty bodies use the shared step-row geometry", () => {
  assert.match(flowBlocksSource, /function EmptyBodyRow/u);
  assert.match(
    flowBlocksSource,
    /redux-script-block-row redux-script-empty-body-row[\s\S]*?<StepConnectorPair/u,
  );
  assert.match(flowBlocksSource, /<EmptyBodyRow[\s\S]*?continueLastConnector/u);
  assert.match(flowBlocksSource, /redux-script-branch-content redux-script-collapsible-body/u);
  assert.match(flowStyles, /\.redux-script-branch\s*\{[\s\S]*?display:\s*contents;/u);
  assert.match(flowStyles, /\.redux-script-empty-body-row\s*\{/u);
});
test("if and else bodies preserve one indentation level per nested scope", () => {
  assert.match(flowBlocksSource, /redux-script-branch-content redux-script-collapsible-body/u);
  assert.match(
    flowStyles,
    /\.redux-script-branch-body\s*\{[\s\S]*?margin-inline-start:\s*var\(--space-4\);/u,
  );
  assert.doesNotMatch(
    flowStyles,
    /\.redux-script-step-children \.redux-script-step-children\s*\{[\s\S]*?margin-inline-start:\s*0;/u,
  );
});
test("empty branch copy is centered and else reuses the ordinary step connector", () => {
  assert.doesNotMatch(flowBlocksSource, /function BranchConnectorPair/u);
  assert.match(
    flowBlocksSource,
    /label !== null[\s\S]*?<StepConnectorPair[\s\S]*?showBottom=\{steps\.length > 0 \|\| hasFollowingSibling \|\| !collapsed\}/u,
  );
  assert.match(
    flowBlocksSource,
    /redux-script-branch-content redux-script-collapsible-body[\s\S]*?label !== null[\s\S]*?<StepList/u,
  );
  assert.doesNotMatch(flowStyles, /redux-script-branch-connector/u);
  assert.match(
    flowStyles,
    /\.redux-script-step-children > \.redux-script-step-list > \.redux-script-empty-body-row,\s*\.redux-script-empty-body-row\s*\{[\s\S]*?display:\s*flex;/u,
  );
});
test("scope rows can fold their recursive bodies without changing the step identity", () => {
  assert.match(blockEditorSource, /collapsedScopeIds/u);
  assert.match(blockEditorSource, /collapsedBranchIds/u);
  assert.match(blockEditorSource, /onToggleScope/u);
  assert.match(blockEditorSource, /onToggleBranch/u);
  assert.match(
    flowBlocksSource,
    /<ScopeDisclosure[\s\S]*?onToggle=\{\(\) => layout\.onToggleBranch\(stepId, "then"\)\}/u,
  );
  assert.match(flowBlocksSource, /label !== null[\s\S]*?<ScopeDisclosure[\s\S]*?<Button/u);
  assert.match(
    flowBlocksSource,
    /redux-script-collapsible-body\$\{collapsed \? " is-collapsed" : ""\}/u,
  );
  assert.match(flowStyles, /\.redux-script-collapsible-body\s*\{[\s\S]*?transition:/u);
  assert.match(
    flowStyles,
    /\.redux-script-collapsible-body\.is-collapsed\s*\{[\s\S]*?grid-template-rows:\s*0fr/u,
  );
});
test("applying an embedded editor closes the whole editor session", () => {
  assert.match(applyPanelSource, /setCurrentStepEditor\(null\)/u);
  assert.match(applyPanelSource, /setActiveId\(null\)/u);
});
test("native step dragging captures the pointer and clones the real step surface", () => {
  assert.match(blockEditorSource, /setPointerCapture\(event\.pointerId\)/u);
  assert.match(
    blockEditorSource,
    /const captureTarget =\s*event\.target\.closest<HTMLElement>\("\.redux-script-step-surface"\)/u,
  );
  assert.match(blockEditorSource, /captureTarget\.setPointerCapture\(event\.pointerId\)/u);
  assert.match(blockEditorSource, /captureTarget,\s*\n\s*\};/u);
  assert.match(blockEditorSource, /releasePointerCapture\(gesture\.pointerId\)/u);
  assert.match(flowNodesSource, /sourceElement/u);
  assert.match(flowNodesSource, /cloneNode\(true\)/u);
  assert.match(flowNodesSource, /clone\.classList\.remove\("is-dragging"\)/u);
  assert.match(flowStyles, /\.redux-script-drag-ghost\s*\{[\s\S]*?opacity:\s*0\.55;/u);
  assert.match(
    flowStyles,
    /\.redux-script-insertion-slot\.is-drag-target,[\s\S]*?\.redux-script-insertion-slot\.is-active\s*\{[\s\S]*?min-height:\s*0;/u,
  );
  assert.match(
    flowStyles,
    /\.redux-script-block-row\.is-dragging,[\s\S]*?\.redux-script-step-container\.is-dragging\s*\{[\s\S]*?display:\s*none;/u,
  );
  assert.match(
    flowStyles,
    /\.redux-script-step-container\.is-dragging\s*\{[\s\S]*?display:\s*none;/u,
  );
  assert.match(
    flowStyles,
    /\.redux-script-insertion-slot\[data-script-drop-end="true"\]\s*\{[\s\S]*?display:\s*none;/u,
  );
  assert.match(blockEditorSource, /dragPlaceholderHeight/u);
});
test("native step dragging reserves a real preview slot and snaps the ghost", () => {
  assert.match(blockEditorSource, /dragGhostHeight/u);
  assert.match(blockEditorSource, /ghostHeight:/u);
  assert.match(blockEditorSource, /dragPreviewSteps/u);
  assert.match(blockEditorSource, /setDragGhostHeight\(gesture\.ghostHeight\)/u);
  assert.match(flowBlocksSource, /isDragTarget/u);
  assert.match(blockEditorSource, /dropTarget,\s*scheduleDragGhostPosition/u);
  assert.match(flowBlocksSource, /dragPlaceholderHeight/u);
  assert.match(flowNodesSource, /width: `\$\{width\}px`/u);
});
test("native step dragging preserves source scale and animates live reflow", () => {
  assert.match(
    blockEditorSource,
    /const ghostSource = event\.currentTarget\.classList\.contains\("redux-script-step-container"\)[\s\S]*?event\.currentTarget[\s\S]*?connectorAnchor\(event\.currentTarget\)[\s\S]*?setDragGhostSource\(ghostSource\)/u,
  );
  assert.match(blockEditorSource, /ghostRect\.width \/ safeScale/u);
  assert.match(
    blockEditorSource,
    /ghostOffsetX: pointerOffsetInLayout\([\s\S]*?ghostRect\.width \/ safeScale/u,
  );
  assert.match(
    blockEditorSource,
    /ghostWidth: rect\.width,[\s\S]*?ghostHeight: rect\.height,[\s\S]*?pointerOffsetInLayout\(event\.clientX, rect\.left, rect\.width, rect\.width\)/u,
  );
  assert.match(blockEditorSource, /surfaceRect = surface\.getBoundingClientRect\(\)/u);
  assert.doesNotMatch(flowNodesSource, /scale\(\$\{scale\}\)/u);
  assert.match(
    flowStyles,
    /\.redux-script-block-row\.is-drag-flip-initial,[\s\S]*?transform: translate3d\(/u,
  );
  assert.match(
    flowStyles,
    /\.redux-script-block-row\.is-drag-flip-settling,[\s\S]*?transition:[\s\S]*?transform/u,
  );
});
test("nested create wrappers expose their child as the floating editor anchor", () => {
  assert.match(flowBlocksSource, /data-script-editor-anchor-id=\{createStepId\}/u);
  assert.match(
    blockEditorSource,
    /\[data-script-step-id="\$\{activeId\}"\], \[data-script-editor-anchor-id="\$\{activeId\}"\]/u,
  );
});
test("create summaries stay compact and use the foreground color", () => {
  assert.match(flowNodesSource, /if \(step\.op === "create"\)[\s\S]*?redux-script-create-summary/u);
  assert.match(
    flowStyles,
    /\.redux-script-create-summary\s*\{[\s\S]*?color: var\(--foreground\);/u,
  );
  assert.match(
    flowStyles,
    /\.redux-script-create-summary \.redux-script-token-binding\s*\{[\s\S]*?color: var\(--accent\);/u,
  );
  assert.ok(flowNodesSource.includes('{" "}'));
});
test("floating editor connectors follow the enter animation frame by frame", () => {
  assert.match(blockEditorSource, /enterFramesRemaining/u);
  assert.match(blockEditorSource, /card\.addEventListener\("animationstart"/u);
  assert.doesNotMatch(blockEditorSource, /getAnimations\(\)/u);
  assert.match(blockEditorSource, /updateConnector\(\);\s*const observer/u);
  assert.match(
    blockEditorSource,
    /if \(!surface \|\| !card \|\| !node\)[\s\S]*?requestAnimationFrame\(updateConnector\)/u,
  );
});
test("floating editor dragging locks the rendered canvas scale and pauses auto-placement", () => {
  assert.match(nodeEditorsSource, /getBoundingClientRect\(\)\.width \/ surface\.offsetWidth/u);
  assert.match(nodeEditorsSource, /panelRect\.left - surfaceRect\.left\) \/ safeScale/u);
  assert.match(nodeEditorsSource, /const safeScale = Number\.isFinite\(renderedScale\)/u);
  assert.match(nodeEditorsSource, /gesture\.currentX = gesture\.originX \+ dx \/ gesture\.scale/u);
  assert.match(blockEditorSource, /if \(editorDetached \|\| editorDragging\) \{[\s\S]*?return;/u);
  assert.match(
    expressionEditorSource,
    /placement\.side === "below"[\s\S]*?cardRect\.bottom[\s\S]*?placement\.side === "above"[\s\S]*?cardRect\.top/u,
  );
  assert.match(
    expressionEditorSource,
    /placement\.side === "below"[\s\S]*?popupRect\.top[\s\S]*?placement\.side === "above"[\s\S]*?popupRect\.bottom/u,
  );
  assert.match(
    expressionEditorSource,
    /popupRect\.left - surfaceRect\.left\) \/ fxDragScaleRef\.current/u,
  );
});
test("every nested body list renders the empty-body hint without a caller-only scope marker", () => {
  assert.match(
    flowBlocksSource,
    /const isNested = branch !== "root" \|\| pathPrefix\.length > 0;/u,
  );
  assert.match(
    flowBlocksSource,
    /steps\.length === 0 && isNested && \([\s\S]*?workspace\.scripts\.studio\.emptyBranch/u,
  );
  assert.doesNotMatch(flowBlocksSource, /scopeBodyPath/u);
});
test("assignment targets can select fields on collection bindings", () => {
  assert.match(expressionInspectorSource, /receiverIsArray && mode !== "target"/u);
  assert.match(expressionInspectorSource, /mode === "target"/u);
});
test("script expression fields expose their inspector inside the edit card", () => {
  assert.match(expressionEditorSource, /const inlineInspector\s*=\s*!floating && !compact/u);
  assert.match(expressionEditorSource, /!floating && !compact && inlineInspector/u);
  assert.match(expressionEditorSource, /mode=\{mode\}/u);
});
test("assignment editors keep targets as selectors and values as compact FX fields", () => {
  assert.match(assignmentTargetEditorSource, /redux-script-assignment-target-picker/u);
  assert.match(nodeEditorsSource, /compact\s+advanced/u);
  assert.match(assignmentTargetEditorSource, /editableAssignmentFields\(step, source\.object\)/u);
  assert.match(
    editorStyles,
    /\.redux-script-expression-composer\.is-compact \.reduxScriptExpressionInputRow\s*\{[\s\S]*?flex-wrap:\s*nowrap;/u,
  );
  assert.match(
    editorStyles,
    /\.redux-script-expression-composer\.is-compact \.reduxScriptExpressionInput\s*\{[\s\S]*?width:\s*min\(15rem, 100%\);/u,
  );
});
test("script FX fields reuse the curve equation editor surface", () => {
  assert.match(expressionEditorSource, /ScriptEquationEditorModal/u);
  assert.doesNotMatch(expressionEditorSource, /reduxScriptExpressionFxWindow/u);
  assert.match(scriptEquationModalSource, /from "\.\.\/\.\.\/curveEvents\/EquationEditor\.tsx"/u);
  assert.match(scriptEquationModalSource, /tokenize=\{tokenizeScriptFormula\}/u);
  assert.match(scriptEquationModalSource, /<EquationEditor[\s\S]*?value=\{value\}/u);
  assert.match(equationEditorSource, /className=\{`curve-equation-editor/u);
});
test("metadata editing belongs to the update action group and groups stay scannable", () => {
  assert.match(
    actionLibrarySource,
    /OBJECT_UPDATE_ACTIONS = new Set\(\[[\s\S]*?"edit-metadata"[\s\S]*?\]\)/u,
  );
  assert.match(actionLibrarySource, /data-action-group=\{group\}/u);
  assert.doesNotMatch(actionLibrarySource, /redux-script-node-palette-group-count/u);
  assert.match(
    editorStyles +
      readFileSync(
        new URL(
          "../../../frontend/screens/editor/inspector/scripts/scriptsLibrary.less",
          import.meta.url,
        ),
        "utf8",
      ),
    /redux-script-node-palette-group h3::after[\s\S]*redux-compact-section-heading-rule\(\)/u,
  );
});
test("primary and secondary floating windows share focus pulse and canvas gap", () => {
  assert.match(
    editorStyles,
    /\.redux-script-floating-window\.is-active-surface\s*\{[\s\S]*?animation: redux-script-floating-window-pulse 1\.6s[\s\S]*?infinite;/u,
  );
  assert.doesNotMatch(editorStyles, /\.redux-script-floating-window:hover/u);
  assert.match(editorStyles, /redux-script-floating-window-edge-pulse/u);
  assert.match(
    editorStyles,
    /redux-script-floating-window-edge-pulse[\s\S]*?filter: brightness\(1\.32\)/u,
  );
  assert.match(nodeEditorsSource, /activeSurface === "primary"/u);
  assert.match(expressionEditorSource, /setActiveSurface\("secondary"\)/u);
  assert.match(expressionEditorSource, /activeSurface === "secondary"/u);
  assert.match(
    scriptEquationModalSource,
    /redux-script-floating-window reduxScriptExpressionFxWindow[\s\S]*?is-active-surface/u,
  );
  assert.match(
    scriptEquationModalSource,
    /redux-script-editor-card-header reduxScriptExpressionFxHeader/u,
  );
  assert.match(
    scriptEquationModalSource,
    /redux-script-editor-card-body reduxScriptExpressionFxBody/u,
  );
  assert.match(editorStyles, /reduxScriptExpressionFxConnector path[\s\S]*?stroke-width: 4px/u);
  assert.match(
    editorStyles,
    /reduxScriptExpressionFxBody > \.redux-script-editor-card-content[\s\S]*?scrollbar-width: none/u,
  );
  assert.match(scriptEquationModalSource, /onActivate\?\(\)/u);
  assert.doesNotMatch(editorStyles, /redux-script-floating-window:focus-within/u);
  assert.match(flowStyles + editorStyles, /redux-script-floating-window/u);
  assert.match(
    readFileSync(
      new URL(
        "../../../frontend/screens/editor/inspector/scripts/expressionPopupPlacement.ts",
        import.meta.url,
      ),
      "utf8",
    ),
    /SCRIPT_FLOATING_WINDOW_GAP/u,
  );
  assert.match(
    readFileSync(
      new URL(
        "../../../frontend/screens/editor/inspector/scripts/scriptEditorModel.ts",
        import.meta.url,
      ),
      "utf8",
    ),
    /export const SCRIPT_FLOATING_WINDOW_GAP = 24/u,
  );
});
test("the expression popup uses a clear stacked lane when the available side overlaps steps", () => {
  const card = { x: 320, y: 30, width: 440, height: 240 };
  const viewport = { x: 0, y: 0, width: 800, height: 750 };
  const steps = [{ x: 30, y: 150, width: 290, height: 200 }];
  const popup = placeExpressionPopup(card, viewport, 16, steps);
  assert.ok(popup.y >= card.y + card.height);
  assert.ok(popup.x >= 0 && popup.x + popup.width <= viewport.width);
  assert.ok(popup.y + popup.maxHeight <= viewport.height);
});
test("the expression connector ends on the secondary window header edge", () => {
  const placement = placeExpressionPopup(
    { x: 100, y: 100, width: 200, height: 80 },
    { x: 0, y: 0, width: 1_000, height: 800 },
    16,
  );
  assert.equal(placement.side, "right");
  assert.match(
    expressionConnectorPath(placement, placement.x, placement.y, 16) ?? "",
    new RegExp(` ${placement.y + 24}$`, "u"),
  );
});
function closestTarget(surfaceOwner) {
  return {
    closest(selector) {
      if (selector === ".redux-script-step-surface") {
        return surfaceOwner;
      }
      return null;
    },
  };
}
function surfaceTarget(stepRoot) {
  return {
    closest(selector) {
      return selector === "[data-script-step-id]" ? stepRoot : null;
    },
  };
}
function ids() {
  const names = new WeakMap();
  let next = 0;
  return (step) => {
    const existing = names.get(step);
    if (existing) {
      return existing;
    }
    const id = `node-${next++}-${step.op}`;
    names.set(step, id);
    return id;
  };
}
test("the plus target inserts after the selected root node", () => {
  const first = notice("first");
  const steps = [first, notice("last")];
  const idForStep = ids();
  const target = insertionTargetAfter(steps, [{ branch: "root", index: 0 }], idForStep);
  const next = insertStepAtTarget(steps, target, notice("inserted"), idForStep);
  assert.deepEqual(
    next.map((step) => step.message),
    ["first", "inserted", "last"],
  );
});
test("step dragging starts only from the current step surface", () => {
  const stepRoot = {};
  const childRoot = {};
  const stepSurface = surfaceTarget(stepRoot);
  const childSurface = surfaceTarget(childRoot);
  assert.equal(isStepSurfacePointerTarget(closestTarget(stepSurface), stepRoot), true);
  assert.equal(isStepSurfacePointerTarget(closestTarget(childSurface), stepRoot), false);
  assert.equal(isStepSurfacePointerTarget({ closest: () => null }, stepRoot), false);
});
test("a control node exposes its branch insertion targets", () => {
  const control = {
    op: "if",
    condition: { source: "selection", kind: "notes", test: "hasAny" },
    then: [notice("then")],
    else: [notice("else")],
  };
  const steps = [control];
  const idForStep = ids();
  const targets = insertionTargetsForStep(steps, [{ branch: "root", index: 0 }], idForStep);
  assert.deepEqual(
    targets.map((target) => target.branch),
    ["root", "then", "else"],
  );
  assert.equal(targets[1].listOwner, idForStep(control));
});
test("the plus target inserts into a loop body without changing siblings", () => {
  const loop = { op: "repeat", count: 2, steps: [notice("body")] };
  const sibling = notice("sibling");
  const steps = [loop, sibling];
  const idForStep = ids();
  const targets = insertionTargetsForStep(steps, [{ branch: "root", index: 0 }], idForStep);
  const bodyTarget = targets.find((target) => target.branch === "steps");
  const next = insertStepAtTarget(steps, bodyTarget, notice("added"), idForStep);
  assert.deepEqual(
    next[0].steps.map((step) => step.message),
    ["body", "added"],
  );
  assert.equal(next[1], sibling);
});
test("embedded editor placement uses canvas coordinates and stays session-only", () => {
  const point = clientRectToCanvasPoint(
    { left: 220, top: 140, width: 120, height: 40 },
    { left: 100, top: 80, width: 900, height: 600 },
    2,
  );
  assert.deepEqual(point, { x: 60, y: 30 });
  const position = positionEditorBesideNode(
    { left: 220, top: 140, width: 120, height: 40 },
    { left: 100, top: 80, width: 900, height: 600 },
    2,
  );
  assert.deepEqual(position, { x: 152, y: 30, detached: false });
  const clearLanePosition = positionEditorBesideNode(
    { left: 220, top: 140, width: 120, height: 40 },
    { left: 100, top: 80, width: 900, height: 600 },
    2,
    32,
    [{ left: 420, top: 240, width: 80, height: 40 }],
  );
  assert.deepEqual(clearLanePosition, { x: 232, y: 30, detached: false });
});
test("embedded editor placement stays in canvas coordinates outside the viewport", () => {
  const viewport = { left: 100, top: 80, width: 500, height: 360 };
  const surface = viewport;
  const preferred = { x: 420, y: 300, detached: false };
  const position = positionEditorOnCanvas(
    preferred,
    { left: 420, top: 300, width: 80, height: 40 },
    surface,
    240,
    1,
    180,
  );
  assert.deepEqual(position, preferred);
});
test("embedded editor connector uses a smooth cubic curve", () => {
  assert.equal(
    editorConnectorPath({ x: 10, y: 20 }, { x: 210, y: 80 }),
    "M 10 20 C 82 20, 138 80, 210 80",
  );
});
test("embedded editor connector starts on a horizontal step edge and chooses the shortest card edge", () => {
  const endpoints = connectorEndpoints(
    { left: 100, top: 200, width: 120, height: 40 },
    { left: 240, top: 40, width: 300, height: 100 },
  );
  assert.equal(endpoints.start.x, 220);
  assert.equal(endpoints.start.y, 220);
  assert.equal(endpoints.startSide, "right");
  assert.equal(endpoints.endSide, "left");
  assert.equal(endpoints.end.y, 90);
});
test("embedded editor connector always exits from the step's right edge", () => {
  const endpoints = connectorEndpoints(
    { left: 320, top: 200, width: 120, height: 40 },
    { left: 40, top: 40, width: 160, height: 100 },
  );
  assert.equal(endpoints.startSide, "right");
  assert.equal(endpoints.start.x, 440);
});
test("embedded editor connector keeps the right edge when the first right lane is blocked", () => {
  const source = { left: 100, top: 100, width: 80, height: 40 };
  const target = { left: 300, top: 250, width: 160, height: 100 };
  const endpoints = connectorEndpoints(source, target, [
    { left: 180, top: 100, width: 30, height: 30 },
  ]);
  assert.equal(endpoints.startSide, "right");
  assert.equal(endpoints.start.x, source.left + source.width);
  assert.match(
    editorConnectorPath(
      endpoints.start,
      endpoints.end,
      72,
      [{ x: 180, y: 100, width: 30, height: 30 }],
      "avoid-obstacles",
      endpoints,
    ),
    /^M 180 120 C (?:1|2)\d+(?:\.\d+)? 120/u,
  );
});
test("embedded editor connector keeps a horizontal tangent when the card is above the step", () => {
  const endpoints = connectorEndpoints(
    { left: 100, top: 200, width: 120, height: 40 },
    { left: 240, top: 40, width: 300, height: 100 },
  );
  const path = editorConnectorPath(endpoints.start, endpoints.end, 72, [], "direct", endpoints);
  const firstCurve = [...path.matchAll(/C ([^,]+) ([^,]+),/gu)][0];
  assert.ok(firstCurve);
  assert.equal(Number(firstCurve[2]), endpoints.start.y);
  assert.ok(Number(firstCurve[1]) > endpoints.start.x);
});
test("embedded editor connector keeps the historical horizontal cubic", () => {
  assert.equal(
    editorConnectorPath({ x: 100, y: 200 }, { x: 180, y: 100 }, 72),
    "M 100 200 C 140 200, 140 100, 180 100",
  );
  assert.equal(
    editorConnectorPath({ x: 100, y: 20 }, { x: 180, y: 100 }, 72),
    "M 100 20 C 140 20, 140 100, 180 100",
  );
});
test("embedded editor connector stays a single cubic even with nearby steps", () => {
  const path = editorConnectorPath({ x: 10, y: 20 }, { x: 210, y: 80 }, 72, [
    { x: 70, y: 0, width: 80, height: 60 },
  ]);
  assert.match(path, /^M 10 20 C /);
  assert.match(path, /210 80$/);
  assert.equal((path.match(/ C /g) ?? []).length, 1);
});

test("embedded editor connector keeps one cubic while dragging", () => {
  const obstacle = { x: 220, y: 40, width: 80, height: 80 };
  const before = editorConnectorPath(
    { x: 100, y: 100 },
    { x: 210, y: 100 },
    72,
    [obstacle],
    "direct",
  );
  const during = editorConnectorPath(
    { x: 100, y: 100 },
    { x: 230, y: 100 },
    72,
    [obstacle],
    "direct",
  );
  assert.equal((before.match(/ C /g) ?? []).length, 1);
  assert.equal((during.match(/ C /g) ?? []).length, 1);
});

test("dragging keeps the direct connector topology", () => {
  const endpointSides = { startSide: "right", endSide: "left" };
  const first = editorConnectorPathWithRoute(
    { x: 10, y: 20 },
    { x: 210, y: 80 },
    72,
    [{ x: 70, y: 0, width: 80, height: 60 }],
    "avoid-obstacles",
    endpointSides,
  );
  assert.deepEqual(first.route, { kind: "direct" });
  const moved = editorConnectorPathWithRoute(
    { x: 10, y: 40 },
    { x: 240, y: 100 },
    72,
    [],
    "avoid-obstacles",
    endpointSides,
    first.route,
  );
  assert.deepEqual(moved.route, first.route);
  assert.equal((moved.path.match(/ C /g) ?? []).length, 1);
});

test("obstacles do not change the direct connector route", () => {
  const endpointSides = { startSide: "right", endSide: "left" };
  const obstacle = { x: 160, y: 70, width: 80, height: 80 };
  const first = editorConnectorPathWithRoute(
    { x: 100, y: 100 },
    { x: 300, y: 100 },
    72,
    [obstacle],
    "avoid-obstacles",
    endpointSides,
  );
  const moved = editorConnectorPathWithRoute(
    { x: 100, y: 100 },
    { x: 300, y: 155 },
    72,
    [obstacle],
    "avoid-obstacles",
    endpointSides,
    first.route,
  );
  assert.deepEqual(first.route, { kind: "direct" });
  assert.deepEqual(moved.route, { kind: "direct" });
  assert.equal((first.path.match(/ C /g) ?? []).length, 1);
  assert.equal((moved.path.match(/ C /g) ?? []).length, 1);
});

test("drop-slot selection prefers the deepest empty nested body", () => {
  const root = {
    listKey: "root|root",
    pathPrefix: [],
    branch: "root",
    index: 1,
    rect: { left: 0, top: 100, width: 400, height: 2 },
    depth: 0,
    empty: false,
  };
  const nested = {
    listKey: "root:0|steps",
    pathPrefix: [{ branch: "root", index: 0 }],
    branch: "steps",
    index: 0,
    rect: { left: 40, top: 100, width: 300, height: 28 },
    depth: 1,
    empty: true,
  };
  const selected = chooseDropSlotGeometry([root, nested], 80, 112, [{ branch: "root", index: 2 }]);
  assert.equal(selected?.listKey, nested.listKey);
  assert.equal(selected?.empty, true);
});

test("drop-slot selection rejects a node's own child list", () => {
  const child = {
    listKey: "root:0|steps",
    pathPrefix: [{ branch: "root", index: 0 }],
    branch: "steps",
    index: 0,
    rect: { left: 0, top: 0, width: 300, height: 28 },
    depth: 1,
    empty: true,
  };
  assert.equal(chooseDropSlotGeometry([child], 20, 10, [{ branch: "root", index: 0 }]), null);
});

test("zero-height insertion slots still provide a stable drag target", () => {
  const slot = {
    listKey: "root|root",
    pathPrefix: [],
    branch: "root",
    index: 1,
    rect: { left: 0, top: 100, width: 400, height: 0 },
    depth: 0,
    empty: false,
  };

  assert.equal(chooseDropSlotGeometry([slot], 80, 106, [{ branch: "root", index: 0 }])?.index, 1);
});

test("a traversal end marker defines the boundary before the following sibling", () => {
  const traversalEnd = {
    listKey: "root:0|steps",
    pathPrefix: [{ branch: "root", index: 0 }],
    branch: "steps",
    index: 2,
    rect: { left: 40, top: 100, width: 300, height: 24 },
    depth: 1,
    empty: false,
    end: true,
  };
  const afterTraversal = {
    listKey: "root|root",
    pathPrefix: [],
    branch: "root",
    index: 1,
    rect: { left: 0, top: 130, width: 400, height: 2 },
    depth: 0,
    empty: false,
  };

  assert.equal(
    chooseDropSlotGeometry([traversalEnd, afterTraversal], 80, 112, [{ branch: "root", index: 3 }])
      ?.listKey,
    traversalEnd.listKey,
  );
  assert.equal(
    chooseDropSlotGeometry([traversalEnd, afterTraversal], 80, 136, [{ branch: "root", index: 3 }])
      ?.listKey,
    afterTraversal.listKey,
  );
});

test("the indentation column disambiguates a nested end from the parent start", () => {
  const nestedEnd = {
    listKey: "root:0|steps",
    pathPrefix: [{ branch: "root", index: 0 }],
    branch: "steps",
    index: 2,
    rect: { left: 40, top: 140, width: 300, height: 0 },
    depth: 1,
    empty: false,
    end: true,
  };
  const parentStart = {
    listKey: "root|root",
    pathPrefix: [],
    branch: "root",
    index: 1,
    rect: { left: 0, top: 140, width: 400, height: 0 },
    depth: 0,
    empty: false,
  };

  assert.deepEqual(
    [
      chooseDropSlotGeometry([nestedEnd, parentStart], 12, 140, [{ branch: "root", index: 3 }])
        ?.listKey,
      chooseDropSlotGeometry([nestedEnd, parentStart], 64, 140, [{ branch: "root", index: 3 }])
        ?.listKey,
      chooseDropSlotGeometry([nestedEnd, parentStart], 80, 140, [{ branch: "root", index: 3 }])
        ?.listKey,
      chooseDropSlotGeometry([nestedEnd, parentStart], 80, 140, [
        { branch: "root", index: 0 },
        { branch: "steps", index: 0 },
      ])?.listKey,
    ],
    [parentStart.listKey, nestedEnd.listKey, parentStart.listKey, nestedEnd.listKey],
  );
});
