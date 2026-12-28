/**
 * The context-menu surface for the skin workbench.
 *
 * Keeping the popup composition outside the workbench keeps the editor's
 * state machine small; the parent still owns every mutation callback.
 */
import type {
  PhiraWorkbenchDraft,
  PhiraWorkbenchSlot,
} from "../../../../core/media/phiraSkinDraft.ts";
import type {
  ContextMenuSnapshot,
  ContextMenuStore,
} from "../../../overlays/contextMenu/ContextMenuPopup.tsx";
import {
  ContextMenuPopup,
  ContextMenuSubmenu,
} from "../../../overlays/contextMenu/ContextMenuPopup.tsx";
import { useTranslation } from "../../../../i18n/react.ts";
import type { ReusableSkinEntry } from "./useReusableSkins.ts";
import {
  SkinWorkbenchMenu,
  SkinWorkbenchReuseMenu,
  SkinWorkbenchReusePreview,
} from "./SkinWorkbenchMenu.tsx";
import { WORKBENCH_SLOTS, type WorkbenchSlotDefinition } from "./skinWorkbenchSlots.ts";

/** The slot identity carried by one open workbench menu. */
export interface WorkbenchMenuSnapshot extends ContextMenuSnapshot {
  readonly slot: PhiraWorkbenchSlot;
}

/** All state and callbacks needed to render the workbench popup. */
export interface SkinWorkbenchContextMenuProps {
  menu: ContextMenuStore<WorkbenchMenuSnapshot>;
  draft: PhiraWorkbenchDraft;
  readOnly: boolean;
  reuseMenuSlot: PhiraWorkbenchSlot | null;
  reusePreview: { id: string; top: number } | null;
  reuseDefinition?: WorkbenchSlotDefinition;
  reusePreviewEntry?: ReusableSkinEntry;
  reusable: {
    loading: boolean;
    failed: boolean;
    entries: readonly ReusableSkinEntry[];
  };
  onCloseReuse(): void;
  onPreview(entry: ReusableSkinEntry, top: number): void;
  onPreviewEnd(): void;
  onPickReuse(entry: ReusableSkinEntry): void;
  onPickSlot(definition: WorkbenchSlotDefinition): void;
  onCut(slot: PhiraWorkbenchSlot): void;
  onReuse(slot: PhiraWorkbenchSlot): void;
  onRemove(slot: PhiraWorkbenchSlot): void;
}

/** Render the slot menu and its optional reusable-asset submenu. */
export function SkinWorkbenchContextMenu({
  menu,
  draft,
  readOnly,
  reuseMenuSlot,
  reusePreview,
  reuseDefinition,
  reusePreviewEntry,
  reusable,
  onCloseReuse,
  onPreview,
  onPreviewEnd,
  onPickReuse,
  onPickSlot,
  onCut,
  onReuse,
  onRemove,
}: SkinWorkbenchContextMenuProps) {
  const { t } = useTranslation();
  if (readOnly) {
    return null;
  }
  return (
    <ContextMenuPopup
      store={menu}
      label={t("settings.skin.workbench.slotMenu")}
      className="redux-skin-workbench-menu"
      submenu={
        reuseDefinition ? (
          <ContextMenuSubmenu
            label={t("settings.skin.workbench.reuse.label", {
              name: t(reuseDefinition.label),
            })}
            loading={reusable.loading}
            preview={
              reusePreviewEntry ? (
                <SkinWorkbenchReusePreview entry={reusePreviewEntry} definition={reuseDefinition} />
              ) : undefined
            }
            previewTop={reusePreview?.top ?? 0}
            onClose={onCloseReuse}
          >
            <SkinWorkbenchReuseMenu
              definition={reuseDefinition}
              loading={reusable.loading}
              failed={reusable.failed}
              entries={reusable.entries}
              activeId={reusePreview?.id ?? null}
              onPreview={onPreview}
              onPreviewEnd={onPreviewEnd}
              onPick={onPickReuse}
            />
          </ContextMenuSubmenu>
        ) : null
      }
    >
      {(snapshot, close) => {
        const definition = WORKBENCH_SLOTS.find((candidate) => candidate.slot === snapshot.slot);
        if (!definition) {
          return null;
        }
        return (
          <SkinWorkbenchMenu
            definition={definition}
            asset={draft[snapshot.slot]}
            readOnly={readOnly}
            reuseOpen={reuseMenuSlot === snapshot.slot}
            onPick={() => onPickSlot(definition)}
            onCut={() => onCut(snapshot.slot)}
            onReuse={() => onReuse(snapshot.slot)}
            onRemove={() => onRemove(snapshot.slot)}
            close={close}
          />
        );
      }}
    </ContextMenuPopup>
  );
}
