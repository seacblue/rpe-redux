/**
 * Shared field validation for collaboration room endpoint editors.
 *
 * The forms keep the native address and port controls mounted through
 * `RoomServerField`; this module turns their current values into the first
 * user-facing problem without depending on a host surface.
 */
import type { MessageKey } from "../../../../../i18n/index.ts";
import {
  buildRoomServerUrl,
  normalizeRoomServerUrl,
  parseRoomInviteLink,
  parseRoomServerUrlParts,
} from "../../../../../core/collaboration/invite.ts";

/** Endpoint control that owns one validation problem. */
export type RoomServerFieldName = "address" | "port";

/** A localized endpoint validation problem. */
export interface RoomServerValidationProblem {
  field: RoomServerFieldName;
  messageKey: MessageKey;
}

/** Any collaboration form control that can own a validation problem. */
export type RoomFormField =
  RoomServerFieldName | "invite" | "lanPort" | "createPassword" | "joinPassword";

/** A localized collaboration form problem. */
export interface RoomFormValidationProblem {
  field: RoomFormField;
  messageKey: MessageKey;
}

/**
 * Returns endpoint validation problems in visual field order.
 *
 * `addressText` and `portText` are the native editor values when available;
 * parsing the assembled URL is the fallback for callers without field refs.
 */
export function validateRoomServerFields(
  serverUrl: string,
  addressText?: string,
  portText?: string,
): RoomServerValidationProblem[] {
  const parsed = parseRoomServerUrlParts(serverUrl);
  const address = addressText?.trim() ?? parsed.address.trim();
  if (!address) {
    return [
      {
        field: "address",
        messageKey: "workspace.collaboration.validation.serverRequired",
      },
    ];
  }
  const problems: RoomServerValidationProblem[] = [];
  const port = portText?.trim() ?? parsed.port.trim();
  if (port) {
    const numericPort = Number(port);
    if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) {
      problems.push({
        field: "port",
        messageKey: "workspace.collaboration.validation.portInvalid",
      });
    }
  }
  const addressOnlyUrl = buildRoomServerUrl({
    address,
    port: "",
    protocol: parsed.protocol,
    path: parsed.path,
  });
  if (!normalizeRoomServerUrl(addressOnlyUrl)) {
    problems.push({
      field: "address",
      messageKey: "workspace.collaboration.validation.serverInvalid",
    });
  }
  return problems;
}

/** Inputs that determine whether the create-room action still needs completion. */
export interface RoomCreateFormInput {
  readonly desktop: boolean;
  readonly serverUrl: string;
  readonly hostMode: "tunnel" | "lan";
  readonly lanPort: string;
  readonly password: string;
}

/** Collects every create-room problem in field order. */
export function collectRoomCreateProblems(
  input: RoomCreateFormInput,
  addressText?: string,
  portText?: string,
): RoomFormValidationProblem[] {
  const problems: RoomFormValidationProblem[] = [];
  if (!input.desktop) {
    problems.push(...validateRoomServerFields(input.serverUrl, addressText, portText));
  } else if (input.hostMode === "lan" && input.lanPort.trim()) {
    const port = Number(input.lanPort.trim());
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      problems.push({
        field: "lanPort",
        messageKey: "workspace.collaboration.validation.lanPortInvalid",
      });
    }
  }
  const passwordLength = [...input.password.trim()].length;
  if (passwordLength < 8 || passwordLength > 64) {
    problems.push({
      field: "createPassword",
      messageKey: "workspace.collaboration.validation.passwordLength",
    });
  }
  return problems;
}

/**
 * Whether the create-room action should use its quiet, clickable incomplete
 * appearance. Server settings only apply to the browser host; the desktop
 * host validates its LAN port and shared room password.
 */
export function isRoomCreateFormIncomplete(input: RoomCreateFormInput): boolean {
  return collectRoomCreateProblems(input).length > 0;
}

/** Inputs that determine whether a join-room action still needs completion. */
export interface RoomJoinFormInput {
  readonly method: "link" | "custom";
  readonly link: string;
  readonly serverUrl: string;
  readonly password: string;
}

/** Collects every join-room problem in field order. */
export function collectRoomJoinProblems(
  input: RoomJoinFormInput,
  addressText?: string,
  portText?: string,
): RoomFormValidationProblem[] {
  if (input.method === "link") {
    if (!input.link.trim()) {
      return [
        {
          field: "invite",
          messageKey: "workspace.collaboration.validation.inviteRequired",
        },
      ];
    }
    return parseRoomInviteLink(input.link)
      ? []
      : [
          {
            field: "invite",
            messageKey: "workspace.collaboration.validation.inviteInvalid",
          },
        ];
  }
  const problems: RoomFormValidationProblem[] = validateRoomServerFields(
    input.serverUrl,
    addressText,
    portText,
  );
  if (input.password.trim().length < 4) {
    problems.push({
      field: "joinPassword",
      messageKey: "workspace.collaboration.validation.joinPasswordLength",
    });
  }
  return problems;
}

/** Whether the join action should use its quiet, clickable incomplete appearance. */
export function isRoomJoinFormIncomplete(input: RoomJoinFormInput): boolean {
  return collectRoomJoinProblems(input).length > 0;
}
