/**
 * Home-screen collaboration entry.
 *
 * The welcome page has no open chart, so this surface can only join an existing
 * room: it never offers hosting. Once the room snapshot arrives, the shared
 * document runtime opens the temporary room chart in the editor.
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "../../../design/components/button/Button.tsx";
import { IconButton } from "../../../design/components/button/IconButton.tsx";
import { FieldRow } from "../../../design/components/field/FieldRow.tsx";
import { ColorField } from "../../../design/components/input/ColorField.tsx";
import { Input } from "../../../design/components/input/Input.tsx";
import { Modal } from "../../../design/components/modal/Modal.tsx";
import { Segmented } from "../../../design/components/segmented/Segmented.tsx";
import {
  reportValidationIssues,
  type ValidationIssue,
} from "../../../design/patterns/validationFeedback.ts";
import { useTranslation } from "../../../i18n/react.ts";
import { parseRoomInviteLink, type RoomInvite } from "../../../core/collaboration/invite.ts";
import { isDesktop } from "../../../core/platform/environment.ts";
import { useCollaboration } from "../editor/workspace/collaboration/collaborationRuntime.tsx";
import { RoomServerField } from "../editor/workspace/collaboration/RoomServerField.tsx";
import {
  isRoomJoinFormIncomplete,
  validateRoomServerFields,
} from "../editor/workspace/collaboration/collaborationValidation.ts";

/** Join-only room entry for the home screen header. */
export function WelcomeJoin() {
  const { t } = useTranslation();
  const { settings, joinRoom, updateSettings, state, pendingInviteLink } = useCollaboration();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<"link" | "custom">(settings.joinMethod);
  const [link, setLink] = useState(settings.joinLink);
  const storedServer =
    isDesktop() || /^(?:wss|https):\/\//iu.test(settings.serverUrl) ? settings.serverUrl : "";
  const [server, setServer] = useState(storedServer);
  const [password, setPassword] = useState(settings.joinPassword);
  const [name, setName] = useState(settings.displayName);
  const [color, setColor] = useState(settings.color);
  const handledInvite = useRef("");
  const linkInput = useRef<HTMLInputElement | null>(null);
  const serverAddressInput = useRef<HTMLInputElement | null>(null);
  const serverPortInput = useRef<HTMLInputElement | null>(null);
  const passwordInput = useRef<HTMLInputElement | null>(null);
  const submitButton = useRef<HTMLButtonElement | null>(null);
  // A web invitation URL lands on the welcome page before the editor exists,
  // so seed the join modal instead of opening the inspector.
  useEffect(() => {
    if (!pendingInviteLink || handledInvite.current === pendingInviteLink) {
      return;
    }
    handledInvite.current = pendingInviteLink;
    setName(settings.displayName);
    setColor(settings.color);
    setServer(storedServer);
    setPassword(settings.joinPassword);
    setMethod("link");
    setLink(pendingInviteLink);
    setOpen(true);
  }, [
    pendingInviteLink,
    settings.displayName,
    settings.color,
    settings.joinPassword,
    storedServer,
  ]);
  const close = () => {
    setOpen(false);
    setLink("");
  };
  const submitIncomplete = isRoomJoinFormIncomplete({
    method,
    link,
    serverUrl: server,
    password,
  });
  const submit = (anchor: HTMLElement | null) => {
    if (state.roomId) {
      return;
    }
    const issues: ValidationIssue[] = [];
    if (method === "link") {
      if (!link.trim()) {
        issues.push({
          control: linkInput.current,
          message: t("workspace.collaboration.validation.inviteRequired"),
        });
      } else if (!parseRoomInviteLink(link)) {
        issues.push({
          control: linkInput.current,
          message: t("workspace.collaboration.validation.inviteInvalid"),
        });
      }
    } else {
      issues.push(
        ...validateRoomServerFields(
          server,
          serverAddressInput.current?.value,
          serverPortInput.current?.value,
        ).map((problem) => ({
          control: problem.field === "port" ? serverPortInput.current : serverAddressInput.current,
          message: t(problem.messageKey),
        })),
      );
      if (password.trim().length < 4) {
        issues.push({
          control: passwordInput.current,
          message: t("workspace.collaboration.validation.joinPasswordLength"),
        });
      }
    }
    if (reportValidationIssues(anchor, issues)) {
      return;
    }
    const displayName = name.trim() || settings.displayName;
    updateSettings({
      displayName,
      color,
      joinMethod: method,
      joinLink: link,
      ...(method === "custom" ? { serverUrl: server, joinPassword: password } : {}),
    });
    const input: string | RoomInvite =
      method === "link" ? link : { serverUrl: server, invite: password };
    close();
    void joinRoom(input, { displayName, color });
  };
  return (
    <>
      <IconButton
        icon="users"
        label={t("workspace.collaboration.joinTab")}
        onClick={() => {
          setName(settings.displayName);
          setColor(settings.color);
          setMethod(settings.joinMethod);
          setLink(settings.joinLink);
          setServer(
            isDesktop() || /^(?:wss|https):\/\//iu.test(settings.serverUrl)
              ? settings.serverUrl
              : "",
          );
          setPassword(settings.joinPassword);
          setOpen(true);
        }}
      />
      <Modal
        open={open}
        onClose={close}
        label={t("workspace.collaboration.joinTab")}
        className="redux-prompt-dialog collab-welcome-join"
        actions={
          <>
            <Button variant="outlined" onClick={close}>
              {t("workspace.collaboration.joinInviteCancel")}
            </Button>
            <Button
              ref={submitButton}
              variant="solid"
              disabled={Boolean(state.roomId)}
              data-validation-state={submitIncomplete ? "incomplete" : undefined}
              onClick={(event) => submit(event.currentTarget)}
            >
              {t("workspace.collaboration.join")}
            </Button>
          </>
        }
      >
        <div className="collab-invite-identity">
          <FieldRow
            layout="inline"
            label={t("workspace.collaboration.displayName")}
            control={(id) => (
              <Input
                id={id}
                value={name}
                maxLength={48}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  setName(next);
                  updateSettings({ displayName: next });
                }}
              />
            )}
          />
          <FieldRow
            layout="inline"
            label={t("workspace.collaboration.color")}
            control={
              <ColorField
                value={color}
                onChange={(next) => {
                  setColor(next);
                  updateSettings({ color: next });
                }}
              />
            }
          />
          <Segmented<"link" | "custom">
            className="is-block collab-mode-switch"
            ariaLabel={t("workspace.collaboration.joinMethod")}
            value={method}
            options={[
              { value: "link", label: t("workspace.collaboration.joinMethod.link") },
              { value: "custom", label: t("workspace.collaboration.joinMethod.custom") },
            ]}
            onChange={(next) => {
              setMethod(next);
              updateSettings({ joinMethod: next });
            }}
          />
          {method === "link" ? (
            <FieldRow
              layout="inline"
              label={t("workspace.collaboration.inviteLink")}
              control={(id) => (
                <Input
                  ref={linkInput}
                  id={id}
                  value={link}
                  placeholder={t("workspace.collaboration.inviteLinkPlaceholder")}
                  onChange={(event) => {
                    const next = event.currentTarget.value;
                    setLink(next);
                    updateSettings({ joinLink: next });
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      submit(submitButton.current);
                    }
                  }}
                />
              )}
            />
          ) : (
            <>
              <RoomServerField
                value={server}
                onChange={(next) => {
                  setServer(next);
                  updateSettings({ serverUrl: next });
                }}
                layout="inline"
                addressInputRef={serverAddressInput}
                portInputRef={serverPortInput}
              />
              <FieldRow
                layout="inline"
                label={t("workspace.collaboration.password")}
                control={(id) => (
                  <Input
                    ref={passwordInput}
                    id={id}
                    type="password"
                    value={password}
                    minLength={4}
                    maxLength={64}
                    autoComplete="off"
                    onChange={(event) => {
                      const next = event.currentTarget.value;
                      setPassword(next);
                      updateSettings({ joinPassword: next });
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        submit(submitButton.current);
                      }
                    }}
                  />
                )}
              />
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
