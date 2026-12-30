/** Lightweight per-script text and language editor; keys stay hidden for user scripts. */
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { LANGUAGES, LANGUAGE_NAMES, type Language } from "../../../../../i18n/index.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { ExtensionTranslations } from "../../../../../core/scripts/i18n.ts";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { Card } from "../../../../../design/components/card/Card.tsx";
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
  /** Optional parent-owned list of explicitly added languages preserved across Flow/Text view toggles. */
  readonly addedLanguages?: readonly Language[];
  /** Notify the parent when the author adds or retains an empty secondary language tab. */
  readonly onAddLanguage?: (language: Language) => void;
  readonly onChangeTranslations: (next: ExtensionTranslations) => void;
  readonly onSetSourceLanguage?: (language: Language) => void;
}

/** Compact language monogram used instead of flag art. */
function languageMonogram(language: Language): string {
  return language === "zh" ? "中" : "EN";
}

/** One multiline-capable field committed on blur. Rows show a label; table cells use only an aria label. */
function I18nTextField({
  id,
  label,
  ariaLabel,
  value,
  placeholder,
  readOnly,
  required = false,
  row = false,
  multiline = false,
  fixedTextareaHeight,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly ariaLabel?: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly readOnly: boolean;
  readonly required?: boolean;
  readonly row?: boolean;
  readonly multiline?: boolean;
  readonly fixedTextareaHeight?: number;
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
    if (readOnly) {
      return;
    }
    if (required && draft.trim() === "") {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (draft !== value) {
      onChange(draft);
    }
  };

  const commonProps = {
    id,
    value: draft,
    placeholder,
    disabled: readOnly,
    "aria-label": row ? undefined : ariaLabel,
    "aria-invalid": invalid || undefined,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setDraft(event.currentTarget.value),
    onFocus: () => {
      focusedRef.current = true;
    },
    onBlur: commit,
  };
  const input = multiline ? (
    <Textarea
      {...commonProps}
      rows={fixedTextareaHeight === undefined ? 3 : 1}
      style={fixedTextareaHeight === undefined ? undefined : { height: `${fixedTextareaHeight}px` }}
    />
  ) : (
    <Input
      {...commonProps}
      textAlign="left"
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    />
  );

  if (!row) {
    return input;
  }

  return (
    <label className="redux-script-i18n-field" htmlFor={id}>
      <span className="redux-script-i18n-field-label">{label}</span>
      <span className="redux-script-i18n-control">
        {input}
        {invalid ? (
          <span className="redux-script-i18n-field-error" role="alert">
            {t("workspace.scripts.i18n.nameRequired" as never)}
          </span>
        ) : null}
      </span>
    </label>
  );
}

/** Render one translated Notice row with equal source and target heights. */
function I18nNoticeTargetRow({
  scriptId,
  noticeKey,
  index,
  sourceLanguage,
  targetLanguage,
  sourceText,
  value,
  placeholder,
  editable,
  messageLabel,
  onChange,
}: {
  readonly scriptId: string;
  readonly noticeKey: string;
  readonly index: number;
  readonly sourceLanguage: Language;
  readonly targetLanguage: Language;
  readonly sourceText: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly editable: boolean;
  readonly messageLabel: string;
  readonly onChange: (value: string) => void;
}) {
  const sourceRef = useRef<HTMLDivElement | null>(null);
  const [sourceHeight, setSourceHeight] = useState<number | undefined>();

  useLayoutEffect(() => {
    const source = sourceRef.current;
    if (!source) {
      return;
    }
    const measure = (): void => {
      const nextHeight = Math.ceil(source.getBoundingClientRect().height);
      setSourceHeight((current) => (current === nextHeight ? current : nextHeight));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(source);
    return () => observer.disconnect();
  }, [sourceText]);

  const sourceLabel = `${LANGUAGE_NAMES[sourceLanguage]} ${messageLabel} ${index + 1}`;
  const targetLabel = `${LANGUAGE_NAMES[targetLanguage]} ${messageLabel} ${index + 1}`;
  return (
    <tr>
      <td>
        <div
          ref={sourceRef}
          className="redux-script-i18n-source-copy"
          aria-label={sourceLabel}
          data-tip-title={sourceText || undefined}
        >
          {sourceText || "—"}
        </div>
      </td>
      <td>
        <I18nTextField
          id={`${scriptId}-i18n-${noticeKey}`}
          label={messageLabel}
          ariaLabel={targetLabel}
          value={value}
          placeholder={placeholder}
          readOnly={!editable}
          multiline
          fixedTextareaHeight={sourceHeight}
          onChange={onChange}
        />
      </td>
    </tr>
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
  addedLanguages: controlledAddedLanguages,
  onAddLanguage,
  onChangeTranslations,
  onSetSourceLanguage,
}: ScriptI18nEditorProps) {
  const { t } = useTranslation();
  const [editingLanguage, setEditingLanguage] = useState<Language>(sourceLanguage);
  const [uncontrolledAddedLanguages, setUncontrolledAddedLanguages] = useState<readonly Language[]>(
    [],
  );
  const addedLanguages = controlledAddedLanguages ?? uncontrolledAddedLanguages;

  const rememberLanguage = (language: Language): void => {
    if (onAddLanguage) {
      onAddLanguage(language);
    } else {
      setUncontrolledAddedLanguages((current) =>
        current.includes(language) ? current : [...current, language],
      );
    }
  };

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
  const targetView = activeLanguage !== sourceLanguage;

  const textOf = (key: string): string => rawScriptText(translations, activeLanguage, key) ?? "";
  const sourceTextOf = (key: string): string =>
    displayScriptText(translations, sourceLanguage, { key }, sourceLanguage);
  const fallbackOf = (key: string): string | undefined => {
    const value = displayScriptText(translations, sourceLanguage, { key }, activeLanguage);
    return value.trim() === "" ? undefined : value;
  };
  const commit = (key: string, text: string): void => {
    if (!editable) {
      return;
    }
    if (targetView && text.trim() === "") {
      rememberLanguage(activeLanguage);
    }
    const next = setScriptCatalogText(translations, activeLanguage, key, text);
    if (next !== translations) {
      onChangeTranslations(next);
    }
  };

  return (
    <div className="redux-script-i18n-editor" data-script-i18n-view="true">
      <aside className="redux-script-i18n-sidebar">
        <div className="redux-script-i18n-sidebar-heading">
          <Icon name="language" size={14} />
          <span>{t("workspace.scripts.i18n.languages" as never)}</span>
        </div>
        <div
          className="redux-script-i18n-languages"
          role="tablist"
          aria-label={t("workspace.scripts.i18n.languages" as never)}
          aria-orientation="vertical"
        >
          {populatedLanguages.map((language) => {
            const active = language === activeLanguage;
            return (
              <div
                key={language}
                className={`redux-script-i18n-language-block${active ? " is-active" : ""}`}
              >
                <Button
                  type="button"
                  role="tab"
                  size="sm"
                  density="compact"
                  variant="plain"
                  className="redux-script-i18n-language"
                  aria-selected={active}
                  data-script-i18n-language={language}
                  onClick={() => setEditingLanguage(language)}
                >
                  <span className="redux-script-i18n-language-mark" aria-hidden="true">
                    {languageMonogram(language)}
                  </span>
                  <span className="redux-script-i18n-language-copy">
                    <span className="redux-script-i18n-language-name">
                      {LANGUAGE_NAMES[language]}
                    </span>
                    {language === sourceLanguage ? (
                      <span className="redux-script-i18n-source-tag">
                        {t("workspace.scripts.i18n.sourceBadge" as never)}
                      </span>
                    ) : null}
                  </span>
                </Button>
                {active && editable && language !== sourceLanguage && onSetSourceLanguage ? (
                  <Button
                    type="button"
                    size="sm"
                    density="compact"
                    variant="ghost"
                    iconText
                    className="redux-script-i18n-set-source"
                    data-script-i18n-set-source={language}
                    onClick={() => onSetSourceLanguage(language)}
                  >
                    <Icon name="star" size={12} />
                    <span>{t("workspace.scripts.i18n.setSource" as never)}</span>
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
        {editable && missingLanguage ? (
          <Button
            type="button"
            size="sm"
            density="compact"
            variant="outlined"
            iconText
            className="redux-script-i18n-add-language"
            data-script-i18n-add-language={missingLanguage}
            onClick={() => {
              rememberLanguage(missingLanguage);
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
        {!editable ? (
          <p className="redux-script-i18n-readonly">
            {t("workspace.scripts.i18n.readOnly" as never)}
          </p>
        ) : null}
      </aside>

      <main className="redux-script-i18n-main">
        <div className="redux-script-i18n-content">
          <h2 className="redux-script-i18n-language-heading">{LANGUAGE_NAMES[activeLanguage]}</h2>
          <Card as="section" tone="raised" className="redux-script-i18n-sheet">
            <div className="redux-script-i18n-basic-rows">
              <I18nTextField
                key={`${scriptId}:${activeLanguage}:${effectiveNameKey}`}
                id={`${scriptId}-i18n-name`}
                label={t("workspace.scripts.i18n.name" as never)}
                value={textOf(effectiveNameKey)}
                placeholder={
                  fallbackOf(effectiveNameKey) ??
                  t("workspace.scripts.i18n.namePlaceholder" as never)
                }
                readOnly={!editable}
                required={!targetView}
                row
                onChange={(text) => commit(effectiveNameKey, text)}
              />
              {showDescription ? (
                <I18nTextField
                  key={`${scriptId}:${activeLanguage}:${effectiveDescriptionKey}`}
                  id={`${scriptId}-i18n-description`}
                  label={t("workspace.scripts.i18n.description" as never)}
                  value={textOf(effectiveDescriptionKey)}
                  placeholder={
                    fallbackOf(effectiveDescriptionKey) ??
                    t("workspace.scripts.i18n.descriptionPlaceholder" as never)
                  }
                  readOnly={!editable}
                  row
                  multiline
                  onChange={(text) => commit(effectiveDescriptionKey, text)}
                />
              ) : null}
            </div>

            {notices.length > 0 ? (
              <table
                className="redux-script-i18n-notice-table"
                aria-label={t("workspace.scripts.i18n.message" as never)}
              >
                <thead>
                  <tr>
                    <th scope="col">{LANGUAGE_NAMES[sourceLanguage]}</th>
                    {targetView ? <th scope="col">{LANGUAGE_NAMES[activeLanguage]}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {notices.map((notice, index) => {
                    const sourceText = sourceTextOf(notice.key);
                    const messageLabel = t("workspace.scripts.i18n.message" as never);
                    if (targetView) {
                      return (
                        <I18nNoticeTargetRow
                          key={notice.key}
                          scriptId={scriptId}
                          noticeKey={notice.key}
                          index={index}
                          sourceLanguage={sourceLanguage}
                          targetLanguage={activeLanguage}
                          sourceText={sourceText}
                          value={textOf(notice.key)}
                          placeholder={sourceText || undefined}
                          editable={editable}
                          messageLabel={messageLabel}
                          onChange={(text) => commit(notice.key, text)}
                        />
                      );
                    }
                    return (
                      <tr key={notice.key}>
                        <td>
                          <I18nTextField
                            key={`${scriptId}:${activeLanguage}:${notice.key}`}
                            id={`${scriptId}-i18n-${notice.key}`}
                            label={messageLabel}
                            ariaLabel={`${messageLabel} ${index + 1}`}
                            value={textOf(notice.key)}
                            placeholder={fallbackOf(notice.key)}
                            readOnly={!editable}
                            multiline
                            onChange={(text) => commit(notice.key, text)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : null}
          </Card>
        </div>
      </main>
    </div>
  );
}
