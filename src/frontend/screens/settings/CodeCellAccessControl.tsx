/**
 * Presents the local AI Agent onboarding card, one-click MCP JSON and Agent
 * prompt copy actions, a collapsed-by-default disclosure for manual loopback
 * endpoints, a persisted prompt editor modal, and a shortcut to the 17
 * advanced-editing AI write permissions.
 *
 * The prompt modal persists user edits in `code-cell-custom-prompt`, supports
 * copying either the saved custom prompt or the active modal draft, and offers
 * one-click reset back to the default template.
 */
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { CODE_CELL_CUSTOM_PROMPT_KEY, CODE_EXECUTION_KEY } from "../../../core/codecell/enabled.ts";
import { isDesktop } from "../../../core/platform/environment.ts";
import {
  browserDevPorts,
  DEFAULT_RUNTIME_PORTS,
  getRuntimePorts,
} from "../../../core/platform/runtimePorts.ts";
import { aiEditingFeatureEnabledCount } from "../../../core/settings/editingAiAccess.ts";
import { EDITING_FEATURES } from "../../../core/settings/editingFeatureKeys.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../../core/state/preferences.ts";
import { values } from "../../../core/state/values.ts";
import { subscribeRuntimePorts } from "../../platform/desktop/runtimePorts.ts";
import type { MessageKey } from "../../../i18n/index.ts";
import { useTranslation } from "../../../i18n/react.ts";
import { Button } from "../../../design/components/button/Button.tsx";
import { IconButton } from "../../../design/components/button/IconButton.tsx";
import { Card } from "../../../design/components/card/Card.tsx";
import { Disclosure } from "../../../design/components/disclosure/Disclosure.tsx";
import { Icon } from "../../../design/components/icon/Icon.tsx";
import { Textarea } from "../../../design/components/input/Textarea.tsx";
import { Modal } from "../../../design/components/modal/Modal.tsx";
import { showToast } from "../../../design/patterns/ToastHost.tsx";
import { openSettings } from "./settingsWindowController.ts";
import { useSetting } from "./useSetting.ts";
import { registerSettingControl } from "./settingsContributions.ts";

const subscribeSettingsPreferences = (listener: () => void): (() => void) =>
  preferences.subscribe(PREFERENCE_SECTIONS.settings, listener);

/** Stable identifier for each loopback endpoint exposed to external AI Agents. */
export type CodeCellEndpointId = "guide" | "run" | "frame" | "frameData" | "mcp";

/** One manual loopback endpoint row rendered inside the advanced disclosure. */
export interface CodeCellEndpointItem {
  readonly id: CodeCellEndpointId;
  readonly labelKey: MessageKey;
  readonly url: string;
}

/** Complete set of active loopback AI/MCP URLs derived from the bound AI port. */
export interface CodeCellEndpoints {
  readonly origin: string;
  readonly guide: string;
  readonly run: string;
  readonly frame: string;
  readonly frameData: string;
  readonly mcp: string;
  readonly items: readonly CodeCellEndpointItem[];
}

const ONBOARDING_STEPS: readonly {
  readonly index: number;
  readonly titleKey: MessageKey;
  readonly detailKey: MessageKey;
}[] = [
  {
    index: 1,
    titleKey: "settings.codeCell.onboarding.step1.title",
    detailKey: "settings.codeCell.onboarding.step1.detail",
  },
  {
    index: 2,
    titleKey: "settings.codeCell.onboarding.step2.title",
    detailKey: "settings.codeCell.onboarding.step2.detail",
  },
  {
    index: 3,
    titleKey: "settings.codeCell.onboarding.step3.title",
    detailKey: "settings.codeCell.onboarding.step3.detail",
  },
];

/**
 * Derive all loopback Code Cell and MCP URLs from `aiPort`.
 *
 * Falls back to `DEFAULT_RUNTIME_PORTS.aiPort` if `aiPort` is not a valid TCP
 * port integer in `1..65535`.
 */
export function buildCodeCellEndpoints(aiPort: number): CodeCellEndpoints {
  const safePort =
    Number.isInteger(aiPort) && aiPort >= 1 && aiPort <= 65535
      ? aiPort
      : DEFAULT_RUNTIME_PORTS.aiPort;
  const origin = `http://127.0.0.1:${safePort}`;
  const guide = `${origin}/api/cell/guide`;
  const run = `${origin}/api/cell/run`;
  const frame = `${origin}/api/cell/frame`;
  const frameData = `${origin}/api/cell/frame-data`;
  const mcp = `${origin}/mcp`;
  return {
    origin,
    guide,
    run,
    frame,
    frameData,
    mcp,
    items: [
      { id: "guide", labelKey: "settings.codeCell.cellGuide", url: guide },
      { id: "run", labelKey: "settings.codeCell.cellRun", url: run },
      { id: "frame", labelKey: "settings.codeCell.cellFrame", url: frame },
      { id: "frameData", labelKey: "settings.codeCell.cellFrameData", url: frameData },
      { id: "mcp", labelKey: "settings.codeCell.mcpEndpoint", url: mcp },
    ],
  };
}

/**
 * Build a ready-to-paste `mcpServers` JSON snippet targeting the active
 * Streamable HTTP `/mcp` endpoint.
 *
 * Falls back to the default loopback `/mcp` URL if `mcpEndpoint` is empty or
 * whitespace-only.
 */
export function buildMcpConfigJson(mcpEndpoint: string): string {
  const normalizedEndpoint =
    mcpEndpoint.trim() || buildCodeCellEndpoints(DEFAULT_RUNTIME_PORTS.aiPort).mcp;
  return JSON.stringify(
    {
      mcpServers: {
        "rpe-redux": {
          type: "http",
          url: normalizedEndpoint,
        },
      },
    },
    null,
    2,
  );
}

/**
 * Normalize a custom prompt draft before persistence: empty, whitespace-only,
 * or default-identical drafts collapse to `""` so the dynamic default template
 * stays active across port changes and updates.
 */
export function normalizeCustomPrompt(draft: string, defaultPrompt: string): string {
  return draft === defaultPrompt || !draft.trim() ? "" : draft;
}

/** Return the persisted custom prompt when non-blank, otherwise `defaultPrompt`. */
export function resolveEffectivePrompt(savedPrompt: string, defaultPrompt: string): string {
  return savedPrompt.trim().length > 0 ? savedPrompt : defaultPrompt;
}

/** Persist a custom AI prompt draft into `code-cell-custom-prompt` and return the stored value. */
export function persistCustomPrompt(draft: string, defaultPrompt: string): string {
  const normalized = normalizeCustomPrompt(draft, defaultPrompt);
  if (values.byId.has(CODE_CELL_CUSTOM_PROMPT_KEY)) {
    if (normalized) {
      values.byId.setUser(CODE_CELL_CUSTOM_PROMPT_KEY, normalized);
    } else {
      values.byId.reset(CODE_CELL_CUSTOM_PROMPT_KEY, "");
    }
  }
  return normalized;
}

/** Clear `code-cell-custom-prompt` back to the dynamic default template. */
export function resetPersistedCustomPrompt(): void {
  if (values.byId.has(CODE_CELL_CUSTOM_PROMPT_KEY)) {
    values.byId.reset(CODE_CELL_CUSTOM_PROMPT_KEY, "");
  }
}

/** Narrow an arbitrary active-element handle to one that supports `.focus()`. */
function isFocusableElement(value: unknown): value is { focus(): void } {
  return (
    typeof value === "object" &&
    value !== null &&
    "focus" in value &&
    typeof (value as { focus: unknown }).focus === "function"
  );
}

/**
 * Write plain text to the clipboard, falling back to an off-screen selection
 * copy when the async Clipboard API is unavailable or denied by the host.
 */
export async function writeClipboardText(
  text: string,
  clipboard: Pick<Clipboard, "writeText"> | undefined = typeof navigator !== "undefined"
    ? navigator.clipboard
    : undefined,
  fallbackDocument: Pick<
    Document,
    "activeElement" | "body" | "createElement" | "execCommand"
  > | null = typeof document !== "undefined" ? document : null,
): Promise<boolean> {
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // Some hosts deny async clipboard-write without a trusted gesture; fall
      // through to the off-screen selection copy below.
    }
  }
  if (!fallbackDocument?.body || typeof fallbackDocument.execCommand !== "function") {
    return false;
  }
  const previous = fallbackDocument.activeElement;
  const previousFocusable = isFocusableElement(previous) ? previous : null;
  const area = fallbackDocument.createElement("textarea");
  area.className = "code-cell-copy-sink";
  area.value = text;
  area.readOnly = true;
  area.tabIndex = -1;
  area.setAttribute("aria-hidden", "true");
  fallbackDocument.body.append(area);
  area.select();
  let copied: boolean;
  try {
    copied = fallbackDocument.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    area.remove();
    previousFocusable?.focus();
  }
  return copied;
}

/** Show the external AI Agent onboarding card, copy actions, and collapsible manual endpoints. */
export function CodeCellAccessControl() {
  const { t } = useTranslation();
  const codeEnabled = useSetting(CODE_EXECUTION_KEY, false);
  const savedPrompt = useSetting(CODE_CELL_CUSTOM_PROMPT_KEY, "");
  const allowedFeatureCount = useSyncExternalStore(
    subscribeSettingsPreferences,
    aiEditingFeatureEnabledCount,
    aiEditingFeatureEnabledCount,
  );
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptDraft, setPromptDraft] = useState("");
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<number | null>(null);
  const activePorts = useSyncExternalStore(subscribeRuntimePorts, getRuntimePorts, getRuntimePorts);
  const endpoints = buildCodeCellEndpoints(activePorts.aiPort);
  const mcpConfigJson = buildMcpConfigJson(endpoints.mcp);

  // Focus the editor when the dialog opens so a paste shortcut targets the
  // draft instead of the dialog chrome.
  useLayoutEffect(() => {
    if (promptOpen) {
      promptRef.current?.focus();
    }
  }, [promptOpen]);

  // Let the editor follow its wrapped content up to the CSS max-height. The
  // observer re-fits it when the modal or window width changes; the border
  // delta keeps `scrollHeight` from clipping the last line in a border-box.
  useLayoutEffect(() => {
    const area = promptRef.current;
    if (!area) {
      return;
    }
    const fit = () => {
      area.style.height = "auto";
      area.style.height = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`;
      if (caretRef.current !== null) {
        const caret = caretRef.current;
        caretRef.current = null;
        area.focus();
        area.setSelectionRange(caret, caret);
      }
    };
    fit();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    let width = area.clientWidth;
    const observer = new ResizeObserver(() => {
      // Height changes are our own output; only a new available width changes
      // the wrapped line count and needs another fit.
      if (area.clientWidth !== width) {
        width = area.clientWidth;
        fit();
      }
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [promptDraft, promptOpen]);

  if (!isDesktop() && !browserDevPorts()) {
    return <p className="redux-field-description">{t("settings.codeCell.desktopOnly")}</p>;
  }

  const defaultPrompt = t("settings.codeCell.aiPrompt", {
    guide: endpoints.guide,
    run: endpoints.run,
    frame: endpoints.frame,
    frameData: endpoints.frameData,
    mcp: endpoints.mcp,
  });
  const effectivePrompt = resolveEffectivePrompt(savedPrompt, defaultPrompt);
  const toastSource = t("settings.field.code-cell-access.label");

  /** Copy one text payload and report the result on the shared toast stack. */
  const copyText = (text: string, successMessage: string, failureMessage: string) => {
    void writeClipboardText(text).then((copied) => {
      showToast({
        message: copied ? successMessage : failureMessage,
        level: copied ? undefined : "error",
        source: toastSource,
      });
    });
  };

  /** Copy either the saved custom prompt or the active modal draft. */
  const copyPrompt = (text: string) => {
    copyText(
      text,
      t("settings.codeCell.copyPromptSuccess"),
      t("settings.codeCell.copyPromptFailed"),
    );
  };

  /** Copy the ready-to-paste `mcpServers` JSON snippet. */
  const copyMcpConfig = () => {
    copyText(
      mcpConfigJson,
      t("settings.codeCell.copyMcpConfigSuccess"),
      t("settings.codeCell.copyMcpConfigFailed"),
    );
  };

  /** Copy one manual endpoint URL from the advanced disclosure. */
  const copyEndpoint = (endpoint: CodeCellEndpointItem) => {
    const label = t(endpoint.labelKey);
    copyText(
      endpoint.url,
      t("settings.codeCell.copyEndpointSuccess", { label }),
      t("settings.codeCell.copyEndpointFailed", { label }),
    );
  };

  /** Replace the draft's selection with plain text and place the caret after it. */
  const insertPromptText = (text: string) => {
    const area = promptRef.current;
    const start = area?.selectionStart ?? promptDraft.length;
    const end = area?.selectionEnd ?? start;
    caretRef.current = start + text.length;
    setPromptDraft(`${promptDraft.slice(0, start)}${text}${promptDraft.slice(end)}`);
  };

  /** Open the editor seeded with the persisted custom prompt or the default template. */
  const editPrompt = () => {
    setPromptDraft(effectivePrompt);
    setPromptOpen(true);
  };

  /** Persist the current draft into `code-cell-custom-prompt`. */
  const savePrompt = () => {
    persistCustomPrompt(promptDraft, defaultPrompt);
    showToast({
      message: t("settings.codeCell.promptSaved"),
      source: toastSource,
    });
    setPromptOpen(false);
  };

  /** Restore the default template in both the editor draft and persisted setting. */
  const resetPrompt = () => {
    setPromptDraft(defaultPrompt);
    resetPersistedCustomPrompt();
    showToast({
      message: t("settings.codeCell.promptResetSuccess"),
      source: toastSource,
    });
  };

  return (
    <>
      <div className="code-cell-access">
        <div className="code-cell-access-header">
          <span className="code-cell-access-title">
            {t("settings.field.code-cell-access.label")}
          </span>
          {codeEnabled && <code className="code-cell-access-origin">{endpoints.origin}</code>}
        </div>

        <Card
          as="section"
          tone="muted"
          className="code-cell-onboarding"
          data-code-cell-onboarding=""
        >
          <div className="code-cell-onboarding-head">
            <span className="code-cell-onboarding-title">
              <Icon name="bot" size={18} className="code-cell-onboarding-icon" aria-hidden="true" />
              <span>{t("settings.codeCell.onboarding.title")}</span>
            </span>
            <p className="code-cell-onboarding-description">
              {t("settings.codeCell.onboarding.description")}
            </p>
          </div>

          <ol className="code-cell-onboarding-steps">
            {ONBOARDING_STEPS.map((step) => (
              <li
                className="code-cell-onboarding-step"
                key={step.index}
                data-onboarding-step={step.index}
              >
                <span className="code-cell-onboarding-step-index" aria-hidden="true">
                  {step.index}
                </span>
                <div className="code-cell-onboarding-step-body">
                  <span className="code-cell-onboarding-step-title">{t(step.titleKey)}</span>
                  <p className="code-cell-onboarding-step-detail">{t(step.detailKey)}</p>
                </div>
              </li>
            ))}
          </ol>

          {codeEnabled ? (
            <>
              <div className="code-cell-onboarding-actions">
                <Button
                  variant="solid"
                  iconText
                  data-action="mcp-config-copy"
                  onClick={copyMcpConfig}
                >
                  <Icon name="copy" size={16} aria-hidden="true" />
                  {t("settings.codeCell.copyMcpConfig")}
                </Button>
                <Button
                  variant="outlined"
                  iconText
                  data-action="prompt-copy"
                  onClick={() => copyPrompt(effectivePrompt)}
                >
                  <Icon name="clipboard" size={16} aria-hidden="true" />
                  {t("settings.codeCell.copyPrompt")}
                </Button>
                <Button variant="ghost" iconText data-action="prompt-edit" onClick={editPrompt}>
                  <Icon name="pencil" size={16} aria-hidden="true" />
                  {t("settings.codeCell.promptEdit")}
                </Button>
              </div>

              <div className="code-cell-mcp-preview">
                <span className="code-cell-mcp-label">
                  {t("settings.codeCell.mcpConfigPreviewLabel")}
                </span>
                <pre className="code-cell-mcp-json" data-code-cell-mcp-json="">
                  <code>{mcpConfigJson}</code>
                </pre>
                <p className="code-cell-mcp-stdio-note">{t("settings.codeCell.stdioNote")}</p>
              </div>
            </>
          ) : (
            <p className="code-cell-disabled-note">{t("settings.codeCell.nothingEnabled")}</p>
          )}
        </Card>

        {codeEnabled && (
          <>
            <Disclosure
              className="code-cell-advanced"
              summaryClassName="code-cell-advanced-summary"
              data-code-cell-advanced=""
              summary={
                <>
                  <Icon
                    name="chevronRight"
                    size={14}
                    className="code-cell-advanced-chevron"
                    aria-hidden="true"
                  />
                  <span>{t("settings.codeCell.advancedEndpoints.title")}</span>
                  <span className="code-cell-advanced-count">
                    {t("settings.codeCell.advancedEndpoints.count", {
                      count: endpoints.items.length,
                    })}
                  </span>
                </>
              }
            >
              <div className="code-cell-advanced-body">
                <p className="code-cell-advanced-description">
                  {t("settings.codeCell.advancedEndpoints.description")}
                </p>
                <div className="code-cell-endpoint-list">
                  {endpoints.items.map((endpoint) => (
                    <div
                      className="code-cell-endpoint-row"
                      key={endpoint.id}
                      data-endpoint={endpoint.id}
                    >
                      <span className="code-cell-endpoint-label">{t(endpoint.labelKey)}</span>
                      <div className="code-cell-endpoint-value">
                        <code className="code-cell-endpoint-url" data-tip-title={endpoint.url}>
                          {endpoint.url}
                        </code>
                        <IconButton
                          icon="copy"
                          size="small"
                          variant="outlined"
                          className="code-cell-endpoint-copy"
                          data-action={`endpoint-copy-${endpoint.id}`}
                          label={t("settings.codeCell.copyEndpoint", {
                            label: t(endpoint.labelKey),
                          })}
                          onClick={() => copyEndpoint(endpoint)}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </Disclosure>

            <div className="code-cell-access-permissions">
              <span className="code-cell-access-permissions-summary">
                {t("settings.codeCell.editingPermissionsSummary", {
                  enabled: allowedFeatureCount,
                  total: EDITING_FEATURES.length,
                })}
              </span>
              <Button
                variant="outlined"
                size="sm"
                data-action="open-editing-permissions"
                onClick={() => openSettings("editor.features")}
              >
                {t("settings.codeCell.openEditingPermissions")}
              </Button>
            </div>
          </>
        )}
      </div>
      <Modal
        open={promptOpen}
        onClose={() => setPromptOpen(false)}
        priority={10}
        className="code-cell-prompt"
        label={t("settings.codeCell.promptTitle")}
        actions={
          <>
            <Button variant="outlined" data-action="prompt-reset" onClick={resetPrompt}>
              {t("settings.codeCell.promptReset")}
            </Button>
            <Button
              variant="outlined"
              data-action="prompt-copy-draft"
              disabled={!promptDraft.trim()}
              onClick={() => copyPrompt(promptDraft)}
            >
              {t("settings.codeCell.promptCopyDraft")}
            </Button>
            <Button
              variant="outlined"
              data-action="prompt-close"
              onClick={() => setPromptOpen(false)}
            >
              {t("common.action.close")}
            </Button>
            <Button variant="solid" data-action="prompt-save" onClick={savePrompt}>
              {t("common.action.save")}
            </Button>
          </>
        }
      >
        <Textarea
          ref={promptRef}
          className="code-cell-prompt-text"
          aria-label={t("settings.codeCell.promptTitle")}
          rows={12}
          value={promptDraft}
          spellCheck={false}
          onChange={(event) => setPromptDraft(event.target.value)}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text");
            if (!text) {
              return;
            }
            event.preventDefault();
            insertPromptText(text);
          }}
        />
      </Modal>
    </>
  );
}

registerSettingControl("code-cell-access", CodeCellAccessControl);
