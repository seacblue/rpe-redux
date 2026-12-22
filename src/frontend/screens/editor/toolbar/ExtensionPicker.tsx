/**
 * The toolbar's Extension picker.
 *
 * It remembers the chosen script and its parameter values, runs the script
 * through the Extension runtime, and shows its state in the button. The split
 * trigger and its popup list are design primitives; this surface only owns the
 * script actions, persistence, and parameter handoff.
 */
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Icon } from "../../../../design/components/icon/Icon.tsx";
import {
  SplitSelect,
  type SplitSelectOption,
} from "../../../../design/components/select/SplitSelect.tsx";
import { useTranslation } from "../../../../i18n/react.ts";
import {
  scriptRegistry,
  type ExtensionScriptSnapshot,
} from "../../../../core/extensions/scripts.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../../../core/state/preferences.ts";
import {
  rememberedOrDefaultParameterValues,
  requestParameterValues,
} from "../inspector/scripts/ParameterForm.tsx";
import { useToolbarSurfaceContext } from "../../../chrome/toolbar/ToolbarSurfaceContext.ts";
import { toolbarItemCells } from "../../../platform/themeSurfaces.ts";

const TOOLBAR_EXTENSION_KEY = "toolbar.extension";

/** The script id last chosen from the toolbar, or null. */
function rememberedExtension(): string | null {
  const values = preferences.read<unknown>(PREFERENCE_SECTIONS.values, null);
  return values &&
    typeof values === "object" &&
    typeof (values as Record<string, unknown>)[TOOLBAR_EXTENSION_KEY] === "string"
    ? ((values as Record<string, unknown>)[TOOLBAR_EXTENSION_KEY] as string)
    : null;
}

/** Persist the toolbar picker's script id in the values preference section. */
function rememberExtension(id: string): void {
  const values = preferences.read<unknown>(PREFERENCE_SECTIONS.values, null);
  preferences.write(PREFERENCE_SECTIONS.values, {
    ...(values && typeof values === "object" ? values : {}),
    [TOOLBAR_EXTENSION_KEY]: id,
  });
}

/** Strip the owner prefix so a script id matches the parameter form's ids. */
function definitionId(script: ExtensionScriptSnapshot): string {
  const prefix = `${script.owner}:`;
  return script.id.startsWith(prefix) ? script.id.slice(prefix.length) : script.id;
}

/** Scroll a script name only when it overflows its toolbar slot. */
function MarqueeName({ text }: { text: string }) {
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const [distance, setDistance] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      if (!outer.current || !inner.current) {
        return;
      }
      setDistance(Math.max(0, inner.current.scrollWidth - outer.current.clientWidth));
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (outer.current) {
      observer.observe(outer.current);
    }
    if (inner.current) {
      observer.observe(inner.current);
    }
    return () => observer.disconnect();
  }, [text]);
  const style =
    distance > 0
      ? ({
          "--extension-marquee-distance": `${distance}px`,
          "--extension-marquee-duration": `${Math.max(2.4, distance / 28)}s`,
        } as CSSProperties)
      : undefined;
  return (
    <span
      ref={outer}
      className={`redux-extension-picker-name${distance > 0 ? " is-overflowing" : ""}`}
      style={style}
    >
      <span ref={inner}>{text}</span>
    </span>
  );
}

/** Run a script directly, or after its parameter form resolves values. */
function execute(
  script: ExtensionScriptSnapshot,
  label: string,
  t: ReturnType<typeof useTranslation>["t"],
) {
  if (!script.parameters) {
    void scriptRegistry.run(script.id);
    return;
  }
  const scriptId = definitionId(script);
  void requestParameterValues({
    owner: script.owner,
    scriptId,
    schema: script.parameters,
    translations: script.manifest.translations,
    initialValues: rememberedOrDefaultParameterValues(script.owner, scriptId, script.parameters),
    title: t("workspace.scripts.parameters.title", { script: label }),
  }).then((values) => {
    if (values) {
      void scriptRegistry.run(script.id, values);
    }
  });
}

/** Toolbar entry for enabled Extension scripts. */
export function ExtensionPicker() {
  const { t, tRaw } = useTranslation();
  const surface = useToolbarSurfaceContext();
  const railCells =
    surface.variant === "left-rail" ? toolbarItemCells(surface, "toolbar.extensions") : undefined;
  const compact = railCells === 1;
  const scripts = useSyncExternalStore(
    scriptRegistry.subscribe,
    scriptRegistry.list,
    scriptRegistry.list,
  );
  const [selectedId, setSelectedId] = useState<string | null>(rememberedExtension);
  const actions = scripts.map((script) => ({ script, label: tRaw(script.label) }));
  const selected = actions.find((action) => action.script.id === selectedId) ?? actions[0] ?? null;
  const options: readonly SplitSelectOption[] = actions.map(({ script, label }) => ({
    id: script.id,
    label: (
      <>
        {script.parameters && (
          <span className="redux-extension-picker-required" aria-hidden="true">
            *
          </span>
        )}
        <MarqueeName text={label} />
      </>
    ),
    data: {
      "data-script": script.id,
      ...(script.parameters ? { "data-requires-parameters": "true" } : {}),
    },
  }));

  return (
    <SplitSelect
      className={`redux-extension-picker${compact ? " is-compact" : ""}`}
      style={
        railCells === undefined
          ? undefined
          : ({ "--surface-rail-cells": railCells } as CSSProperties)
      }
      label={
        compact ? (
          <Icon name="extension" size={16} />
        ) : (
          <>
            {selected?.script.parameters && (
              <span className="redux-extension-picker-required" aria-hidden="true">
                *
              </span>
            )}
            {selected ? (
              <MarqueeName text={selected.label} />
            ) : (
              <span className="redux-extension-picker-name">{t("chrome.toolbar.extensions")}</span>
            )}
          </>
        )
      }
      ariaLabel={t("chrome.toolbar.extensions")}
      actionId="extension-picker-run"
      toggleId="extension-picker-toggle"
      popupId="extension-picker-list"
      actionData={{ "data-script": selected?.script.id }}
      options={options}
      selectedId={selected?.script.id ?? null}
      actionDisabled={compact ? actions.length === 0 : !selected}
      matchAnchorWidth={!compact}
      closeOnScroll
      emptyLabel={t("chrome.toolbar.extensionsEmpty")}
      onAction={(controls) => {
        if (compact) {
          controls.toggle();
          return;
        }
        if (!selected) {
          return;
        }
        controls.close();
        execute(selected.script, selected.label, t);
      }}
      onSelect={(id) => {
        const action = actions.find((candidate) => candidate.script.id === id);
        if (!action) {
          return;
        }
        setSelectedId(id);
        rememberExtension(id);
        execute(action.script, action.label, t);
      }}
    />
  );
}
