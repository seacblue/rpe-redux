/**
 * The installed-Extension list on the Extensions page.
 *
 * Each row owns its own review, acknowledgement, and operations. A package is
 * never enabled through a page-wide checkbox: the user must expand that row,
 * inspect the files and declared capabilities, and accept those exact bytes.
 */
import {
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  extensionRuntime,
  type ExtensionOperationResult,
  type ExtensionStatusSnapshot,
} from "../../../../core/extensions/extensionRuntime.ts";
import { resolveExtensionText } from "../../../../core/scripts/i18n.ts";
import { Button } from "../../../../design/components/button/Button.tsx";
import { Card } from "../../../../design/components/card/Card.tsx";
import { Disclosure } from "../../../../design/components/disclosure/Disclosure.tsx";
import { InlineAlert } from "../../../../design/components/alert/InlineAlert.tsx";
import { reportValidationIssues } from "../../../../design/patterns/validationFeedback.ts";
import { useTranslation } from "../../../../i18n/react.ts";
import type { MessageKey, MessageParams } from "../../../../i18n/index.ts";
import { Confirm } from "../../../../design/components/confirm/Confirm.tsx";
import { isExtensionInstallFailure } from "../../../../core/extensions/install.ts";
import { removeInstalledExtension } from "../../../platform/extensionInstaller.ts";
import {
  reloadPackagedExtension,
  removePackagedExtension,
} from "../../../platform/extensionLoader.ts";
import { getExtensionReview } from "../../../platform/extensionReview.ts";
import { resolveExtensionCardControls } from "./extensionCardControls.ts";
import { installFailureMessage } from "./ExtensionInstallError.tsx";
import { useSetting } from "../useSetting.ts";
import { errorMessage } from "../../../../core/utils/errors.ts";

/** Translate one structured operation failure into its user-facing reason. */
export function operationErrorMessage(
  result: Extract<ExtensionOperationResult, { ok: false }>,
  translate: (key: MessageKey, params?: MessageParams) => string,
): string {
  const code: string | undefined = result.code;
  switch (code) {
    case "riskNotAcknowledged":
      return translate("settings.extensions.risk");
    case "dependencyMissing":
      return translate("settings.extensions.error.dependencyMissing");
    case "dependencyDisabled":
      return translate("settings.extensions.error.dependencyDisabled");
    case "dependencyCycle":
      return translate("settings.extensions.error.dependencyCycle", {
        value: result.value ?? "?",
      });
    case "conflictEnabled":
      return translate("settings.extensions.error.conflictEnabled", {
        value: result.value ?? "?",
      });
    case "dependentEnabled":
      return translate("settings.extensions.error.dependentEnabled", {
        value: result.value ?? "?",
      });
    case "entryLoadRequired":
      return translate("settings.extensions.error.entryActivateRequired");
    case "capabilityDenied":
      return translate("settings.extensions.error.capabilityDenied");
    case "invalidCapabilities":
      return translate("settings.extensions.error.invalidCapabilities");
    case "invalidCollaboration":
      return translate("settings.extensions.error.invalidCollaboration");
    case "builtinProtected":
      return translate("settings.extensions.error.builtinProtected");
    default:
      return result.reason || translate("settings.extensions.error.unknown");
  }
}

/** The translated display name from the package manifest. */
function extensionName(extension: ExtensionStatusSnapshot): string {
  return resolveExtensionText(extension.manifest.id, extension.manifest.translations, {
    key: "name",
  });
}

/** The translated manifest description. */
function extensionDescription(extension: ExtensionStatusSnapshot): string {
  return resolveExtensionText(extension.manifest.id, extension.manifest.translations, {
    key: "description",
  });
}

/** The source label with its optional catalog name appended. */
function sourceText(extension: ExtensionStatusSnapshot): string {
  return extension.sourceLabel ? `${extension.source}, ${extension.sourceLabel}` : extension.source;
}

/** Folder-backed packages can be re-read from disk without a page reload. */
function canReloadPackage(extension: ExtensionStatusSnapshot): boolean {
  return (
    extension.source === "source" ||
    extension.source === "resource" ||
    extension.source === "portable" ||
    extension.source === "installed"
  );
}

interface ExtensionCardProps {
  extension: ExtensionStatusSnapshot;
  /** Built-in packages remain inspectable but expose no mutating controls. */
  readOnly?: boolean;
  busy: boolean;
  disclaimerAccepted: boolean;
  disclaimerControl?: () => HTMLElement | null;
  dragging: boolean;
  reviewOpen: boolean;
  cardRef(node: HTMLElement | null): void;
  onPointerDown(event: ReactPointerEvent<HTMLButtonElement>): void;
  onMove(delta: number): void;
  onReload(): void;
  onRemove(): void;
  onDisable(): void;
  onEnable(): void;
  onToggleReview(): void;
  onCloseReview(): void;
}

/** Render one Extension row with a single read-only switch for all controls. */
function ExtensionCard({
  extension,
  readOnly = false,
  busy,
  disclaimerAccepted,
  disclaimerControl,
  dragging,
  reviewOpen,
  cardRef,
  onPointerDown,
  onMove,
  onReload,
  onRemove,
  onDisable,
  onEnable,
  onToggleReview,
  onCloseReview,
}: ExtensionCardProps) {
  const { t } = useTranslation();
  const id = extension.manifest.id;
  const review = reviewOpen ? getExtensionReview(id) : undefined;
  const controls = resolveExtensionCardControls({
    extension,
    readOnly,
    busy,
    disclaimerAccepted,
    reviewOpen,
    review,
  });
  const { needsStaleReview, enableRequiresDisclaimer } = controls;
  /** Reports the missing global sandbox confirmation beside the clicked action. */
  const requireDisclaimer = (anchor: HTMLElement): boolean =>
    reportValidationIssues(anchor, [
      {
        control: disclaimerControl?.() ?? null,
        message: enableRequiresDisclaimer ? t("settings.extensions.disclaimer.required") : "",
      },
    ]);
  return (
    <Card
      as="article"
      tone="raised"
      className={`redux-extension-card${dragging ? " is-dragging" : ""}`}
      data-extension-id={id}
      data-read-only={readOnly ? "true" : "false"}
      ref={cardRef}
    >
      <header className="redux-extension-card-heading">
        {!readOnly && (
          <Button
            type="button"
            variant="plain"
            className="redux-extension-drag-handle"
            aria-label={t("settings.extensions.reorderHandle", {
              name: extensionName(extension),
            })}
            data-tip-title={t("common.action.reorder")}
            disabled={busy}
            onPointerDown={onPointerDown}
            onKeyDown={(event) => {
              if (event.key === "ArrowUp") {
                event.preventDefault();
                onMove(-1);
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                onMove(1);
              }
            }}
          >
            <span className="redux-extension-drag-grip" aria-hidden="true" />
          </Button>
        )}
        <div className="redux-extension-card-copy">
          <h3>{extensionName(extension)}</h3>
          <p className="redux-extension-description">{extensionDescription(extension)}</p>
          <p className="redux-setting-description">
            {extension.content}, {sourceText(extension)}, {extension.manifest.version}
          </p>
        </div>
        {!readOnly && (
          <div className="redux-extension-actions">
            {canReloadPackage(extension) && (
              <Button variant="outlined" disabled={busy} onClick={onReload}>
                {t("settings.extensions.action.reload")}
              </Button>
            )}
            {extension.status !== "enabled" && (
              <Button variant="danger" disabled={busy} onClick={onRemove}>
                {t("settings.extensions.action.remove")}
              </Button>
            )}
            {controls.mode === "disable" ? (
              <Button variant="outlined" disabled={controls.actionDisabled} onClick={onDisable}>
                {t("settings.extensions.action.disable")}
              </Button>
            ) : controls.mode === "review" ? (
              <Button
                variant="outlined"
                disabled={controls.actionDisabled}
                data-tip-title={
                  enableRequiresDisclaimer ? t("settings.extensions.risk") : undefined
                }
                onClick={onToggleReview}
              >
                {t("settings.extensions.action.reviewChanges")}
              </Button>
            ) : (
              <Button
                variant="solid"
                disabled={controls.actionDisabled}
                data-validation-state={
                  enableRequiresDisclaimer && !controls.actionDisabled ? "incomplete" : undefined
                }
                data-tip-title={
                  enableRequiresDisclaimer ? t("settings.extensions.risk") : undefined
                }
                onClick={(event) => {
                  if (requireDisclaimer(event.currentTarget)) {
                    return;
                  }
                  onEnable();
                }}
              >
                {controls.mode === "retry"
                  ? t("settings.extensions.action.retry")
                  : t("settings.extensions.action.enable")}
              </Button>
            )}
          </div>
        )}
      </header>
      {extension.error && (
        <InlineAlert className="modal-error">
          {t("settings.extensions.error.detail", { value: extension.error })}
        </InlineAlert>
      )}
      {needsStaleReview && reviewOpen && (
        <div className="redux-extension-review">
          <p className="redux-setting-description">{t("settings.extensions.error.consentStale")}</p>
          {extension.manifest.capabilities && extension.manifest.capabilities.length > 0 && (
            <>
              <h3>{t("settings.extensions.consent.title")}</h3>
              <ul className="redux-extension-review-capabilities">
                {extension.manifest.capabilities.map((capability) => (
                  <li key={capability}>
                    <code>{capability}</code>
                  </li>
                ))}
              </ul>
            </>
          )}
          {review && review.files.length > 0 && (
            <>
              <h3>
                {t("settings.extensions.install.files", {
                  count: review.files.length,
                })}
              </h3>
              <div className="redux-extension-review-files">
                {review.files.map((file) => (
                  <Disclosure
                    className="redux-extension-review-file"
                    key={file.path}
                    summary={`${file.path} (${file.bytes} B, ${file.hash.slice(0, 12)})`}
                  >
                    <pre className="redux-extension-review-source">{file.text}</pre>
                  </Disclosure>
                ))}
              </div>
            </>
          )}
          <div className="redux-extension-actions">
            <Button variant="outlined" onClick={onCloseReview}>
              {t("common.action.cancel")}
            </Button>
            <Button
              variant="solid"
              disabled={controls.acceptReviewDisabled}
              data-validation-state={
                enableRequiresDisclaimer &&
                controls.canAcceptReview &&
                !controls.acceptReviewDisabled
                  ? "incomplete"
                  : undefined
              }
              onClick={(event) => {
                if (!controls.canAcceptReview || controls.acceptReviewDisabled) {
                  return;
                }
                if (requireDisclaimer(event.currentTarget)) {
                  return;
                }
                onCloseReview();
                onEnable();
              }}
            >
              {t("settings.extensions.action.acceptAndEnable")}
            </Button>
          </div>
        </div>
      )}
      {extension.recentErrors.length > 0 && (
        <Disclosure
          className="redux-extension-review"
          summary={t("settings.extensions.error.recentFailures")}
        >
          <pre className="redux-extension-review-log">{extension.recentErrors.join("\n")}</pre>
        </Disclosure>
      )}
    </Card>
  );
}

/** The installed-extension list with per-row enable, remove, and reorder controls. */
export function ExtensionListView({
  disclaimerControl,
}: {
  disclaimerControl?: () => HTMLElement | null;
} = {}) {
  const { t } = useTranslation();
  const extensions = useSyncExternalStore(
    (listener) => extensionRuntime.subscribe(listener),
    () => extensionRuntime.list(),
    () => extensionRuntime.list(),
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reviewOpenId, setReviewOpenId] = useState<string | null>(null);
  const [pendingRemove, setPendingRemove] = useState<ExtensionStatusSnapshot | null>(null);
  const [error, setError] = useState("");
  const [draftOrder, setDraftOrder] = useState<string[] | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const disclaimerAccepted = useSetting("extensions-disclaimer-accepted", false);
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const sourceOrder = extensions.map((extension) => extension.manifest.id);
  const order = draftOrder ?? sourceOrder;
  const byId = new Map(extensions.map((extension) => [extension.manifest.id, extension]));
  const orderedExtensions = order.flatMap((id) => byId.get(id) ?? []);
  const isReadOnlyId = (id: string) => byId.get(id)?.verifiedBuiltin === true;
  const mergeMovableOrder = (reference: readonly string[], movable: readonly string[]) => {
    let movableIndex = 0;
    return reference.map((id) => {
      if (isReadOnlyId(id)) {
        return id;
      }
      const next = movable[movableIndex];
      movableIndex += 1;
      return next ?? id;
    });
  };

  /** Commit a new order and clear the drag preview state. */
  const persistOrder = (ids: readonly string[]) => {
    extensionRuntime.setOrder(ids);
    setDraftOrder(null);
    setDraggingId(null);
  };

  /** Move one card by one position for keyboard reordering. */
  const moveWithKeyboard = (id: string, delta: number) => {
    if (isReadOnlyId(id)) {
      return;
    }
    const movable = order.filter((candidate) => !isReadOnlyId(candidate));
    const from = movable.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= movable.length) {
      return;
    }
    movable.splice(to, 0, movable.splice(from, 1)[0]);
    persistOrder(mergeMovableOrder(order, movable));
  };

  /** Track a pointer drag and publish the order as the card crosses its neighbours. */
  const beginDrag = (event: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (isReadOnlyId(id)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const current = order.slice();
    const movable = current.filter((candidate) => !isReadOnlyId(candidate));
    const from = movable.indexOf(id);
    if (from < 0) {
      return;
    }
    setDraggingId(id);
    setDraftOrder(current);
    /** Insert the dragged card before the first row it crosses. */
    const move = (moveEvent: PointerEvent) => {
      let target = movable.length;
      for (let index = 0; index < movable.length; index += 1) {
        const card = cardRefs.current.get(movable[index]);
        if (!card) {
          continue;
        }
        const rect = card.getBoundingClientRect();
        if (moveEvent.clientY < rect.top + rect.height / 2) {
          target = index;
          break;
        }
      }
      const currentIndex = movable.indexOf(id);
      const insert = currentIndex < target ? target - 1 : target;
      if (currentIndex < 0 || insert === currentIndex) {
        return;
      }
      movable.splice(insert, 0, movable.splice(currentIndex, 1)[0]);
      // Publish each reordered sequence during the drag so every surface reads
      // the same order immediately.
      const next = mergeMovableOrder(current, movable);
      extensionRuntime.setOrder(next);
      setDraftOrder(next);
    };
    /** Stop tracking the pointer and commit the final order. */
    const finish = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      persistOrder(mergeMovableOrder(current, movable));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  /** Run one row operation with a busy marker and a shared error line. */
  const run = async (
    extension: ExtensionStatusSnapshot,
    operation: () => Promise<ExtensionOperationResult | void> | ExtensionOperationResult | void,
  ) => {
    if (extension.verifiedBuiltin) {
      return;
    }
    setBusyId(extension.manifest.id);
    setError("");
    try {
      const result = await operation();
      if (result && !result.ok) {
        setError(operationErrorMessage(result, t));
      }
    } catch (error) {
      setError(
        isExtensionInstallFailure(error)
          ? [installFailureMessage(error, t), error.detail].filter(Boolean).join(" ")
          : errorMessage(error),
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="redux-extension-list">
      {extensions.length === 0 ? (
        <p className="redux-setting-description">{t("settings.extensions.empty")}</p>
      ) : (
        orderedExtensions.map((extension) => {
          const id = extension.manifest.id;
          return (
            <ExtensionCard
              key={id}
              extension={extension}
              readOnly={extension.verifiedBuiltin}
              busy={busyId === id}
              disclaimerAccepted={disclaimerAccepted}
              disclaimerControl={disclaimerControl}
              dragging={draggingId === id}
              reviewOpen={reviewOpenId === id}
              cardRef={(node) => {
                if (node) {
                  cardRefs.current.set(id, node);
                } else {
                  cardRefs.current.delete(id);
                }
              }}
              onPointerDown={(event) => beginDrag(event, id)}
              onMove={(delta) => moveWithKeyboard(id, delta)}
              onReload={() =>
                void run(extension, async () => {
                  await reloadPackagedExtension(id);
                })
              }
              onRemove={() => setPendingRemove(extension)}
              onDisable={() => void run(extension, () => extensionRuntime.disable(id))}
              onEnable={() => void run(extension, () => extensionRuntime.enableAsync(id, true))}
              onToggleReview={() => setReviewOpenId((current) => (current === id ? null : id))}
              onCloseReview={() => setReviewOpenId(null)}
            />
          );
        })
      )}
      {error && <InlineAlert className="modal-error">{error}</InlineAlert>}
      <Confirm
        open={pendingRemove !== null}
        title={t("settings.extensions.remove.title")}
        description={
          pendingRemove
            ? t(
                pendingRemove.source === "installed"
                  ? "settings.extensions.remove.installedDescription"
                  : "settings.extensions.remove.description",
                { name: extensionName(pendingRemove) },
              )
            : undefined
        }
        confirmLabel={t("settings.extensions.action.remove")}
        cancelLabel={t("common.action.cancel")}
        destructive
        onCancel={() => setPendingRemove(null)}
        onConfirm={() => {
          const extension = pendingRemove;
          setPendingRemove(null);
          if (extension && !extension.verifiedBuiltin) {
            void run(extension, () =>
              extension.source === "installed"
                ? removeInstalledExtension(extension.manifest.id)
                : removePackagedExtension(extension.manifest.id),
            );
          }
        }}
      />
    </div>
  );
}
