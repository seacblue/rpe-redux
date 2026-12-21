/**
 * Presents the MCP onboarding card and its one-click config copy action. The
 * prompt and manual endpoint surfaces stay internal to the connection details.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { MCP_CUSTOM_PROMPT_KEY, MCP_ENABLED_KEY } from "../../../core/mcp/enabled.ts";
import { isDesktop } from "../../../core/platform/environment.ts";
import {
  browserDevPorts,
  DEFAULT_RUNTIME_PORTS,
  getRuntimePorts,
} from "../../../core/platform/runtimePorts.ts";
import { values } from "../../../core/state/values.ts";
import { subscribeRuntimePorts } from "../../platform/desktop/runtimePorts.ts";
import { readMcpEndpoint } from "../../platform/mcpBridge.ts";
import type { MessageKey } from "../../../i18n/index.ts";
import { useTranslation } from "../../../i18n/react.ts";
import { Button } from "../../../design/components/button/Button.tsx";
import { Card } from "../../../design/components/card/Card.tsx";
import { Icon } from "../../../design/components/icon/Icon.tsx";
import { showToast } from "../../../design/patterns/ToastHost.tsx";
import { useSetting } from "./useSetting.ts";
import { registerSettingControl } from "./settingsContributions.ts";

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
  /** Credential read result keyed by origin; null token means unavailable. */
  const [clientCredential, setClientCredential] = useState<{
    readonly origin: string;
    readonly token: string | null;
  } | null>(null);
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

  if (!isDesktop() && !browserDevPorts()) {
    return <p className="redux-field-description">{t("settings.mcp.desktopOnly")}</p>;
  }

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

  return (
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
            <li className="mcp-onboarding-step" key={step.index} data-onboarding-step={step.index}>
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
          <div className="mcp-onboarding-actions">
            <Button variant="solid" iconText data-action="mcp-config-copy" onClick={copyMcpConfig}>
              <Icon name="copy" size={16} aria-hidden="true" />
              {t("settings.mcp.copyMcpConfig")}
            </Button>
          </div>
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
    </div>
  );
}

registerSettingControl("mcp-access", McpAccessControl);
