/**
 * Pure control-state derivation for rows in the Settings Extensions list.
 *
 * Keeps row enablement, retry, stale-byte review, and blocked-state boundaries
 * independent of React and the host loader so they remain directly testable.
 */
import type { ExtensionStatusSnapshot } from "../../../../core/extensions/extensionRuntime.ts";
import type { ExtensionReview } from "../../../platform/extensionReview.ts";

/** Inputs needed to derive the primary action and review gate for one row. */
export interface ExtensionCardControlInput {
  readonly extension: Pick<ExtensionStatusSnapshot, "status" | "consent" | "trustState" | "error">;
  readonly readOnly: boolean;
  readonly busy: boolean;
  readonly disclaimerAccepted: boolean;
  readonly reviewOpen: boolean;
  readonly review: ExtensionReview | undefined;
}

/** Computed primary action mode and disabled states for one Extension card. */
export interface ExtensionCardControls {
  readonly mode: "disable" | "review" | "retry" | "enable";
  readonly actionDisabled: boolean;
  readonly needsStaleReview: boolean;
  readonly isFailed: boolean;
  readonly enableRequiresDisclaimer: boolean;
  readonly canAcceptReview: boolean;
  readonly acceptReviewDisabled: boolean;
  readonly blockedWithoutRecovery: boolean;
}

/**
 * Derive the primary action mode and disabled boundaries for one Extension row.
 *
 * Failed packages can be retried and stale-consent packages can be re-reviewed
 * only while their reviewed file list is available. Any other `blocked` state
 * (for example a non-failed error such as a suspended dependency) stays
 * disabled instead of allowing direct enablement.
 */
export function resolveExtensionCardControls(
  input: ExtensionCardControlInput,
): ExtensionCardControls {
  const { extension, readOnly, busy, disclaimerAccepted, reviewOpen, review } = input;
  const needsStaleReview = !readOnly && extension.consent === "stale";
  const isFailed = extension.status === "failed";
  const enableRequiresDisclaimer = !readOnly && !disclaimerAccepted;
  const hasNonFailureBlock = extension.error !== null && !isFailed;
  const blockedWithoutRecovery =
    extension.trustState === "blocked" && !isFailed && !needsStaleReview;
  const canAcceptReview =
    needsStaleReview && reviewOpen && review !== undefined && review.files.length > 0;

  if (extension.status === "enabled") {
    return {
      mode: "disable",
      actionDisabled: busy,
      needsStaleReview,
      isFailed,
      enableRequiresDisclaimer,
      canAcceptReview: false,
      acceptReviewDisabled: true,
      blockedWithoutRecovery: false,
    };
  }
  if (needsStaleReview) {
    return {
      mode: "review",
      actionDisabled: busy || enableRequiresDisclaimer || hasNonFailureBlock,
      needsStaleReview,
      isFailed,
      enableRequiresDisclaimer,
      canAcceptReview,
      acceptReviewDisabled:
        busy || enableRequiresDisclaimer || hasNonFailureBlock || !canAcceptReview,
      blockedWithoutRecovery: false,
    };
  }
  return {
    mode: isFailed ? "retry" : "enable",
    actionDisabled: busy || enableRequiresDisclaimer || blockedWithoutRecovery,
    needsStaleReview,
    isFailed,
    enableRequiresDisclaimer,
    canAcceptReview: false,
    acceptReviewDisabled: true,
    blockedWithoutRecovery,
  };
}
