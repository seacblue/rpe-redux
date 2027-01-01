/**
 * Collapsible noise-area group shared by the toolbar line picker and the
 * multi-line inspector panel.
 *
 * Uses `TreeFolder` with the `layers` wireframe glyph and renders each noise
 * area as a compact `#i` row carrying its authored colour swatch and optional
 * invert badge, mirroring judge-line rows while keeping noise selection and
 * marquee hit testing cleanly separated from judge-line folder semantics.
 */
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  RefObject,
} from "react";
import { noiseAreaSwatchHex } from "../../../../core/global/chart/noise/blockAreaTracks.ts";
import { Button } from "../../../../design/components/button/Button.tsx";
import { ListRow } from "../../../../design/components/list/ListRow.tsx";
import { TreeFolder } from "../../../../design/patterns/tree/TreeFolder.tsx";
import { handleFolderTitleClick } from "../../../../design/patterns/tree/folderTitleClick.ts";
import type { ListSelectionModifiers } from "../../../../design/patterns/list/listSelection.ts";
import { useTranslation } from "../../../../i18n/react.ts";

/** One noise-area row item displayed inside {@link NoiseSelectionFolder}. */
export interface NoiseSelectionItem {
  /** Zero-based slot index in `chart.blockAreaList`, rendered as `#index`. */
  readonly index: number;
  /** Stable selection key (`area.id` or `"index:<n>"`). */
  readonly key: string;
  /** Localized display name of the noise area. */
  readonly name: string;
  /** Optional raw colour value from `BlockArea.color`. */
  readonly color?: unknown;
  /** Whether the noise area uses inverted cut-out mode. */
  readonly isInvert: boolean;
}

export interface NoiseSelectionFolderProps {
  readonly items: readonly NoiseSelectionItem[];
  readonly folded: boolean;
  /** Indices currently selected in the multi-line noise selection (or active set). */
  readonly selectedIndices: ReadonlySet<number>;
  /** Index of the currently focused/active noise area, or `null`. */
  readonly currentIndex: number | null;
  /** Optional tooltip description attached to each noise row. */
  readonly rowHint?: string;
  /** Optional map collecting mounted row elements for marquee hit testing. */
  readonly rowRefs?: RefObject<Map<number, HTMLElement>>;
  /** Optional live marquee preview set for noise-area rows. */
  readonly marqueePreview?: ReadonlySet<number> | null;
  /** Optional set of noise-area rows touched by the active marquee box. */
  readonly marqueeTouched?: ReadonlySet<number> | null;
  /** Optional pointer-down handler to initiate marquee selection from a noise row. */
  onRowPointerDown?(event: ReactPointerEvent<HTMLElement>, item: NoiseSelectionItem): void;
  /** Optional click-suppression check paired with marquee pointer-up handling. */
  consumeSuppressedClick?(): boolean;
  /** Toggle folder disclosure. */
  onToggle(): void;
  /** Ctrl-click folder title: select all or clear all noise areas. */
  onToggleSelectAll(): void;
  /** Click one noise-area row with keyboard modifiers. */
  onSelectItem(item: NoiseSelectionItem, modifiers: ListSelectionModifiers): void;
  /** Optional compact content shown inside an empty folder body. */
  readonly emptyContent?: ReactNode;
}

/** Resolve an authored noise colour to uppercase `#RRGGBB`, falling back to the preview default. */
export function noiseSelectionSwatchHex(color: unknown): string {
  return noiseAreaSwatchHex(color);
}

/** Collapsible `#` noise-area folder rendered beneath judge-line groups. */
export function NoiseSelectionFolder({
  items,
  folded,
  selectedIndices,
  currentIndex,
  rowHint,
  rowRefs,
  marqueePreview,
  marqueeTouched,
  onRowPointerDown,
  consumeSuppressedClick,
  onToggle,
  onToggleSelectAll,
  onSelectItem,
  emptyContent,
}: NoiseSelectionFolderProps) {
  const { t } = useTranslation();
  const title = t("editorPanels.noiseArea.groupTitle");
  const activeSelection = marqueePreview ?? selectedIndices;
  const picked = items.filter((item) => activeSelection.has(item.index)).length;
  const all = items.length > 0 && picked === items.length;
  const groupAction = t(
    all ? "chrome.toolbar.noiseGroupClearAll" : "chrome.toolbar.noiseGroupSelectAll",
  );
  const handleTitleClick = (event: ReactMouseEvent<HTMLButtonElement>) =>
    handleFolderTitleClick(event, onToggle, onToggleSelectAll);

  return (
    <TreeFolder
      label={title}
      variant="list"
      className="line-selection-folder line-selection-noise-folder"
      selected={all}
      folded={folded}
      rowsClassName="line-selection-children"
      name={
        <Button
          type="button"
          variant="plain"
          className="redux-tree-folder-name line-selection-group-name"
          aria-label={groupAction}
          aria-pressed={all}
          data-tip-desc={groupAction}
          onClick={handleTitleClick}
        >
          {title}
        </Button>
      }
      onToggle={onToggle}
      onFolderClick={onToggle}
      expandLabel={t("editorPanels.noiseArea.expandGroup")}
      collapseLabel={t("editorPanels.noiseArea.collapseGroup")}
      data-state={all ? "all" : picked > 0 ? "some" : "none"}
    >
      {!folded && items.length === 0
        ? emptyContent
        : !folded &&
          items.map((item) => {
            const previewing = marqueePreview !== null && marqueePreview !== undefined;
            const previewed = marqueePreview?.has(item.index) ?? false;
            const committed = selectedIndices.has(item.index);
            const touched = marqueeTouched?.has(item.index) ?? false;
            const changing = previewing && touched && previewed !== committed;
            const removing = changing && committed;
            const isCurrent = currentIndex === item.index;
            const swatchHex = noiseSelectionSwatchHex(item.color);
            return (
              <ListRow
                as="button"
                type="button"
                ref={(row) => {
                  if (!rowRefs) {
                    return;
                  }
                  if (row) {
                    rowRefs.current.set(item.index, row);
                  } else {
                    rowRefs.current.delete(item.index);
                  }
                }}
                key={item.key}
                className={`line-row line-selection-item line-selection-noise-item${changing && !removing ? " is-marquee-preview" : ""}${removing ? " is-marquee-remove" : ""}`}
                selected={previewing ? committed && !changing : committed}
                current={isCurrent}
                aria-pressed={previewing ? previewed : committed}
                aria-current={isCurrent ? "true" : undefined}
                data-noise-index={item.index}
                data-noise-key={item.key}
                data-tip-desc={rowHint}
                onPointerDown={(event) => onRowPointerDown?.(event, item)}
                onClick={(event) => {
                  if (consumeSuppressedClick?.()) {
                    return;
                  }
                  onSelectItem(item, {
                    ctrlKey: event.ctrlKey,
                    metaKey: event.metaKey,
                    shiftKey: event.shiftKey,
                  });
                }}
              >
                <span className="line-list-index line-selection-index line-selection-noise-index">
                  #{item.index}
                </span>
                <span
                  className="line-selection-noise-swatch"
                  style={{ "--noise-selection-swatch": swatchHex } as CSSProperties}
                  aria-hidden="true"
                />
                <span className="line-list-name line-selection-name">{item.name}</span>
                {item.isInvert && (
                  <span className="line-selection-noise-badge">
                    {t("editorPanels.noiseArea.invertBadge")}
                  </span>
                )}
              </ListRow>
            );
          })}
    </TreeFolder>
  );
}
