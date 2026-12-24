/** Lightweight per-script text and language editor; keys stay hidden for user scripts. */
import { useEffect, useRef, useState } from "react";
import { LANGUAGES, LANGUAGE_NAMES, type Language } from "../../../../../i18n/index.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { ExtensionTranslations } from "../../../../../core/scripts/i18n.ts";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Textarea } from "../../../../../design/components/input/Textarea.tsx";
import {
  displayScriptText,
  rawScriptText,
  scriptNoticeEntries,
  setScriptCatalogText,
  SCRIPT_DESCRIPTION_KEY,
  SCRIPT_NAME_KEY,
} from "./scriptI18nModel.ts";

/** Props for the per-script text editor. */
export interface ScriptI18nEditorProps {
  readonly scriptId: string;
  readonly nameKey?: string;
  readonly descriptionKey?: string;
  readonly sourceLanguage: Language;
  readonly translations: ExtensionTranslations;
  readonly steps: readonly ExtensionScriptStep[];
  readonly editable: boolean;
  readonly onChangeTranslations: (next: ExtensionTranslations) => void;
}

/** One committed-on-blur field with source-language placeholder when target text is absent. */
function I18nTextField({
  id,
  label,
  value,
  placeholder,
  readOnly,
  required = false,
  multiline = false,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly readOnly: boolean;
  readonly required?: boolean;
  readonly multiline?: boolean;
  readonly onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(value);
      setInvalid(false);
    }
  }, [value]);

  const commit = (): void => {
    focusedRef.current = false;
    if (required && draft.trim() === "") {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (draft !== value) {
      onChange(draft);
    }
  };

  return (
    <label className="redux-script-i18n-field" htmlFor={id}>
      <span className="redux-script-i18n-field-label">{label}</span>
      {multiline ? (
        <Textarea
          id={id}
          value={draft}
          placeholder={placeholder}
          disabled={readOnly}
          aria-invalid={invalid || undefined}
          rows={2}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onFocus={() => {
            focusedRef.current = true;
          }}
          onBlur={commit}
        />
      ) : (
        <Input
          id={id}
          value={draft}
          placeholder={placeholder}
          disabled={readOnly}
          aria-invalid={invalid || undefined}
          textAlign="left"
          onChange={(event) => setDraft(event.currentTarget.value)}
          onFocus={() => {
            focusedRef.current = true;
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      )}
      {invalid ? (
        <span className="redux-script-i18n-field-error" role="alert">
          {t("workspace.scripts.i18n.nameRequired" as never)}
        </span>
      ) : null}
    </label>
  );
}

/** Edit script name, description, and Notice texts without exposing internal keys. */
export function ScriptI18nEditor({
  scriptId,
  nameKey,
  descriptionKey,
  sourceLanguage,
  translations,
  steps,
  editable,
  onChangeTranslations,
}: ScriptI18nEditorProps) {
  const { t } = useTranslation();
  const [editingLanguage, setEditingLanguage] = useState<Language>(sourceLanguage);
  const [addedLanguages, setAddedLanguages] = useState<readonly Language[]>([]);

  const populatedLanguages = LANGUAGES.filter(
    (language) =>
      language === sourceLanguage ||
      addedLanguages.includes(language) ||
      Object.keys(translations[language] ?? {}).length > 0,
  );
  const activeLanguage = populatedLanguages.includes(editingLanguage)
    ? editingLanguage
    : sourceLanguage;
  const missingLanguage = LANGUAGES.find((language) => !populatedLanguages.includes(language));
  const effectiveNameKey = nameKey ?? SCRIPT_NAME_KEY;
  const effectiveDescriptionKey = descriptionKey ?? SCRIPT_DESCRIPTION_KEY;
  const showDescription = editable || descriptionKey !== undefined;
  const notices = scriptNoticeEntries(steps);
  const showFallbackHint = activeLanguage !== sourceLanguage;

  const textOf = (key: string): string => rawScriptText(translations, activeLanguage, key) ?? "";
  const fallbackOf = (key: string): string | undefined => {
    const value = displayScriptText(translations, sourceLanguage, { key }, activeLanguage);
    return value.trim() === "" ? undefined : value;
  };
  const commit = (key: string, text: string): void => {
    const next = setScriptCatalogText(translations, activeLanguage, key, text);
    if (next !== translations) {
      onChangeTranslations(next);
    }
  };

  return (
    <div className="redux-script-i18n-editor" data-script-i18n-view="true">
      <div className="redux-script-i18n-toolbar">
        <div
          className="redux-script-i18n-languages"
          role="tablist"
          aria-label={t("workspace.scripts.i18n.languages" as never)}
        >
          {populatedLanguages.map((language) => {
            const active = language === activeLanguage;
            return (
              <Button
                key={language}
                type="button"
                role="tab"
                size="sm"
                density="compact"
                variant={active ? "solid" : "outlined"}
                aria-selected={active}
                data-script-i18n-language={language}
                onClick={() => setEditingLanguage(language)}
              >
                <span>{LANGUAGE_NAMES[language]}</span>
                {language === sourceLanguage ? (
                  <span className="redux-script-i18n-source-tag">
                    {t("workspace.scripts.i18n.sourceBadge" as never)}
                  </span>
                ) : null}
              </Button>
            );
          })}
          {editable && missingLanguage ? (
            <Button
              type="button"
              size="sm"
              density="compact"
              variant="ghost"
              data-script-i18n-add-language={missingLanguage}
              onClick={() => {
                setAddedLanguages((current) =>
                  current.includes(missingLanguage) ? current : [...current, missingLanguage],
                );
                setEditingLanguage(missingLanguage);
              }}
            >
              <Icon name="plus" size={13} />
              <span>
                {t("workspace.scripts.i18n.addLanguage" as never, {
                  language: LANGUAGE_NAMES[missingLanguage],
                })}
              </span>
            </Button>
          ) : null}
        </div>
        {!editable ? (
          <span className="redux-script-i18n-readonly">
            {t("workspace.scripts.i18n.readOnly" as never)}
          </span>
        ) : null}
      </div>

      <div className="redux-script-i18n-scroll">
        {showFallbackHint ? (
          <p className="redux-script-i18n-hint">
            {t("workspace.scripts.i18n.fallbackHint" as never)}
          </p>
        ) : null}

        <section className="redux-script-i18n-section" aria-labelledby={`${scriptId}-basic`}>
          <h3 id={`${scriptId}-basic`} className="redux-script-i18n-section-title">
            {t("workspace.scripts.i18n.basicInfo" as never)}
          </h3>
          <div className="redux-script-i18n-fields">
            <I18nTextField
              key={`${scriptId}:${activeLanguage}:${effectiveNameKey}`}
              id={`${scriptId}-i18n-name`}
              label={t("workspace.scripts.i18n.name" as never)}
              value={textOf(effectiveNameKey)}
              placeholder={fallbackOf(effectiveNameKey)}
              readOnly={!editable}
              required
              onChange={(text) => commit(effectiveNameKey, text)}
            />
            {showDescription ? (
              <I18nTextField
                key={`${scriptId}:${activeLanguage}:${effectiveDescriptionKey}`}
                id={`${scriptId}-i18n-description`}
                label={t("workspace.scripts.i18n.description" as never)}
                value={textOf(effectiveDescriptionKey)}
                placeholder={fallbackOf(effectiveDescriptionKey)}
                readOnly={!editable}
                multiline
                onChange={(text) => commit(effectiveDescriptionKey, text)}
              />
            ) : null}
          </div>
        </section>

        <section className="redux-script-i18n-section" aria-labelledby={`${scriptId}-notices`}>
          <h3 id={`${scriptId}-notices`} className="redux-script-i18n-section-title">
            {t("workspace.scripts.i18n.notices" as never)}
          </h3>
          {notices.length === 0 ? (
            <p className="redux-script-i18n-empty">
              {t("workspace.scripts.i18n.noNotices" as never)}
            </p>
          ) : (
            <div className="redux-script-i18n-fields">
              {notices.map((notice, index) => (
                <div key={notice.key} className="redux-script-i18n-notice-card">
                  <div className="redux-script-i18n-notice-meta">
                    <strong>
                      {t("workspace.scripts.i18n.noticeLabel" as never, { number: index + 1 })}
                    </strong>
                    {notice.count > 1 ? (
                      <span>
                        {t("workspace.scripts.i18n.noticeUsage" as never, {
                          count: notice.count,
                        })}
                      </span>
                    ) : null}
                  </div>
                  <I18nTextField
                    key={`${scriptId}:${activeLanguage}:${notice.key}`}
                    id={`${scriptId}-i18n-${notice.key}`}
                    label={t("workspace.scripts.i18n.message" as never)}
                    value={rawScriptText(translations, activeLanguage, notice.key) ?? ""}
                    placeholder={fallbackOf(notice.key)}
                    readOnly={!editable}
                    multiline
                    onChange={(text) => commit(notice.key, text)}
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
