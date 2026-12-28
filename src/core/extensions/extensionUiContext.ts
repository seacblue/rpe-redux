/**
 * Capability-gated UI context for an Extension activation.
 *
 * This surface belongs to Extensions only: notices, dialogs, progress, panels,
 * sidebars, overlays, and audio requests checked against the manifest grants.
 */
import type { TrustedExtensionManifest } from "./extensionContract.ts";
import {
  getScriptUiHost,
  requireScriptUiHost,
  type ScriptUiGuideResult,
  type ScriptUiProgressHandle,
  type ScriptUiInputOptions,
  type ScriptUiSelectOptions,
  type ScriptUiCapability,
  type ScriptUiHost,
  type ScriptUiRequest,
  type ScriptUiSource,
} from "../scripts/scriptUi.ts";
import {
  getExtensionUiHost,
  requireExtensionUiHost,
  type ExtensionPanelDefinition,
  type ExtensionOverlayDefinition,
  type ExtensionSidebarDefinition,
  type ExtensionUiCapability,
  type ExtensionUiRequest,
} from "./extensionUi.ts";
import type { ExtensionDisposer } from "./registry.ts";
import type {
  ExtensionDesignCatalog,
  ExtensionDesignEvent,
  ExtensionDesignNode,
  ExtensionDesignPanelDefinition,
} from "./designComponents.ts";
import { requireExtensionCapability, type ExtensionCapability } from "./capabilities.ts";
import {
  resolveExtensionText,
  type ExtensionText,
  type ExtensionTranslations,
} from "../scripts/i18n.ts";
import {
  normalizeExtensionSoundRequest,
  requireExtensionAudioHost,
  type ExtensionSoundRequest,
} from "./extensionAudio.ts";

/** Host UI handles available to one Extension, each checked against its grant. */
export interface ExtensionUiContext {
  readonly capabilities: readonly (ScriptUiCapability | ExtensionUiCapability)[];
  notice(message: ExtensionText, options?: Parameters<ScriptUiHost["notice"]>[2]): void;
  playSound(request: ExtensionSoundRequest): void;
  confirm(message: ExtensionText): Promise<boolean>;
  progress(title: ExtensionText, totalSteps?: number): ScriptUiProgressHandle;
  input(options: ExtensionInputOptions): Promise<string | null>;
  select(options: ExtensionSelectOptions): Promise<string | null>;
  guide(options: ExtensionGuideOptions): Promise<ScriptUiGuideResult>;
  registerPanel(definition: ExtensionPanelDefinition): ExtensionDisposer;
  designCatalog(): Promise<ExtensionDesignCatalog>;
  registerDesignPanel(
    definition: Omit<ExtensionDesignPanelDefinition, "onEvent"> & {
      readonly component: ExtensionDesignNode;
      onEvent?(event: ExtensionDesignEvent): void;
    },
  ): ExtensionDisposer;
  registerSidebar(definition: ExtensionSidebarDefinition): ExtensionDisposer;
  registerOverlay(definition: ExtensionOverlayDefinition): ExtensionDisposer;
}

/** Options for a single-line or multiline Extension text prompt. */
export interface ExtensionInputOptions {
  readonly title: ExtensionText;
  readonly description?: ExtensionText;
  readonly defaultValue?: string;
  readonly placeholder?: ExtensionText;
  readonly multiline?: boolean;
  readonly confirmLabel?: ExtensionText;
  readonly cancelLabel?: ExtensionText;
}

export interface ExtensionSelectOption {
  readonly value: string;
  readonly label: ExtensionText;
  readonly disabled?: boolean;
}

/** Options for a single-choice Extension selection prompt. */
export interface ExtensionSelectOptions {
  readonly title: ExtensionText;
  readonly description?: ExtensionText;
  readonly options: readonly ExtensionSelectOption[];
  readonly defaultValue?: string;
  readonly cancelLabel?: ExtensionText;
}

export interface ExtensionGuideStep {
  readonly title: ExtensionText;
  readonly description?: ExtensionText;
  readonly input?: ExtensionInputOptions;
  readonly select?: ExtensionSelectOptions;
}

export interface ExtensionGuideOptions {
  readonly title: ExtensionText;
  readonly description?: ExtensionText;
  readonly steps: readonly ExtensionGuideStep[];
  readonly previousLabel?: ExtensionText;
  readonly nextLabel?: ExtensionText;
  readonly cancelLabel?: ExtensionText;
  readonly finishLabel?: ExtensionText;
}

/** Build the request origin shown by host UI. */
function sourceOf(
  manifest: TrustedExtensionManifest,
  translations: ExtensionTranslations | undefined,
): ScriptUiSource {
  return {
    id: manifest.id,
    name: resolveExtensionText(manifest.id, translations, { key: "name" }),
  };
}

/** Build the capability-gated UI handles for one Extension activation. */
export function createExtensionUiContext(
  manifest: TrustedExtensionManifest,
  translations: ExtensionTranslations | undefined,
  signal: AbortSignal,
  granted: ReadonlySet<ExtensionCapability> = new Set(),
): ExtensionUiContext {
  const requireCapability = (capability: ExtensionCapability, action: string): void => {
    requireExtensionCapability(granted, capability, action);
  };
  const source = sourceOf(manifest, translations);
  const request: ScriptUiRequest = { source, signal };
  const surfaceRequest: ExtensionUiRequest = { source, signal };
  const soundTimes: number[] = [];
  const capabilities = [
    ...(getScriptUiHost()?.capabilities ?? []),
    ...(getExtensionUiHost()?.capabilities ?? []),
  ];
  const resolveInput = (options: ExtensionInputOptions): ScriptUiInputOptions => ({
    title: resolveExtensionText(manifest.id, translations, options.title),
    ...(options.description === undefined
      ? {}
      : { description: resolveExtensionText(manifest.id, translations, options.description) }),
    ...(options.defaultValue === undefined ? {} : { defaultValue: options.defaultValue }),
    ...(options.placeholder === undefined
      ? {}
      : { placeholder: resolveExtensionText(manifest.id, translations, options.placeholder) }),
    ...(options.multiline === undefined ? {} : { multiline: options.multiline }),
    ...(options.confirmLabel === undefined
      ? {}
      : { confirmLabel: resolveExtensionText(manifest.id, translations, options.confirmLabel) }),
    ...(options.cancelLabel === undefined
      ? {}
      : { cancelLabel: resolveExtensionText(manifest.id, translations, options.cancelLabel) }),
  });
  const resolveSelect = (options: ExtensionSelectOptions): ScriptUiSelectOptions => ({
    title: resolveExtensionText(manifest.id, translations, options.title),
    ...(options.description === undefined
      ? {}
      : { description: resolveExtensionText(manifest.id, translations, options.description) }),
    options: options.options.map((option) => ({
      value: option.value,
      label: resolveExtensionText(manifest.id, translations, option.label),
      ...(option.disabled === undefined ? {} : { disabled: option.disabled }),
    })),
    ...(options.defaultValue === undefined ? {} : { defaultValue: options.defaultValue }),
    ...(options.cancelLabel === undefined
      ? {}
      : { cancelLabel: resolveExtensionText(manifest.id, translations, options.cancelLabel) }),
  });
  return {
    capabilities,
    notice: (message, options) => {
      requireCapability("ui.notice", "ui.notice");
      return requireScriptUiHost("notice").notice(
        request,
        resolveExtensionText(manifest.id, translations, message),
        options,
      );
    },
    playSound: (rawRequest) => {
      requireCapability("audio.play", "ui.playSound");
      const request = normalizeExtensionSoundRequest(rawRequest);
      const host = requireExtensionAudioHost();
      const now = Date.now();
      while (soundTimes.length && now - soundTimes[0] >= 1_000) {
        soundTimes.shift();
      }
      if (soundTimes.length >= 12) {
        return;
      }
      soundTimes.push(now);
      host.playSound(request);
    },
    confirm: (message) => {
      requireCapability("ui.dialog", "ui.confirm");
      return requireScriptUiHost("confirm").confirm(
        request,
        resolveExtensionText(manifest.id, translations, message),
      );
    },
    progress: (title, totalSteps) => {
      requireCapability("ui.notice", "ui.progress");
      return requireScriptUiHost("progress").progress(
        request,
        resolveExtensionText(manifest.id, translations, title),
        totalSteps,
      );
    },
    input: (options) => {
      requireCapability("ui.dialog", "ui.input");
      return requireScriptUiHost("input").input(request, resolveInput(options));
    },
    select: (options) => {
      requireCapability("ui.dialog", "ui.select");
      return requireScriptUiHost("select").select(request, resolveSelect(options));
    },
    guide: (options) => {
      requireCapability("ui.dialog", "ui.guide");
      return requireScriptUiHost("guide").guide(request, {
        title: resolveExtensionText(manifest.id, translations, options.title),
        ...(options.description === undefined
          ? {}
          : { description: resolveExtensionText(manifest.id, translations, options.description) }),
        steps: options.steps.map((step) => ({
          title: resolveExtensionText(manifest.id, translations, step.title),
          ...(step.description === undefined
            ? {}
            : { description: resolveExtensionText(manifest.id, translations, step.description) }),
          ...(step.input === undefined ? {} : { input: resolveInput(step.input) }),
          ...(step.select === undefined ? {} : { select: resolveSelect(step.select) }),
        })),
        ...(options.previousLabel === undefined
          ? {}
          : {
              previousLabel: resolveExtensionText(manifest.id, translations, options.previousLabel),
            }),
        ...(options.nextLabel === undefined
          ? {}
          : { nextLabel: resolveExtensionText(manifest.id, translations, options.nextLabel) }),
        ...(options.cancelLabel === undefined
          ? {}
          : { cancelLabel: resolveExtensionText(manifest.id, translations, options.cancelLabel) }),
        ...(options.finishLabel === undefined
          ? {}
          : { finishLabel: resolveExtensionText(manifest.id, translations, options.finishLabel) }),
      });
    },
    registerPanel: (definition) => {
      requireCapability("ui.panel", "ui.registerPanel");
      return requireExtensionUiHost("panel").registerPanel(surfaceRequest, definition);
    },
    designCatalog: async () => {
      requireCapability("ui.panel", "ui.designCatalog");
      return requireExtensionUiHost("panel").designCatalog();
    },
    registerDesignPanel: (definition) => {
      requireCapability("ui.panel", "ui.registerDesignPanel");
      return requireExtensionUiHost("panel").registerDesignPanel(surfaceRequest, definition);
    },
    registerSidebar: (definition) => {
      requireCapability("ui.sidebar", "ui.registerSidebar");
      return requireExtensionUiHost("sidebar").registerSidebar(surfaceRequest, definition);
    },
    registerOverlay: (definition) => {
      requireCapability("ui.overlay", "ui.registerOverlay");
      return requireExtensionUiHost("overlay").registerOverlay(surfaceRequest, definition);
    },
  };
}
