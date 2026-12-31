/**
 * Shared shell for the chart-element selector and the line-panel split view.
 *
 * The line panel owns the faces and their domain callbacks; this component owns
 * only the stable Inspector layout and element-kind control so the host panel
 * stays within the source-size lint limit.
 */
import { useMemo, type ReactNode, type RefObject } from "react";
import { InspectorPage } from "../../../../chrome/inspectorPage/InspectorPage.tsx";
import {
  Segmented,
  type SegmentedOption,
} from "../../../../../design/components/segmented/Segmented.tsx";
import { t } from "../../../../../i18n/index.ts";
import type { ChartElementKind, LineInspectorView } from "./LinePanel.tsx";

/** Props for the layout-only chart-element panel shell. */
export interface LinePanelElementLayoutProps {
  readonly formRef: RefObject<HTMLFormElement | null>;
  readonly lineView: LineInspectorView;
  readonly elementKind: ChartElementKind;
  readonly mediaElementsAvailable: boolean;
  readonly onElementKindChange: (kind: ChartElementKind) => void;
  readonly treeFace: ReactNode;
  readonly noiseTreeFace: ReactNode;
  readonly mediaTreeFace: ReactNode;
  readonly detailFace: ReactNode;
}

/** Render the selector and two Inspector columns around the supplied faces. */
export function LinePanelElementLayout({
  formRef,
  lineView,
  elementKind,
  mediaElementsAvailable,
  onElementKindChange,
  treeFace,
  noiseTreeFace,
  mediaTreeFace,
  detailFace,
}: LinePanelElementLayoutProps): React.JSX.Element {
  const elementKindOptions = useMemo<readonly SegmentedOption<ChartElementKind>[]>(
    () => [
      {
        value: "judgeLines",
        label: t("editorPanels.linePanel.elementKind.judgeLines"),
        ariaLabel: t("editorPanels.linePanel.elementKind.judgeLines"),
      },
      {
        value: "noiseAreas",
        label: t("editorPanels.linePanel.elementKind.noiseAreas"),
        ariaLabel: t("editorPanels.linePanel.elementKind.noiseAreas"),
      },
      ...(mediaElementsAvailable
        ? [
            {
              value: "mediaElements" as const,
              label: t("editorPanels.linePanel.elementKind.mediaElements"),
              ariaLabel: t("editorPanels.linePanel.elementKind.mediaElements"),
            },
          ]
        : []),
    ],
    [mediaElementsAvailable],
  );

  return (
    <form
      ref={formRef}
      className="line-panel"
      data-view={lineView}
      aria-label={t("editorPanels.linePanel.title")}
      autoComplete="off"
      onSubmit={(event) => event.preventDefault()}
    >
      <Segmented<ChartElementKind>
        ariaLabel={t("editorPanels.linePanel.elementKind")}
        className="is-block line-panel-element-kind"
        value={elementKind}
        options={elementKindOptions}
        onChange={onElementKindChange}
      />
      <div className="line-panel-split">
        <div className="line-panel-list-column">
          <InspectorPage>
            {elementKind === "judgeLines"
              ? treeFace
              : elementKind === "noiseAreas"
                ? noiseTreeFace
                : mediaTreeFace}
          </InspectorPage>
        </div>
        <div className="line-panel-detail-column">
          <InspectorPage>{detailFace}</InspectorPage>
        </div>
      </div>
    </form>
  );
}
