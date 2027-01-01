/**
 * The judge-line type section: standard/text/UI fields and the options that the
 * chosen purpose enables. Noise areas live outside the judge-line type model.
 *
 * It is split from the panel so the panel keeps the tree, property rows, and
 * folder operations without crossing the file-size boundary. The parent owns
 * every write; this component only renders and reports.
 */
import { t } from "../../../../../i18n/index.ts";
import type { JudgeLine } from "../../../../../core/global/chart/chart.ts";
import { judgeLineTraits } from "../../../../../core/global/chart/line/lineTraits.ts";

/** Props the panel supplies for one line or one multi-line selection. */
export interface LineTypeSectionProps {
  selectedLine: JudgeLine | undefined;
  multi: boolean;
}

/** Renders one high-level purpose without exposing legacy texture/UI writers. */
export function LineTypeSection({ selectedLine, multi }: LineTypeSectionProps) {
  if (!selectedLine) {
    return null;
  }
  if (multi) {
    return null;
  }
  const lineTraits = judgeLineTraits(selectedLine);
  return (
    <section className="line-panel-type">
      <h3 className="line-panel-section-title">{t("editorPanels.linePanel.type")}</h3>
      {lineTraits.isText ? (
        <p className="hint">{t("editorPanels.linePanel.typeTextHint")}</p>
      ) : lineTraits.isTexture ? (
        <p className="hint">{t("editorPanels.linePanel.typeTextureHint")}</p>
      ) : lineTraits.isUi ? (
        <p className="hint">{t("editorPanels.linePanel.typeUiHint")}</p>
      ) : null}
    </section>
  );
}
