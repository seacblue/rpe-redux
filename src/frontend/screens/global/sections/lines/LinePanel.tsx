/**
 * The judge-line panel: a full-height line tree that drills into one property
 * page for a line, a folder, or a multi-line selection.
 *
 * The compact Inspector shows the tree or the detail page, never both: choosing
 * a line or folder swaps the visible face, and the detail header carries the
 * return action and the line's numeric identifier. The expanded task shows the
 * list column beside the detail column. The form is uncontrolled by design and
 * reports through `onApplyField`; the panel holds no chart of its own, so the
 * displayed line always comes from the session. A Ctrl/Shift selection switches
 * the form into batch mode: only the shared, safe properties are shown, mixed
 * values stay blank, and editing one field applies it to every selected line.
 * Folders edit only their name; native noise areas stay in their separate section.
 */
import { useCallback, useRef } from "react";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { fallbackLabel } from "../../../../../design/patterns/fallbackLabel.ts";
import {
  inheritsParentRotation,
  lineParentIndex,
  type Chart,
  type JudgeLine,
} from "../../../../../core/global/chart/chart.ts";
import { lineGroupIndex } from "../../../../../core/global/chart/line/lineGroups.ts";
import {
  elementGroupNames,
  type ElementGroupKind,
} from "../../../../../core/global/chart/elementGroups.ts";
import { combineJudgeLineTraits } from "../../../../../core/global/chart/line/lineTraits.ts";
import { lineGroupLabels } from "../../../editor/workspace/lineLabels.ts";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import { t } from "../../../../../i18n/index.ts";
import {
  lineHasCustomAnchor,
  lineHasCustomBpmFactor,
  lineHasParent,
} from "../../../../../core/global/chart/optionalFeatures.ts";
import { useEditingFeature } from "../../../settings/editingCapabilities.ts";
import type { LinePanelTexture } from "./linePanelController.ts";
import { InspectorEmpty } from "../../../editor/inspector/InspectorEmpty.tsx";
import { shouldCommitTextFieldOnEnter, type LineField } from "./lineFieldEdits.ts";
import { LineTree } from "./LineTree.tsx";
import { LineTypeSection } from "./LineTypeSection.tsx";
import { LinePanelDetailHeader } from "./LinePanelDetailHeader.tsx";
import { lineTreeKey } from "./lineTreeModel.ts";
import type { GlobalView } from "../../globalView.ts";
import { createLineResets } from "./linePanelResets.tsx";
import {
  blockAreaSelectionKey,
  resolveBlockAreaIndex,
} from "../../../../../core/edit/noise/blockAreaSelection.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import type { MediaElementPatch } from "../../../../../core/edit/media/mediaElementEdits.ts";
import { LinePanelElementLayout } from "./LinePanelElementLayout.tsx";
import { MediaElementTreeFace, NoiseElementTreeFace } from "./LinePanelElementFaces.tsx";
import { LinePanelPropertyFace } from "./LinePanelPropertyFace.tsx";

/** The two mutually exclusive faces of the line inspector. */
export type LineInspectorView = "lines" | "properties";
/** The three top-level chart element collections shown in this panel. */
export type ChartElementKind = "judgeLines" | "noiseAreas" | "mediaElements";

/** Callbacks and data supplied by the line-panel controller. */
export interface LinePanelProps {
  session: EditorSession;
  textures: LinePanelTexture[];
  scrollTopRef: { current: number | null };
  onSelectLine(index: number, scrollTop: number): void;
  onCommit(label: string, chart: Chart, index?: number): void;
  onApplyField(field: LineField, form: HTMLFormElement, indices?: readonly number[]): void;
  /** Restore one line property to the value a new line starts with. */
  onResetField(field: LineField, indices?: readonly number[]): void;
  /** Renames one judge-line folder; false reports a rejected name. */
  onRenameGroup(group: number, name: string): boolean;
  /** Renames one noise-area or media-element folder. */
  onRenameElementFolder(kind: ElementGroupKind, group: number, name: string): boolean;
  onCreateNoiseArea(group?: number): void;
  onCreateMediaElement(group?: number): void;
  onCreateNoiseFolder(): number | null;
  onCreateMediaFolder(): number | null;
  onUpdateMediaElement(id: ChartObjectId, patch: MediaElementPatch): void;
  notify(message: string, kind?: string): void;
}

/** Controller props plus the view-only chrome owned by the mounted panel. */
export interface LinePanelViewProps extends LinePanelProps {
  /** Snapshot revision used to remount uncontrolled property fields after edits. */
  snapshotRevision: number;
  selectedLineIds: ReadonlySet<string>;
  /** The folder selected in folder mode, or null while lines are selected. */
  selectedFolderGroup: number | null;
  /** The selected top-level noise area key, or null while lines or folders are selected. */
  selectedBlockAreaKey?: string | null;
  /** The selected native noise/media folder, or null while an item is selected. */
  selectedElementFolder: { kind: "noiseAreas" | "mediaElements"; group: number } | null;
  collapsedLineGroups: ReadonlySet<string>;
  /** Folder disclosure state for each noise-area folder. */
  collapsedNoiseFolders: ReadonlySet<number>;
  /** Folder disclosure state for each media-element folder. */
  collapsedMediaFolders: ReadonlySet<number>;
  onToggleLineGroup(name: string): void;
  onToggleNoiseFolder(group: number): void;
  onToggleMediaFolder(group: number): void;
  onLineSelectionChange(ids: ReadonlySet<string>): void;
  onSelectFolder(group: number | null): void;
  onSelectBlockArea?(areaKey: string): void;
  lineView: LineInspectorView;
  onLineViewChange(view: LineInspectorView): void;
  onMediaBack(): void;
  elementKind: ChartElementKind;
  mediaElementsAvailable: boolean;
  noiseFolderGroup: number;
  mediaFolderGroup: number;
  onSelectNoiseFolder(group: number): void;
  onSelectMediaFolder(group: number): void;
  onAddNoiseFolder(): void;
  onAddMediaFolder(): void;
  onElementKindChange(kind: ChartElementKind): void;
  selectedMediaElementId: ChartObjectId | null;
  onSelectMediaElement(id: ChartObjectId): void;
  treeLayout: GlobalView;
}

/** A select value that cannot collide with a real group, mask, or binding. */
const MIXED_VALUE = "__mixed__";

/** Groups may arrive from an imported chart with every line pointing outside them. */
function clampGroup(index: number, count: number): number {
  return Math.min(Math.max(index, 0), Math.max(0, count - 1));
}

/** The shared value when every selected line agrees, otherwise `null` (mixed). */
function sharedValue<T>(values: readonly T[]): T | null {
  if (!values.length) {
    return null;
  }
  const first = values[0];
  return values.every((value) => Object.is(value, first)) ? first : null;
}

/** The effective anchor component, matching the runtime fallback. */
function anchorValue(line: JudgeLine, axis: 0 | 1): number {
  const anchor = Array.isArray(line.anchor) ? line.anchor : [];
  const value = Number(anchor[axis] ?? 0.5);
  return Number.isFinite(value) ? value : 0.5;
}

/** Renders the line tree and property faces, including multi-selection batch editing. */
export function LinePanelView({
  session,
  textures,
  scrollTopRef,
  selectedLineIds,
  selectedFolderGroup,
  selectedBlockAreaKey = null,
  selectedElementFolder,
  collapsedLineGroups,
  collapsedNoiseFolders,
  collapsedMediaFolders,
  onToggleLineGroup,
  onToggleNoiseFolder,
  onToggleMediaFolder,
  onLineSelectionChange,
  onSelectFolder,
  onSelectBlockArea,
  lineView,
  onLineViewChange,
  onMediaBack,
  treeLayout,
  onSelectLine,
  onCommit,
  onApplyField,
  onResetField,
  onRenameGroup,
  onRenameElementFolder,
  onCreateNoiseArea,
  onCreateMediaElement,
  onUpdateMediaElement,
  snapshotRevision,
  notify,
  elementKind,
  mediaElementsAvailable,
  onElementKindChange,
  selectedMediaElementId,
  onSelectMediaElement,
  noiseFolderGroup,
  mediaFolderGroup,
  onSelectNoiseFolder,
  onSelectMediaFolder,
  onAddNoiseFolder,
  onAddMediaFolder,
}: LinePanelViewProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const chart = session.chart;
  const lines = chart.judgeLineList ?? [];
  const labels = lineGroupLabels(chart);
  const groupCount = labels.length;
  // Folder mode describes a folder, not the active line. An index outside the
  // declared groups falls back to the ordinary line form.
  const folderGroup =
    selectedFolderGroup !== null &&
    Number.isInteger(selectedFolderGroup) &&
    selectedFolderGroup >= 0 &&
    selectedFolderGroup < groupCount
      ? selectedFolderGroup
      : null;
  const folderLabel = folderGroup === null ? "" : (labels[folderGroup] ?? "");
  const elementFolderKind = selectedElementFolder?.kind ?? null;
  const elementFolderGroup = selectedElementFolder?.group ?? null;
  const elementFolderLabel =
    elementFolderKind !== null && elementFolderGroup !== null
      ? (elementGroupNames(chart, elementFolderKind)[elementFolderGroup] ?? "")
      : "";
  const parentLinesEnabled = useEditingFeature("parentLines");
  const lineExtendedEnabled = useEditingFeature("lineExtended");
  const lineBpmFactorEnabled = useEditingFeature("lineBpmFactor");
  const lineAnchorEnabled = useEditingFeature("lineAnchor");
  const mediaElementsEnabled = useEditingFeature("mediaElements");
  // Line groups are part of the standard line model and stay visible.
  const showGroups = true;
  const selectedLine = session.line;
  const selectedIndices = lines.flatMap((unused, index) =>
    selectedLineIds.has(lineTreeKey(lines, index)) ? [index] : [],
  );
  const fallbackSelection = selectedIndices.length
    ? selectedIndices
    : lines.length
      ? [Math.max(0, Math.min(session.lineIndex, lines.length - 1))]
      : [];
  const selectedLines = fallbackSelection
    .map((index) => lines[index])
    .filter((line): line is JudgeLine => line !== undefined);
  const multi = selectedLines.length > 1;
  const selectionKey = fallbackSelection.join("|");
  const singleIndex = selectedLines.length === 1 ? (fallbackSelection[0] ?? null) : null;
  const blockAreas = chart.blockAreaList ?? [];
  const selectedBlockAreaIndex =
    selectedBlockAreaKey !== null ? resolveBlockAreaIndex(chart, selectedBlockAreaKey) : -1;
  const selectedBlockArea =
    selectedBlockAreaIndex >= 0 ? blockAreas[selectedBlockAreaIndex] : undefined;
  const activeBlockAreaKey =
    selectedBlockArea && selectedBlockAreaIndex >= 0
      ? blockAreaSelectionKey(selectedBlockArea, selectedBlockAreaIndex)
      : null;
  const mediaElements = chart.mediaElementList ?? [];
  const selectedMediaElement = selectedMediaElementId
    ? mediaElements.find((element) => element.id === selectedMediaElementId)
    : undefined;
  const detailTitle =
    elementKind === "mediaElements" && selectedMediaElement
      ? t("editorPanels.mediaElement.inspectorTitle")
      : selectedBlockArea && activeBlockAreaKey !== null
        ? t("editorPanels.linePanel.detailNoiseTitle", {
            index: selectedBlockAreaIndex,
          })
        : elementFolderKind === "noiseAreas"
          ? t("editorPanels.noiseArea.groupTitle")
          : elementFolderKind === "mediaElements"
            ? t("editorPanels.mediaElement.groupTitle")
            : folderGroup !== null
              ? t("editorPanels.linePanel.detailFolderTitle", { name: folderLabel })
              : singleIndex !== null
                ? t("editorPanels.linePanel.detailLineTitle", {
                    index: singleIndex,
                  })
                : multi
                  ? t("editorPanels.linePanel.detailSelectionTitle", {
                      indices: fallbackSelection.join(", "),
                    })
                  : t("editorPanels.linePanel.title");
  // A mixed control is null; the form renders it as an empty numeric field or a
  // disabled "Mixed" option. Only the field that actually changed is committed.
  const sharedGroup = sharedValue(selectedLines.map((line) => lineGroupIndex(line)));
  const sharedName = sharedValue(selectedLines.map((line) => String(line.Name ?? "")));
  const sharedParent = sharedValue(selectedLines.map((line) => lineParentIndex(line.father)));
  const sharedRotateWithFather = sharedValue(
    selectedLines.map((line) => inheritsParentRotation(line)),
  );
  const sharedMask = sharedValue(
    selectedLines.map((line) => (Number(line.isCover ?? 0) === 1 ? "1" : "0")),
  );
  const sharedZOrder = sharedValue(selectedLines.map((line) => Number(line.zOrder ?? 0)));
  const sharedBpmFactor = sharedValue(selectedLines.map((line) => Number(line.bpmfactor ?? 1)));
  const sharedAnchorX = sharedValue(selectedLines.map((line) => anchorValue(line, 0)));
  const sharedAnchorY = sharedValue(selectedLines.map((line) => anchorValue(line, 1)));
  const traits = combineJudgeLineTraits(selectedLines);
  const hasNotes = selectedLines.some((line) => (line.notes?.length ?? 0) > 0);
  const hasCustomTexture = selectedLines.some((line) => {
    const texture = String(line.Texture ?? "").trim();
    return Boolean(texture && texture !== "line.png");
  });
  // Extended line data stays visible after the capability is switched off, so an
  // imported chart never hides a field that already carries a non-default value.
  const showExtendedLineFields =
    lineExtendedEnabled ||
    selectedLines.some((line) => Number(line.zOrder ?? 0) !== 0 || Number(line.isCover ?? 0) === 1);
  const showBpmFactor = lineBpmFactorEnabled || selectedLines.some(lineHasCustomBpmFactor);
  // The default line always draws around its centre, so a custom pivot only
  // matters for an image line. Masking notes only matters when notes exist.
  const showAnchor =
    traits.allowsAnchor &&
    hasCustomTexture &&
    (traits.isTexture || lineAnchorEnabled || selectedLines.some(lineHasCustomAnchor));
  const showMask = showExtendedLineFields && traits.allowsMask && hasNotes;
  const showZOrder = showExtendedLineFields && traits.allowsZOrder;
  const selection = multi ? fallbackSelection : undefined;
  /** Apply just the field that blurred; mixed numeric blanks are ignored. */
  const commitField = (field: LineField) => {
    if (formRef.current) {
      onApplyField(field, formRef.current, selection);
    }
  };
  const resets = createLineResets(onResetField, selection);
  /** Renders the editable property fields for the current selection. */
  const renderLineProperties = () => {
    if (!selectedLine) {
      return <InspectorEmpty>{t("editorPanels.linePanel.selectLineHint")}</InspectorEmpty>;
    }
    return (
      <div className="line-panel-fields" key={selectionKey}>
        <FieldRows gap="compact">
          <FieldRow
            layout="inline"
            density="compact"
            htmlFor="line-field-name"
            label={t("editorPanels.linePanel.name")}
            reset={resets.field(
              "name",
              t("editorPanels.linePanel.name"),
              String(selectedLine.Name ?? "") !== t("model.line.untitled"),
            )}
            control={
              <Input
                id="line-field-name"
                name="name"
                defaultValue={sharedName ?? ""}
                placeholder={
                  sharedName === null ? fallbackLabel(t("editorPanels.linePanel.mixed")) : undefined
                }
                onBlur={() => commitField("name")}
                onKeyDown={(event) => {
                  if (shouldCommitTextFieldOnEnter(event.key, event.nativeEvent.isComposing)) {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                }}
              />
            }
          />
        </FieldRows>
        <LineTypeSection selectedLine={selectedLine} multi={multi} />
        <div className="line-panel-extended-fields">
          <FieldRows gap="compact">
            {showAnchor && (
              <div className="line-panel-pair">
                <FieldRow
                  layout="inline"
                  density="compact"
                  htmlFor="line-field-anchor-x"
                  label={t("editorPanels.linePanel.anchorX")}
                  reset={resets.field(
                    "anchorX",
                    t("editorPanels.linePanel.anchorX"),
                    sharedAnchorX !== 0.5,
                  )}
                  control={
                    <Input
                      id="line-field-anchor-x"
                      name="anchorX"
                      type="number"
                      step="0.01"
                      defaultValue={sharedAnchorX === null ? "" : String(sharedAnchorX)}
                      placeholder={
                        sharedAnchorX === null
                          ? fallbackLabel(t("editorPanels.linePanel.mixed"))
                          : undefined
                      }
                      onBlur={() => commitField("anchorX")}
                    />
                  }
                />
                <FieldRow
                  layout="inline"
                  density="compact"
                  htmlFor="line-field-anchor-y"
                  label={t("editorPanels.linePanel.anchorY")}
                  reset={resets.field(
                    "anchorY",
                    t("editorPanels.linePanel.anchorY"),
                    sharedAnchorY !== 0.5,
                  )}
                  control={
                    <Input
                      id="line-field-anchor-y"
                      name="anchorY"
                      type="number"
                      step="0.01"
                      defaultValue={sharedAnchorY === null ? "" : String(sharedAnchorY)}
                      placeholder={
                        sharedAnchorY === null
                          ? fallbackLabel(t("editorPanels.linePanel.mixed"))
                          : undefined
                      }
                      onBlur={() => commitField("anchorY")}
                    />
                  }
                />
              </div>
            )}
            {showZOrder && (
              <FieldRow
                layout="inline"
                density="compact"
                htmlFor="line-field-z-order"
                label={t("editorPanels.linePanel.zOrder")}
                reset={resets.field(
                  "zOrder",
                  t("editorPanels.linePanel.zOrder"),
                  sharedZOrder !== 0,
                )}
                control={
                  <Input
                    id="line-field-z-order"
                    name="zOrder"
                    type="number"
                    step="1"
                    defaultValue={sharedZOrder === null ? "" : String(sharedZOrder)}
                    placeholder={
                      sharedZOrder === null
                        ? fallbackLabel(t("editorPanels.linePanel.mixed"))
                        : undefined
                    }
                    onBlur={() => commitField("zOrder")}
                  />
                }
              />
            )}
            {showMask && (
              <FieldRow
                layout="inline"
                density="compact"
                className="checkbox-field"
                htmlFor="line-field-mask"
                label={t("editorPanels.linePanel.mask")}
                reset={resets.field(
                  "isCover",
                  t("editorPanels.linePanel.mask"),
                  sharedMask !== "1",
                )}
                control={
                  <Input
                    id="line-field-mask"
                    name="isCover"
                    type="checkbox"
                    defaultChecked={sharedMask === "1"}
                    ref={(element) => {
                      if (element) {
                        element.indeterminate = sharedMask === null;
                      }
                    }}
                    onChange={() => commitField("isCover")}
                  />
                }
              />
            )}
            {showBpmFactor && (
              <FieldRow
                layout="inline"
                density="compact"
                htmlFor="line-field-bpm-factor"
                label={t("editorPanels.linePanel.bpmFactor")}
                reset={resets.field(
                  "bpmfactor",
                  t("editorPanels.linePanel.bpmFactor"),
                  sharedBpmFactor !== 1,
                )}
                control={
                  <Input
                    id="line-field-bpm-factor"
                    name="bpmfactor"
                    type="number"
                    min="0.01"
                    step="0.01"
                    defaultValue={sharedBpmFactor === null ? "" : String(sharedBpmFactor)}
                    placeholder={
                      sharedBpmFactor === null
                        ? fallbackLabel(t("editorPanels.linePanel.mixed"))
                        : undefined
                    }
                    onBlur={() => commitField("bpmfactor")}
                  />
                }
              />
            )}
          </FieldRows>
        </div>
      </div>
    );
  };
  /** Renders group assignment and parent-line controls. */
  const renderCombination = () => {
    if (!selectedLine) {
      return null;
    }
    const groupIndex = sharedGroup === null ? null : clampGroup(sharedGroup, groupCount);
    const parent = sharedParent === null ? -1 : sharedParent;
    const showParent = parentLinesEnabled || selectedLines.some((line) => lineHasParent(line));
    const rotateWithFather = sharedRotateWithFather ?? false;
    if (!showGroups && !showParent) {
      return null;
    }
    return (
      <section
        className="line-panel-combination"
        key={`combination:${snapshotRevision}:${selectionKey}:${session.lineIndex}`}
      >
        <h3 className="line-panel-section-title">{t("editorPanels.linePanel.combination")}</h3>
        <FieldRows gap="compact">
          {showGroups && (
            <FieldRow
              layout="inline"
              density="compact"
              htmlFor="line-field-group"
              label={t("editorPanels.linePanel.group")}
              reset={resets.field("group", t("editorPanels.linePanel.group"), groupIndex !== 0)}
              control={
                <Select
                  id="line-field-group"
                  name="group"
                  defaultValue={groupIndex === null ? MIXED_VALUE : String(groupIndex)}
                  onChange={() => commitField("group")}
                >
                  {groupIndex === null && (
                    <option value={MIXED_VALUE} disabled>
                      {t("editorPanels.linePanel.mixed")}
                    </option>
                  )}
                  {labels.map((name, index) => (
                    <option value={index} key={index}>
                      {name}
                    </option>
                  ))}
                </Select>
              }
            />
          )}
          {showParent && (
            <>
              <FieldRow
                layout="inline"
                density="compact"
                htmlFor="line-field-parent"
                label={t("editorPanels.linePanel.parent")}
                reset={resets.field("parent", t("editorPanels.linePanel.parent"), parent !== -1)}
                control={
                  <Input
                    id="line-field-parent"
                    name="parent"
                    type="number"
                    min="-1"
                    step="1"
                    defaultValue={sharedParent !== null && parent >= 0 ? String(parent) : ""}
                    placeholder={
                      sharedParent === null
                        ? fallbackLabel(t("editorPanels.linePanel.mixed"))
                        : fallbackLabel(t("editorPanels.linePanel.noParent"))
                    }
                    onBlur={() => commitField("parent")}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        event.currentTarget.blur();
                      }
                    }}
                  />
                }
              />
              <FieldRow
                layout="inline"
                density="compact"
                className="checkbox-field"
                htmlFor="line-field-inherit-rotation"
                label={t("editorPanels.linePanel.inheritRotation")}
                reset={resets.field(
                  "rotateWithFather",
                  t("editorPanels.linePanel.inheritRotation"),
                  rotateWithFather,
                )}
                control={
                  <Input
                    id="line-field-inherit-rotation"
                    name="rotateWithFather"
                    type="checkbox"
                    defaultChecked={rotateWithFather}
                    ref={(element) => {
                      if (element) {
                        element.indeterminate = sharedRotateWithFather === null;
                      }
                    }}
                    onChange={() => commitField("rotateWithFather")}
                  />
                }
              />
            </>
          )}
        </FieldRows>
      </section>
    );
  };
  const openDetail = useCallback(() => onLineViewChange("properties"), [onLineViewChange]);
  const treeFace = (
    <LineTree
      session={session}
      chart={chart}
      contentRevision={session.contentRevision}
      showGroups={showGroups}
      selectedLineIds={selectedLineIds}
      folderGroup={folderGroup}
      collapsedGroups={collapsedLineGroups}
      onToggleGroup={onToggleLineGroup}
      scrollTopRef={scrollTopRef}
      treeLayout={treeLayout}
      onSelectionChange={onLineSelectionChange}
      onSelectLine={onSelectLine}
      onSelectFolder={onSelectFolder}
      onOpenDetail={openDetail}
      onCommit={onCommit}
    />
  );
  const noiseTreeFace = (
    <NoiseElementTreeFace
      chart={chart}
      selectedBlockAreaKey={activeBlockAreaKey}
      foldedGroups={collapsedNoiseFolders}
      onToggleGroup={onToggleNoiseFolder}
      onSelectBlockArea={onSelectBlockArea}
      activeGroup={noiseFolderGroup}
      onSelectGroup={onSelectNoiseFolder}
      onShowProperties={() => onLineViewChange("properties")}
      onCreateNoiseArea={() => onCreateNoiseArea(noiseFolderGroup)}
      onCreateFolder={onAddNoiseFolder}
    />
  );
  const mediaTreeFace = (
    <MediaElementTreeFace
      chart={chart}
      selectedMediaElementId={selectedMediaElementId}
      onSelectMediaElement={onSelectMediaElement}
      activeGroup={mediaFolderGroup}
      onSelectGroup={onSelectMediaFolder}
      foldedGroups={collapsedMediaFolders}
      onToggleGroup={onToggleMediaFolder}
      onShowProperties={() => onLineViewChange("properties")}
      onCreateMediaElement={() => onCreateMediaElement(mediaFolderGroup)}
      onCreateFolder={onAddMediaFolder}
      canCreate={mediaElementsEnabled}
    />
  );
  const propertyFace = (
    <LinePanelPropertyFace
      elementKind={elementKind}
      selectedMediaElement={selectedMediaElement}
      textures={textures}
      onUpdateMediaElement={onUpdateMediaElement}
      notify={notify}
      selectedBlockArea={selectedBlockArea}
      activeBlockAreaKey={activeBlockAreaKey}
      session={session}
      selectedBlockAreaIndex={selectedBlockAreaIndex}
      folderGroup={folderGroup}
      folderLabel={folderLabel}
      elementFolderKind={elementFolderKind}
      elementFolderGroup={elementFolderGroup}
      elementFolderLabel={elementFolderLabel}
      chart={chart}
      onRenameGroup={onRenameGroup}
      onRenameElementFolder={onRenameElementFolder}
      lineProperties={renderLineProperties()}
      combination={renderCombination()}
      selectionKey={selectionKey}
    />
  );
  const detailFace = (
    <div className="line-panel-detail">
      <LinePanelDetailHeader
        title={detailTitle}
        onBack={elementKind === "mediaElements" ? onMediaBack : () => onLineViewChange("lines")}
      />
      {propertyFace}
    </div>
  );
  return (
    <LinePanelElementLayout
      formRef={formRef}
      lineView={lineView}
      elementKind={elementKind}
      mediaElementsAvailable={mediaElementsAvailable}
      onElementKindChange={onElementKindChange}
      treeFace={treeFace}
      noiseTreeFace={noiseTreeFace}
      mediaTreeFace={mediaTreeFace}
      detailFace={detailFace}
    />
  );
}
