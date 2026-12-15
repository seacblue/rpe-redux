/**
 * Identifies the session-owned authoring context whose visible changes require
 * a full publication rather than a selection-only repaint.
 */

/** Session fields that make up the authoring context tracked across publications. */
export interface SessionPublicationContext {
  readonly multiLineActive: boolean;
  readonly multiLineMode: string;
  readonly multiLineMerge: boolean;
  readonly lineIndex: number;
  readonly eventLayer: number;
}

/** Build the comparable publication key for the visible authoring context. */
export function sessionPublicationKey(session: SessionPublicationContext): string {
  return `${session.multiLineActive}:${session.multiLineMode}:${session.multiLineMerge}:${session.lineIndex}:${session.eventLayer}`;
}
