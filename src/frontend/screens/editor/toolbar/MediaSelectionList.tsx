/** Renders the toolbar's placed-media target and its empty state. */
import { EmptyState } from "../../../../design/components/empty-state/EmptyState.tsx";
import { ListRow } from "../../../../design/components/list/ListRow.tsx";
import { useTranslation } from "../../../../i18n/react.ts";
import type { EditorMediaElementOption } from "../../../../core/edit/state/publishedValues.ts";
import type { ChartObjectId } from "../../../../core/global/chart/identity.ts";

interface MediaSelectionListProps {
  readonly options: readonly EditorMediaElementOption[];
  readonly selection: readonly ChartObjectId[];
  readonly rowRefs: { current: Map<string, HTMLElement> };
  onSelect(id: ChartObjectId): void;
}

/** Shows placed media elements, or the localized empty state when none exist. */
export function MediaSelectionList({
  options,
  selection,
  rowRefs,
  onSelect,
}: MediaSelectionListProps) {
  const { t } = useTranslation();
  if (options.length === 0) {
    return (
      <EmptyState
        variant="inline"
        title={t("editorPanels.mediaElement.empty")}
        className="line-selection-empty"
      />
    );
  }
  return options.map((item) => {
    const selected = selection.includes(item.id);
    return (
      <ListRow
        as="button"
        type="button"
        key={item.id}
        ref={(row) => {
          if (row) {
            rowRefs.current.set(item.id, row);
          } else {
            rowRefs.current.delete(item.id);
          }
        }}
        selected={selected}
        current={selected}
        className="line-row line-selection-item media-selection-item"
        data-media-element-id={item.id}
        aria-pressed={selected}
        onClick={() => onSelect(item.id)}
      >
        <span className="line-list-index line-selection-index">{`$${item.index}`}</span>
        <span className="line-list-name line-selection-name">{item.label}</span>
      </ListRow>
    );
  });
}
