/**
 * Presentational rows, cards, and folder anatomy for the judge-line tree.
 *
 * These components only render the folder tree; the tree's selection, marquee,
 * creation, and rename state machine stays in `LineTree.tsx`. List rows are
 * intentionally static: moving a line or folder is not a list gesture.
 */
import { memo, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { TreeFolder } from "../../../../../design/patterns/tree/TreeFolder.tsx";
import type { Chart, JudgeLine } from "../../../../../core/global/chart/chart.ts";
import { t } from "../../../../../i18n/index.ts";
import { lineDisplayName, lineNameLabel } from "../../../editor/workspace/lineLabels.ts";
import { lineCardNoteCount, lineTreeKey } from "./lineTreeModel.ts";

export interface LineRowProps {
  line: JudgeLine;
  index: number;
  group: number;
  active: boolean;
  selected: boolean;
  rowRef?: Ref<HTMLElement>;
  onPointerDown?(event: React.PointerEvent<HTMLElement>): void;
  onSelect(index: number, event?: ReactMouseEvent<HTMLElement>): void;
}

/** One static line row; selection is the only list-level line action. */
export const LineRow = memo(
  function LineRow({
    line,
    index,
    group,
    active,
    selected,
    rowRef,
    onPointerDown,
    onSelect,
  }: LineRowProps) {
    return (
      <ListRow
        selected={selected}
        ref={rowRef}
        current={active}
        className="line-row"
        role="treeitem"
        aria-selected={selected}
        aria-current={active ? "true" : undefined}
        tabIndex={0}
        data-line-index={index}
        data-group-index={group}
        onPointerDown={onPointerDown}
        onClick={(event) => onSelect(index, event)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) {
            return;
          }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect(index);
          }
        }}
      >
        <span className="line-list-index">{index}</span>
        <span className="line-list-name">{lineNameLabel(line, index)}</span>
      </ListRow>
    );
  },
  (previous, next) =>
    previous.line === next.line &&
    previous.index === next.index &&
    previous.group === next.group &&
    previous.active === next.active &&
    previous.selected === next.selected,
);

export interface LineCardProps {
  chart: Chart;
  line: JudgeLine;
  index: number;
  active: boolean;
  selected: boolean;
  rowRef?: Ref<HTMLButtonElement>;
  onPointerDown?(event: React.PointerEvent<HTMLElement>): void;
  onSelect(index: number, event?: ReactMouseEvent<HTMLElement>): void;
}

/** One static line card for the optional grid presentation. */
export const LineCard = memo(
  function LineCard({
    chart,
    line,
    index,
    active,
    selected,
    rowRef,
    onPointerDown,
    onSelect,
  }: LineCardProps) {
    const notes = lineCardNoteCount(chart, line, index);
    return (
      <Button
        type="button"
        ref={rowRef}
        variant="plain"
        className={`line-grid-card${active ? " current" : ""}${selected ? " is-selected" : ""}`}
        role="treeitem"
        data-selected={selected ? "true" : undefined}
        aria-selected={selected}
        aria-current={active ? "true" : undefined}
        data-line-index={index}
        onPointerDown={onPointerDown}
        onClick={(event) => onSelect(index, event)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect(index);
          }
        }}
      >
        <span className="line-grid-index">{index}</span>
        <strong className="line-grid-name">{lineDisplayName(chart, index)}</strong>
        <span className="line-grid-meta">
          {t("editorPanels.linePanel.noteCount", { count: notes })}
        </span>
      </Button>
    );
  },
  (previous, next) =>
    previous.chart === next.chart &&
    previous.line === next.line &&
    previous.index === next.index &&
    previous.active === next.active &&
    previous.selected === next.selected,
);

export interface FolderDropSectionProps {
  group: number;
  label: string;
  className: string;
  children: ReactNode;
}

/** A folder box for the optional grid presentation. */
export function FolderDropSection({ group, label, className, children }: FolderDropSectionProps) {
  return (
    <section className={className} data-group-index={group} role="group" aria-label={label}>
      {children}
    </section>
  );
}

export interface LineFolderSectionProps {
  group: number;
  label: string;
  selected: boolean;
  folded: boolean;
  name: ReactNode;
  count: ReactNode;
  actions?: ReactNode;
  actionsPersistent?: boolean;
  onToggle(): void;
  onFolderClick?(): void;
  onSelectName(): void;
  /** Selects the folder when its header is pressed outside its own controls. */
  onHeaderClick?(): void;
  onNameDoubleClick?(): void;
  expandLabel: string;
  collapseLabel: string;
  children: ReactNode;
}

/** List-mode folder with the shared disclosure and selection anatomy. */
export function LineFolderSection({
  group,
  label,
  selected,
  folded,
  name,
  count,
  actions,
  actionsPersistent,
  onToggle,
  onFolderClick,
  onSelectName,
  onHeaderClick,
  onNameDoubleClick,
  expandLabel,
  collapseLabel,
  children,
}: LineFolderSectionProps) {
  return (
    <TreeFolder
      label={label}
      className="line-folder"
      selected={selected}
      folded={folded}
      headerClassName="line-folder-header"
      bodyClassName="line-folder-body"
      rowsClassName="line-folder-rows"
      reserveDragSpace={false}
      name={name}
      count={count}
      actions={actions}
      actionsPersistent={actionsPersistent}
      onToggle={onToggle}
      onFolderClick={onFolderClick}
      onSelectName={onSelectName}
      onNameDoubleClick={onNameDoubleClick}
      expandLabel={expandLabel}
      collapseLabel={collapseLabel}
      data-group-index={group}
      onHeaderClick={onHeaderClick}
    >
      {children}
    </TreeFolder>
  );
}

/** Props for {@link LineTreeGrid}. */
export interface LineTreeGridProps {
  chart: Chart;
  lines: readonly JudgeLine[];
  labels: readonly string[];
  buckets: readonly (readonly number[])[];
  activeLineIndex: number;
  activeGroup: number;
  folderSelected: boolean;
  noiseSelected: boolean;
  selectedIndices: ReadonlySet<number>;
  marqueeHits: ReadonlySet<string> | null;
  largeTree: boolean;
  largeTreeLimit: number;
  windowed(indices: readonly number[]): readonly number[];
  registerRowRef(index: number, row: HTMLElement | null): void;
  onPointerDown(event: React.PointerEvent<HTMLElement>): void;
  onSelectLine(index: number, event?: ReactMouseEvent<HTMLElement>): void;
  onSelectGroup(group: number): void;
  noiseSection: ReactNode;
}

/** Optional card-grid presentation for the judge-line tree and noise group. */
export function LineTreeGrid({
  chart,
  lines,
  labels,
  buckets,
  activeLineIndex,
  activeGroup,
  folderSelected,
  noiseSelected,
  selectedIndices,
  marqueeHits,
  largeTree,
  largeTreeLimit,
  windowed,
  registerRowRef,
  onPointerDown,
  onSelectLine,
  onSelectGroup,
  noiseSection,
}: LineTreeGridProps) {
  return (
    <div className="line-grid">
      {labels.map((label, group) => (
        <FolderDropSection
          key={`${group}:${label}`}
          group={group}
          label={label}
          className="line-grid-group"
        >
          <header
            className="line-grid-group-header"
            data-selected={
              !noiseSelected && folderSelected && group === activeGroup ? "true" : undefined
            }
            aria-current={
              !noiseSelected && folderSelected && group === activeGroup ? "true" : undefined
            }
            onClick={() => onSelectGroup(group)}
          >
            <Icon name="folder" size={15} />
            <span className="line-grid-group-label">{label}</span>
            <small>
              {t("editorPanels.linePanel.count", {
                count: buckets[group]?.length ?? 0,
              })}
            </small>
          </header>
          <div className="line-grid-cards">
            {buckets[group]?.length ? (
              windowed(buckets[group]).map((index) => {
                const line = lines[index];
                if (!line) {
                  return null;
                }
                const key = lineTreeKey(lines, index);
                return (
                  <LineCard
                    key={key}
                    chart={chart}
                    line={line}
                    index={index}
                    active={!noiseSelected && index === activeLineIndex}
                    selected={
                      !noiseSelected && (marqueeHits?.has(key) ?? selectedIndices.has(index))
                    }
                    rowRef={(row) => registerRowRef(index, row)}
                    onPointerDown={onPointerDown}
                    onSelect={onSelectLine}
                  />
                );
              })
            ) : (
              <EmptyState
                variant="inline"
                title={t("editorPanels.linePanel.emptyGroup")}
                className="line-list-group-empty"
              />
            )}
            {largeTree && (buckets[group]?.length ?? 0) > largeTreeLimit ? (
              <p className="line-list-group-empty">
                {t("editorPanels.linePanel.largeChartWindow", {
                  shown: largeTreeLimit,
                  total: buckets[group]?.length ?? 0,
                })}
              </p>
            ) : null}
          </div>
        </FolderDropSection>
      ))}
      {noiseSection}
    </div>
  );
}
