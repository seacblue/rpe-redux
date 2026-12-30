/**
 * Room-server address field for collaboration forms.
 *
 * The desktop host can reach a local or LAN endpoint. The static web host needs
 * a public wss:// endpoint, so each host gets its own protocol default.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { isDesktop } from "../../../../../core/platform/environment.ts";
import { getRuntimePorts } from "../../../../../core/platform/runtimePorts.ts";
import {
  buildRoomServerUrl,
  parseRoomServerUrlParts,
  type RoomServerUrlParts,
} from "../../../../../core/collaboration/invite.ts";

/** One room-server endpoint editor with address, port, and protocol fields. */
export function RoomServerField({
  value,
  onChange,
  layout = "split",
  showDescription = false,
  addressInputRef,
  portInputRef,
}: {
  value: string;
  onChange(value: string): void;
  layout?: "split" | "inline";
  showDescription?: boolean;
  addressInputRef?: RefObject<HTMLInputElement | null>;
  portInputRef?: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useTranslation();
  const desktop = isDesktop();
  const defaultProtocol = desktop ? "ws" : "wss";
  const [parts, setParts] = useState(() => parseRoomServerUrlParts(value, defaultProtocol));
  const emittedValue = useRef<string | null>(null);
  useEffect(() => {
    if (emittedValue.current === value) {
      emittedValue.current = null;
      return;
    }
    setParts((current) =>
      value.trim()
        ? parseRoomServerUrlParts(value, current.protocol)
        : { ...current, address: "", port: "", path: "" },
    );
  }, [value]);
  const serverUrlHelp = t("workspace.collaboration.serverUrlHint");
  const update = (patch: Partial<RoomServerUrlParts>) => {
    const next = { ...parts, ...patch };
    setParts(next);
    const nextValue = buildRoomServerUrl(next);
    emittedValue.current = nextValue;
    onChange(nextValue);
  };
  return (
    <>
      <FieldRow
        layout={layout}
        label={t("workspace.collaboration.serverAddress")}
        footer={
          showDescription ? (
            <span className="redux-field-description">{serverUrlHelp}</span>
          ) : undefined
        }
        control={(id) => (
          <Input
            ref={addressInputRef}
            id={id}
            value={parts.address}
            placeholder={t("workspace.collaboration.serverAddressPlaceholder")}
            onChange={(event) => update({ address: event.currentTarget.value })}
          />
        )}
      />
      <FieldRow
        layout={layout}
        label={t("workspace.collaboration.serverPort")}
        control={(id) => (
          <Input
            ref={portInputRef}
            id={id}
            type="number"
            min="1"
            max="65535"
            step="1"
            value={parts.port}
            placeholder={t("workspace.collaboration.serverPortPlaceholder", {
              port: getRuntimePorts().collabPort,
            })}
            onChange={(event) => update({ port: event.currentTarget.value })}
          />
        )}
      />
      <FieldRow
        layout={layout}
        label={t("workspace.collaboration.secureProtocol")}
        control={(id) => (
          <Input
            id={id}
            type="checkbox"
            checked={parts.protocol === "wss"}
            aria-label={t("workspace.collaboration.secureProtocol")}
            onChange={(event) => update({ protocol: event.currentTarget.checked ? "wss" : "ws" })}
          />
        )}
      />
    </>
  );
}
