/**
 * One titled settings group.
 *
 * Settings pages stack `SettingsSection`s inside the settings window; the
 * window owns the page title, scrolling, and search chrome. A section owns the
 * shared compact heading rule, optional description, and group rhythm. Use
 * `FieldRows` / `FieldRow` for its controls and `FooterBar` for actions that
 * close the group.
 */
import type { ReactNode } from "react";

export interface SettingsSectionProps {
  title?: ReactNode;
  description?: ReactNode;
  /** Stable id for the section heading, for aria-labelledby references. */
  headingId?: string;
  className?: string;
  children?: ReactNode;
}

/** A settings group with the shared heading, description, and spacing. */
export function SettingsSection({
  title,
  description,
  headingId,
  className = "",
  children,
}: SettingsSectionProps): React.JSX.Element {
  return (
    <section
      className={`redux-setting-group${className ? ` ${className}` : ""}`}
      aria-labelledby={headingId && title ? headingId : undefined}
    >
      {title && <h3 id={headingId}>{title}</h3>}
      {description && <p className="redux-setting-description">{description}</p>}
      {children}
    </section>
  );
}
