/** Renders a contributed field label with its owning plugin provenance. */
import type { ReactNode } from "react";
import { t } from "../../../../i18n/index.ts";

interface ExtensionFieldLabelProps {
  label: ReactNode;
  owner?: string;
}

/**
 * Adds the shared tooltip annotation only when a field has an Extension owner.
 * The focusable annotation keeps the provenance discoverable without changing
 * the label's control relationship or exposing owner metadata on native fields.
 */
export function ExtensionFieldLabel({ label, owner }: ExtensionFieldLabelProps) {
  if (!owner) {
    return label;
  }
  return (
    <span
      className="redux-extension-field-label"
      data-tip-desc={t("common.extensionField.source", { owner })}
      tabIndex={0}
    >
      {label}
    </span>
  );
}
