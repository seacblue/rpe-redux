/** Stateless flow-tree connector primitives shared by step rows and empty bodies. */

export type StepConnectorPosition = "top" | "bottom";

/** Render one explicit tree connector segment owned by its step row. */
export function StepConnector({
  position,
  highlighted = false,
}: {
  position: StepConnectorPosition;
  highlighted?: boolean;
}) {
  return (
    <span
      className={`redux-script-tree-connector redux-script-tree-connector-${position}${highlighted ? " is-highlighted" : ""}`}
      aria-hidden="true"
    />
  );
}

/** Render optional upper and lower connector segments for one step. */
export function StepConnectorPair({
  showTop = true,
  showBottom,
  highlighted = false,
}: {
  showTop?: boolean;
  showBottom: boolean;
  highlighted?: boolean;
}) {
  return (
    <>
      {showTop && <StepConnector position="top" highlighted={highlighted} />}
      {showBottom && <StepConnector position="bottom" highlighted={highlighted} />}
    </>
  );
}

/** Render the stable row used when a nested body has no statement yet. */
export function EmptyBodyRow({
  message,
  showBottom,
  highlighted = false,
}: {
  message: string;
  showBottom: boolean;
  highlighted?: boolean;
}) {
  return (
    <div className="redux-script-block-row redux-script-empty-body-row is-category-flow">
      <StepConnectorPair showBottom={showBottom} highlighted={highlighted} />
      <span className="redux-script-empty-body-hint">{message}</span>
    </div>
  );
}
