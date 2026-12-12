/**
 * The capability profile a code cell may run under.
 *
 * A profile is the consent boundary for AI-authored code: the source changes on
 * every run, so the host grants a fixed, reviewable set of handles rather than
 * binding consent to package bytes. Both profiles can read the live preview
 * and render offscreen frames; the `write` profile can also apply chart
 * transactions and change assets of the library project behind the open
 * document, but cannot save, open, close, or delete documents. The capability
 * gate scopes every library handle to that one project.
 */
import type { ExtensionCapability } from "../extensions/capabilities.ts";
import type { CodeCellProfile } from "./contract.ts";

/** One profile id and the exact capabilities it grants. */
export interface CodeCellProfileDefinition {
  readonly id: CodeCellProfile;
  readonly capabilities: readonly ExtensionCapability[];
}

/** Options controlling optional high-risk capability grants for one cell profile. */
export interface CodeCellCapabilityOptions {
  /** Include `assets.write` on the `write` profile only when the user enables it. */
  readonly allowAssetMutation?: boolean;
}

/** The read handles granted to the `read` profile. */
const READ_CAPABILITIES: readonly ExtensionCapability[] = Object.freeze([
  "document.read",
  "chart.read",
  "selection.read",
  "hitTest.read",
  "preview.read",
  "playback.read",
]);

/** The default `write` profile keeps reads and adds atomic chart transactions without asset mutation. */
const WRITE_CAPABILITIES: readonly ExtensionCapability[] = Object.freeze([
  ...READ_CAPABILITIES,
  "chart.write",
  "library.read",
]);

/** The `write` profile with library asset mutation explicitly enabled by the user. */
const WRITE_ASSET_CAPABILITIES: readonly ExtensionCapability[] = Object.freeze([
  ...WRITE_CAPABILITIES,
  "assets.write",
]);

/** Every profile the contract knows about, whether or not it is enabled. */
export const CODE_CELL_PROFILES: Readonly<Record<CodeCellProfile, CodeCellProfileDefinition>> =
  Object.freeze({
    read: Object.freeze({ id: "read", capabilities: READ_CAPABILITIES }),
    write: Object.freeze({ id: "write", capabilities: WRITE_CAPABILITIES }),
  });

/** Whether a string names a profile the runtime can resolve. */
export function isCodeCellProfile(value: unknown): value is CodeCellProfile {
  return value === "read" || value === "write";
}

/** The exact capabilities granted to one profile under the active high-risk switches. */
export function codeCellCapabilities(
  profile: CodeCellProfile,
  options: CodeCellCapabilityOptions = {},
): readonly ExtensionCapability[] {
  if (profile === "read") {
    return READ_CAPABILITIES;
  }
  return options.allowAssetMutation === true ? WRITE_ASSET_CAPABILITIES : WRITE_CAPABILITIES;
}
