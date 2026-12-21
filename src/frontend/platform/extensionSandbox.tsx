/* eslint-disable max-lines -- iframe lifecycle, bridge validation, and the declarative renderer share one adapter. */
/**
 * Runs one Extension in an opaque-origin iframe and bridges the narrow host
 * contract across a `MessagePort`.
 *
 * The iframe has no same-origin access, no Tauri IPC, and no network. Package
 * code reaches the app only through the capability-gated host context handed to
 * this adapter; UI is a declarative tree rendered by the host.
 */
import { createElement, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Button } from "../../design/components/button/Button.tsx";
import { ColorField } from "../../design/components/input/ColorField.tsx";
import { Icon } from "../../design/components/icon/Icon.tsx";
import { ICON_NAMES, type IconName } from "../../design/components/icon/iconAssets.ts";
import { Input } from "../../design/components/input/Input.tsx";
import { Select } from "../../design/components/select/Select.tsx";
import { Slider } from "../../design/components/slider/Slider.tsx";
import { createValue, type ValueCell, type ValueHandle } from "../../core/state/values.ts";
import { BUILD_APP_VERSION } from "../../core/platform/buildInfo.ts";
import { isDesktop } from "../../core/platform/environment.ts";
import { dismissModal, presentModal } from "../overlays/modals/modalQueue.ts";
import { pickFiles } from "./filePicker.ts";
import { writeExportBytes } from "./desktop/externalChart.ts";
import { EXTENSION_WORKER_SOURCE } from "./extensionSandboxWorkerSource.ts";
import { EXTENSION_TIMER_LIMITS } from "../../core/extensions/extensionRuntime.ts";
import {
  logExtensionCapabilityDenial,
  recordExtensionCapability,
  registerExtensionCapabilities,
} from "../../core/extensions/extensionApi.ts";
import { grantScriptDefaultShortcuts } from "../../core/extensions/extensionRuntimeSupport.ts";
import { projectExtensionEventPayload } from "../../core/extensions/capabilityGate.ts";
import {
  requireExtensionCapability,
  type ExtensionCapability,
} from "../../core/extensions/capabilities.ts";
import {
  buildSandboxInputEvent,
  cloneForSandbox,
  createSandboxProjectDocumentHandleTable,
  createSandboxMessageDispatcher,
  createSandboxValueHandleTable,
  decodeBridgeArgs,
  dispatchProjectDocumentBridgeCall,
  encodeBridgeResult,
  handleSandboxRpcFrame,
  isProjectDocumentHandle,
  recordModalSurfaceEventValue,
  registerSandboxProgressHandle,
  resolveSandboxApiPath,
  type SandboxProgressEntry,
} from "./sandboxBridge.ts";
import { SandboxUiUpdateBudget, UI_UPDATE_BURST, UI_UPDATE_STEADY_HZ } from "./sandboxUiBudget.ts";
import { getLanguage, t } from "../../i18n/index.ts";
import { errorMessage } from "../../core/utils/errors.ts";
import { ApiProtocolError } from "../../core/contracts/result.ts";
import { normalizeApiError } from "../../core/api/support.ts";
import type {
  ExtensionScriptDefinition,
  ExtensionScriptStep,
  ScriptUiContext,
} from "../../core/extensions/scripts.ts";
import type { ExtensionParameterSchema } from "../../core/scripts/parameters.ts";
import type { ExtensionText } from "../../core/scripts/i18n.ts";
import type { ExtensionSoundRequest } from "../../core/extensions/extensionAudio.ts";
import type { ExpressionRegistration } from "../../core/scripts/expressionRegistry.ts";
import type { MaterializedExtensionManifest } from "../../core/extensions/extensionContract.ts";
import type {
  ExtensionSandboxFactoryInput,
  ExtensionSandboxHost,
  SandboxAnchoredSurfaceDefinition,
  SandboxButtonNode,
  SandboxCellResult,
  SandboxElementNode,
  SandboxGroupNode,
  SandboxMediaNode,
  SandboxPickedFile,
  SandboxPickedImage,
  SandboxPlacement,
  SandboxStyle,
  SandboxSurfaceResult,
  SandboxUiEvent,
  SandboxUiNode,
} from "../../core/extensions/sandbox.ts";
import type {
  ExtensionDesignEvent,
  ExtensionDesignPanelDefinition,
} from "../../core/extensions/designComponents.ts";
import type {
  ExtensionDataInfo,
  ExtensionServiceInfo,
} from "../../core/extensions/serviceRegistry.ts";
import type { PublicHookPayloadSchema } from "../../core/extensions/publicHooks.ts";
import {
  inspectDevApiResult,
  reportDevApiCall,
  reportDevApiError,
} from "../../core/dev/apiGuard.ts";

const SANDBOX_READY_TIMEOUT_MS = 10_000;
const SANDBOX_LOAD_TIMEOUT_MS = 20_000;
const CELL_DEFAULT_TIMEOUT_MS = 10_000;
const CELL_MAX_TIMEOUT_MS = 20_000;
/**
 * The iframe owns the cell deadline and terminates its worker. The host keeps a
 * later fallback only for a broken bridge; it must not win the normal race.
 */
const HOST_CELL_FALLBACK_GRACE_MS = 1_000;
const MAX_UI_NODES = 256;
const MAX_UI_DEPTH = 16;
const MAX_CELL_LOGS = 200;
const MAX_IMAGE_BYTES = 512_000;
const MAX_FILE_BYTES = 8_000_000;
const MAX_PICK_TOTAL_BYTES = 12_000_000;
const MAX_ANIMATION_FRAMES = 120;
const MAX_UI_SURFACES = 16;
const MAX_MODAL_SURFACES = 3;
const POINTER_EVENT_INTERVAL_MS = 1000 / 30;
const ALLOWED_TAGS = new Set([
  "div",
  "span",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "section",
  "label",
  "strong",
  "em",
  "img",
  "button",
  "input",
  "select",
  "option",
]);
const ALLOWED_INPUT_TYPES = new Set([
  "text",
  "search",
  "number",
  "range",
  "checkbox",
  "color",
  "url",
]);
const ALLOWED_ATTRS = new Set([
  "alt",
  "src",
  "placeholder",
  "min",
  "max",
  "step",
  "value",
  "checked",
  "disabled",
  "accept",
  "role",
  "aria-label",
  "aria-hidden",
  "aria-describedby",
  "data-tip-title",
  "data-tip-desc",
  "data-tip-key",
  "type",
  "action",
  "maxBytes",
  "leadingIcon",
  "leadingImage",
  "data-preview",
]);
const STYLE_KEY = /^(?:--[A-Za-z0-9-]+|[A-Za-z-]+)$/u;
const IMAGE_SRC = /^(?:data:image\/|blob:)/iu;
const PLACEMENT_UNITS = new Set(["px", "fraction", "percent"]);
const PLACEMENT_ANCHORS = new Set([
  "top-left",
  "top-center",
  "top-right",
  "center-left",
  "center",
  "center-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
]);
const SURFACE_BUTTON_VARIANTS = new Set(["solid", "outlined", "ghost", "danger"]);

/** One rendered declaration tree and the version that keys its remount. */
interface TreeState {
  readonly tree: SandboxUiNode;
  readonly version: number;
}

/** A bridge request awaiting its response. */
interface PendingRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/** One hook callback request awaiting a sandbox response. */
interface PendingHookRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/** Messages exchanged with the sandbox iframe. */
interface SandboxPayload {
  type: string;
  token?: string;
  id?: number;
  method?: string;
  args?: unknown[];
  ok?: boolean;
  value?: unknown;
  error?:
    | string
    | {
        message?: string;
        code?: string;
        name?: string;
        stack?: string;
        details?: unknown;
        retryable?: boolean;
      };
  errorInfo?: {
    message?: string;
    code?: string;
    details?: unknown;
    retryable?: boolean;
  };
  action?: string;
  source?: string;
  workerSource?: string;
  mode?: string;
  input?: unknown;
  timeoutMs?: number;
  logs?: unknown[];
  log?: unknown;
  durationMs?: number;
  truncated?: boolean;
  manifest?: MaterializedExtensionManifest;
  translations?: unknown;
  language?: string;
  version?: string;
  runId?: number;
  params?: unknown;
  surfaceId?: string;
  definition?: Record<string, unknown>;
  tree?: unknown;
  replace?: boolean;
  callbackId?: number;
  requestId?: number;
  name?: string;
  priority?: number;
  kind?: string;
  cssText?: string;
  maxBytes?: number;
  title?: string;
  totalSteps?: number;
  message?: string;
  limits?: { maxTimers?: number; minIntervalMs?: number };
}

/** A declared UI surface and the tree cell its events redraw. */
interface Surface {
  readonly store: ValueCell<TreeState>;
  readonly dispose: () => void;
  setPlacement?(placement: SandboxPlacement): void;
  setVisible?(visible: boolean): void;
}

/** Normalizes the log entries an iframe or worker sends across the bridge. */
function normalizeCellLogs(value: unknown): SandboxCellResult["logs"] {
  if (!Array.isArray(value)) {
    return [];
  }
  const logs: SandboxCellResult["logs"][number][] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const log = entry as { level?: unknown; text?: unknown; atMs?: unknown };
    if (typeof log.text !== "string") {
      continue;
    }
    const level: SandboxCellResult["logs"][number]["level"] =
      log.level === "info" || log.level === "warn" || log.level === "error" ? log.level : "log";
    logs.push({
      level,
      text: log.text,
      atMs: typeof log.atMs === "number" ? log.atMs : 0,
    });
    if (logs.length >= MAX_CELL_LOGS) {
      break;
    }
  }
  return logs;
}

/** Serializes an error message, stable code, and structured details for the iframe. */
function describeError(error?: unknown): {
  message: string;
  code?: string;
  details?: unknown;
  retryable?: boolean;
} {
  const normalized = normalizeApiError(error);
  return {
    message: normalized.message ?? errorMessage(error),
    code: normalized.code,
    ...(normalized.details ? { details: normalized.details } : {}),
    ...(normalized.retryable === undefined ? {} : { retryable: normalized.retryable }),
  };
}

/** Adds the API path to a failure without losing its stable protocol fields. */
function withCallContext(label: string, error: unknown): Error {
  const normalized = normalizeApiError(error);
  return new ApiProtocolError(
    normalized.code,
    `${label}: ${normalized.message ?? errorMessage(error)}`,
    {
      cause: error,
      details: Object.freeze({ ...(normalized.details ?? {}), path: label }),
      issues: normalized.issues,
      retryable: normalized.retryable,
    },
  );
}

/** Read the capability from one refused call without depending on its class. */
function deniedCapability(error: unknown): ExtensionCapability | null {
  const record = error as { code?: unknown; capability?: unknown } | undefined;
  return record?.code === "capabilityDenied" && typeof record.capability === "string"
    ? (record.capability as ExtensionCapability)
    : null;
}

/** Whether a result is a named-value handle that needs a bridge marker. */
function isValueHandle(value: unknown): value is ValueHandle<unknown> {
  if (!value || typeof value !== "object") {
    return false;
  }
  const handle = value as Record<string, unknown>;
  return (
    typeof handle.id === "string" &&
    typeof handle.get === "function" &&
    typeof handle.set === "function" &&
    typeof handle.update === "function" &&
    typeof handle.subscribe === "function"
  );
}

/**
 * Rejects value definition callbacks: the bridge carries them as asynchronous
 * messages, while the registry calls `validate`, `merge`, and `equals` inline.
 */
function assertBridgedValueDefinition(value: unknown): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return;
  }
  const definition = value as Record<string, unknown>;
  for (const key of ["initial", "validate", "merge", "equals"]) {
    if (typeof definition[key] === "function") {
      throw new ApiProtocolError(
        "invalid_request",
        `Value definition option is not available inside the Extension sandbox: ${key}`,
      );
    }
  }
}

/** Keeps only plain style entries without `url()` references. */
function safeStyle(value: unknown): SandboxStyle | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const style: Record<string, string | number> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!STYLE_KEY.test(key) || (typeof entry !== "string" && typeof entry !== "number")) {
      continue;
    }
    if (typeof entry === "string" && /url\s*\(/iu.test(entry)) {
      continue;
    }
    style[key] = entry;
  }
  return Object.keys(style).length ? style : undefined;
}

/** Keeps only allowed attributes with primitive values. */
function safeAttrs(value: unknown): Record<string, string | number | boolean> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const attrs: Record<string, string | number | boolean> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!ALLOWED_ATTRS.has(key)) {
      continue;
    }
    if (typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean") {
      attrs[key] = entry;
    }
  }
  return Object.keys(attrs).length ? attrs : undefined;
}

/** Reads one finite number inside an inclusive range. */
function boundedNumber(value: unknown, min: number, max: number): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : undefined;
}

/** Validates one placement without trusting caller coordinates. */
function safePlacement(value: unknown): SandboxPlacement | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const unit =
    typeof record.unit === "string" && PLACEMENT_UNITS.has(record.unit)
      ? (record.unit as SandboxPlacement["unit"])
      : "fraction";
  const sizeMax = unit === "fraction" ? 1 : unit === "percent" ? 100 : 100_000;
  const sizeMin = unit === "px" ? 1 : 0;
  const placement: SandboxPlacement = {
    ...(boundedNumber(record.x, 0, 1) === undefined ? {} : { x: boundedNumber(record.x, 0, 1) }),
    ...(boundedNumber(record.y, 0, 1) === undefined ? {} : { y: boundedNumber(record.y, 0, 1) }),
    ...(boundedNumber(record.width, sizeMin, sizeMax) === undefined
      ? {}
      : { width: boundedNumber(record.width, sizeMin, sizeMax) }),
    ...(boundedNumber(record.height, sizeMin, sizeMax) === undefined
      ? {}
      : { height: boundedNumber(record.height, sizeMin, sizeMax) }),
    ...(unit === "fraction" ? {} : { unit }),
    ...(typeof record.anchor === "string" && PLACEMENT_ANCHORS.has(record.anchor)
      ? { anchor: record.anchor as SandboxPlacement["anchor"] }
      : {}),
    ...(boundedNumber(record.z, 0, 10_000) === undefined
      ? {}
      : { z: Math.floor(boundedNumber(record.z, 0, 10_000) ?? 0) }),
  };
  return Object.keys(placement).length ? placement : undefined;
}

/** Validates an image, GIF, or frame sequence and its source URLs. */
function safeMedia(value: unknown): SandboxMediaNode["media"] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (record.kind === "image") {
    const src = safeImageSource(record.src);
    return src ? { kind: "image", src } : undefined;
  }
  if (record.kind !== "animation" || !Array.isArray(record.frames)) {
    return undefined;
  }
  const frames = [];
  for (const frame of record.frames.slice(0, MAX_ANIMATION_FRAMES)) {
    if (!frame || typeof frame !== "object" || Array.isArray(frame)) {
      continue;
    }
    const entry = frame as Record<string, unknown>;
    const src = safeImageSource(entry.src);
    if (!src) {
      continue;
    }
    const durationMs = boundedNumber(entry.durationMs, 16, 60_000);
    frames.push({ src, ...(durationMs === undefined ? {} : { durationMs }) });
  }
  if (!frames.length) {
    return undefined;
  }
  return {
    kind: "animation",
    frames,
    ...(boundedNumber(record.fps, 1, 60) === undefined
      ? {}
      : { fps: boundedNumber(record.fps, 1, 60) }),
    ...(typeof record.loop === "boolean" ? { loop: record.loop } : {}),
  };
}

/** Validates a first-class media node. */
function sanitizeMediaNode(
  record: Record<string, unknown>,
  budget: { count: number },
): SandboxMediaNode | null {
  const media = safeMedia(record.media);
  if (!media || typeof record.alt !== "string" || !record.alt.trim() || record.alt.length > 512) {
    return null;
  }
  budget.count += 1;
  return {
    kind: "media",
    ...(typeof record.id === "string" && record.id.length <= 128 ? { id: record.id } : {}),
    media,
    ...(safePlacement(record.placement) ? { placement: safePlacement(record.placement) } : {}),
    ...(record.fit === "contain" || record.fit === "cover" || record.fit === "fill"
      ? { fit: record.fit }
      : {}),
    alt: record.alt,
    ...(record.pointerEvents === "auto" || record.pointerEvents === "none"
      ? { pointerEvents: record.pointerEvents }
      : {}),
    ...(record.draggable === true ? { draggable: true } : {}),
  };
}

/** Validates one first-class button node. */
function sanitizeButtonNode(
  record: Record<string, unknown>,
  budget: { count: number },
): SandboxUiNode | null {
  if (
    typeof record.id !== "string" ||
    !record.id ||
    record.id.length > 128 ||
    typeof record.label !== "string" ||
    record.label.length > 512
  ) {
    return null;
  }
  budget.count += 1;
  return {
    kind: "button",
    id: record.id,
    label: record.label,
    ...(typeof record.icon === "string" && record.icon.length <= 128 ? { icon: record.icon } : {}),
    ...(safePlacement(record.placement) ? { placement: safePlacement(record.placement) } : {}),
    ...(typeof record.variant === "string" && SURFACE_BUTTON_VARIANTS.has(record.variant)
      ? { variant: record.variant as "solid" | "outlined" | "ghost" | "danger" }
      : {}),
    ...(record.disabled === true ? { disabled: true } : {}),
  };
}

/** Validates a group and sanitizes its children under the shared budget. */
function sanitizeGroupNode(
  record: Record<string, unknown>,
  depth: number,
  budget: { count: number },
): SandboxUiNode | null {
  budget.count += 1;
  const children: SandboxUiNode[] = [];
  if (Array.isArray(record.children)) {
    for (const child of record.children) {
      const node = sanitizeNode(child, depth + 1, budget);
      if (node) {
        children.push(node);
      }
    }
  }
  return {
    kind: "group",
    ...(typeof record.id === "string" && record.id.length <= 128 ? { id: record.id } : {}),
    layout: record.layout === "absolute" ? "absolute" : "flow",
    ...(safePlacement(record.placement) ? { placement: safePlacement(record.placement) } : {}),
    children,
  };
}

/** Validates one declared node against the tag, attribute, depth, and node budgets. */
function sanitizeNode(value: unknown, depth = 0, budget = { count: 0 }): SandboxUiNode | null {
  if (depth > MAX_UI_DEPTH || budget.count >= MAX_UI_NODES) {
    return null;
  }
  if (typeof value === "string") {
    budget.count += 1;
    return { kind: "text", text: value };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record.kind === "text" && typeof record.text === "string") {
    budget.count += 1;
    return { kind: "text", text: record.text };
  }
  if (record.kind === "media") {
    return sanitizeMediaNode(record, budget);
  }
  if (record.kind === "button") {
    return sanitizeButtonNode(record, budget);
  }
  if (record.kind === "group") {
    return sanitizeGroupNode(record, depth, budget);
  }
  if (record.kind !== "element" || typeof record.tag !== "string") {
    return null;
  }
  if (!ALLOWED_TAGS.has(record.tag)) {
    return null;
  }
  budget.count += 1;
  const children: SandboxUiNode[] = [];
  if (Array.isArray(record.children)) {
    for (const child of record.children) {
      const node = sanitizeNode(child, depth + 1, budget);
      if (node) {
        children.push(node);
      }
    }
  }
  const attrs = safeAttrs(record.attrs);
  if (record.tag === "input" && attrs?.type !== undefined) {
    if (typeof attrs.type !== "string" || !ALLOWED_INPUT_TYPES.has(attrs.type)) {
      delete attrs.type;
    }
  }
  return {
    kind: "element",
    tag: record.tag,
    ...(typeof record.id === "string" && record.id.length <= 128 ? { id: record.id } : {}),
    ...(typeof record.class === "string" && record.class.length <= 256
      ? { class: record.class }
      : {}),
    ...(safeStyle(record.style) ? { style: safeStyle(record.style) } : {}),
    ...(attrs ? { attrs } : {}),
    ...(typeof record.text === "string" ? { text: record.text } : {}),
    ...(children.length ? { children } : {}),
  };
}

/** Sanitizes a declared tree and rejects an invalid root. */
function sanitizeTree(value: unknown): SandboxUiNode {
  const tree = sanitizeNode(value);
  if (!tree) {
    throw new ApiProtocolError("invalid_request", "Extension UI tree is invalid or too large");
  }
  return tree;
}

/** Accepts only inline image data or blob URLs as an image source. */
function safeImageSource(value: unknown): string | undefined {
  return typeof value === "string" && IMAGE_SRC.test(value) ? value : undefined;
}

/** Controlled colour swatch for a sandbox declaration; the host owns the value. */
function SandboxColorInput({
  initial,
  onChange,
  ...props
}: {
  initial: string;
  onChange(value: string): void;
  id?: string;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <ColorField
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

/** Converts one placement into host-safe absolute positioning. */
function placementStyle(placement: SandboxPlacement | undefined): SandboxStyle | undefined {
  if (!placement) {
    return undefined;
  }
  const unit = placement.unit ?? "fraction";
  const sizeLength = (value: number): string =>
    unit === "fraction" ? `${value * 100}%` : unit === "percent" ? `${value}%` : `${value}px`;
  const style: Record<string, string | number> = {};
  if (placement.x !== undefined) {
    style.left = `${placement.x * 100}%`;
  }
  if (placement.y !== undefined) {
    style.top = `${placement.y * 100}%`;
  }
  if (placement.width !== undefined) {
    style.width = sizeLength(placement.width);
  }
  if (placement.height !== undefined) {
    style.height = sizeLength(placement.height);
  }
  if (placement.anchor) {
    style.transform = anchorTransform(placement.anchor);
  }
  if (placement.z !== undefined) {
    style.zIndex = placement.z;
  }
  return Object.keys(style).length ? style : undefined;
}

/** Maps a placement anchor to the transform that moves the box onto it. */
function anchorTransform(anchor: NonNullable<SandboxPlacement["anchor"]>): string {
  switch (anchor) {
    case "top-center":
      return "translate(-50%, 0)";
    case "top-right":
      return "translate(-100%, 0)";
    case "center-left":
      return "translate(0, -50%)";
    case "center":
      return "translate(-50%, -50%)";
    case "center-right":
      return "translate(-100%, -50%)";
    case "bottom-left":
      return "translate(0, -100%)";
    case "bottom-center":
      return "translate(-50%, -100%)";
    case "bottom-right":
      return "translate(-100%, -100%)";
    default:
      return "none";
  }
}

/** Surface nodes that carry an id and can emit pointer events. */
type SurfaceInteractiveNode =
  SandboxElementNode | SandboxMediaNode | SandboxButtonNode | SandboxGroupNode;

/** One pointer-like event with the fields the declaration router publishes. */
interface SurfacePointerEvent {
  readonly clientX: number;
  readonly clientY: number;
  readonly button: number;
  readonly currentTarget: {
    getBoundingClientRect(): {
      left: number;
      top: number;
      width: number;
      height: number;
    };
  };
}

/** Convert a browser pointer position into a bounded node-relative coordinate. */
function pointerEvent(
  node: SurfaceInteractiveNode,
  kind: SandboxUiEvent["kind"],
  event: SurfacePointerEvent,
): SandboxUiEvent | null {
  if (!node.id) {
    return null;
  }
  const rect = event.currentTarget.getBoundingClientRect();
  return {
    nodeId: node.id,
    kind,
    x: rect.width > 0 ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 0,
    y: rect.height > 0 ? Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)) : 0,
    button: event.button,
  };
}

/** Wire pointer, hover, click, and key events for a first-class surface node. */
function surfacePointerHandlers(
  node: SurfaceInteractiveNode,
  onEvent: (event: SandboxUiEvent) => void,
  includeClick = true,
): Record<string, (event: never) => void> {
  if (!node.id) {
    return {};
  }
  const emit = (kind: SandboxUiEvent["kind"], event: SurfacePointerEvent) => {
    const payload = pointerEvent(node, kind, event);
    if (payload) {
      onEvent(payload);
    }
  };
  return {
    onPointerDown: (event: never) => emit("pointerdown", event),
    onPointerMove: (event: never) => emit("pointermove", event),
    onPointerUp: (event: never) => emit("pointerup", event),
    onPointerEnter: (event: never) => emit("hover-enter", event),
    onPointerLeave: (event: never) => emit("hover-leave", event),
    ...(includeClick ? { onClick: (event: never) => emit("click", event) } : {}),
    onKeyDown: (event: { key: string }) => {
      if (node.id) {
        onEvent({ nodeId: node.id, kind: "keydown", key: event.key });
      }
    },
  };
}

/** Host-played image, GIF, or frame sequence. */
function SandboxMediaView({
  node,
  onEvent,
}: {
  node: SandboxMediaNode;
  onEvent: (event: SandboxUiEvent) => void;
}) {
  const media = node.media;
  const [frameIndex, setFrameIndex] = useState(0);
  useEffect(() => {
    if (media.kind !== "animation" || media.frames.length <= 1) {
      return;
    }
    let index = 0;
    let timer = 0;
    let stopped = false;
    const fps = media.fps ?? 12;
    const next = () => {
      const frame = media.frames[index];
      const delay = frame?.durationMs ?? 1000 / fps;
      timer = window.setTimeout(
        () => {
          if (stopped) {
            return;
          }
          index += 1;
          if (index >= media.frames.length) {
            if (media.loop === false) {
              return;
            }
            index = 0;
          }
          setFrameIndex(index);
          next();
        },
        Math.max(16, delay),
      );
    };
    next();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [media]);
  const src =
    media.kind === "image"
      ? media.src
      : media.frames[Math.min(frameIndex, media.frames.length - 1)]?.src;
  if (!src) {
    return null;
  }
  return createElement("img", {
    src,
    alt: node.alt,
    draggable: false,
    "data-extension-node": node.id,
    tabIndex: node.id ? 0 : undefined,
    style: {
      ...(node.placement
        ? { position: "absolute", ...placementStyle(node.placement) }
        : { position: "relative", width: "100%", height: "100%" }),
      objectFit: node.fit ?? "contain",
      pointerEvents: node.pointerEvents ?? "auto",
    },
    ...surfacePointerHandlers(node, onEvent),
  });
}

/** Renders one sanitized node as a React element, wiring its declared events. */
function renderNode(
  node: SandboxUiNode,
  index: number,
  onEvent: (event: SandboxUiEvent) => void,
  onPickImage?: (maxBytes: number) => Promise<SandboxPickedImage | null>,
): ReactNode {
  if (node.kind === "text") {
    return node.text;
  }
  if (node.kind === "media") {
    return createElement(SandboxMediaView, {
      key: node.id ?? `media:${index}`,
      node,
      onEvent,
    });
  }
  if (node.kind === "button") {
    return createElement(
      Button,
      {
        key: node.id,
        variant: node.variant ?? "outlined",
        disabled: node.disabled === true,
        style: {
          ...(node.placement ? { position: "absolute", ...placementStyle(node.placement) } : {}),
        },
        onClick: () => onEvent({ nodeId: node.id, kind: "click" }),
        ...surfacePointerHandlers(node, onEvent, false),
      },
      node.label,
    );
  }
  if (node.kind === "group") {
    const children = node.children.map((child, childIndex) =>
      renderNode(child, childIndex, onEvent, onPickImage),
    );
    return createElement(
      "div",
      {
        key: node.id ?? `group:${index}`,
        "data-extension-node": node.id,
        className: node.layout === "absolute" ? "extension-surface-absolute" : undefined,
        style:
          node.layout === "absolute"
            ? node.placement
              ? { position: "absolute", ...placementStyle(node.placement) }
              : { position: "relative", width: "100%", height: "100%" }
            : node.placement
              ? { position: "absolute", ...placementStyle(node.placement) }
              : undefined,
        ...surfacePointerHandlers(node, onEvent),
      },
      children,
    );
  }
  const key = node.id ?? `${node.tag}:${index}`;
  if (node.tag === "img") {
    const src = safeImageSource(node.attrs?.src);
    return createElement("img", {
      key,
      className: node.class,
      style: node.style,
      src,
      alt: typeof node.attrs?.alt === "string" ? node.attrs.alt : "",
    });
  }
  const props: Record<string, unknown> = {
    key,
    className: node.class,
    style: node.style,
    "data-extension-node": node.id,
  };
  for (const [name, value] of Object.entries(node.attrs ?? {})) {
    if (
      name === "src" ||
      name === "data-preview" ||
      name === "leadingIcon" ||
      name === "leadingImage" ||
      name === "action" ||
      name === "maxBytes" ||
      name in props ||
      name === "checked" ||
      name === "value" ||
      name === "type"
    ) {
      continue;
    }
    props[name] = value;
  }
  if (node.tag === "option" && node.attrs?.value !== undefined) {
    props.value = String(node.attrs.value);
  }
  if (node.tag === "option") {
    const preview = safeImageSource(node.attrs?.["data-preview"]);
    if (preview) {
      props["data-preview"] = preview;
    }
  }
  if (node.tag === "input") {
    const type =
      typeof node.attrs?.type === "string" && ALLOWED_INPUT_TYPES.has(node.attrs.type)
        ? node.attrs.type
        : "text";
    props.type = type;
    props.defaultValue = node.attrs?.value === undefined ? undefined : String(node.attrs.value);
    props.defaultChecked = node.attrs?.checked === true;
    props.onChange = (event: { currentTarget: HTMLInputElement }) => {
      const input = event.currentTarget;
      if (!node.id) {
        return;
      }
      onEvent(buildSandboxInputEvent(node.id, type, input.value, input.checked));
    };
    if (type === "range") {
      return createElement(Slider, props);
    }
    if (type === "color") {
      return createElement(SandboxColorInput, {
        key,
        id: node.id,
        className: node.class,
        disabled: props.disabled === true,
        "aria-label": typeof props["aria-label"] === "string" ? props["aria-label"] : undefined,
        initial: String(node.attrs?.value ?? "#000000"),
        onChange: (next: string) => {
          if (node.id) {
            onEvent({ nodeId: node.id, kind: "input", value: next });
          }
        },
      });
    }
    // `input` is a void element; React rejects any child list, even an empty one.
    return createElement(Input, props);
  }
  if (node.tag === "select") {
    props.defaultValue = node.attrs?.value === undefined ? undefined : String(node.attrs.value);
    const leadingIcon =
      typeof node.attrs?.leadingIcon === "string" &&
      ICON_NAMES.includes(node.attrs.leadingIcon as IconName)
        ? (node.attrs.leadingIcon as IconName)
        : undefined;
    const leadingImage = safeImageSource(node.attrs?.leadingImage);
    if (leadingImage) {
      props.leading = createElement("img", {
        className: "redux-select-leading-image",
        src: leadingImage,
        alt: "",
      });
    } else if (leadingIcon) {
      props.leading = createElement(Icon, { name: leadingIcon, size: 16 });
    }
    props.onChange = (event: { currentTarget: HTMLSelectElement }) => {
      if (!node.id) {
        return;
      }
      onEvent({
        nodeId: node.id,
        kind: "change",
        value: event.currentTarget.value,
      });
    };
  } else if (node.tag === "button") {
    props.type = "button";
    if (node.attrs?.action === "pick-image" && onPickImage) {
      props.onClick = () => {
        const maxBytes =
          typeof node.attrs?.maxBytes === "number"
            ? node.attrs.maxBytes
            : Number(node.attrs?.maxBytes) || MAX_IMAGE_BYTES;
        void onPickImage(maxBytes).then((picked) => {
          if (picked && node.id) {
            onEvent({ nodeId: node.id, kind: "file", file: picked });
          }
        });
      };
    } else {
      props.onClick = () => {
        if (node.id) {
          onEvent({ nodeId: node.id, kind: "click" });
        }
      };
    }
  }
  const children = (node.children ?? []).map((child, childIndex) =>
    renderNode(child, childIndex, onEvent, onPickImage),
  );
  if (node.text !== undefined) {
    children.push(node.text);
  }
  if (node.tag === "select") {
    return createElement(Select, props, children);
  }
  if (node.tag === "button") {
    return createElement(Button, { ...props, variant: "outlined" }, children);
  }
  return createElement(node.tag, props, children);
}

/** Subscribes to one surface tree and redraws the declaration. */
function SandboxTreeView({
  store,
  onEvent,
  onPickImage,
  surfaceRoot = false,
}: {
  store: ValueCell<TreeState>;
  onEvent: (event: SandboxUiEvent) => void;
  onPickImage?: (maxBytes: number) => Promise<SandboxPickedImage | null>;
  surfaceRoot?: boolean;
}) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return createElement(
    "div",
    {
      key: state.version,
      className: surfaceRoot
        ? "extension-sandbox-content extension-surface-root"
        : "extension-sandbox-content",
      "data-extension-tree-version": state.version,
      style: surfaceRoot
        ? {
            position: "relative",
            width: "100%",
            height: "100%",
            overflow: "visible",
          }
        : undefined,
    },
    renderNode(state.tree, 0, onEvent, onPickImage),
  );
}

/** Host-side surface fields after bridge validation. */
interface SanitizedSurface {
  readonly id: string;
  readonly tree: SandboxUiNode;
  readonly placement?: SandboxPlacement;
  readonly width?: number;
  readonly height?: number;
  readonly interactive: boolean;
  readonly draggable: boolean;
  readonly clickThrough: boolean;
  readonly order?: number;
  readonly title?: string;
  readonly chrome: "host" | "none";
  readonly dismissible: boolean;
  readonly anchor?: SandboxAnchoredSurfaceDefinition["anchor"];
  readonly side?: "top" | "bottom" | "left" | "right";
}

/** Resolve the viewport point an anchored surface should follow. */
function surfaceAnchorPoint(
  anchor: SandboxAnchoredSurfaceDefinition["anchor"] | undefined,
  pointer: { x: number; y: number },
  hosts: ReadonlyMap<string, HTMLElement>,
): { x: number; y: number } {
  if (!anchor || anchor.kind === "pointer") {
    return pointer;
  }
  if (anchor.kind === "point") {
    return { x: anchor.x, y: anchor.y };
  }
  let element: HTMLElement | null = null;
  if (anchor.kind === "surface") {
    element = hosts.get(anchor.id) ?? null;
  } else {
    for (const host of hosts.values()) {
      const found = host.querySelector(`[data-extension-node="${CSS.escape(anchor.nodeId)}"]`);
      if (found instanceof HTMLElement) {
        element = found;
        break;
      }
    }
  }
  if (element) {
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  return pointer;
}

/** Apply a validated placement or anchor to one host-owned surface element. */
function applySurfacePlacement(
  host: HTMLElement,
  placement: SandboxPlacement | undefined,
  width: number | undefined,
  height: number | undefined,
  anchor?: SandboxAnchoredSurfaceDefinition["anchor"],
  side: "top" | "bottom" | "left" | "right" = "bottom",
  pointer?: { x: number; y: number },
  hosts: ReadonlyMap<string, HTMLElement> = new Map(),
): void {
  host.style.position = "fixed";
  host.style.left = "";
  host.style.right = "";
  host.style.top = "";
  host.style.bottom = "";
  host.style.width = "";
  host.style.height = "";
  host.style.transform = "";
  if (anchor) {
    const point = surfaceAnchorPoint(anchor, pointer ?? { x: 0, y: 0 }, hosts);
    host.style.left = `${point.x}px`;
    host.style.top = `${point.y}px`;
    host.style.width = `${width ?? 320}px`;
    host.style.height = `${height ?? 240}px`;
    host.style.transform =
      side === "top"
        ? "translate(-50%, calc(-100% - 8px))"
        : side === "left"
          ? "translate(calc(-100% - 8px), -50%)"
          : side === "right"
            ? "translate(8px, -50%)"
            : "translate(-50%, 8px)";
    return;
  }
  const style = placementStyle(placement);
  if (style) {
    Object.assign(host.style, style);
    if (placement?.x === undefined && placement?.y === undefined && !placement?.anchor) {
      host.style.left = "50%";
      host.style.top = "50%";
      host.style.transform = "translate(-50%, -50%)";
    }
    if (width !== undefined && placement?.width === undefined) {
      host.style.width = `${width}px`;
    }
    if (height !== undefined && placement?.height === undefined) {
      host.style.height = `${height}px`;
    }
    return;
  }
  host.style.right = "24px";
  host.style.bottom = "24px";
  host.style.width = `${width ?? 240}px`;
  host.style.height = `${height ?? 240}px`;
}

/** Let one persistent surface follow a pointer drag inside the viewport. */
function attachSurfaceDrag(
  host: HTMLElement,
  signal: AbortSignal,
  report?: (kind: "drag-start" | "drag-move" | "drag-end", x: number, y: number) => void,
): () => void {
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;
  /** Report a viewport-normalized drag position to the package. */
  const reportAt = (kind: "drag-start" | "drag-move" | "drag-end", event: PointerEvent) => {
    report?.(
      kind,
      window.innerWidth > 0 ? Math.min(1, Math.max(0, event.clientX / window.innerWidth)) : 0,
      window.innerHeight > 0 ? Math.min(1, Math.max(0, event.clientY / window.innerHeight)) : 0,
    );
  };
  const down = (event: PointerEvent) => {
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest("button, input, select, textarea, a, [role='button']")
    ) {
      return;
    }
    dragging = true;
    startX = event.clientX;
    startY = event.clientY;
    const rect = host.getBoundingClientRect();
    startLeft = rect.left;
    startTop = rect.top;
    host.style.left = `${rect.left}px`;
    host.style.top = `${rect.top}px`;
    host.style.right = "auto";
    host.style.bottom = "auto";
    host.style.transform = "none";
    host.setPointerCapture?.(event.pointerId);
    reportAt("drag-start", event);
  };
  const move = (event: PointerEvent) => {
    if (!dragging) {
      return;
    }
    host.style.left = `${startLeft + event.clientX - startX}px`;
    host.style.top = `${startTop + event.clientY - startY}px`;
    reportAt("drag-move", event);
  };
  const up = (event: PointerEvent) => {
    if (!dragging) {
      return;
    }
    dragging = false;
    host.releasePointerCapture?.(event.pointerId);
    reportAt("drag-end", event);
  };
  host.addEventListener("pointerdown", down);
  host.addEventListener("pointermove", move);
  host.addEventListener("pointerup", up);
  host.addEventListener("pointercancel", up);
  const cleanup = () => {
    host.removeEventListener("pointerdown", down);
    host.removeEventListener("pointermove", move);
    host.removeEventListener("pointerup", up);
    host.removeEventListener("pointercancel", up);
  };
  signal.addEventListener("abort", cleanup, { once: true });
  return cleanup;
}

/** Validate the surface fields shared by persistent, modal, and anchored surfaces. */
function sanitizeSurface(definition: Record<string, unknown>): SanitizedSurface {
  if (!definition || typeof definition.id !== "string" || !definition.id.trim()) {
    throw new ApiProtocolError("invalid_request", "Extension surface id must be non-empty");
  }
  const width = boundedNumber(definition.width, 1, 100_000);
  const height = boundedNumber(definition.height, 1, 100_000);
  const order = boundedNumber(definition.order, -10_000, 10_000);
  const anchorRecord =
    definition.anchor && typeof definition.anchor === "object" && !Array.isArray(definition.anchor)
      ? (definition.anchor as Record<string, unknown>)
      : undefined;
  let anchor: SandboxAnchoredSurfaceDefinition["anchor"] | undefined;
  if (anchorRecord?.kind === "pointer") {
    anchor = { kind: "pointer" };
  } else if (anchorRecord?.kind === "point") {
    anchor = {
      kind: "point",
      x: boundedNumber(anchorRecord.x, -100_000, 100_000) ?? 0,
      y: boundedNumber(anchorRecord.y, -100_000, 100_000) ?? 0,
    };
  } else if (
    anchorRecord?.kind === "surface" &&
    typeof anchorRecord.id === "string" &&
    anchorRecord.id.trim()
  ) {
    anchor = { kind: "surface", id: anchorRecord.id.slice(0, 128) };
  } else if (
    anchorRecord?.kind === "node" &&
    typeof anchorRecord.nodeId === "string" &&
    anchorRecord.nodeId.trim()
  ) {
    anchor = { kind: "node", nodeId: anchorRecord.nodeId.slice(0, 128) };
  }
  return {
    id: definition.id.slice(0, 128),
    tree: sanitizeTree(definition.tree),
    ...(safePlacement(definition.placement)
      ? { placement: safePlacement(definition.placement) }
      : {}),
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    interactive: definition.interactive !== false,
    draggable: definition.draggable === true,
    clickThrough: definition.clickThrough === true,
    ...(order === undefined ? {} : { order: Math.floor(order) }),
    ...(typeof definition.title === "string" && definition.title.length <= 256
      ? { title: definition.title }
      : {}),
    chrome: definition.chrome === "none" ? "none" : "host",
    dismissible: definition.dismissible !== false,
    ...(anchor ? { anchor } : {}),
    ...(definition.side === "top" ||
    definition.side === "bottom" ||
    definition.side === "left" ||
    definition.side === "right"
      ? { side: definition.side }
      : {}),
  };
}

/** Collect the button ids that close a modal surface. */
function surfaceButtonIds(node: SandboxUiNode, ids = new Set<string>()): Set<string> {
  if (node.kind === "button") {
    ids.add(node.id);
  } else if (node.kind === "group") {
    for (const child of node.children) {
      surfaceButtonIds(child, ids);
    }
  } else if (node.kind === "element") {
    for (const child of node.children ?? []) {
      surfaceButtonIds(child, ids);
    }
  }
  return ids;
}

/** Keep a caller-provided download name bounded and path-free. */
function safeDownloadName(value: string): string {
  const name = value
    .trim()
    .replaceAll(/[\\/:*?"<>|]/gu, "_")
    .slice(0, 200)
    .trim();
  return name || "file";
}

/** Collect initial named input values for a modal result. */
function surfaceValues(
  node: SandboxUiNode,
  values: Record<string, string | boolean> = {},
): Record<string, string | boolean> {
  if (node.kind === "element") {
    if (node.id && node.tag === "input") {
      if (node.attrs?.type === "checkbox") {
        values[node.id] = node.attrs.checked === true;
      } else if (node.attrs?.value !== undefined) {
        values[node.id] = String(node.attrs.value);
      }
    } else if (node.id && node.tag === "select" && node.attrs?.value !== undefined) {
      values[node.id] = String(node.attrs.value);
    }
    for (const child of node.children ?? []) {
      surfaceValues(child, values);
    }
  } else if (node.kind === "group") {
    for (const child of node.children) {
      surfaceValues(child, values);
    }
  }
  return values;
}

/**
 * The frontend half of the sandbox. It owns the iframe, the message bridge, the
 * host UI roots, and the proxy registrations made through the host context.
 */
export function createExtensionSandbox(input: ExtensionSandboxFactoryInput): ExtensionSandboxHost {
  const token = crypto.randomUUID();
  const owner = input.manifest.id;
  const granted = new Set<ExtensionCapability>(input.manifest.capabilities ?? []);
  registerExtensionCapabilities(owner, granted);
  const pending = new Map<number, PendingRequest>();
  const pendingHooks = new Map<number, PendingHookRequest>();
  const pendingCallbacks = new Map<number, PendingRequest>();
  const disposers = new Map<string, () => void>();
  let nextId = 1;
  const valueHandles = createSandboxValueHandleTable(() => nextId++);
  const projectDocumentHandles = createSandboxProjectDocumentHandleTable(() => nextId++);
  const surfaces = new Map<string, Surface>();
  const surfaceHosts = new Map<string, HTMLElement>();
  const modalSurfaces = new Map<string, () => void>();
  /** Per-surface update budgets; a burst coalesces into its newest tail frame. */
  const uiUpdateBudget = new SandboxUiUpdateBudget<SandboxUiNode>(owner);
  const progress = new Map<string, SandboxProgressEntry>();
  let iframe: HTMLIFrameElement | null = null;
  let port: MessagePort | null = null;
  let disposed = false;
  let loading = true;
  let loadResolve: (() => void) | null = null;
  let loadReject: ((error: Error) => void) | null = null;
  let readyReject: ((error: Error) => void) | null = null;
  let readyCleanup: (() => void) | null = null;
  let readyTimer = 0;
  let loadTimer = 0;
  const cellMode = input.mode === "cell";
  const cellTimeout = cellMode
    ? Math.min(
        CELL_MAX_TIMEOUT_MS,
        Math.max(
          1_000,
          typeof input.timeoutMs === "number" && Number.isFinite(input.timeoutMs)
            ? Math.round(input.timeoutMs)
            : CELL_DEFAULT_TIMEOUT_MS,
        ),
      )
    : 0;
  let cellTimer = 0;
  let cellResolve: ((value: SandboxCellResult) => void) | null = null;
  let cellLogs: SandboxCellResult["logs"][number][] = [];
  const cellResult = cellMode
    ? new Promise<SandboxCellResult>((resolve) => {
        cellResolve = resolve;
      })
    : null;

  /** Reports a failure through the owning runtime. */
  const reportFailure = (error: unknown, action: string): void => {
    input.reportFailure(error instanceof Error ? error : new Error(errorMessage(error)), action);
  };

  /** Posts one message to the sandbox once the port is open. */
  const send = (message: unknown): void => {
    if (disposed || !port) {
      return;
    }
    port.postMessage(message);
  };

  /** Answers one RPC request with its value or error. */
  const respond = (id: number, ok: boolean, value?: unknown, error?: Error): void => {
    send({
      type: "rpc-result",
      id,
      ok,
      ...(ok ? { value } : { error: describeError(error) }),
    });
  };

  /** Rejects the pending load once, while activation is still running. */
  const failLoad = (error: unknown): void => {
    if (!loading) {
      return;
    }
    loading = false;
    loadReject?.(error instanceof Error ? error : new Error(errorMessage(error)));
  };

  /** Rejects the pending handshake once; a disposed iframe can never become ready. */
  const failReady = (error: Error): void => {
    const reject = readyReject;
    readyReject = null;
    readyCleanup?.();
    readyCleanup = null;
    reject?.(error);
  };

  /** Tears down the iframe, the bridge port, surfaces, and pending work. */
  const dispose = (): void => {
    if (disposed) {
      return;
    }
    send({ type: "dispose" });
    disposed = true;
    loading = false;
    failReady(new Error("Extension sandbox was disposed"));
    window.clearTimeout(readyTimer);
    window.clearTimeout(loadTimer);
    window.clearTimeout(cellTimer);
    const settleCell = cellResolve;
    cellResolve = null;
    settleCell?.({
      ok: false,
      logs: [...cellLogs],
      error: { name: "AbortError", message: "Code cell sandbox was disposed" },
      durationMs: 0,
      truncated: false,
    });
    for (const request of pending.values()) {
      request.reject(new Error("Extension sandbox was disposed"));
    }
    pending.clear();
    for (const request of pendingHooks.values()) {
      request.reject(new Error("Extension sandbox was disposed"));
    }
    pendingHooks.clear();
    for (const request of pendingCallbacks.values()) {
      request.reject(new Error("Extension sandbox was disposed"));
    }
    pendingCallbacks.clear();
    for (const surface of surfaces.values()) {
      surface.dispose();
    }
    surfaces.clear();
    for (const close of modalSurfaces.values()) {
      close();
    }
    modalSurfaces.clear();
    uiUpdateBudget.dispose();
    for (const handle of progress.values()) {
      handle.close();
    }
    progress.clear();
    valueHandles.clear();
    projectDocumentHandles.clear();
    for (const disposeEntry of disposers.values()) {
      try {
        disposeEntry();
      } catch (error) {
        reportFailure(error, "sandbox.dispose");
      }
    }
    disposers.clear();
    try {
      if (port) {
        port.onmessage = null;
      }
      port?.close();
    } catch {
      // The port may already be closed by the iframe teardown.
    }
    port = null;
    iframe?.remove();
    iframe = null;
    loadReject?.(new Error("Extension sandbox was disposed"));
    loadResolve = null;
    loadReject = null;
  };

  /** Asks the sandbox to run one registered script and awaits its result. */
  const runScript = async (runId: number, params: unknown): Promise<void> => {
    const requestId = nextId++;
    const result = await new Promise<{ ok?: boolean; error?: string }>((resolve, reject) => {
      pending.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      send({
        type: "script-run",
        runId,
        requestId,
        params: cloneForSandbox(params),
      });
    });
    if (!result || result.ok !== true) {
      throw new ApiProtocolError("invalid_request", result?.error || "Extension script failed");
    }
  };

  /** Invoke one sandbox hook callback and await its JSON result. */
  const invokeSandboxHook = (callbackId: number, payload: unknown): Promise<unknown> => {
    const requestId = nextId++;
    return new Promise((resolve, reject) => {
      pendingHooks.set(requestId, { resolve, reject });
      send({
        type: "hook-call",
        requestId,
        callbackId,
        payload: cloneForSandbox(payload),
      });
    });
  };

  /** Invoke one sandbox callback and await its result for a service operation. */
  const invokeSandboxCallback = (
    callbackId: number,
    args: readonly unknown[],
  ): Promise<unknown> => {
    const requestId = nextId++;
    return new Promise((resolve, reject) => {
      pendingCallbacks.set(requestId, { resolve, reject });
      send({
        type: "callback",
        id: callbackId,
        requestId,
        args: cloneForSandbox(args),
      });
    });
  };

  /** Resolves a bridged API path to its owning object and callable member. */
  const resolveApi = (
    path: unknown,
  ): {
    target: object;
    method: (...args: unknown[]) => unknown;
    label: string;
  } => resolveSandboxApiPath(input.context, path, cellMode);

  /** Decodes bridged arguments, restoring byte payloads and callbacks. */
  const decodeArgs = (value: unknown): unknown =>
    decodeBridgeArgs(value, {
      callback: (id) => {
        return (...args: unknown[]) => {
          try {
            send({ type: "callback", id, args: cloneForSandbox(args) });
          } catch (error) {
            reportFailure(error, `sandbox.callback.${id}`);
          }
        };
      },
    });

  /** Encodes an API result, registering value/Project document handles and returned disposers. */
  const encodeResult = (value: unknown): unknown => {
    return encodeBridgeResult(value, {
      valueHandle: (candidate) =>
        isValueHandle(candidate) ? valueHandles.encode(candidate) : undefined,
      projectDocumentHandle: (candidate) =>
        isProjectDocumentHandle(candidate) ? projectDocumentHandles.encode(candidate) : undefined,
      function: (candidate) => {
        const id = `disposer:${nextId++}`;
        disposers.set(id, candidate as () => void);
        return { __disposer: id };
      },
    });
  };

  /** Resolves a value handle marker issued by this sandbox. */
  const requireValueHandle = (id: unknown) => valueHandles.require(id);

  /** Decodes a bridged callback argument and rejects a non-function payload. */
  const requireBridgedCallback = (
    value: unknown,
    label: string,
  ): ((...args: unknown[]) => void) => {
    const callback = decodeArgs(value);
    if (typeof callback !== "function") {
      throw new ApiProtocolError("invalid_request", `${label} requires a callback`);
    }
    return callback as (...args: unknown[]) => void;
  };

  /** Invokes one host API method on behalf of the sandbox. */
  const callApi = async (args: unknown[]): Promise<unknown> => {
    const [path, callArgs] = args;
    let label = Array.isArray(path) ? path.join(".") : "api.call";
    try {
      const resolved = resolveApi(path);
      label = resolved.label;
      reportDevApiCall(label);
      const decoded = Array.isArray(callArgs) ? (decodeArgs(callArgs) as unknown[]) : [];
      if (
        Array.isArray(path) &&
        path.length === 2 &&
        path[0] === "values" &&
        path[1] === "define"
      ) {
        assertBridgedValueDefinition(decoded[0]);
      }
      const result = await resolved.method.apply(resolved.target, decoded);
      inspectDevApiResult(label, result, owner ? `owner: ${owner}` : undefined);
      return encodeResult(result);
    } catch (error) {
      const denied = deniedCapability(error);
      if (denied) {
        logExtensionCapabilityDenial(owner, denied, label);
      }
      reportDevApiError(label, error, owner ? `owner: ${owner}` : undefined);
      throw withCallContext(label, error);
    }
  };

  /** Registers a declared panel, overlay, persistent surface, or anchored surface. */
  const registerSurface = (
    kind: "panel" | "overlay" | "surface" | "anchored",
    payload: { surfaceId?: unknown; definition?: Record<string, unknown> },
  ): void => {
    const surfaceId = typeof payload.surfaceId === "string" ? payload.surfaceId : "";
    if (!surfaceId || surfaces.has(surfaceId)) {
      throw new ApiProtocolError(
        "invalid_request",
        "Extension UI surface id is invalid or already registered",
      );
    }
    if (surfaces.size >= MAX_UI_SURFACES) {
      throw new ApiProtocolError(
        "invalid_request",
        `Extension UI surface limit reached: ${MAX_UI_SURFACES}`,
      );
    }
    const rawDefinition = payload.definition;
    if (!rawDefinition || typeof rawDefinition.id !== "string" || !rawDefinition.id.trim()) {
      throw new ApiProtocolError("invalid_request", "Extension UI surface id must be non-empty");
    }
    const tree =
      kind === "surface" || kind === "anchored" ? undefined : sanitizeTree(rawDefinition.tree);
    const surface =
      kind === "surface" || kind === "anchored" ? sanitizeSurface(rawDefinition) : undefined;
    if (kind === "anchored" && surface && !surface.anchor) {
      throw new ApiProtocolError("invalid_request", "An anchored surface requires an anchor");
    }
    const eventId = typeof rawDefinition.eventId === "number" ? rawDefinition.eventId : undefined;
    const closeId = typeof rawDefinition.closeId === "number" ? rawDefinition.closeId : undefined;
    const store = createValue<TreeState>({
      initial: { tree: surface?.tree ?? (tree as SandboxUiNode), version: 0 },
    });
    let lastPointerMove = 0;
    /** Forwards a rendered UI event to the sandbox callback that declared it. */
    const dispatch = (event: SandboxUiEvent): void => {
      if (event.kind === "pointermove" || event.kind === "drag-move") {
        const now = performance.now();
        if (now - lastPointerMove < POINTER_EVENT_INTERVAL_MS) {
          return;
        }
        lastPointerMove = now;
      }
      if (eventId !== undefined) {
        send({ type: "callback", id: eventId, args: [event] });
      }
    };
    let disposeSurface: () => void;
    if (kind === "panel") {
      const component = () =>
        createElement(SandboxTreeView, {
          store,
          onEvent: dispatch,
          onPickImage: pickImage,
        });
      disposeSurface = input.context.ui.registerPanel({
        id: rawDefinition.id,
        component,
      });
    } else if (kind === "overlay") {
      const order = typeof rawDefinition.order === "number" ? rawDefinition.order : undefined;
      const scope = rawDefinition.scope === "window" ? "window" : "stage";
      let root: Root | null = null;
      let stopped = false;
      disposeSurface = input.context.ui.registerOverlay({
        id: rawDefinition.id,
        ...(order === undefined ? {} : { order }),
        scope,
        mount(layer, signal) {
          root = createRoot(layer);
          const render = () => {
            root?.render(
              createElement(SandboxTreeView, {
                store,
                onEvent: dispatch,
                onPickImage: pickImage,
              }),
            );
          };
          const unsubscribe = store.subscribe(render);
          const stop = () => {
            if (stopped) {
              return;
            }
            stopped = true;
            unsubscribe();
            root?.unmount();
            root = null;
          };
          signal.addEventListener("abort", stop, { once: true });
          render();
          return stop;
        },
      });
    } else if (surface) {
      let hostElement: HTMLDivElement | null = null;
      let currentPlacement = surface.placement;
      let visible = true;
      let closed = false;
      let closeSurface = () => {};
      let pointer = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
      const updatePlacement = (): void => {
        if (!hostElement) {
          return;
        }
        applySurfacePlacement(
          hostElement,
          currentPlacement,
          surface.width,
          surface.height,
          surface.anchor,
          surface.side,
          pointer,
          surfaceHosts,
        );
        hostElement.style.zIndex = String(currentPlacement?.z ?? 1000);
      };
      let root: Root | null = null;
      let stopped = false;
      disposeSurface = input.context.ui.registerOverlay({
        id: rawDefinition.id,
        ...(surface.order === undefined ? {} : { order: surface.order }),
        scope: "window",
        mount(layer, signal) {
          const host = document.createElement("div");
          host.className = "extension-surface-host";
          host.dataset.extensionSurfaceId = surface.id;
          host.style.pointerEvents = surface.clickThrough
            ? "none"
            : surface.interactive
              ? "auto"
              : "none";
          host.style.touchAction = "none";
          host.style.display = visible ? "" : "none";
          applySurfacePlacement(
            host,
            currentPlacement,
            surface.width,
            surface.height,
            surface.anchor,
            surface.side,
            pointer,
            surfaceHosts,
          );
          host.style.zIndex = String(currentPlacement?.z ?? 1000);
          layer.append(host);
          hostElement = host;
          surfaceHosts.set(surface.id, host);
          const inner = document.createElement("div");
          inner.className = "extension-surface-inner";
          inner.style.cssText = "position:relative;width:100%;height:100%;";
          host.append(inner);
          root = createRoot(inner);
          const render = () => {
            root?.render(
              createElement(SandboxTreeView, {
                store,
                onEvent: dispatch,
                onPickImage: pickImage,
                surfaceRoot: true,
              }),
            );
          };
          const unsubscribe = store.subscribe(render);
          const stopDrag = surface.draggable
            ? attachSurfaceDrag(host, signal, (kind, x, y) =>
                dispatch({ nodeId: surface.id, kind, x, y }),
              )
            : undefined;
          const pointerMove = (event: PointerEvent) => {
            pointer = { x: event.clientX, y: event.clientY };
            if (surface.anchor?.kind === "pointer") {
              updatePlacement();
            }
          };
          if (surface.anchor?.kind === "pointer") {
            window.addEventListener("pointermove", pointerMove, {
              passive: true,
            });
          }
          const outside = (event: PointerEvent) => {
            if (event.target instanceof Node && !host.contains(event.target)) {
              closeSurface();
            }
          };
          const escape = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
              closeSurface();
            }
          };
          if (kind === "anchored" && surface.dismissible) {
            window.addEventListener("pointerdown", outside, true);
            window.addEventListener("keydown", escape);
          }
          const stop = () => {
            if (stopped) {
              return;
            }
            stopped = true;
            unsubscribe();
            stopDrag?.();
            window.removeEventListener("pointermove", pointerMove);
            window.removeEventListener("pointerdown", outside, true);
            window.removeEventListener("keydown", escape);
            root?.unmount();
            root = null;
            host.remove();
            if (surfaceHosts.get(surface.id) === host) {
              surfaceHosts.delete(surface.id);
            }
            if (hostElement === host) {
              hostElement = null;
            }
          };
          signal.addEventListener("abort", stop, { once: true });
          render();
          return stop;
        },
      });
      closeSurface = () => {
        disposeSurface();
        surfaces.delete(surfaceId);
        uiUpdateBudget.release(surfaceId);
        if (!closed) {
          closed = true;
          if (closeId !== undefined) {
            send({ type: "callback", id: closeId, args: [] });
          }
        }
      };
      surfaces.set(surfaceId, {
        store,
        dispose: closeSurface,
        setPlacement(placement) {
          currentPlacement = placement;
          updatePlacement();
        },
        setVisible(next) {
          visible = next;
          if (hostElement) {
            hostElement.style.display = visible ? "" : "none";
          }
        },
      });
      return;
    } else {
      throw new ApiProtocolError("invalid_request", "Extension surface definition is invalid");
    }
    surfaces.set(surfaceId, { store, dispose: disposeSurface });
  };

  /** Opens a blocking surface and resolves one action, value map, or dismissal. */
  const openModalSurface = (payload: {
    definition?: Record<string, unknown>;
  }): Promise<SandboxSurfaceResult> => {
    if (!granted.has("ui.dialog")) {
      return Promise.resolve({ action: null, values: {}, dismissed: true });
    }
    if (modalSurfaces.size >= MAX_MODAL_SURFACES) {
      throw new ApiProtocolError(
        "invalid_request",
        `Extension modal surface limit reached: ${MAX_MODAL_SURFACES}`,
      );
    }
    const definition = payload?.definition;
    if (!definition) {
      throw new ApiProtocolError(
        "invalid_request",
        "Extension modal surface definition is invalid",
      );
    }
    const surface = sanitizeSurface(definition);
    const eventId = typeof definition.eventId === "number" ? definition.eventId : undefined;
    const closeId = typeof definition.closeId === "number" ? definition.closeId : undefined;
    const store = createValue<TreeState>({
      initial: { tree: surface.tree, version: 0 },
    });
    const values = surfaceValues(surface.tree);
    const buttonIds = surfaceButtonIds(surface.tree);
    const modalId = `surface-modal:${nextId++}`;
    return new Promise<SandboxSurfaceResult>((resolve) => {
      let settled = false;
      /** Resolve once and remove the modal from the queue. */
      const settle = (result: SandboxSurfaceResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        modalSurfaces.delete(modalId);
        dismissModal(modalId);
        if (closeId !== undefined) {
          send({ type: "callback", id: closeId, args: [] });
        }
        resolve(result);
      };
      modalSurfaces.set(modalId, () =>
        settle({ action: null, values: { ...values }, dismissed: true }),
      );
      let lastPointerMove = 0;
      const dispatch = (event: SandboxUiEvent): void => {
        if (event.kind === "pointermove") {
          const now = performance.now();
          if (now - lastPointerMove < POINTER_EVENT_INTERVAL_MS) {
            return;
          }
          lastPointerMove = now;
        }
        recordModalSurfaceEventValue(values, event);
        if (event.kind === "click" && buttonIds.has(event.nodeId)) {
          settle({
            action: event.nodeId,
            values: { ...values },
            dismissed: false,
          });
          return;
        }
        if (eventId !== undefined) {
          send({ type: "callback", id: eventId, args: [event] });
        }
      };
      presentModal(modalId, {
        ...(surface.chrome === "host" && surface.title ? { label: surface.title } : {}),
        closeButton: surface.chrome === "host" && surface.dismissible,
        className:
          surface.chrome === "none"
            ? "extension-surface-modal extension-surface-modal-bare"
            : "extension-surface-modal",
        role: "dialog",
        dismissOnScrim: surface.dismissible,
        ...(surface.dismissible
          ? {}
          : {
              onCancel: (event: { preventDefault(): void }) => event.preventDefault(),
            }),
        onClose: () => settle({ action: null, values: { ...values }, dismissed: true }),
        children: createElement(
          "div",
          {
            className: "extension-surface-modal-body",
            "data-redux-extension-scope": owner,
            style: {
              position: "relative",
              ...(surface.width === undefined
                ? surface.chrome === "none"
                  ? { width: "360px" }
                  : {}
                : { width: `${surface.width}px` }),
              ...(surface.height === undefined
                ? surface.chrome === "none"
                  ? { height: "260px" }
                  : {}
                : { height: `${surface.height}px` }),
            },
          },
          createElement(SandboxTreeView, {
            store,
            onEvent: dispatch,
            onPickImage: pickImage,
            surfaceRoot: true,
          }),
        ),
      });
    });
  };

  /** Opens an image picker for the sandbox and returns the selection within its byte limit. */
  const pickImage = (maxBytes: number): Promise<SandboxPickedImage | null> => {
    return new Promise((resolve) => {
      if (!granted.has("ui.dialog")) {
        resolve(null);
        return;
      }
      const limit = Math.min(MAX_IMAGE_BYTES, Math.max(1, Math.floor(maxBytes) || MAX_IMAGE_BYTES));
      const element = document.createElement("input");
      element.type = "file";
      element.accept = "image/png,image/jpeg,image/webp,image/gif,image/svg+xml";
      element.style.cssText = "position:fixed;left:-10000px;top:-10000px";
      document.body.append(element);
      let settled = false;
      /** Settles the picker once and removes the temporary input. */
      const finish = (value: SandboxPickedImage | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        element.remove();
        resolve(value);
      };
      element.addEventListener(
        "change",
        () => {
          const file = element.files?.[0];
          if (!file || file.size > limit || !file.type.startsWith("image/")) {
            finish(null);
            return;
          }
          const reader = new FileReader();
          reader.onload = () =>
            finish({
              name: file.name,
              type: file.type,
              dataUrl: String(reader.result ?? ""),
            });
          reader.onerror = () => finish(null);
          reader.readAsDataURL(file);
        },
        { once: true },
      );
      element.addEventListener("cancel", () => finish(null), { once: true });
      element.click();
    });
  };

  /** Opens the host file picker and copies bounded bytes across the bridge. */
  const pickFile = async (value: unknown): Promise<readonly SandboxPickedFile[] | null> => {
    if (!granted.has("ui.dialog")) {
      return null;
    }
    const record =
      value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    const accept = Array.isArray(record.accept)
      ? record.accept
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => entry.slice(0, 128))
          .slice(0, 20)
      : [];
    const maxBytes = boundedNumber(record.maxBytes, 1, MAX_FILE_BYTES) ?? MAX_FILE_BYTES;
    const files = await pickFiles({
      ...(accept.length ? { accept: accept.join(",") } : {}),
      multiple: record.multiple === true,
    });
    if (!files) {
      return null;
    }
    const picked: SandboxPickedFile[] = [];
    let totalBytes = 0;
    for (const file of files) {
      if (file.size > maxBytes || totalBytes + file.size > MAX_PICK_TOTAL_BYTES) {
        continue;
      }
      totalBytes += file.size;
      picked.push({
        name: file.name,
        type: file.type,
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
    }
    return picked.length ? picked : null;
  };

  /** Opens the host save dialog and writes bounded bytes without exposing a path. */
  const saveFile = async (value: unknown): Promise<{ name: string } | null> => {
    if (!granted.has("ui.dialog")) {
      return null;
    }
    const record =
      value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    if (typeof record.suggestedName !== "string" || !record.suggestedName.trim()) {
      throw new ApiProtocolError("invalid_request", "A file name is required");
    }
    const name = safeDownloadName(record.suggestedName);
    const bytes =
      record.bytes instanceof Uint8Array
        ? record.bytes
        : record.bytes instanceof ArrayBuffer
          ? new Uint8Array(record.bytes)
          : new Uint8Array();
    if (bytes.byteLength > MAX_FILE_BYTES) {
      throw new ApiProtocolError("invalid_request", "File exceeds the Extension save limit");
    }
    const mimeType =
      typeof record.mimeType === "string" &&
      /^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+$/u.test(record.mimeType)
        ? record.mimeType
        : "application/octet-stream";
    if (isDesktop()) {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const extension = /\.([A-Za-z0-9]{1,10})$/u.exec(name)?.[1];
      const path = await save({
        defaultPath: name,
        ...(extension
          ? {
              filters: [{ name: t("system.files.fileFilter"), extensions: [extension] }],
            }
          : {}),
      });
      if (!path) {
        return null;
      }
      await writeExportBytes(path, bytes);
      return { name: path.replaceAll("\\", "/").split("/").at(-1) || name };
    }
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    return { name };
  };

  /** Dispatches one bridged method to its host capability. */
  const dispatchRpc = async (message: SandboxPayload): Promise<unknown> => {
    const method = message.method ?? "";
    if (
      cellMode &&
      method !== "api.call" &&
      method !== "projectDocument.call" &&
      method !== "projectDocument.release"
    ) {
      throw new ApiProtocolError(
        "invalid_request",
        `Code cell sandbox only permits api.call: ${method}`,
      );
    }
    const args = Array.isArray(message.args) ? message.args : [];
    switch (method) {
      case "api.call":
        return callApi(args);
      case "projectDocument.call": {
        const label =
          typeof args[1] === "string" ? `project.document.${args[1]}` : "projectDocument.call";
        try {
          reportDevApiCall(label);
          return await dispatchProjectDocumentBridgeCall(
            projectDocumentHandles,
            args,
            decodeArgs,
            encodeResult,
          );
        } catch (error) {
          const denied = deniedCapability(error);
          if (denied) {
            logExtensionCapabilityDenial(owner, denied, label);
          }
          reportDevApiError(label, error, owner ? `owner: ${owner}` : undefined);
          throw withCallContext(label, error);
        }
      }
      case "projectDocument.release":
        projectDocumentHandles.release(args[0]);
        return undefined;
      case "extension.assets.read":
        requireExtensionCapability(granted, "assets.read", "assets.read");
        if (!input.assets) {
          throw new ApiProtocolError("invalid_request", "Extension package has no declared assets");
        }
        return encodeResult(await input.assets.read(String(args[0])));
      case "extension.assets.url":
        requireExtensionCapability(granted, "assets.read", "assets.url");
        if (!input.assets) {
          throw new ApiProtocolError("invalid_request", "Extension package has no declared assets");
        }
        return input.assets.url(String(args[0]));
      case "extension.assets.info":
        requireExtensionCapability(granted, "assets.read", "assets.info");
        if (!input.assets) {
          throw new ApiProtocolError("invalid_request", "Extension package has no declared assets");
        }
        return input.assets.info(String(args[0]));
      case "values.get":
        return cloneForSandbox(requireValueHandle(args[0]).get());
      case "values.set":
        requireValueHandle(args[0]).set(decodeArgs(args[1]));
        return undefined;
      case "values.update":
        requireValueHandle(args[0]).update(decodeArgs(args[1]) as Partial<unknown>);
        return undefined;
      case "values.subscribe": {
        const listener = requireBridgedCallback(args[1], "Value subscription");
        return encodeResult(requireValueHandle(args[0]).subscribe(listener));
      }
      case "values.release":
      case "values.delete":
        valueHandles.release(args[0]);
        return undefined;
      case "timers.setTimeout":
        return input.context.timers.setTimeout(
          requireBridgedCallback(args[0], "Timer callback"),
          typeof args[1] === "number" ? args[1] : 0,
        );
      case "timers.setInterval":
        return input.context.timers.setInterval(
          requireBridgedCallback(args[0], "Interval callback"),
          typeof args[1] === "number" ? args[1] : 0,
        );
      case "timers.requestAnimationFrame":
        return input.context.timers.requestAnimationFrame(
          requireBridgedCallback(args[0], "Animation-frame callback"),
        );
      case "timers.clearTimeout":
        input.context.timers.clearTimeout?.(args[0] as ReturnType<typeof globalThis.setTimeout>);
        return undefined;
      case "timers.clearInterval":
        input.context.timers.clearInterval?.(args[0] as ReturnType<typeof globalThis.setInterval>);
        return undefined;
      case "timers.cancelAnimationFrame":
        input.context.timers.cancelAnimationFrame(Number(args[0]));
        return undefined;
      case "ui.notice":
        input.context.ui.notice(
          args[0] as ExtensionText,
          args[1] as Record<string, unknown> | undefined,
        );
        return undefined;
      case "ui.playSound":
        input.context.ui.playSound(args[0] as ExtensionSoundRequest);
        return undefined;
      case "ui.confirm":
        return input.context.ui.confirm(args[0] as ExtensionText);
      case "ui.input":
        return input.context.ui.input(args[0] as Parameters<ScriptUiContext["input"]>[0]);
      case "ui.select":
        return input.context.ui.select(args[0] as Parameters<ScriptUiContext["select"]>[0]);
      case "ui.guide":
        return input.context.ui.guide(args[0] as Parameters<ScriptUiContext["guide"]>[0]);
      case "ui.progress": {
        const handle = input.context.ui.progress(
          args[0] as ExtensionText,
          typeof args[1] === "number" ? args[1] : undefined,
        );
        const cancelId = typeof args[2] === "number" ? args[2] : undefined;
        const id = `progress:${nextId++}`;
        return registerSandboxProgressHandle(
          progress,
          id,
          {
            signal: handle.signal,
            update: (message, options) =>
              handle.update(message, options as Parameters<typeof handle.update>[1]),
            close: () => handle.close(),
          },
          cancelId === undefined
            ? undefined
            : () => {
                send({ type: "callback", id: cancelId, args: [] });
              },
        );
      }
      case "ui.progress.update": {
        const handle = progress.get(String(args[0]));
        handle?.update(String(args[1] ?? ""), args[2]);
        return undefined;
      }
      case "ui.progress.close":
        progress.get(String(args[0]))?.close();
        progress.delete(String(args[0]));
        return undefined;
      case "ui.pickImage":
        return pickImage(
          typeof (args[0] as { maxBytes?: unknown } | undefined)?.maxBytes === "number"
            ? (args[0] as { maxBytes: number }).maxBytes
            : MAX_IMAGE_BYTES,
        );
      case "ui.pickFile":
        return encodeResult(await pickFile(decodeArgs(args[0])));
      case "ui.saveFile":
        return encodeResult(await saveFile(decodeArgs(args[0])));
      case "ui.designCatalog":
        return input.context.ui.designCatalog();
      case "ui.registerDesignPanel": {
        const payload = args[0] as {
          surfaceId?: unknown;
          definition?: Record<string, unknown>;
        };
        const surfaceId = typeof payload?.surfaceId === "string" ? payload.surfaceId : "";
        const definition = payload?.definition;
        if (!surfaceId || !definition) {
          throw new ApiProtocolError(
            "invalid_request",
            "Extension design panel definition is invalid",
          );
        }
        const eventId = typeof definition.eventId === "number" ? definition.eventId : undefined;
        const onEvent =
          eventId === undefined
            ? undefined
            : (event: ExtensionDesignEvent) => {
                send({ type: "callback", id: eventId, args: [event] });
              };
        const dispose = input.context.ui.registerDesignPanel({
          id: definition.id as string,
          slot: definition.slot as ExtensionDesignPanelDefinition["slot"],
          component: definition.component as ExtensionDesignPanelDefinition["component"],
          onEvent,
        });
        disposers.set(surfaceId, dispose);
        return undefined;
      }
      case "ui.registerPanel":
        registerSurface(
          "panel",
          args[0] as {
            surfaceId?: string;
            definition?: Record<string, unknown>;
          },
        );
        return undefined;
      case "ui.registerOverlay":
        registerSurface(
          "overlay",
          args[0] as {
            surfaceId?: string;
            definition?: Record<string, unknown>;
          },
        );
        return undefined;
      case "ui.registerSurface": {
        const payload = args[0] as {
          surfaceId?: string;
          kind?: string;
          definition?: Record<string, unknown>;
        };
        registerSurface(payload?.kind === "anchored" ? "anchored" : "surface", payload);
        return undefined;
      }
      case "ui.openModalSurface":
        return openModalSurface(args[0] as { definition?: Record<string, unknown> });
      case "ui.update": {
        const payload = args[0] as {
          surfaceId?: unknown;
          tree?: unknown;
          replace?: unknown;
        };
        const surfaceId = String(payload?.surfaceId);
        const surface = surfaces.get(surfaceId);
        if (!surface) {
          throw new ApiProtocolError("invalid_request", "Extension UI surface is not registered");
        }
        const admission = uiUpdateBudget.submit(
          surfaceId,
          {
            tree: sanitizeTree(payload?.tree),
            replace: payload?.replace === true,
          },
          (update) => {
            const current = surface.store.get();
            surface.store.set({
              tree: update.tree,
              version: current.version + (update.replace ? 1 : 0),
            });
          },
        );
        if (admission.dropped && admission.surfaceDropped === 1) {
          console.warn(
            "[redux.extensions] ui.update rate budget exceeded; keeping the tail frame",
            {
              extension: owner,
              surface: surfaceId,
              steadyHz: UI_UPDATE_STEADY_HZ,
              burst: UI_UPDATE_BURST,
            },
          );
        }
        return undefined;
      }
      case "ui.remove": {
        const surfaceId = String((args[0] as { surfaceId?: unknown })?.surfaceId);
        const surface = surfaces.get(surfaceId);
        surface?.dispose();
        surfaces.delete(surfaceId);
        uiUpdateBudget.release(surfaceId);
        return undefined;
      }
      case "ui.updatePlacement": {
        const payload = args[0] as { surfaceId?: unknown; placement?: unknown };
        surfaces
          .get(String(payload?.surfaceId))
          ?.setPlacement?.(safePlacement(payload?.placement) ?? {});
        return undefined;
      }
      case "ui.setVisible": {
        const payload = args[0] as { surfaceId?: unknown; visible?: unknown };
        surfaces.get(String(payload?.surfaceId))?.setVisible?.(payload?.visible !== false);
        return undefined;
      }
      case "ui.registerSidebar": {
        const payload = args[0] as {
          surfaceId?: unknown;
          definition?: Record<string, unknown>;
        };
        const localId = typeof payload?.surfaceId === "string" ? payload.surfaceId : "";
        if (!localId || !payload.definition) {
          throw new ApiProtocolError("invalid_request", "Extension sidebar definition is invalid");
        }
        disposers.set(
          localId,
          input.context.ui.registerSidebar(
            payload.definition as unknown as Parameters<ScriptUiContext["registerSidebar"]>[0],
          ),
        );
        return undefined;
      }
      case "scripts.register": {
        const localId = String(args[0]);
        const metadata = args[1] as {
          id?: unknown;
          label?: unknown;
          description?: unknown;
          icon?: unknown;
          defaultShortcuts?: unknown;
          parameters?: unknown;
          steps?: unknown;
          runId?: unknown;
        };
        if (!metadata || typeof metadata.id !== "string" || !metadata.id.trim()) {
          throw new ApiProtocolError("invalid_request", "Extension script id must be non-empty");
        }
        const defaultShortcuts = Array.isArray(metadata.defaultShortcuts)
          ? (metadata.defaultShortcuts as ExtensionScriptDefinition["defaultShortcuts"])
          : undefined;
        const allowedShortcuts = grantScriptDefaultShortcuts(
          owner,
          metadata.id,
          defaultShortcuts,
          granted,
        );
        const definition: ExtensionScriptDefinition = {
          id: metadata.id,
          label: metadata.label as string,
          ...(metadata.description === undefined
            ? {}
            : { description: metadata.description as string }),
          ...(typeof metadata.icon === "string" ? { icon: metadata.icon } : {}),
          ...(allowedShortcuts ? { defaultShortcuts: allowedShortcuts } : {}),
          ...(metadata.parameters
            ? { parameters: metadata.parameters as ExtensionParameterSchema }
            : {}),
          ...(Array.isArray(metadata.steps)
            ? { steps: metadata.steps as readonly ExtensionScriptStep[] }
            : {}),
          ...(typeof metadata.runId === "number"
            ? {
                run: async (scriptContext) => {
                  await runScript(metadata.runId as number, scriptContext.params);
                },
              }
            : {}),
        };
        disposers.set(localId, input.context.scripts.register(definition));
        return undefined;
      }
      case "expressions.register": {
        const localId = String(args[0]);
        const metadata = args[1] as ExpressionRegistration;
        const callbackIds = args[2] as {
          methods?: Record<string, unknown>;
          inlineVariables?: Record<string, unknown>;
        };
        if (!metadata || typeof metadata !== "object") {
          throw new ApiProtocolError("invalid_request", "Expression registration is invalid");
        }
        const methods = (metadata.methods ?? []).map((method) => {
          const callbackId = Number(callbackIds?.methods?.[method.id]);
          if (!Number.isSafeInteger(callbackId)) {
            throw new ApiProtocolError(
              "invalid_request",
              `Expression method callback is invalid: ${method.id}`,
            );
          }
          return {
            ...method,
            evaluate: (context: unknown, receiver: unknown, values: readonly unknown[]) =>
              invokeSandboxCallback(callbackId, [context, receiver, values]),
          };
        });
        const inlineVariables = (metadata.inlineVariables ?? []).map((variable) => {
          const callbackId = Number(callbackIds?.inlineVariables?.[variable.id]);
          if (!Number.isSafeInteger(callbackId)) {
            throw new ApiProtocolError(
              "invalid_request",
              `Expression inline variable callback is invalid: ${variable.id}`,
            );
          }
          return {
            ...variable,
            evaluate: (context: unknown) => invokeSandboxCallback(callbackId, [context]),
          };
        });
        const definition = {
          fields: metadata.fields,
          methods,
          inlineVariables,
        } as ExpressionRegistration;
        disposers.set(localId, input.context.expressions.register(definition));
        return undefined;
      }
      case "events.on": {
        const localId = String(args[0]);
        const name = String(args[1]);
        const callbackId = Number(args[2]);
        const priority = typeof args[3] === "number" ? args[3] : 0;
        disposers.set(
          localId,
          input.context.events.on(
            name,
            (payload) => {
              try {
                send({
                  type: "callback",
                  id: callbackId,
                  args: [cloneForSandbox(projectExtensionEventPayload(name, payload, granted))],
                });
              } catch (error) {
                reportFailure(error, `sandbox.event.${name}`);
              }
            },
            priority,
          ),
        );
        return undefined;
      }
      case "hooks.register": {
        const localId = String(args[0]);
        const name = String(args[1]);
        const callbackId = Number(args[2]);
        const priority = typeof args[3] === "number" ? args[3] : 0;
        const schema = args[4] as PublicHookPayloadSchema;
        disposers.set(
          localId,
          input.context.hooks.register(
            name,
            (payload) =>
              invokeSandboxHook(callbackId, payload) as Promise<Record<string, unknown> | void>,
            schema,
            priority,
          ),
        );
        return undefined;
      }
      case "hooks.invoke":
        return input.context.hooks.invoke(
          String(args[0]),
          decodeArgs(args[1]),
          typeof args[2] === "object" && args[2] !== null
            ? (args[2] as { timeoutMs?: number })
            : undefined,
        );
      case "extension.services.provide": {
        const localId = String(args[0]);
        const payload = args[1] as {
          id?: unknown;
          version?: unknown;
          methods?: unknown;
        };
        const callbackIds = args[2] as Record<string, unknown>;
        if (
          !payload ||
          typeof payload.id !== "string" ||
          typeof payload.version !== "string" ||
          !callbackIds ||
          typeof callbackIds !== "object"
        ) {
          throw new ApiProtocolError("invalid_request", "Extension service definition is invalid");
        }
        const methods: Record<string, (...values: readonly unknown[]) => Promise<unknown>> = {};
        for (const [name, value] of Object.entries(callbackIds)) {
          const callbackId = Number(value);
          if (!Number.isSafeInteger(callbackId)) {
            throw new ApiProtocolError(
              "invalid_request",
              `Extension service callback is invalid: ${name}`,
            );
          }
          methods[name] = (...values) => invokeSandboxCallback(callbackId, values);
        }
        disposers.set(
          localId,
          input.context.extension.services.provide({
            id: payload.id,
            version: payload.version,
            methods,
          }),
        );
        return undefined;
      }
      case "extension.services.resolve":
        return input.context.extension.services.resolve(
          String(args[0]),
          typeof args[1] === "string" ? args[1] : undefined,
        );
      case "extension.services.call":
        return input.context.extension.services.call(
          String(args[0]),
          String(args[1]),
          Array.isArray(args[2]) ? (decodeArgs(args[2]) as readonly unknown[]) : [],
        );
      case "extension.services.onChange": {
        const localId = String(args[0]);
        const serviceId = String(args[1]);
        const callbackId = Number(args[2]);
        if (!Number.isSafeInteger(callbackId)) {
          throw new ApiProtocolError("invalid_request", "Extension service listener is invalid");
        }
        disposers.set(
          localId,
          input.context.extension.services.onChange(
            serviceId,
            (info: ExtensionServiceInfo | null) => {
              send({
                type: "callback",
                id: callbackId,
                args: [cloneForSandbox(info)],
              });
            },
          ),
        );
        return undefined;
      }
      case "extension.services.provideData": {
        const localId = String(args[0]);
        const payload = args[1] as {
          id?: unknown;
          version?: unknown;
          initial?: unknown;
        };
        if (!payload || typeof payload.id !== "string" || typeof payload.version !== "string") {
          throw new ApiProtocolError(
            "invalid_request",
            "Extension data provider definition is invalid",
          );
        }
        disposers.set(
          localId,
          input.context.extension.services.provideData({
            id: payload.id,
            version: payload.version,
            initial: decodeArgs(payload.initial),
          }),
        );
        return undefined;
      }
      case "extension.services.readData":
        return input.context.extension.services.readData(
          String(args[0]),
          typeof args[1] === "string" ? args[1] : undefined,
        );
      case "extension.services.updateData":
        input.context.extension.services.updateData(String(args[0]), decodeArgs(args[1]));
        return undefined;
      case "extension.services.onDataChange": {
        const localId = String(args[0]);
        const providerId = String(args[1]);
        const callbackId = Number(args[2]);
        if (!Number.isSafeInteger(callbackId)) {
          throw new ApiProtocolError("invalid_request", "Extension data listener is invalid");
        }
        disposers.set(
          localId,
          input.context.extension.services.onDataChange(
            providerId,
            (info: ExtensionDataInfo | null) => {
              send({
                type: "callback",
                id: callbackId,
                args: [cloneForSandbox(info)],
              });
            },
          ),
        );
        return undefined;
      }
      case "store.get":
        return (args[0] === "storage" ? input.context.storage : input.context.settings).get(
          String(args[1]),
        );
      case "store.getJSON":
        if (args[0] !== "storage") {
          throw new ApiProtocolError(
            "invalid_request",
            "JSON storage methods are only available on redux.storage",
          );
        }
        return input.context.storage.getJSON(String(args[1]));
      case "store.set":
        (args[0] === "storage" ? input.context.storage : input.context.settings).set(
          String(args[1]),
          String(args[2]),
        );
        return undefined;
      case "store.setJSON":
        if (args[0] !== "storage") {
          throw new ApiProtocolError(
            "invalid_request",
            "JSON storage methods are only available on redux.storage",
          );
        }
        input.context.storage.setJSON(String(args[1]), decodeArgs(args[2]));
        return undefined;
      case "store.delete":
        (args[0] === "storage" ? input.context.storage : input.context.settings).delete(
          String(args[1]),
        );
        return undefined;
      case "store.clear":
        (args[0] === "storage" ? input.context.storage : input.context.settings).clear();
        return undefined;
      case "styles.add": {
        const localId = String(args[0]);
        disposers.set(localId, input.context.styles.add(String(args[1])));
        return undefined;
      }
      default:
        throw new ApiProtocolError(
          "invalid_request",
          `Unknown Extension sandbox method: ${method}`,
        );
    }
  };

  /** The capability one bridge method exercises, or null when the gate records it. */
  const rpcCapability = (method: string, args: unknown[]): ExtensionCapability | null => {
    if (method === "api.call") {
      return null;
    }
    if (method.startsWith("values.")) {
      return "values";
    }
    if (method.startsWith("timers.")) {
      return "timers";
    }
    if (method === "scripts.register" || method === "expressions.register") {
      return "scripts";
    }
    if (method === "events.on") {
      return "events";
    }
    if (method === "hooks.register" || method === "hooks.invoke") {
      return "hooks";
    }
    if (method.startsWith("extension.services.")) {
      return "services";
    }
    if (method === "styles.add") {
      return "styles";
    }
    if (method.startsWith("store.")) {
      return args[0] === "storage" ? "storage" : "settings";
    }
    switch (method) {
      case "ui.notice":
      case "ui.progress":
      case "ui.progress.update":
      case "ui.progress.close":
        return "ui.notice";
      case "ui.playSound":
        return "audio.play";
      case "ui.confirm":
      case "ui.input":
      case "ui.select":
      case "ui.guide":
      case "ui.pickImage":
        return "ui.dialog";
      case "ui.designCatalog":
      case "ui.registerDesignPanel":
        return "ui.panel";
      case "ui.registerPanel":
        return "ui.panel";
      case "ui.registerOverlay":
        return "ui.overlay";
      case "ui.registerSidebar":
        return "ui.sidebar";
      default:
        return null;
    }
  };

  /** Dispatches one bridge method and records its capability outcome. */
  const handleRpc = async (message: SandboxPayload): Promise<unknown> => {
    const method = message.method ?? "";
    const args = Array.isArray(message.args) ? message.args : [];
    const capability = rpcCapability(method, args);
    try {
      const result = await dispatchRpc(message);
      if (capability !== null) {
        recordExtensionCapability(owner, capability, "used");
      }
      return result;
    } catch (error) {
      if (method !== "api.call") {
        const denied = deniedCapability(error);
        if (denied !== null) {
          recordExtensionCapability(owner, denied, "denied");
        }
      }
      throw error;
    }
  };

  /** Routes one inbound port message by type. */
  const handleMessage = async (message: SandboxPayload): Promise<void> => {
    if (disposed || !message || typeof message !== "object") {
      return;
    }
    if (message.type === "failure") {
      const errorInfo =
        message.errorInfo ?? (typeof message.error === "object" ? message.error : undefined);
      const detail =
        typeof message.error === "string"
          ? message.error
          : errorInfo?.message || "Extension sandbox failure";
      const failure = errorInfo?.code
        ? new ApiProtocolError(errorInfo.code, detail, {
            details: errorInfo.details as Record<string, unknown> | undefined,
            retryable: errorInfo.retryable,
          })
        : new ApiProtocolError("failed", detail);
      reportFailure(failure, message.action ?? "sandbox");
      return;
    }
    if (message.type === "dispose-handle") {
      const id = String(message.id);
      if (projectDocumentHandles.release(id)) {
        return;
      }
      const disposeEntry = disposers.get(id);
      if (disposeEntry) {
        disposers.delete(id);
        disposeEntry();
      }
      return;
    }
    if (message.type === "cell-log") {
      const [entry] = normalizeCellLogs([message.log]);
      if (entry && cellLogs.length < MAX_CELL_LOGS) {
        cellLogs.push(entry);
        input.onCellLog?.(entry);
      }
      return;
    }
    if (message.type === "cell-result") {
      window.clearTimeout(cellTimer);
      const logs = normalizeCellLogs(message.logs);
      const error =
        message.error && typeof message.error === "object"
          ? {
              ...(typeof message.error.code === "string" ? { code: message.error.code } : {}),
              ...(typeof message.error.name === "string" ? { name: message.error.name } : {}),
              message:
                typeof message.error.message === "string"
                  ? message.error.message
                  : "Code cell failed",
              ...(typeof message.error.stack === "string" ? { stack: message.error.stack } : {}),
            }
          : undefined;
      const resolve = cellResolve;
      cellResolve = null;
      resolve?.({
        ok: message.ok === true,
        ...(message.ok === true ? { value: message.value } : {}),
        logs,
        ...(error ? { error } : {}),
        durationMs: typeof message.durationMs === "number" ? message.durationMs : 0,
        truncated: message.truncated === true,
      });
      return;
    }
    if (message.type === "loaded") {
      if (message.ok === true) {
        loading = false;
        window.clearTimeout(loadTimer);
        loadResolve?.();
      } else {
        failLoad(
          new Error(
            typeof message.error === "string" ? message.error : "Extension activation failed",
          ),
        );
      }
      return;
    }
    if (message.type === "script-result") {
      const requestId = Number(message.requestId);
      const request = pending.get(requestId);
      if (request) {
        pending.delete(requestId);
        request.resolve({
          ok: message.ok === true,
          error: typeof message.error === "string" ? message.error : undefined,
        });
      }
      return;
    }
    if (message.type === "hook-result") {
      const requestId = Number(message.requestId);
      const request = pendingHooks.get(requestId);
      if (!request) {
        return;
      }
      pendingHooks.delete(requestId);
      if (message.ok === true) {
        request.resolve(message.value);
      } else {
        request.reject(
          new Error(
            typeof message.error === "string" ? message.error : "Extension hook callback failed",
          ),
        );
      }
      return;
    }
    if (message.type === "callback-result") {
      const request = pendingCallbacks.get(Number(message.requestId));
      if (!request) {
        return;
      }
      pendingCallbacks.delete(Number(message.requestId));
      if (message.ok === true) {
        request.resolve(message.value);
      } else {
        const detail =
          typeof message.error === "object" && message.error !== null
            ? message.error.message
            : message.error;
        request.reject(
          new Error(typeof detail === "string" ? detail : "Extension callback failed"),
        );
      }
      return;
    }
    if (message.type === "notify") {
      try {
        await handleRpc(message);
      } catch (error) {
        reportFailure(error, `sandbox.${message.method ?? "notify"}`);
      }
      return;
    }
    if (message.type !== "rpc") {
      return;
    }
    await handleSandboxRpcFrame(message, {
      handleRpc: () => handleRpc(message),
      respond,
      toError: (error) => (error instanceof Error ? error : new Error(errorMessage(error))),
    });
  };

  /** Creates the iframe, waits for its ready handshake, then loads the package. */
  const start = async (): Promise<void> => {
    if (disposed) {
      throw new ApiProtocolError("invalid_request", "Extension sandbox was disposed");
    }
    cellLogs = [];
    const loaded = cellMode
      ? null
      : new Promise<void>((resolve, reject) => {
          loadResolve = resolve;
          loadReject = reject;
        });
    // Attach the rejection handler before awaiting, so an early teardown is not
    // reported as unhandled.
    if (loaded) {
      void loaded.catch(() => {});
    }
    const element = document.createElement("iframe");
    element.dataset.extensionSandbox = input.manifest.id;
    element.setAttribute("sandbox", "allow-scripts");
    element.setAttribute(
      "allow",
      "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'",
    );
    element.referrerPolicy = "no-referrer";
    element.setAttribute("aria-hidden", "true");
    element.tabIndex = -1;
    element.style.cssText =
      "position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;left:-10000px;top:-10000px";
    element.title = `Extension sandbox: ${input.manifest.id}`;
    iframe = element;
    // A package that navigates the frame would replace the bootstrap document
    // with one that never runs the IPC shield. The first load is the bootstrap;
    // any later load is an unexpected navigation and tears the sandbox down.
    let initialLoad = true;
    element.addEventListener("load", () => {
      if (initialLoad) {
        initialLoad = false;
        return;
      }
      const error = new Error("Extension sandbox navigated away from its bootstrap");
      reportFailure(error, "sandbox.navigate");
      failLoad(error);
      dispose();
    });
    const source = new URL("extension-sandbox.html", document.baseURI);
    source.searchParams.set("token", token);
    const readyTimeout = cellMode
      ? Math.min(SANDBOX_READY_TIMEOUT_MS, cellTimeout + HOST_CELL_FALLBACK_GRACE_MS)
      : SANDBOX_READY_TIMEOUT_MS;
    const ready = new Promise<void>((resolve, reject) => {
      /** Settles the handshake and releases its listener and timer exactly once. */
      const finish = (error?: Error): void => {
        readyReject = null;
        readyCleanup?.();
        readyCleanup = null;
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };
      readyReject = finish;
      /** Resolves the handshake when this iframe, with this token, reports ready. */
      const onReady = (event: MessageEvent) => {
        if (
          event.source !== element.contentWindow ||
          event.data?.type !== "redux-sandbox-ready" ||
          event.data?.token !== token
        ) {
          return;
        }
        finish();
      };
      window.addEventListener("message", onReady);
      readyCleanup = () => {
        window.removeEventListener("message", onReady);
        window.clearTimeout(readyTimer);
      };
      readyTimer = window.setTimeout(() => {
        const error = new Error("Extension sandbox did not become ready");
        if (cellMode) {
          error.name = "TimeoutError";
        }
        finish(error);
      }, readyTimeout);
    });
    element.src = source.href;
    document.body.append(element);
    try {
      await ready;
      window.clearTimeout(readyTimer);
      const channel = new MessageChannel();
      port = channel.port1;
      const inboundDispatcher = createSandboxMessageDispatcher<SandboxPayload>({
        isDisposed: () => disposed,
        handleMessage,
        rejectBackpressure: (message, limit) => {
          const error = new Error(`Extension sandbox concurrent request limit exceeded: ${limit}`);
          if (message.type === "rpc") {
            respond(Number(message.id), false, undefined, error);
          } else {
            reportFailure(error, "sandbox.backpressure");
          }
        },
        reportFailure,
      });
      port.onmessage = (event) => {
        if (disposed) {
          return;
        }
        // Dispatch inbound frames concurrently under a fixed request cap so
        // blocking host dialogs or re-entrant calls never starve nested RPCs
        // or replies while preventing unbounded inbound concurrency.
        inboundDispatcher.receive(event.data as SandboxPayload);
      };
      port.start();
      element.contentWindow?.postMessage({ type: "redux-sandbox-init", token }, "*", [
        channel.port2,
      ]);
      if (cellMode) {
        cellTimer = window.setTimeout(() => {
          const resolve = cellResolve;
          cellResolve = null;
          resolve?.({
            ok: false,
            logs: [...cellLogs],
            error: {
              name: "TimeoutError",
              message: `Code cell execution timed out after ${cellTimeout} ms`,
            },
            durationMs: cellTimeout,
            truncated: true,
          });
          dispose();
        }, cellTimeout + HOST_CELL_FALLBACK_GRACE_MS);
      } else {
        loadTimer = window.setTimeout(() => {
          failLoad(new Error("Extension sandbox activation timed out"));
        }, SANDBOX_LOAD_TIMEOUT_MS);
      }
      send({
        type: "load",
        source: input.source,
        ...(cellMode ? { workerSource: EXTENSION_WORKER_SOURCE } : {}),
        manifest: input.manifest,
        translations: input.translations,
        language: getLanguage(),
        version: BUILD_APP_VERSION,
        capabilities: input.manifest.capabilities ?? [],
        limits: EXTENSION_TIMER_LIMITS,
        ...(cellMode ? { mode: "cell", input: input.input, timeoutMs: cellTimeout } : {}),
      });
      if (cellMode) {
        loading = false;
        return;
      }
      await loaded;
    } catch (error) {
      dispose();
      throw error;
    }
  };

  return {
    start,
    dispose,
    ...(cellMode && cellResult ? { runCell: () => cellResult } : {}),
  };
}
