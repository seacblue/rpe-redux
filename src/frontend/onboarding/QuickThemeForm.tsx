/** Second first-run step: pick the default interface theme from two previews. */
import { getThemePackage, registerBuiltinThemes } from "../../core/theme/registry.ts";
import { themePreviewDataUrl } from "../../core/theme/previewSvg.ts";
import { packageName } from "../../core/utils/packageName.ts";
import { Button } from "../../design/components/button/Button.tsx";
import { useTranslation } from "../../i18n/react.ts";
import { FIRST_RUN_THEMES, type FirstRunTheme } from "./quickTheme.ts";

/** Two built-in theme choice cards shared by onboarding and update highlights. */
export function ThemeChoiceCards({
  value,
  onChange,
}: {
  value: FirstRunTheme;
  onChange(value: FirstRunTheme): void;
}) {
  const { t, language } = useTranslation();
  registerBuiltinThemes();
  const baseColors = getThemePackage("dark")?.colors ?? {};
  return (
    <div
      className="redux-onboarding-theme-options"
      role="radiogroup"
      aria-label={t("onboarding.theme.title")}
    >
      {FIRST_RUN_THEMES.map((id) => {
        const pkg = getThemePackage(id);
        const name = pkg ? packageName(pkg.name, language) : id;
        return (
          <Button
            key={id}
            variant="plain"
            role="radio"
            aria-checked={value === id}
            className="redux-onboarding-theme-option"
            data-theme-option={id}
            onClick={() => onChange(id)}
          >
            {pkg ? (
              <img
                className="redux-onboarding-theme-preview"
                src={themePreviewDataUrl(pkg, baseColors)}
                alt=""
                draggable={false}
              />
            ) : null}
            <span className="redux-onboarding-theme-copy">
              <span className="redux-onboarding-theme-name">{name}</span>
              <span className="redux-onboarding-theme-desc">
                {t(
                  id === "dark"
                    ? "onboarding.theme.classicDescription"
                    : "onboarding.theme.rpeDescription",
                )}
              </span>
            </span>
          </Button>
        );
      })}
    </div>
  );
}

/** Render the two built-in theme choices as selectable preview cards. */
export function QuickThemeForm({
  value,
  onChange,
}: {
  value: FirstRunTheme;
  onChange(value: FirstRunTheme): void;
}) {
  const { t } = useTranslation();
  return (
    <section className="redux-onboarding-theme" aria-labelledby="onboarding-theme-title">
      <div className="redux-onboarding-preferences-heading">
        <span className="redux-onboarding-kicker">
          {t("onboarding.preferences.step", { current: 2, total: 3 })}
        </span>
        <h2 id="onboarding-theme-title">{t("onboarding.theme.title")}</h2>
        <p>{t("onboarding.theme.description")}</p>
      </div>
      <ThemeChoiceCards value={value} onChange={onChange} />
    </section>
  );
}
