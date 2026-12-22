/** Third first-run step: pick the timeline grid colors independently from the theme. */
import {
  timelineGridPresetColor,
  type TimelineGridDenominator,
} from "../../core/settings/timelineGridColors.ts";
import { Button } from "../../design/components/button/Button.tsx";
import { useTranslation } from "../../i18n/react.ts";
import { FIRST_RUN_GRID_COLOR_PRESETS, type FirstRunGridColorPreset } from "./quickGridColors.ts";

const PREVIEW_LINES: readonly { y: number; denominator: TimelineGridDenominator }[] = [
  { y: 10, denominator: "1" },
  { y: 19, denominator: "8" },
  { y: 28, denominator: "4" },
  { y: 37, denominator: "2" },
  { y: 46, denominator: "4" },
  { y: 55, denominator: "8" },
  { y: 64, denominator: "4" },
  { y: 73, denominator: "2" },
  { y: 82, denominator: "4" },
  { y: 90, denominator: "1" },
];

/** Paint a tiny beat grid sample with the selected preset's real colors. */
function GridColorPreview({ preset }: { preset: FirstRunGridColorPreset }) {
  return (
    <svg
      className="redux-onboarding-grid-preview"
      viewBox="0 0 160 100"
      aria-hidden="true"
      focusable="false"
    >
      {PREVIEW_LINES.map((row, index) => (
        <line
          key={index}
          x1="10"
          x2="150"
          y1={row.y}
          y2={row.y}
          stroke={timelineGridPresetColor(preset, row.denominator)}
          strokeWidth={row.denominator === "1" ? 2.5 : 1.5}
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}

/** Two grid palette cards shared by onboarding and update highlights. */
export function GridColorChoiceCards({
  value,
  onChange,
}: {
  value: FirstRunGridColorPreset;
  onChange(value: FirstRunGridColorPreset): void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="redux-onboarding-theme-options"
      role="radiogroup"
      aria-label={t("onboarding.gridColors.title")}
    >
      {FIRST_RUN_GRID_COLOR_PRESETS.map((preset) => (
        <Button
          key={preset}
          variant="plain"
          role="radio"
          aria-checked={value === preset}
          className="redux-onboarding-theme-option redux-onboarding-grid-option"
          data-grid-preset={preset}
          onClick={() => onChange(preset)}
        >
          <GridColorPreview preset={preset} />
          <span className="redux-onboarding-theme-copy">
            <span className="redux-onboarding-theme-name">
              {t(
                preset === "classic"
                  ? "onboarding.gridColors.classicName"
                  : "onboarding.gridColors.rpeName",
              )}
            </span>
            <span className="redux-onboarding-theme-desc">
              {t(
                preset === "classic"
                  ? "onboarding.gridColors.classicDescription"
                  : "onboarding.gridColors.rpeDescription",
              )}
            </span>
          </span>
        </Button>
      ))}
    </div>
  );
}

/** Render the two grid palettes as selectable timeline preview cards. */
export function QuickGridColorForm({
  value,
  onChange,
}: {
  value: FirstRunGridColorPreset;
  onChange(value: FirstRunGridColorPreset): void;
}) {
  const { t } = useTranslation();
  return (
    <section className="redux-onboarding-grid" aria-labelledby="onboarding-grid-title">
      <div className="redux-onboarding-preferences-heading">
        <span className="redux-onboarding-kicker">
          {t("onboarding.preferences.step", { current: 3, total: 3 })}
        </span>
        <h2 id="onboarding-grid-title">{t("onboarding.gridColors.title")}</h2>
        <p>{t("onboarding.gridColors.description")}</p>
      </div>
      <GridColorChoiceCards value={value} onChange={onChange} />
    </section>
  );
}
