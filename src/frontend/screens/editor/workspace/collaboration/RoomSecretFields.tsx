/**
 * Secret text fields shared by room creation, joining, and password changes.
 *
 * The input keeps its fixed-width mask while the reveal control owns only the
 * local visibility state, so password toggles never change the row layout.
 */
import { useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

/** Fixed-width placeholder so toggling a secret never changes the row's height. */
const SECRET_MASK = "••••••••";

interface SecretInputProps {
  id: string;
  value: string;
  onChange(value: string): void;
  placeholder?: string;
  minLength?: number;
  maxLength?: number;
  autoComplete?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
}

/** A text field with an inline reveal button; hidden until the reader asks for it. */
export function SecretInput({
  id,
  value,
  onChange,
  placeholder,
  minLength,
  maxLength,
  autoComplete,
  inputRef,
  onKeyDown,
}: SecretInputProps) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  return (
    <div className="collab-secret-input">
      <Input
        ref={inputRef}
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        minLength={minLength}
        maxLength={maxLength}
        autoComplete={autoComplete}
        placeholder={placeholder}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={onKeyDown}
      />
      <IconButton
        size="small"
        icon={visible ? "eyeOff" : "eye"}
        label={t(
          visible ? "workspace.collaboration.hideSecret" : "workspace.collaboration.showSecret",
        )}
        className="collab-secret-toggle"
        onClick={() => setVisible((current) => !current)}
      />
    </div>
  );
}

/** Read-only secret value with a reveal button and an optional trailing action. */
export function SecretValue({ value, action }: { value: string; action?: ReactNode }) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  return (
    <div className="collab-secret-value">
      <code className="collab-field-value" data-tip-title={visible ? value : undefined}>
        {visible ? value : SECRET_MASK}
      </code>
      <IconButton
        size="small"
        icon={visible ? "eyeOff" : "eye"}
        label={t(
          visible ? "workspace.collaboration.hideSecret" : "workspace.collaboration.showSecret",
        )}
        className="collab-secret-toggle"
        onClick={() => setVisible((current) => !current)}
      />
      {action}
    </div>
  );
}
