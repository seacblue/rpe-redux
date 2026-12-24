/** Render the editable yellow procedure header independently from its step tree. */
import type { PointerEvent as ReactPointerEvent } from "react";
import { useRef, useState } from "react";

import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

/** Yellow procedure banner: the whole bar drags; double-click edits the name inline. */
export function ScriptProcedureBanner({
  id,
  name,
  collapsed,
  readOnly,
  onRename,
  onToggleCollapsed,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: {
  id: string;
  name: string;
  collapsed: boolean;
  readOnly: boolean;
  onRename(name: string): void;
  onToggleCollapsed(): void;
  onPointerDown(event: ReactPointerEvent<HTMLElement>): void;
  onPointerMove(event: ReactPointerEvent<HTMLElement>): void;
  onPointerUp(event: ReactPointerEvent<HTMLElement>): void;
  onPointerCancel(event: ReactPointerEvent<HTMLElement>): void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const cancelledRef = useRef(false);
  const commit = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      setEditing(false);
      return;
    }
    const next = draft.trim() || name;
    setDraft(next);
    setEditing(false);
    if (next !== name) {
      onRename(next);
    }
  };
  return (
    <div className="redux-script-procedure-banner-row">
      <IconButton
        icon={collapsed ? "chevronRight" : "chevronDown"}
        size={14}
        variant="plain"
        className="redux-script-procedure-collapse"
        aria-expanded={!collapsed}
        label={t(collapsed ? "common.action.expand" : "common.action.collapse")}
        onClick={(event) => {
          event.stopPropagation();
          onToggleCollapsed();
        }}
      />
      <div
        className="redux-script-procedure-topbar"
        data-script-procedure-anchor={id}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onDoubleClick={(event) => {
          if (
            readOnly ||
            editing ||
            (event.target as HTMLElement).closest("input,button,select,textarea")
          ) {
            return;
          }
          setDraft(name);
          setEditing(true);
        }}
      >
        <span className="redux-script-banner-grip" aria-hidden="true">
          ⋮⋮
        </span>
        {editing ? (
          <Input
            type="text"
            className="redux-script-procedure-name"
            aria-label={t("workspace.scripts.studio.procedure.rename" as never)}
            value={draft}
            autoFocus
            readOnly={readOnly}
            disabled={readOnly}
            textAlign="left"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              } else if (event.key === "Escape") {
                cancelledRef.current = true;
                setDraft(name);
                event.currentTarget.blur();
              }
            }}
          />
        ) : (
          <strong
            className="redux-script-procedure-name-display"
            data-tip-title={t("workspace.scripts.studio.procedure.rename" as never)}
          >
            {name}
          </strong>
        )}
      </div>
    </div>
  );
}
