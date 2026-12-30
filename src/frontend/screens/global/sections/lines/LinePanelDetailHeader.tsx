/**
 * Header for the judge-line detail page: the compact return action, the
 * right-aligned numeric line identifier.
 *
 * The list column sits beside this header when the Inspector is expanded, so
 * the stylesheet hides the return action there instead of rendering two ways.
 */
import { Button } from "../../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { t } from "../../../../../i18n/index.ts";

/** Props for the detail header. */
export interface LinePanelDetailHeaderProps {
  /** Localized title; line pages carry the numeric index, folders their name. */
  title: string;
  onBack(): void;
}

/** Renders the compact return action and the detail title. */
export function LinePanelDetailHeader({ title, onBack }: LinePanelDetailHeaderProps) {
  return (
    <header className="line-panel-detail-header">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="line-panel-detail-back"
        onClick={onBack}
      >
        <Icon name="chevronLeft" size={14} />
        <span>{t("editorPanels.linePanel.backToList")}</span>
      </Button>
      <span className="line-panel-detail-title" data-tip-title={title}>
        {title}
      </span>
    </header>
  );
}
