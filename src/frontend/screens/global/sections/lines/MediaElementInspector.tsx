/**
 * Inspector-friendly fields for one placed media element.
 *
 * The host owns chart mutation and stage selection. This body uses shared field
 * primitives, reports normalized patches through `onUpdate`, and exposes the
 * quick stage-edit action as the `onEditOnStage` callback.
 */
import { useState } from "react";
import type { MediaElement } from "../../../../../core/global/chart/media/mediaElement.ts";
import {
  MEDIA_ELEMENT_IMAGE_EXTENSIONS,
  mediaElementAssetName,
} from "../../../../../core/global/chart/media/mediaElement.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { AsyncImage } from "../../../../../design/components/image/AsyncImage.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { Section } from "../../../../../design/components/section/Section.tsx";
import { fallbackLabel } from "../../../../../design/patterns/fallbackLabel.ts";
import { t } from "../../../../../i18n/index.ts";
import type { MediaElementResourceResolver } from "./MediaElementSection.tsx";
import { GAME_UI_BINDING_LABELS } from "../../../editor/workspace/preview/drawing/gameUi.ts";

/** One selectable chart image exposed by the resource field. */
export interface MediaElementResourceOption {
  readonly name: string;
  readonly label?: string;
  readonly url?: string;
}

/** Props for {@link MediaElementInspector}. */
export interface MediaElementInspectorProps {
  readonly element: MediaElement | null;
  readonly assets?: readonly MediaElementResourceOption[];
  readonly resources?: readonly MediaElementResourceOption[];
  readonly resolveResourceUrl?: MediaElementResourceResolver;
  readonly onUpdate: (patch: Partial<MediaElement>) => void;
  readonly onEditOnStage?: () => void;
}

interface TextFieldProps {
  readonly label: string;
  readonly value: string;
  readonly onCommit: (value: string) => void;
}

/** Text field that keeps a local draft and commits on blur or Enter. */
function TextField({ label, value, onCommit }: TextFieldProps): React.JSX.Element {
  const [draft, setDraft] = useState(value);
  return (
    <FieldRow
      label={label}
      layout="inline"
      density="compact"
      control={(id, describedBy) => (
        <Input
          id={id}
          type="text"
          textAlign="left"
          value={draft}
          aria-describedby={describedBy}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              setDraft(value);
              event.currentTarget.blur();
            }
          }}
          onBlur={() => {
            const next = draft.trim();
            setDraft(next);
            if (next !== value) {
              onCommit(next);
            }
          }}
        />
      )}
    />
  );
}

interface NumberFieldProps {
  readonly label: string;
  readonly value: number;
  readonly onCommit: (value: number) => void;
}

/** Numeric field that rejects non-finite drafts and commits on blur or Enter. */
function NumberField({ label, value, onCommit }: NumberFieldProps): React.JSX.Element {
  const [draft, setDraft] = useState(() => String(value));
  const settle = (): void => {
    const parsed = Number(draft.trim());
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    setDraft(String(parsed));
    if (parsed !== value) {
      onCommit(parsed);
    }
  };
  return (
    <FieldRow
      label={label}
      layout="inline"
      density="compact"
      control={(id, describedBy) => (
        <Input
          id={id}
          type="number"
          step="any"
          value={draft}
          aria-describedby={describedBy}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              setDraft(String(value));
              event.currentTarget.blur();
            }
          }}
          onBlur={settle}
        />
      )}
    />
  );
}

/** Render a resource thumbnail for the Select leading slot. */
function ResourceLeading({
  resource,
  option,
  element,
  resolveResourceUrl,
}: {
  resource: string;
  option?: MediaElementResourceOption;
  element: MediaElement;
  resolveResourceUrl?: MediaElementResourceResolver;
}): React.JSX.Element {
  const src = resource
    ? (resolveResourceUrl?.(resource, element) ?? option?.url ?? resource)
    : undefined;
  return (
    <AsyncImage
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      fallback={<Icon name="image" size={16} />}
    />
  );
}

/** Render metadata and transform fields for the selected media element. */
export function MediaElementInspector({
  element,
  assets,
  resources = [],
  resolveResourceUrl,
  onUpdate,
  onEditOnStage,
}: MediaElementInspectorProps): React.JSX.Element | null {
  if (!element) {
    return null;
  }
  const resource = mediaElementAssetName(element) ?? "";
  const availableResources = resources.length > 0 ? resources : (assets ?? []);
  const supportedResources = availableResources.filter((candidate) =>
    new RegExp(`\\.(${MEDIA_ELEMENT_IMAGE_EXTENSIONS.join("|")})$`, "iu").test(candidate.name),
  );
  const options = supportedResources.some((candidate) => candidate.name === resource)
    ? supportedResources
    : resource
      ? [{ name: resource }, ...supportedResources]
      : supportedResources;
  const selectedOption = options.find((candidate) => candidate.name === resource);
  const commit = (patch: Partial<MediaElement>): void => onUpdate(patch);
  return (
    <Section
      title={t("editorPanels.mediaElement.inspectorTitle")}
      actions={
        onEditOnStage ? (
          <Button type="button" variant="outlined" size="sm" iconText onClick={onEditOnStage}>
            <Icon name="pencil" size={14} />
            {t("editorPanels.mediaElement.editOnStage")}
          </Button>
        ) : undefined
      }
    >
      <FieldRows>
        <TextField
          key={`name:${String(element.Name ?? "")}`}
          label={t("editorPanels.mediaElement.name")}
          value={String(element.Name ?? "")}
          onCommit={(value) => commit({ Name: value })}
        />
        <FieldRow
          label={t("editorPanels.mediaElement.resource")}
          layout="inline"
          density="compact"
          control={(id, describedBy) => (
            <Select
              id={id}
              value={resource}
              aria-describedby={describedBy}
              leading={
                <ResourceLeading
                  resource={resource}
                  option={selectedOption}
                  element={element}
                  resolveResourceUrl={resolveResourceUrl}
                />
              }
              onChange={(event) => {
                if (event.currentTarget.value) {
                  commit({
                    assetName: event.currentTarget.value,
                    Texture: event.currentTarget.value,
                  });
                }
              }}
            >
              {!resource && (
                <option value="" disabled>
                  {fallbackLabel(t("editorPanels.mediaElement.noResource"))}
                </option>
              )}
              {options.map((option) => (
                <option key={option.name} value={option.name}>
                  {option.label ?? option.name}
                </option>
              ))}
            </Select>
          )}
        />
        <FieldRow
          label={t("editorPanels.mediaElement.attachUi")}
          layout="inline"
          density="compact"
          control={(id, describedBy) => (
            <Select
              id={id}
              value={element.attachUI ?? ""}
              aria-describedby={describedBy}
              onChange={(event) => commit({ attachUI: event.currentTarget.value })}
            >
              <option value="">{t("editorPanels.linePanel.noBinding")}</option>
              {GAME_UI_BINDING_LABELS.map(([key, label]) => (
                <option value={key} key={key}>
                  {t(label)}
                </option>
              ))}
              {element.attachUI &&
              !GAME_UI_BINDING_LABELS.some(([key]) => key === element.attachUI) ? (
                <option value={element.attachUI}>
                  {t("editorPanels.linePanel.retained", { name: element.attachUI })}
                </option>
              ) : null}
            </Select>
          )}
        />
        <NumberField
          key={`position-x:${element.position.x}`}
          label={t("editorPanels.mediaElement.positionX")}
          value={element.position.x}
          onCommit={(value) => commit({ position: { ...element.position, x: value } })}
        />
        <NumberField
          key={`position-y:${element.position.y}`}
          label={t("editorPanels.mediaElement.positionY")}
          value={element.position.y}
          onCommit={(value) => commit({ position: { ...element.position, y: value } })}
        />
        <NumberField
          key={`rotation:${element.rotation}`}
          label={t("editorPanels.mediaElement.rotation")}
          value={element.rotation}
          onCommit={(value) => commit({ rotation: value })}
        />
        <NumberField
          key={`scale-x:${element.scale.x}`}
          label={t("editorPanels.mediaElement.scaleX")}
          value={element.scale.x}
          onCommit={(value) => commit({ scale: { ...element.scale, x: value } })}
        />
        <NumberField
          key={`scale-y:${element.scale.y}`}
          label={t("editorPanels.mediaElement.scaleY")}
          value={element.scale.y}
          onCommit={(value) => commit({ scale: { ...element.scale, y: value } })}
        />
      </FieldRows>
    </Section>
  );
}
