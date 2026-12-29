/**
 * Inspector pane for creating, joining, and managing one collaboration room.
 * The stable `collaboration` inspector id keeps its room state available.
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { InlineAlert } from "../../../../../design/components/alert/InlineAlert.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldReset } from "../../../../../design/components/field/FieldReset.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { ColorField } from "../../../../../design/components/input/ColorField.tsx";
import { Modal } from "../../../../../design/components/modal/Modal.tsx";
import { Segmented } from "../../../../../design/components/segmented/Segmented.tsx";
import { fallbackLabel } from "../../../../../design/patterns/fallbackLabel.ts";
import {
  reportValidationIssues,
  type ValidationIssue,
} from "../../../../../design/patterns/validationFeedback.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { createRoomPassword } from "../../../../../core/collaboration/invite.ts";
import { requestConfirm } from "../../../../overlays/modals/prompts.ts";
import { download } from "../../../../platform/download.ts";
import { useEditorRuntime } from "../runtime/composition/EditorRuntime.tsx";
import { MemberAccessDialog } from "./MemberAccessDialog.tsx";
import { MemberActionsMenu } from "./MemberActionsMenu.tsx";
import { RoomLocks } from "./RoomLocks.tsx";
import { RoomServerField } from "./RoomServerField.tsx";
import { SecretInput, SecretValue } from "./RoomSecretFields.tsx";
import { CollaborationConnectionAddress } from "./CollaborationConnectionAddress.tsx";
import { CollaborationHostFields } from "./CollaborationHostFields.tsx";
import {
  collectRoomCreateProblems,
  collectRoomJoinProblems,
  isRoomCreateFormIncomplete,
  isRoomJoinFormIncomplete,
  type RoomFormField,
  type RoomFormValidationProblem,
} from "./collaborationValidation.ts";
import { useCollaboration } from "./collaborationRuntime.tsx";
import { isDesktop } from "../../../../../core/platform/environment.ts";
import { MaxMembersControl } from "./MaxMembersControl.tsx";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";
import { InspectorPage } from "../../../../chrome/inspectorPage/InspectorPage.tsx";

const ROLE_KEYS = {
  host: "workspace.collaboration.role.host",
  editor: "workspace.collaboration.role.editor",
  viewer: "workspace.collaboration.role.viewer",
} as const;
/** Inspector pane for creating, joining, and managing a collaboration room. */
export function RoomPanel() {
  const { pendingInviteLink } = useCollaboration();
  return <RoomPanelBody key={pendingInviteLink || "manual"} />;
}
/** Form state for one room session, reseeded when an invitation arrives. */
function RoomPanelBody() {
  const { t } = useTranslation();
  const runtime = useEditorRuntime();
  const {
    state,
    settings,
    updateSettings,
    createRoom,
    joinRoom,
    leaveRoom,
    closeRoom,
    approve,
    setRole,
    setMaxMembers,
    removeMember,
    copyInvite,
    copyConnectionAddress,
    startingRoom,
    joiningRoom,
    pendingInviteLink,
    canHost,
    recovery,
    clearRecovery,
    applyRecovery,
    unsent,
    retryUnsent,
    rebaseUnsent,
    discardUnsent,
    updateRoomPassword,
  } = useCollaboration();
  const [mode, setMode] = useState<"create" | "join">(pendingInviteLink ? "join" : "create");
  // Without a document there is no chart to host; the welcome-page entry only joins.
  const effectiveMode = canHost ? mode : "join";
  const [displayName, setDisplayName] = useState(settings.displayName);
  const [color, setColor] = useState(settings.color);
  const [hostMode, setHostMode] = useState(settings.hostMode);
  const [lanPort, setLanPort] = useState(settings.lanPort);
  const [password, setPassword] = useState(createRoomPassword);
  const [newPassword, setNewPassword] = useState("");
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [accessTarget, setAccessTarget] = useState<(typeof state.members)[number] | null>(null);
  // Offline members remain in the room record so their resume token still works.
  const onlineMembers = state.members.filter((member) => member.online);
  const activeAccessTarget =
    accessTarget && onlineMembers.some((member) => member.id === accessTarget.id)
      ? accessTarget
      : null;
  const [accessRole, setAccessRole] = useState<"editor" | "viewer">("editor");
  const [joinMethod, setJoinMethod] = useState<"link" | "custom">(settings.joinMethod);
  const [joinLink, setJoinLink] = useState(pendingInviteLink || settings.joinLink);
  // A public page can only open a secure endpoint, not the desktop loopback URL.
  const [serverUrl, setServerUrl] = useState(() =>
    isDesktop() || /^(?:wss|https):\/\//iu.test(settings.serverUrl) ? settings.serverUrl : "",
  );
  const [joinPassword, setJoinPassword] = useState(settings.joinPassword);
  const [autoApproveEditor, setAutoApproveEditor] = useState(true);
  const passwordInput = useRef<HTMLInputElement | null>(null);
  const createPasswordInput = useRef<HTMLInputElement | null>(null);
  const joinLinkInput = useRef<HTMLInputElement | null>(null);
  const joinPasswordInput = useRef<HTMLInputElement | null>(null);
  const serverAddressInput = useRef<HTMLInputElement | null>(null);
  const serverPortInput = useRef<HTMLInputElement | null>(null);
  const lanPortInput = useRef<HTMLInputElement | null>(null);
  // Move focus into the password field after the shared dialog stack settles.
  useEffect(() => {
    if (!passwordOpen) {
      return;
    }
    const frame = window.requestAnimationFrame(() => passwordInput.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [passwordOpen]);
  /** Persists the editable identity and host fields, returning them normalized. */
  const applySettings = () => {
    const next = {
      displayName: displayName.trim(),
      color,
      hostMode,
      lanPort: lanPort.trim(),
      joinPassword,
      joinMethod,
      joinLink,
      // A browser host uses the room server address for invitations.
      serverUrl: isDesktop() ? settings.serverUrl : serverUrl.trim() || settings.serverUrl,
    };
    updateSettings(next);
    return next;
  };
  const inRoom = Boolean(state.roomId) || state.status === "waiting";
  const statusText = t(`workspace.collaboration.status.${state.status}`);
  const setStoredServerUrl = (next: string) => {
    setServerUrl(next);
    updateSettings({ serverUrl: next });
  };
  const locationText = (presence: (typeof state.presence)[number] | undefined) => {
    if (!presence) {
      return fallbackLabel(t("workspace.collaboration.location.none"));
    }
    if (presence.area === "global") {
      return t("workspace.collaboration.location.global", { section: presence.section ?? "" });
    }
    if (presence.area === "edit") {
      return t("workspace.collaboration.location.edit", {
        beat: (presence.beat ?? 0).toFixed(2),
      });
    }
    return t("workspace.collaboration.location.design");
  };
  const kickMember = async (member: (typeof state.members)[number]) => {
    const confirmed = await requestConfirm({
      title: t("workspace.collaboration.kickTitle"),
      description: t("workspace.collaboration.kickBody", { name: member.profile.name }),
      label: t("workspace.collaboration.kickConfirm"),
      destructive: true,
    });
    if (confirmed) {
      removeMember(member.id);
    }
  };
  const openAccess = (member: (typeof state.members)[number]) => {
    setAccessTarget(member);
    setAccessRole(member.role === "viewer" ? "viewer" : "editor");
  };
  const closeAccess = () => setAccessTarget(null);
  const saveAccess = () => {
    if (activeAccessTarget) {
      setRole(activeAccessTarget.id, accessRole);
    }
    setAccessTarget(null);
  };
  const leaveRoomWithConfirm = async () => {
    const confirmed = await requestConfirm({
      title: t("workspace.collaboration.leaveTitle"),
      description: t("workspace.collaboration.leaveBody"),
      label: t("workspace.collaboration.leaveConfirm"),
      destructive: true,
    });
    if (confirmed) {
      leaveRoom();
    }
  };
  /** Confirms, then deletes the room for every member. */
  const closeRoomWithConfirm = async () => {
    const confirmed = await requestConfirm({
      title: t("workspace.collaboration.closeRoomTitle"),
      description: t("workspace.collaboration.closeRoomBody"),
      label: t("workspace.collaboration.closeRoomConfirm"),
      destructive: true,
    });
    if (confirmed) {
      closeRoom();
    }
  };
  /** Opens a fresh password draft; the pencil beside the secret owns this entry. */
  const openPasswordEditor = () => {
    setNewPassword("");
    setPasswordOpen(true);
  };
  /** Drops the draft and dismisses the password modal. */
  const closePasswordEditor = () => {
    setPasswordOpen(false);
    setNewPassword("");
  };
  /** Publishes a valid password draft and closes the modal. */
  const submitPassword = (anchor: HTMLElement) => {
    const next = newPassword.trim();
    const length = [...next].length;
    if (length < 8 || length > 64) {
      reportValidationIssues(anchor, [
        {
          control: passwordInput.current,
          message: t("workspace.collaboration.validation.passwordLength"),
        },
      ]);
      return;
    }
    updateRoomPassword(next);
    closePasswordEditor();
  };
  const controlForProblem = (field: RoomFormField): HTMLElement | null =>
    ({
      address: serverAddressInput.current,
      port: serverPortInput.current,
      invite: joinLinkInput.current,
      lanPort: lanPortInput.current,
      createPassword: createPasswordInput.current,
      joinPassword: joinPasswordInput.current,
    })[field];
  const validationIssues = (problems: readonly RoomFormValidationProblem[]): ValidationIssue[] =>
    problems.map((problem) => ({
      control: controlForProblem(problem.field),
      message: t(problem.messageKey),
    }));
  /** Validates and starts room creation, keeping the action clickable. */
  const submitCreate = (anchor: HTMLElement) => {
    const issues = validationIssues(
      collectRoomCreateProblems(
        { desktop: isDesktop(), serverUrl, hostMode, lanPort, password },
        serverAddressInput.current?.value,
        serverPortInput.current?.value,
      ),
    );
    if (reportValidationIssues(anchor, issues) || startingRoom) {
      return;
    }
    void createRoom({
      ...applySettings(),
      autoApproveEditor,
      password,
    });
  };
  /** Validates and submits either a room invitation or custom endpoint. */
  const submitJoin = (anchor: HTMLElement) => {
    const issues = validationIssues(
      collectRoomJoinProblems(
        { method: joinMethod, link: joinLink, serverUrl, password: joinPassword },
        serverAddressInput.current?.value,
        serverPortInput.current?.value,
      ),
    );
    if (reportValidationIssues(anchor, issues) || joiningRoom) {
      return;
    }
    void (joinMethod === "link"
      ? joinRoom(joinLink, applySettings())
      : joinRoom({ serverUrl, invite: joinPassword }, applySettings()));
  };
  const createIncomplete = isRoomCreateFormIncomplete({
    desktop: isDesktop(),
    serverUrl,
    hostMode,
    lanPort,
    password,
  });
  const joinIncomplete = isRoomJoinFormIncomplete({
    method: joinMethod,
    link: joinLink,
    serverUrl,
    password: joinPassword,
  });
  const newPasswordLength = [...newPassword.trim()].length;
  const newPasswordIncomplete = newPasswordLength < 8 || newPasswordLength > 64;
  /** Downloads the retained recovery chart as JSON. */
  const downloadRecovery = () => {
    if (!recovery) {
      return;
    }
    const blob = new Blob([JSON.stringify(recovery, null, 2)], { type: "application/json" });
    download(blob, `collaboration-recovery-${Date.now()}.json`);
  };
  const panelFooter = inRoom ? (
    <FooterBar>
      <FooterActions>
        {state.role === "host" ? (
          <Button variant="danger" className="urgent" onClick={() => void closeRoomWithConfirm()}>
            {t("workspace.collaboration.closeRoom")}
          </Button>
        ) : (
          <Button variant="danger" className="urgent" onClick={() => void leaveRoomWithConfirm()}>
            {t("workspace.collaboration.leave")}
          </Button>
        )}
      </FooterActions>
    </FooterBar>
  ) : effectiveMode === "create" ? (
    <FooterBar>
      <FooterActions>
        <Button
          variant="solid"
          disabled={startingRoom}
          data-validation-state={createIncomplete ? "incomplete" : undefined}
          onClick={(event) => submitCreate(event.currentTarget)}
        >
          {startingRoom
            ? t("workspace.collaboration.startingRoom")
            : t("workspace.collaboration.create")}
        </Button>
      </FooterActions>
    </FooterBar>
  ) : (
    <FooterBar>
      <FooterActions>
        <Button
          variant="solid"
          disabled={joiningRoom}
          data-validation-state={joinIncomplete ? "incomplete" : undefined}
          onClick={(event) => submitJoin(event.currentTarget)}
        >
          {joiningRoom
            ? t("workspace.collaboration.joiningRoom")
            : t("workspace.collaboration.join")}
        </Button>
      </FooterActions>
    </FooterBar>
  );

  return (
    <InspectorPage footer={panelFooter}>
      <div className="collab-panel">
        {inRoom ? (
          <div className="collab-room">
            <div className="collab-room-info">
              <FieldRow
                label={t("workspace.collaboration.statusLabel")}
                control={
                  <span className={`collab-status is-${state.status}`} role="status">
                    {statusText}
                  </span>
                }
              />
              {state.role === "host" && state.serverUrl && (
                <CollaborationConnectionAddress
                  address={state.serverUrl}
                  onCopy={() => void copyConnectionAddress()}
                />
              )}
              <FieldRow
                label={t("workspace.collaboration.password")}
                control={
                  <SecretValue
                    key={state.roomId}
                    value={state.invite}
                    action={
                      state.role === "host" ? (
                        <IconButton
                          size="small"
                          icon="pencil"
                          label={t("workspace.collaboration.changePassword")}
                          onClick={openPasswordEditor}
                        />
                      ) : undefined
                    }
                  />
                }
              />
              <FieldRow
                htmlFor="collab-max-members"
                label={t("workspace.collaboration.maxMembers")}
                control={
                  state.role === "host" ? (
                    <MaxMembersControl
                      key={state.maxMembers}
                      value={state.maxMembers}
                      memberCount={onlineMembers.length}
                      onChange={setMaxMembers}
                    />
                  ) : (
                    <code className="collab-field-value">{state.maxMembers}</code>
                  )
                }
              />
              <FieldRow
                label={t("workspace.collaboration.inviteLink")}
                control={
                  <Button variant="outlined" onClick={() => void copyInvite()}>
                    {t("workspace.collaboration.copyInviteLink")}
                  </Button>
                }
              />
            </div>
            {state.queued > 0 && (
              <p className="hint">{t("workspace.collaboration.queued", { count: state.queued })}</p>
            )}
            {state.error && <InlineAlert className="collab-error">{state.error}</InlineAlert>}
            <section className="collab-section">
              <h3>{t("workspace.collaboration.members")}</h3>
              <ul className="collab-member-list">
                {onlineMembers.map((member) => {
                  const isSelf = member.id === state.memberId;
                  const canManage = state.role === "host" && member.role !== "host" && !isSelf;
                  return (
                    <li key={member.id} className="collab-member">
                      <span
                        className="collab-member-swatch"
                        style={{ background: member.profile.color }}
                        aria-hidden="true"
                      />
                      <span className="collab-member-name">
                        {member.profile.name}
                        {isSelf ? ` (${t("workspace.collaboration.you")})` : ""}
                        <small className="collab-member-location">
                          {locationText(
                            state.presence.find((entry) => entry.memberId === member.id),
                          )}
                        </small>
                      </span>
                      {canManage && (
                        <MemberActionsMenu
                          memberName={member.profile.name}
                          onChangeAccess={() => openAccess(member)}
                          onKick={() => void kickMember(member)}
                        />
                      )}
                      <span className="collab-member-role">{t(ROLE_KEYS[member.role])}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
            {state.locks.length > 0 && (
              <section className="collab-section">
                <h3>{t("workspace.collaboration.locks")}</h3>
                <RoomLocks
                  locks={state.locks}
                  members={state.members}
                  chart={runtime?.getSession().chart}
                />
              </section>
            )}
            {state.role === "host" && state.pending.length > 0 && (
              <section className="collab-section">
                <h3>{t("workspace.collaboration.pending")}</h3>
                <ul className="collab-pending-list">
                  {state.pending.map((request) => (
                    <li key={request.requestId} className="collab-pending">
                      <span>{request.profile.name}</span>
                      <FooterActions>
                        <Button
                          variant="solid"
                          onClick={() => approve(request.requestId, true, "editor")}
                        >
                          {t("workspace.collaboration.approveEditor")}
                        </Button>
                        <Button
                          variant="outlined"
                          onClick={() => approve(request.requestId, true, "viewer")}
                        >
                          {t("workspace.collaboration.approveViewer")}
                        </Button>
                        <Button
                          variant="ghost"
                          className="urgent"
                          onClick={() => approve(request.requestId, false)}
                        >
                          {t("workspace.collaboration.reject")}
                        </Button>
                      </FooterActions>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {unsent.length > 0 && (
              <section className="collab-section">
                <h3>{t("workspace.collaboration.unsent")}</h3>
                <p className="hint">{t("workspace.collaboration.unsentHint")}</p>
                <ul className="collab-unsent">
                  {unsent.map((item) => (
                    <li key={item.transactionId}>
                      <div className="collab-unsent-text">
                        <strong>{item.label}</strong>
                        <small>{item.message}</small>
                      </div>
                      <FooterActions>
                        <Button
                          variant="outlined"
                          onClick={() => void retryUnsent(item.transactionId)}
                        >
                          {t("workspace.collaboration.unsentRetry")}
                        </Button>
                        <Button variant="outlined" onClick={() => rebaseUnsent(item.transactionId)}>
                          {t("workspace.collaboration.unsentRebase")}
                        </Button>
                        <Button variant="ghost" onClick={() => discardUnsent(item.transactionId)}>
                          {t("workspace.collaboration.unsentDiscard")}
                        </Button>
                      </FooterActions>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {Boolean(recovery) && (
              <section className="collab-section">
                <h3>{t("workspace.collaboration.recovery")}</h3>
                <p className="hint">{t("workspace.collaboration.recoveryHint")}</p>
                <FooterActions>
                  <Button variant="outlined" onClick={applyRecovery}>
                    {t("workspace.collaboration.reapplyMine")}
                  </Button>
                  <Button variant="outlined" onClick={downloadRecovery}>
                    {t("workspace.collaboration.downloadRecovery")}
                  </Button>
                  <Button variant="outlined" onClick={clearRecovery}>
                    {t("workspace.collaboration.clearRecovery")}
                  </Button>
                </FooterActions>
              </section>
            )}
          </div>
        ) : (
          <div className="collab-forms">
            {(joiningRoom ||
              (!startingRoom && state.status === "connecting") ||
              state.status === "reconnecting") && (
              <p
                className={`collab-status is-${startingRoom || joiningRoom ? "connecting" : state.status}`}
                role="status"
              >
                {joiningRoom ? t("workspace.collaboration.joiningRoom") : statusText}...
              </p>
            )}
            {canHost && (
              <Segmented<"create" | "join">
                className="is-block collab-mode-switch"
                ariaLabel={t("workspace.collaboration.title")}
                value={effectiveMode}
                options={[
                  { value: "create", label: t("workspace.collaboration.createTab") },
                  { value: "join", label: t("workspace.collaboration.joinTab") },
                ]}
                onChange={setMode}
              />
            )}
            <FieldRow
              label={t("workspace.collaboration.displayName")}
              control={(id) => (
                <Input
                  id={id}
                  value={displayName}
                  onChange={(event) => {
                    const next = event.currentTarget.value;
                    setDisplayName(next);
                    updateSettings({ displayName: next });
                  }}
                />
              )}
            />
            <FieldRow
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
            {state.error && <InlineAlert className="collab-error">{state.error}</InlineAlert>}
            {effectiveMode === "create" ? (
              <>
                {isDesktop() ? (
                  <CollaborationHostFields
                    hostMode={hostMode}
                    lanPort={lanPort}
                    lanPortInputRef={lanPortInput}
                    onHostModeChange={(next) => {
                      setHostMode(next);
                      updateSettings({ hostMode: next });
                    }}
                    onLanPortChange={(next) => {
                      setLanPort(next);
                      updateSettings({ lanPort: next });
                    }}
                  />
                ) : (
                  <RoomServerField
                    value={serverUrl}
                    onChange={setStoredServerUrl}
                    showDescription
                    addressInputRef={serverAddressInput}
                    portInputRef={serverPortInput}
                  />
                )}
                <FieldRow
                  label={t("workspace.collaboration.password")}
                  control={(id) => (
                    <SecretInput
                      inputRef={createPasswordInput}
                      id={id}
                      value={password}
                      minLength={8}
                      maxLength={64}
                      autoComplete="off"
                      onChange={setPassword}
                    />
                  )}
                />
                <FieldRow
                  htmlFor="collab-auto-approve"
                  label={t("workspace.collaboration.autoApproveEditor")}
                  reset={
                    <FieldReset
                      field="auto-approve-editor"
                      label={t("workspace.collaboration.autoApproveEditor")}
                      dirty={!autoApproveEditor}
                      onReset={() => setAutoApproveEditor(true)}
                    />
                  }
                  control={(id) => (
                    <Input
                      id={id}
                      type="checkbox"
                      checked={autoApproveEditor}
                      onChange={(event) => setAutoApproveEditor(event.currentTarget.checked)}
                    />
                  )}
                />
              </>
            ) : (
              <>
                <Segmented<"link" | "custom">
                  className="is-block collab-mode-switch"
                  ariaLabel={t("workspace.collaboration.joinMethod")}
                  value={joinMethod}
                  options={[
                    { value: "link", label: t("workspace.collaboration.joinMethod.link") },
                    { value: "custom", label: t("workspace.collaboration.joinMethod.custom") },
                  ]}
                  onChange={(next) => {
                    setJoinMethod(next);
                    updateSettings({ joinMethod: next });
                  }}
                />
                {joinMethod === "link" ? (
                  <>
                    <FieldRow
                      label={t("workspace.collaboration.inviteLink")}
                      control={(id) => (
                        <SecretInput
                          inputRef={joinLinkInput}
                          id={id}
                          value={joinLink}
                          placeholder={t("workspace.collaboration.inviteLinkPlaceholder")}
                          onChange={(next) => {
                            setJoinLink(next);
                            updateSettings({ joinLink: next });
                          }}
                        />
                      )}
                    />
                  </>
                ) : (
                  <>
                    <RoomServerField
                      value={serverUrl}
                      onChange={setStoredServerUrl}
                      addressInputRef={serverAddressInput}
                      portInputRef={serverPortInput}
                    />
                    <FieldRow
                      label={t("workspace.collaboration.password")}
                      control={(id) => (
                        <SecretInput
                          inputRef={joinPasswordInput}
                          id={id}
                          value={joinPassword}
                          minLength={4}
                          maxLength={64}
                          autoComplete="off"
                          onChange={(next) => {
                            setJoinPassword(next);
                            updateSettings({ joinPassword: next });
                          }}
                        />
                      )}
                    />
                  </>
                )}
              </>
            )}
          </div>
        )}
        <MemberAccessDialog
          open={Boolean(activeAccessTarget)}
          memberName={activeAccessTarget?.profile.name ?? ""}
          role={accessRole}
          onRoleChange={setAccessRole}
          onClose={closeAccess}
          onSave={saveAccess}
        />
        <Modal
          open={passwordOpen}
          onClose={closePasswordEditor}
          label={t("workspace.collaboration.changePassword")}
          description={t("workspace.collaboration.changePasswordHint")}
          className="redux-prompt-dialog collab-password-dialog"
          actions={
            <>
              <Button variant="outlined" onClick={closePasswordEditor}>
                {t("common.action.cancel")}
              </Button>
              <Button
                variant="solid"
                data-validation-state={newPasswordIncomplete ? "incomplete" : undefined}
                onClick={(event) => submitPassword(event.currentTarget)}
              >
                {t("workspace.collaboration.updatePassword")}
              </Button>
            </>
          }
        >
          <FieldRow
            layout="inline"
            htmlFor="collab-new-password"
            label={t("workspace.collaboration.newPassword")}
            control={
              <SecretInput
                id="collab-new-password"
                value={newPassword}
                minLength={8}
                maxLength={64}
                autoComplete="new-password"
                inputRef={passwordInput}
                placeholder={t("workspace.collaboration.changePasswordPlaceholder")}
                onChange={setNewPassword}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    submitPassword(event.currentTarget);
                  }
                }}
              />
            }
          />
        </Modal>
      </div>
    </InspectorPage>
  );
}
