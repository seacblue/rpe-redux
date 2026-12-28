/** Shared bottom navigation for multi-step setup and post-update intros. */
import { Button } from "../button/Button.tsx";
import { Icon } from "../icon/Icon.tsx";

export interface WizardNavProps {
  backLabel: string;
  nextLabel: string;
  onBack(): void;
  onNext(): void;
  backDisabled?: boolean;
  nextDisabled?: boolean;
  backAction?: string;
  nextAction?: string;
}

/** Two large rectangular buttons: back with a left chevron, next with a right. */
export function WizardNav({
  backLabel,
  nextLabel,
  onBack,
  onNext,
  backDisabled = false,
  nextDisabled = false,
  backAction,
  nextAction,
}: WizardNavProps) {
  return (
    <div className="redux-wizard-nav">
      <Button
        variant="outlined"
        size="lg"
        iconText
        className="redux-wizard-nav-button is-back"
        data-action={backAction}
        disabled={backDisabled}
        onClick={onBack}
      >
        <Icon name="chevronLeft" size={18} aria-hidden="true" />
        {backLabel}
      </Button>
      <Button
        variant="solid"
        size="lg"
        iconText
        className="redux-wizard-nav-button is-next"
        data-action={nextAction}
        disabled={nextDisabled}
        onClick={onNext}
      >
        {nextLabel}
        <Icon name="chevronRight" size={18} aria-hidden="true" />
      </Button>
    </div>
  );
}
