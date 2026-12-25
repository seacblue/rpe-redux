/** Render the shared disclosure control used by flow banners and scope headers. */
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

export function FlowDisclosure({ collapsed, onToggle }: { collapsed: boolean; onToggle(): void }) {
  const { t } = useTranslation();
  return (
    <IconButton
      icon={collapsed ? "chevronRight" : "chevronDown"}
      size={14}
      variant="plain"
      className={`redux-script-scope-disclosure${collapsed ? " is-collapsed" : ""}`}
      aria-expanded={!collapsed}
      label={t(collapsed ? "common.action.expand" : "common.action.collapse")}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    />
  );
}
