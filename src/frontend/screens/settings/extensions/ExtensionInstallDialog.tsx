/**
 * The confirmation surface for installing an Extension from GitHub.
 *
 * Resolving a link only reads files. The dialog shows the package name, author,
 * description, version, engine range, capabilities, and file list. The review
 * also lists every declared capability in order. The single Add/Allow action
 * installs, enables, and approves the package as one decision.
 */
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../../../../design/components/button/Button.tsx";
import { Input } from "../../../../design/components/input/Input.tsx";
import { Modal } from "../../../../design/components/modal/Modal.tsx";
import { FieldRow } from "../../../../design/components/field/FieldRow.tsx";
import { useTranslation } from "../../../../i18n/react.ts";
import type { ExtensionCapability } from "../../../../core/extensions/capabilities.ts";
import { consentRowsFor } from "../../../../core/extensions/capabilityCatalog.ts";
import {
  asExtensionInstallFailure,
  manifestEngineRequirement,
  type ExtensionInstallFailure,
} from "../../../../core/extensions/install.ts";
import {
  installResolvedExtension,
  manifestDescription,
  resolveGitHubExtension,
  resolveLocalExtension,
  resolveLocalExtensionFile,
  type ResolvedExtensionPackage,
} from "../../../platform/extensionInstaller.ts";
import { ExtensionInstallError } from "./ExtensionInstallError.tsx";
import { utf8ByteLength } from "../../../../core/utils/text.ts";
import { reportValidationIssues } from "../../../../design/patterns/validationFeedback.ts";

/** Inputs for the GitHub install dialog, including marketplace fallbacks. */
export interface ExtensionInstallDialogProps {
  /** Pre-filled GitHub link, used by a marketplace entry. */
  initialSource?: string;
  /** A local folder or ZIP to review immediately, used by a package drop or ZIP picker. */
  initialLocalPath?: string;
  /** A browser-selected ZIP to review immediately. */
  initialLocalFile?: File;
  /** Catalog author shown when the manifest omits one. */
  fallbackAuthor?: string;
  /** Catalog description shown when the manifest omits one. */
  fallbackDescription?: string;
  onClose(): void;
  onInstalled?(id: string): void;
}

/**
 * The GitHub install and consent dialog.
 *
 * The parent mounts this component only while the dialog is open, so each open
 * starts from the source it was given without a reset effect.
 */
export function ExtensionInstallDialog({
  initialSource = "",
  initialLocalPath,
  initialLocalFile,
  fallbackAuthor,
  fallbackDescription,
  onClose,
  onInstalled,
}: ExtensionInstallDialogProps) {
  const { t } = useTranslation();
  const inputId = useId();
  const [source, setSource] = useState(initialSource);
  const [resolved, setResolved] = useState<ResolvedExtensionPackage | null>(null);
  const [failure, setFailure] = useState<ExtensionInstallFailure | null>(null);
  const [busy, setBusy] = useState<"resolve" | "install" | null>(null);
  const [installedId, setInstalledId] = useState<string | null>(null);
  const [installedEnabled, setInstalledEnabled] = useState(true);
  const [autoResolving, setAutoResolving] = useState(
    initialSource.trim().length > 0 ||
      Boolean(initialLocalPath?.trim()) ||
      initialLocalFile !== undefined,
  );
  const sourceRef = useRef<HTMLInputElement>(null);
  const inspectButtonRef = useRef<HTMLButtonElement>(null);
  const resolving = busy === "resolve" || autoResolving;

  // Resolve a pre-filled source once when the dialog opens: a marketplace link
  // through the GitHub reader, or a dropped package through the local reader.
  useEffect(() => {
    const localPath = initialLocalPath?.trim();
    if (initialLocalFile) {
      let active = true;
      void resolveLocalExtensionFile(initialLocalFile).then(
        (next) => {
          if (active) {
            setSource(initialLocalFile.name);
            setResolved(next);
            setAutoResolving(false);
          }
        },
        (error: unknown) => {
          if (active) {
            setFailure(
              asExtensionInstallFailure(error, {
                code: "unknown",
                phase: "resolve",
                source: initialLocalFile.name,
                message: "Unable to read the local Extension ZIP.",
              }),
            );
            setAutoResolving(false);
          }
        },
      );
      return () => {
        active = false;
      };
    }
    if (localPath) {
      let active = true;
      void resolveLocalExtension(localPath).then(
        (next) => {
          if (active) {
            setSource(localPath);
            setResolved(next);
            setAutoResolving(false);
          }
        },
        (error: unknown) => {
          if (active) {
            setFailure(
              asExtensionInstallFailure(error, {
                code: "unknown",
                phase: "resolve",
                source: localPath,
                message: "Unable to read the local Extension package.",
              }),
            );
            setAutoResolving(false);
          }
        },
      );
      return () => {
        active = false;
      };
    }
    if (!initialSource.trim()) {
      return;
    }
    let active = true;
    void resolveGitHubExtension(initialSource).then(
      (next) => {
        if (active) {
          setResolved(next);
          setAutoResolving(false);
        }
      },
      (error: unknown) => {
        if (active) {
          setFailure(
            asExtensionInstallFailure(error, {
              code: "unknown",
              phase: "resolve",
              source: initialSource,
              message: "Unable to resolve the Extension repository.",
            }),
          );
          setAutoResolving(false);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [initialLocalFile, initialLocalPath, initialSource]);

  /** Read the repository and show the package for review. */
  const inspect = async (anchor: HTMLElement | null = null) => {
    if (
      reportValidationIssues(anchor, [
        {
          control: source.trim() ? null : sourceRef.current,
          message: t("settings.extensions.install.sourceRequired"),
        },
      ])
    ) {
      return;
    }
    setBusy("resolve");
    setFailure(null);
    setResolved(null);
    try {
      const next = await resolveGitHubExtension(source);
      setResolved(next);
    } catch (error) {
      setFailure(
        asExtensionInstallFailure(error, {
          code: "unknown",
          phase: "resolve",
          source,
          message: "Unable to resolve the Extension repository.",
        }),
      );
    } finally {
      setBusy(null);
    }
  };

  /** Install the reviewed package and report the installed id. */
  const install = async () => {
    if (!resolved) {
      return;
    }
    setBusy("install");
    setFailure(null);
    try {
      const result = await installResolvedExtension(resolved);
      setInstalledEnabled(result.enabled);
      setInstalledId(resolved.manifest.id);
      onInstalled?.(resolved.manifest.id);
    } catch (error) {
      setFailure(
        asExtensionInstallFailure(error, {
          code: "unknown",
          phase: "load",
          source: resolved.source.canonicalUrl,
          message: "Unable to install the Extension.",
        }),
      );
    } finally {
      setBusy(null);
    }
  };

  const title = installedId
    ? t("settings.extensions.install.successTitle")
    : resolved
      ? t("settings.extensions.install.reviewTitle", { name: resolved.manifest.name })
      : t("settings.extensions.install.github");

  const description = installedId
    ? t(
        installedEnabled
          ? "settings.extensions.install.success"
          : "settings.extensions.install.successDisabled",
        { id: installedId },
      )
    : resolved
      ? t("settings.extensions.install.reviewDescription")
      : undefined;

  const actions = installedId ? (
    <Button variant="solid" onClick={onClose}>
      {t("common.action.close")}
    </Button>
  ) : resolved ? (
    <>
      <Button
        variant="outlined"
        disabled={busy !== null}
        onClick={() => {
          setFailure(null);
          setResolved(null);
        }}
      >
        {t("settings.extensions.install.back")}
      </Button>
      <Button variant="solid" disabled={busy !== null} onClick={() => void install()}>
        {busy === "install"
          ? t("settings.extensions.install.installing")
          : t("settings.extensions.install.confirm")}
      </Button>
    </>
  ) : (
    <>
      <Button variant="outlined" disabled={busy !== null} onClick={onClose}>
        {t("common.action.cancel")}
      </Button>
      <Button
        ref={inspectButtonRef}
        variant="solid"
        disabled={busy !== null || autoResolving}
        data-validation-state={source.trim() === "" ? "incomplete" : undefined}
        onClick={(event) => void inspect(event.currentTarget)}
      >
        {resolving
          ? t("settings.extensions.install.inspecting")
          : t("settings.extensions.install.inspect")}
      </Button>
    </>
  );

  return (
    <Modal
      open
      onClose={onClose}
      onCancel={(event) => {
        if (busy !== null) {
          event.preventDefault();
        }
      }}
      label={title}
      description={description}
      closeButton={busy === null}
      className="redux-extension-install-dialog"
      actions={actions}
    >
      {installedId ? (
        <p className="redux-extension-install-success">
          {t("settings.extensions.install.successHint")}
        </p>
      ) : resolved ? (
        <ExtensionReview
          resolved={resolved}
          fallbackAuthor={source === initialSource ? fallbackAuthor : undefined}
          fallbackDescription={source === initialSource ? fallbackDescription : undefined}
        />
      ) : (
        <div className="redux-extension-install-form">
          <FieldRow
            layout="inline"
            htmlFor={inputId}
            label={t("settings.extensions.install.source")}
            control={
              <Input
                id={inputId}
                ref={sourceRef}
                type="text"
                value={source}
                autoComplete="off"
                spellCheck={false}
                disabled={busy !== null || autoResolving}
                onChange={(event) => setSource(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && busy === null) {
                    event.preventDefault();
                    void inspect(inspectButtonRef.current);
                  }
                }}
              />
            }
          />
          {failure && <ExtensionInstallError failure={failure} />}
        </div>
      )}
      {resolved && failure && <ExtensionInstallError failure={failure} />}
    </Modal>
  );
}

/** Review of the exact package bytes about to be installed. */
function ExtensionReview({
  resolved,
  fallbackAuthor,
  fallbackDescription,
}: {
  resolved: ResolvedExtensionPackage;
  fallbackAuthor?: string;
  fallbackDescription?: string;
}) {
  const { t } = useTranslation();
  const manifest = resolved.manifest;
  const description = manifestDescription(manifest) || fallbackDescription;
  return (
    <div className="redux-extension-install-review">
      <div className="redux-extension-install-heading">
        <div>
          <h3>{manifest.name}</h3>
          <p className="redux-extension-install-author">
            {manifest.author ?? fallbackAuthor ?? t("settings.extensions.install.unknownAuthor")}
          </p>
        </div>
        <span className="redux-extension-install-version">{manifest.version}</span>
      </div>
      <p className="redux-extension-install-description">
        {description || t("settings.extensions.install.noDescription")}
      </p>
      <dl className="redux-extension-install-facts">
        <dt>{t("settings.extensions.install.id")}</dt>
        <dd>
          <code>{manifest.id}</code>
        </dd>
        <dt>{t("settings.extensions.install.engine")}</dt>
        <dd>
          <code>
            {manifestEngineRequirement(manifest) || t("settings.extensions.install.engineMissing")}
          </code>
        </dd>
        <dt>{t("settings.extensions.install.repository")}</dt>
        <dd className="redux-extension-error-source">{resolved.source.canonicalUrl}</dd>
        <dt>{t("settings.extensions.install.commit")}</dt>
        <dd>
          <code>{resolved.commit.slice(0, 12)}</code>
        </dd>
        <dt>{t("settings.extensions.install.content")}</dt>
        <dd>
          {resolved.entryPath === null
            ? t("settings.extensions.dataOnly.label")
            : t("settings.extensions.install.codeContent")}
        </dd>
      </dl>
      <ExtensionConsent capabilities={manifest.capabilities ?? []} />
      <ul className="redux-extension-install-files">
        {resolved.files.map((file) => (
          <li key={file.path}>
            <code>{file.path}</code>
            <span>
              {t("settings.extensions.install.bytes", {
                count: file.bytes ?? utf8ByteLength(file.text ?? ""),
              })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The package access summary inside the install review.
 *
 * Capabilities are information, not independent decisions. The ordered list
 * explains the complete request; the modal action is the one approval boundary.
 */
function ExtensionConsent({ capabilities }: { capabilities: readonly ExtensionCapability[] }) {
  const { t, tRaw } = useTranslation();
  const headingId = useId();
  const rows = consentRowsFor(capabilities);
  return (
    <section className="redux-extension-consent" aria-labelledby={headingId}>
      <h4 id={headingId} className="redux-extension-consent-title">
        {t("settings.extensions.consent.title")}
      </h4>
      <p className="redux-extension-consent-description">
        {rows.length > 0
          ? t("settings.extensions.consent.description")
          : t("settings.extensions.consent.empty")}
      </p>
      <ol className="redux-extension-consent-rows">
        {rows.map((row) => (
          <li className="redux-extension-consent-row" key={row.capability}>
            <span className="redux-extension-consent-copy">
              <span className="redux-extension-consent-label">{tRaw(row.labelKey)}</span>
              <span className="redux-extension-consent-hint">{tRaw(row.descriptionKey)}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
