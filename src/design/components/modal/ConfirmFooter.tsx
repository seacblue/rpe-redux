/**
 * The shared cancel/confirm answer pair for dialogs and prompts.
 *
 * Cancel is always the outlined secondary; confirm is the solid primary unless
 * the action is destructive, in which case it uses the danger surface. The pair
 * stays inside the modal footer supplied by `Modal`. `confirm={false}` keeps
 * the cancel-only variant used by select prompts.
 */
import { Button } from "../button/Button.tsx";
import { useTranslation } from "../../../i18n/react.ts";

export interface ConfirmFooterProps {
  onCancel(): void;
  onConfirm?(): void;
  cancelLabel?: string;
  confirmLabel?: string;
  /** Mark a discarding answer with the danger surface. */
  destructive?: boolean;
  /** Render only the cancel answer when false. */
  confirm?: boolean;
}

/** The one cancel/confirm footer answer pair. */
export function ConfirmFooter({
  onCancel,
  onConfirm,
  cancelLabel,
  confirmLabel,
  destructive = false,
  confirm = true,
}: ConfirmFooterProps): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      <Button variant="outlined" onClick={onCancel}>
        {cancelLabel ?? t("common.action.cancel")}
      </Button>
      {confirm && (
        <Button variant={destructive ? "danger" : "solid"} onClick={onConfirm}>
          {confirmLabel ?? t("common.action.confirm")}
        </Button>
      )}
    </>
  );
}
