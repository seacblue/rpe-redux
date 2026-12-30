/**
 * The judge-line type section: standard/text/UI fields and the options that the
 * chosen purpose enables. Noise areas live outside the judge-line type model.
 *
 * It is split from the panel so the panel keeps the tree, property rows, and
 * folder operations without crossing the file-size boundary. The parent owns
 * every write; this component only renders and reports.
 */
import { Button } from "../../../../../design/components/button/Button.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { t } from "../../../../../i18n/index.ts";
import type { JudgeLine } from "../../../../../core/global/chart/chart.ts";
import { judgeLineTraits } from "../../../../../core/global/chart/line/lineTraits.ts";
import type { LineField } from "./lineFieldEdits.ts";
import type { createLineResets } from "./linePanelResets.tsx";
import { GAME_UI_BINDING_LABELS } from "../../../editor/workspace/preview/drawing/gameUi.ts";

const MIXED_VALUE = "__mixed__";

/** Props the panel supplies for one line or one multi-line selection. */
export interface LineTypeSectionProps {
  selectedLine: JudgeLine | undefined;
  multi: boolean;
  attachUI: string;
  attachUIMixed: boolean;
  lineExtendedEnabled: boolean;
  resets: ReturnType<typeof createLineResets>;
  commitField(field: LineField): void;
  onSetTexture(name: string): void;
}

/** Renders one high-level purpose and the options that purpose enables. */
export function LineTypeSection({
  selectedLine,
  multi,
  attachUI,
  attachUIMixed,
  lineExtendedEnabled,
  resets,
  commitField,
  onSetTexture,
}: LineTypeSectionProps) {
  if (!selectedLine) {
    return null;
  }
  const lineTraits = judgeLineTraits(selectedLine);
  const binding = (
    <Select
      id="line-field-attach-ui"
      name="attachUI"
      defaultValue={attachUIMixed ? MIXED_VALUE : attachUI}
      onChange={() => commitField("attachUI")}
    >
      {attachUIMixed && (
        <option value={MIXED_VALUE} disabled>
          {t("editorPanels.linePanel.mixed")}
        </option>
      )}
      <option value="">{t("editorPanels.linePanel.noBinding")}</option>
      {GAME_UI_BINDING_LABELS.map(([key, label]) => (
        <option value={key} key={key}>
          {t(label)}
        </option>
      ))}
      {attachUI && !GAME_UI_BINDING_LABELS.some(([key]) => key === attachUI) ? (
        <option value={attachUI}>{t("editorPanels.linePanel.retained", { name: attachUI })}</option>
      ) : null}
    </Select>
  );
  if (multi) {
    return (
      <section className="line-panel-type">
        {(lineExtendedEnabled || attachUI || attachUIMixed) && (
          <FieldRows gap="compact">
            <FieldRow
              layout="inline"
              density="compact"
              htmlFor="line-field-attach-ui"
              label={t("editorPanels.linePanel.attachUi")}
              control={binding}
            />
          </FieldRows>
        )}
      </section>
    );
  }
  return (
    <section className="line-panel-type">
      <h3 className="line-panel-section-title">{t("editorPanels.linePanel.type")}</h3>
      {lineTraits.isText ? (
        <p className="hint">{t("editorPanels.linePanel.typeTextHint")}</p>
      ) : lineTraits.isTexture ? (
        <>
          <p className="hint">{t("editorPanels.linePanel.typeTextureHint")}</p>
          <Button variant="outlined" onClick={() => onSetTexture("line.png")}>
            {t("editorPanels.linePanel.typeTextureRestore")}
          </Button>
        </>
      ) : (
        <>
          {lineTraits.allowsUiBinding && (lineExtendedEnabled || Boolean(attachUI)) && (
            <FieldRows gap="compact">
              <FieldRow
                layout="inline"
                density="compact"
                htmlFor="line-field-attach-ui"
                label={t("editorPanels.linePanel.attachUi")}
                reset={resets.field(
                  "attachUI",
                  t("editorPanels.linePanel.attachUi"),
                  attachUI !== "",
                )}
                control={binding}
              />
            </FieldRows>
          )}
          {lineTraits.isUi && <p className="hint">{t("editorPanels.linePanel.typeUiHint")}</p>}
        </>
      )}
    </section>
  );
}
