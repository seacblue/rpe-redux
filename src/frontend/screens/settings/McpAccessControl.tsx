/**
 * Presents the MCP onboarding card, one-click JSON and prompt copy actions,
 * the persisted prompt editor, and the shortcut to advanced AI permissions.
 *
 * The prompt modal persists user edits in the MCP custom-prompt preference,
 * supports copying either the saved or draft prompt, and resets to the default
 * template that targets the active Streamable HTTP endpoint.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { MCP_CUSTOM_PROMPT_KEY, MCP_ENABLED_KEY } from "../../../core/mcp/enabled.ts";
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
import { readMcpEndpoint } from "../../platform/mcpBridge.ts";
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
import { reportValidationIssues } from "../../../design/patterns/validationFeedback.ts";
import { openSettings } from "./settingsWindowController.ts";
import { useSetting } from "./useSetting.ts";
import { registerSettingControl } from "./settingsContributions.ts";

const subscribeSettingsPreferences = (listener: () => void): (() => void) =>
  preferences.subscribe(PREFERENCE_SECTIONS.settings, listener);

/** Stable identifier for the fixed loopback MCP endpoint. */
export type McpEndpointId = "mcp";

/** One manual loopback endpoint row rendered inside the advanced disclosure. */
export interface McpEndpointItem {
  readonly id: McpEndpointId;
  readonly labelKey: MessageKey;
  readonly url: string;
}

/** Active Streamable HTTP MCP endpoint derived from the bound AI port. */
export interface McpEndpoints {
  readonly origin: string;
  readonly mcp: string;
  readonly items: readonly McpEndpointItem[];
}

const ONBOARDING_STEPS: readonly {
  readonly index: number;
  readonly titleKey: MessageKey;
  readonly detailKey: MessageKey;
}[] = [
  {
    index: 1,
    titleKey: "settings.mcp.onboarding.step1.title",
    detailKey: "settings.mcp.onboarding.step1.detail",
  },
  {
    index: 2,
    titleKey: "settings.mcp.onboarding.step2.title",
    detailKey: "settings.mcp.onboarding.step2.detail",
  },
  {
    index: 3,
    titleKey: "settings.mcp.onboarding.step3.title",
    detailKey: "settings.mcp.onboarding.step3.detail",
  },
];

/**
 * Derive the MCP endpoint from `aiPort`.
 *
 * Falls back to `DEFAULT_RUNTIME_PORTS.aiPort` if `aiPort` is not a valid TCP
 * port integer in `1..65535`.
 */
export function buildMcpEndpoints(aiPort: number): McpEndpoints {
  const safePort =
    Number.isInteger(aiPort) && aiPort >= 1 && aiPort <= 65535
      ? aiPort
      : DEFAULT_RUNTIME_PORTS.aiPort;
  const origin = `http://127.0.0.1:${safePort}`;
  const mcp = `${origin}/mcp`;
  return {
    origin,
    mcp,
    items: [{ id: "mcp", labelKey: "settings.mcp.mcpEndpoint", url: mcp }],
  };
}

/**
 * Build a ready-to-paste `mcpServers` JSON snippet targeting the active
 * Streamable HTTP `/mcp` endpoint.
 */
export function buildMcpConfigJson(mcpEndpoint: string, clientToken?: string): string {
  const normalizedEndpoint =
    mcpEndpoint.trim() || buildMcpEndpoints(DEFAULT_RUNTIME_PORTS.aiPort).mcp;
  const token = clientToken?.trim();
  return JSON.stringify(
    {
      mcpServers: {
        "rpe-redux": {
          type: "http",
          url: normalizedEndpoint,
          ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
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

/** Persist a custom prompt draft and return the stored value. */
export function persistCustomPrompt(draft: string, defaultPrompt: string): string {
  const normalized = normalizeCustomPrompt(draft, defaultPrompt);
  if (values.byId.has(MCP_CUSTOM_PROMPT_KEY)) {
    if (normalized) {
      values.byId.setUser(MCP_CUSTOM_PROMPT_KEY, normalized);
    } else {
      values.byId.reset(MCP_CUSTOM_PROMPT_KEY, "");
    }
  }
  return normalized;
}

/** Clear the persisted prompt back to the dynamic default template. */
export function resetPersistedCustomPrompt(): void {
  if (values.byId.has(MCP_CUSTOM_PROMPT_KEY)) {
    values.byId.reset(MCP_CUSTOM_PROMPT_KEY, "");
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
  area.className = "mcp-copy-sink";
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

/** Show the external AI Agent onboarding card, copy actions, and manual endpoint. */
export function McpAccessControl() {
  const { t } = useTranslation();
  const mcpEnabled = useSetting(MCP_ENABLED_KEY, false);
  const savedPrompt = useSetting(MCP_CUSTOM_PROMPT_KEY, "");
  const allowedFeatureCount = useSyncExternalStore(
    subscribeSettingsPreferences,
    aiEditingFeatureEnabledCount,
    aiEditingFeatureEnabledCount,
  );
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptDraft, setPromptDraft] = useState("");
  const promptIncomplete = promptDraft.trim() === "";
  /** Credential read result keyed by origin; null token means unavailable. */
  const [clientCredential, setClientCredential] = useState<{
    readonly origin: string;
    readonly token: string | null;
  } | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const promptCopyRef = useRef<HTMLButtonElement>(null);
  const promptSaveRef = useRef<HTMLButtonElement>(null);
  const caretRef = useRef<number | null>(null);
  const activePorts = useSyncExternalStore(subscribeRuntimePorts, getRuntimePorts, getRuntimePorts);
  const endpoints = buildMcpEndpoints(activePorts.aiPort);
  const clientToken =
    mcpEnabled && clientCredential?.origin === endpoints.origin
      ? clientCredential.token
      : undefined;
  const mcpConfigJson = clientToken ? buildMcpConfigJson(endpoints.mcp, clientToken) : null;

  useEffect(() => {
    if (!mcpEnabled) {
      return;
    }
    let cancelled = false;
    const origin = endpoints.origin;
    void readMcpEndpoint(endpoints.origin).then(
      (endpoint) => {
        if (!cancelled) {
          setClientCredential({ origin, token: endpoint?.clientToken ?? null });
        }
      },
      () => {
        if (!cancelled) {
          setClientCredential({ origin, token: null });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [mcpEnabled, endpoints.origin]);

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
    return <p className="redux-field-description">{t("settings.mcp.desktopOnly")}</p>;
  }

  const defaultPrompt = t("settings.mcp.aiPrompt", { mcp: endpoints.mcp });
  const effectivePrompt = resolveEffectivePrompt(savedPrompt, defaultPrompt);
  const toastSource = t("settings.field.mcp-access.label");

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
    copyText(text, t("settings.mcp.copyPromptSuccess"), t("settings.mcp.copyPromptFailed"));
  };

  /** Copy the ready-to-paste `mcpServers` JSON snippet. */
  const copyMcpConfig = () => {
    if (!mcpConfigJson) {
      return;
    }
    copyText(
      mcpConfigJson,
      t("settings.mcp.copyMcpConfigSuccess"),
      t("settings.mcp.copyMcpConfigFailed"),
    );
  };

  /** Copy the manual endpoint URL from the advanced disclosure. */
  const copyEndpoint = (endpoint: McpEndpointItem) => {
    const label = t(endpoint.labelKey);
    copyText(
      endpoint.url,
      t("settings.mcp.copyEndpointSuccess", { label }),
      t("settings.mcp.copyEndpointFailed", { label }),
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

  /** Persist the current draft into the MCP custom-prompt preference. */
  const savePrompt = () => {
    if (!promptDraft.trim()) {
      reportValidationIssues(promptSaveRef.current, [
        {
          control: promptRef.current,
          message: t("settings.mcp.promptSaveRequired"),
        },
      ]);
      return;
    }
    persistCustomPrompt(promptDraft, defaultPrompt);
    showToast({
      message: t("settings.mcp.promptSaved"),
      source: toastSource,
    });
    setPromptOpen(false);
  };

  /** Restore the default template in both the editor draft and persisted setting. */
  const resetPrompt = () => {
    setPromptDraft(defaultPrompt);
    resetPersistedCustomPrompt();
    showToast({
      message: t("settings.mcp.promptResetSuccess"),
      source: toastSource,
    });
  };

  return (
    <>
      <div className="mcp-access">
        <div className="mcp-access-header">
          <span className="mcp-access-title">{t("settings.field.mcp-access.label")}</span>
          {mcpEnabled && <code className="mcp-access-origin">{endpoints.origin}</code>}
        </div>

        <Card as="section" tone="muted" className="mcp-onboarding" data-mcp-onboarding="">
          <div className="mcp-onboarding-head">
            <span className="mcp-onboarding-title">
              <Icon name="bot" size={18} className="mcp-onboarding-icon" aria-hidden="true" />
              <span>{t("settings.mcp.onboarding.title")}</span>
            </span>
            <p className="mcp-onboarding-description">{t("settings.mcp.onboarding.description")}</p>
          </div>

          <ol className="mcp-onboarding-steps">
            {ONBOARDING_STEPS.map((step) => (
              <li
                className="mcp-onboarding-step"
                key={step.index}
                data-onboarding-step={step.index}
              >
                <span className="mcp-onboarding-step-index" aria-hidden="true">
                  {step.index}
                </span>
                <div className="mcp-onboarding-step-body">
                  <span className="mcp-onboarding-step-title">{t(step.titleKey)}</span>
                  <p className="mcp-onboarding-step-detail">{t(step.detailKey)}</p>
                </div>
              </li>
            ))}
          </ol>

          {mcpEnabled && mcpConfigJson ? (
            <>
              <div className="mcp-onboarding-actions">
                <Button
                  variant="solid"
                  iconText
                  data-action="mcp-config-copy"
                  onClick={copyMcpConfig}
                >
                  <Icon name="copy" size={16} aria-hidden="true" />
                  {t("settings.mcp.copyMcpConfig")}
                </Button>
                <Button
                  variant="outlined"
                  iconText
                  data-action="prompt-copy"
                  onClick={() => copyPrompt(effectivePrompt)}
                >
                  <Icon name="clipboard" size={16} aria-hidden="true" />
                  {t("settings.mcp.copyPrompt")}
                </Button>
                <Button variant="ghost" iconText data-action="prompt-edit" onClick={editPrompt}>
                  <Icon name="pencil" size={16} aria-hidden="true" />
                  {t("settings.mcp.promptEdit")}
                </Button>
              </div>

              <div className="mcp-config-preview">
                <span className="mcp-config-label">{t("settings.mcp.mcpConfigPreviewLabel")}</span>
                <pre className="mcp-config-json" data-mcp-config-json="">
                  <code>{mcpConfigJson}</code>
                </pre>
                <p className="mcp-stdio-note">{t("settings.mcp.mcpAuthNote")}</p>
                <p className="mcp-stdio-note">{t("settings.mcp.stdioNote")}</p>
              </div>
            </>
          ) : mcpEnabled ? (
            <p className="mcp-disabled-note">
              {t(
                clientToken === null
                  ? "settings.mcp.clientTokenUnavailable"
                  : "settings.mcp.clientTokenLoading",
              )}
            </p>
          ) : (
            <p className="mcp-disabled-note">{t("settings.mcp.nothingEnabled")}</p>
          )}
        </Card>

        {mcpEnabled && (
          <>
            <Disclosure
              className="mcp-advanced"
              summaryClassName="mcp-advanced-summary"
              data-mcp-advanced=""
              summary={
                <>
                  <Icon
                    name="chevronRight"
                    size={14}
                    className="mcp-advanced-chevron"
                    aria-hidden="true"
                  />
                  <span>{t("settings.mcp.advancedEndpoints.title")}</span>
                </>
              }
            >
              <div className="mcp-advanced-body">
                <p className="mcp-advanced-description">
                  {t("settings.mcp.advancedEndpoints.description")}
                </p>
                <div className="mcp-endpoint-list">
                  {endpoints.items.map((endpoint) => (
                    <div className="mcp-endpoint-row" key={endpoint.id} data-endpoint={endpoint.id}>
                      <span className="mcp-endpoint-label">{t(endpoint.labelKey)}</span>
                      <div className="mcp-endpoint-value">
                        <code className="mcp-endpoint-url" data-tip-title={endpoint.url}>
                          {endpoint.url}
                        </code>
                        <IconButton
                          icon="copy"
                          size="small"
                          variant="outlined"
                          className="mcp-endpoint-copy"
                          data-action={`endpoint-copy-${endpoint.id}`}
                          label={t("settings.mcp.copyEndpoint", {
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

            <div className="mcp-access-permissions">
              <span className="mcp-access-permissions-summary">
                {t("settings.mcp.editingPermissionsSummary", {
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
                {t("settings.mcp.openEditingPermissions")}
              </Button>
            </div>
          </>
        )}
      </div>
      <Modal
        open={promptOpen}
        onClose={() => setPromptOpen(false)}
        priority={10}
        className="mcp-prompt"
        label={t("settings.mcp.promptTitle")}
        actions={
          <>
            <Button variant="outlined" data-action="prompt-reset" onClick={resetPrompt}>
              {t("settings.mcp.promptReset")}
            </Button>
            <Button
              ref={promptCopyRef}
              variant="outlined"
              data-action="prompt-copy-draft"
              data-validation-state={promptIncomplete ? "incomplete" : undefined}
              onClick={() => {
                if (!promptDraft.trim()) {
                  reportValidationIssues(promptCopyRef.current, [
                    {
                      control: promptRef.current,
                      message: t("settings.mcp.promptRequired"),
                    },
                  ]);
                  return;
                }
                copyPrompt(promptDraft);
              }}
            >
              {t("settings.mcp.promptCopyDraft")}
            </Button>
            <Button
              variant="outlined"
              data-action="prompt-close"
              onClick={() => setPromptOpen(false)}
            >
              {t("common.action.close")}
            </Button>
            <Button
              ref={promptSaveRef}
              variant="solid"
              data-action="prompt-save"
              data-validation-state={promptIncomplete ? "incomplete" : undefined}
              onClick={savePrompt}
            >
              {t("common.action.save")}
            </Button>
          </>
        }
      >
        <Textarea
          ref={promptRef}
          className="mcp-prompt-text"
          aria-label={t("settings.mcp.promptTitle")}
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

registerSettingControl("mcp-access", McpAccessControl);
