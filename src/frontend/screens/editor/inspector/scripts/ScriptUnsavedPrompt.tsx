/** Render the unsaved-editor decision dialog outside the canvas composition. */
import { Button } from "../../../../../design/components/button/Button.tsx";
import { Modal } from "../../../../../design/components/modal/Modal.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

/** Ask whether an in-progress editor should stay open or be discarded. */
export function ScriptUnsavedPrompt({
  open,
  onKeepEditing,
  onDiscardEdits,
}: {
  open: boolean;
  onKeepEditing?(): void;
  onDiscardEdits?(): void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      open={open}
      role="alertdialog"
      label={t("workspace.scripts.studio.unsaved.title" as never)}
      description={t("workspace.scripts.studio.unsaved.body" as never)}
      onClose={() => onKeepEditing?.()}
      actions={
        <>
          <Button type="button" variant="outlined" onClick={() => onKeepEditing?.()}>
            {t("workspace.scripts.studio.unsaved.keep" as never)}
          </Button>
          <Button type="button" variant="danger" onClick={() => onDiscardEdits?.()}>
            {t("workspace.scripts.studio.unsaved.discard" as never)}
          </Button>
        </>
      }
    />
  );
}
