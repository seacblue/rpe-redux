/** Axis-aligned hairline separator shared by toolbar and inspector rows. */
import type { CSSProperties } from "react";

/** Axis-aligned hairline separator shared by toolbar and inspector rows. */
export function Divider({ axis = "y", style }: { axis?: "x" | "y"; style?: CSSProperties }) {
  return (
    <span className={`redux-divider redux-divider-${axis}`} aria-hidden="true" style={style} />
  );
}
