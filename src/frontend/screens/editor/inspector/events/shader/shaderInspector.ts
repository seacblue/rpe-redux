/**
 * Builds the shader inspector for the selected paint events.
 *
 * Definitions are read from the shipped GLSL and cached by shader path, and the
 * per-session UI state survives re-renders. Source loading is asynchronous, so a
 * late result publishes only while its update generation is current.
 */
import { selectedEvents, transformEvents } from "../../../../../../core/edit/events/eventEdits.ts";
import {
  shaderParameterOverrides,
  shaderParametersForChart,
} from "../../../../../../core/global/chart/shader/shaderEvents.ts";
import type { JudgeLineEvent } from "../../../../../../core/global/chart/chart.ts";
import type { EditorSession } from "../../../../../../core/edit/session/session.ts";
import { readShaderSource } from "../../../../../platform/shaderSource.ts";
import { shaderAssetPath } from "../../../../../../core/global/chart/shader/shader.ts";
import { currentDocumentAssetNames } from "../../../../../platform/documentStoreHandle.ts";
import { t } from "../../../../../../i18n/index.ts";
import type { ShaderDefinition, ShaderInspectorState } from "./ShaderInspectorView.tsx";
import type { ShaderInspectorViewProps } from "./ShaderInspectorView.tsx";
import type { EventInspectorState } from "../model.ts";
import type { Chart } from "../../../../../../core/global/chart/chart.ts";
import type { ComponentType } from "react";

const sources = new Map<string, Promise<ShaderDefinition[]>>();
const states = new WeakMap<EditorSession, ShaderInspectorState>();

/** The shader view module once loaded; a loaded view publishes in the same commit. */
let loadedShaderView: ComponentType<ShaderInspectorViewProps> | null = null;
/** The in-flight load of the shader view module, cleared when it fails. */
let shaderViewLoad: Promise<ComponentType<ShaderInspectorViewProps>> | null = null;

/**
 * Loads the shader view module and remembers its component.
 *
 * The view is its own chunk so the pane frame renders without it. Loading it as
 * the pane registers means a selection normally finds the component on hand and
 * publishes synchronously, instead of leaving the previous selection's form on
 * screen while the chunk arrives.
 */
export function loadShaderInspectorView(): Promise<ComponentType<ShaderInspectorViewProps>> {
  shaderViewLoad ??= import("./ShaderInspectorView.tsx").then(
    ({ ShaderInspectorView }) => {
      loadedShaderView = ShaderInspectorView;
      return ShaderInspectorView;
    },
    (error: unknown) => {
      shaderViewLoad = null;
      throw error;
    },
  );
  return shaderViewLoad;
}

/** Loads and caches a shader's parameter definitions by shader path. */
export function parametersFor(
  name: string,
  source: string,
  chart?: Chart,
): Promise<ShaderDefinition[]> {
  const custom = shaderAssetPath(source) ?? shaderAssetPath(name);
  if (custom) {
    const cacheKey = `${custom}|${JSON.stringify(shaderParameterOverrides(chart, custom))}`;
    const cached = sources.get(cacheKey);
    if (cached) {
      return cached;
    }
    const pending = readShaderSource(custom)
      .then((text) => {
        if (text === null) {
          throw new Error(t("editorPanels.inspector.shader.loadFailed"));
        }
        return shaderParametersForChart(chart, custom, text);
      })
      .catch((error: unknown) => {
        sources.delete(cacheKey);
        throw error;
      });
    sources.set(cacheKey, pending);
    return pending;
  }
  const portable = /(?:_pr\.glsl|\/pr\/)/i.test(source);
  const path = portable ? `pr/${name}_pr` : name;
  const sourcePath = `redux/shaders/${path}.glsl`;
  const cacheKey = `${sourcePath}|${JSON.stringify(shaderParameterOverrides(chart, sourcePath))}`;
  const cached = sources.get(cacheKey);
  if (cached) {
    return cached;
  }
  const pending = readShaderSource(sourcePath)
    .then((text) => {
      if (text === null) {
        throw new Error(t("editorPanels.inspector.shader.loadFailed"));
      }
      return shaderParametersForChart(chart, sourcePath, text);
    })
    .catch((error: unknown) => {
      sources.delete(cacheKey);
      throw error;
    });
  sources.set(cacheKey, pending);
  return pending;
}

/** Publishes the shader inspector for the selected paint events. */
export function renderShaderInspector(
  session: EditorSession,
  reportError: (error: unknown) => void,
  refresh: () => void,
  inspectorState: EventInspectorState,
): void {
  const entries = selectedEvents(session).filter((entry) => entry.type === "paintEvents");
  const event = entries[0]?.event;
  if (!event) {
    inspectorState.clear();
    return;
  }
  const selection = `${session.lineIndex}:${entries.map((entry) => entry.index).join(",")}`;
  const existing = states.get(session);
  const shaderState =
    existing?.selection === selection ? existing : { selection, parameter: "", open: false };
  states.set(session, shaderState);
  const revision = inspectorState.beginUpdate();
  const change = (label: string, transform: (current: JudgeLineEvent) => JudgeLineEvent): void => {
    transformEvents(session, label, (current, type) =>
      type === "paintEvents" ? transform(current) : current,
    );
  };
  const props = {
    event,
    session,
    state: shaderState,
    reportError,
    refresh,
    parametersFor,
    shaderOptions: [...currentDocumentAssetNames()].filter((name) =>
      Boolean(shaderAssetPath(name)),
    ),
    setParameter: (parameter: string) => {
      shaderState.parameter = parameter;
    },
    setOpen: (open: boolean) => {
      shaderState.open = open;
    },
    setLiveEventEdit: (active: boolean) => {
      session.liveEventEdit = active;
    },
    setAutoAlign: (active: boolean) => {
      session.shaderAutoAlign = active;
    },
    change,
  };
  const publish = (component: ComponentType<ShaderInspectorViewProps>): void => {
    if (inspectorState.isCurrentUpdate(revision)) {
      inspectorState.inspector.set({ kind: "shader", component, props });
    }
  };
  if (loadedShaderView) {
    // The view is already on hand, so the pane's next frame carries the new
    // selection instead of the previous one while a chunk loads.
    publish(loadedShaderView);
    return;
  }
  // Without the view there is nothing to render for this selection: drop the
  // previous shader's form instead of showing another track's fields.
  if (inspectorState.isCurrentUpdate(revision)) {
    inspectorState.inspector.set(null);
  }
  void loadShaderInspectorView().then(publish).catch(reportError);
}
