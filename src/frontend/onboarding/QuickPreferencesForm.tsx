/** First-run controls for the editor preferences users usually choose up front. */
import { FieldRow } from "../../design/components/field/FieldRow.tsx";
import { Select } from "../../design/components/select/Select.tsx";
import { SliderField } from "../../design/components/slider/SliderField.tsx";
import { PHIRA_NOTE_SCALE_MAX, PHIRA_NOTE_SCALE_MIN } from "../../core/media/noteSkin.ts";
import { useTranslation } from "../../i18n/react.ts";
import { FIRST_RUN_RATIO_OPTIONS, type QuickPreferences } from "./quickPreferences.ts";

/** Render the editable draft used by the first-run quick-preferences prompt. */
export function QuickPreferencesForm({
  value,
  onChange,
}: {
  value: QuickPreferences;
  onChange(value: QuickPreferences): void;
}) {
  const { t } = useTranslation();
  return (
    <section
      className="redux-onboarding-preferences"
      aria-labelledby="onboarding-preferences-title"
    >
      <div className="redux-onboarding-preferences-heading">
        <span className="redux-onboarding-kicker">
          {t("onboarding.preferences.step", { current: 1, total: 2 })}
        </span>
        <h2 id="onboarding-preferences-title">{t("onboarding.preferences.title")}</h2>
        <p>{t("onboarding.preferences.description")}</p>
      </div>
      <div className="redux-onboarding-preference-sliders">
        <FieldRow
          htmlFor="onboarding-note-size"
          label={t("onboarding.preferences.noteSize")}
          control={
            <SliderField
              id="onboarding-note-size"
              min={PHIRA_NOTE_SCALE_MIN}
              max={PHIRA_NOTE_SCALE_MAX}
              step={0.05}
              value={value.noteSize}
              onChange={(event) =>
                onChange({ ...value, noteSize: Number(event.currentTarget.value) })
              }
            />
          }
        />
        <FieldRow
          htmlFor="onboarding-music-volume"
          label={t("onboarding.preferences.musicVolume")}
          control={
            <SliderField
              id="onboarding-music-volume"
              min={0}
              max={1}
              step={0.01}
              value={value.musicVolume}
              percentage
              onChange={(event) =>
                onChange({ ...value, musicVolume: Number(event.currentTarget.value) })
              }
            />
          }
        />
        <FieldRow
          htmlFor="onboarding-effects-volume"
          label={t("onboarding.preferences.effectsVolume")}
          control={
            <SliderField
              id="onboarding-effects-volume"
              min={0}
              max={1}
              step={0.01}
              value={value.effectsVolume}
              percentage
              onChange={(event) =>
                onChange({ ...value, effectsVolume: Number(event.currentTarget.value) })
              }
            />
          }
        />
      </div>
      <FieldRow
        className="redux-onboarding-preference-ratio"
        htmlFor="onboarding-preview-ratio"
        label={t("onboarding.preferences.previewRatio")}
        control={
          <Select
            id="onboarding-preview-ratio"
            value={value.previewRatio}
            onChange={(event) =>
              onChange({
                ...value,
                previewRatio: event.target.value as QuickPreferences["previewRatio"],
              })
            }
          >
            {FIRST_RUN_RATIO_OPTIONS.map((ratio) => (
              <option key={ratio} value={ratio}>
                {ratio}
              </option>
            ))}
          </Select>
        }
      />
    </section>
  );
}
