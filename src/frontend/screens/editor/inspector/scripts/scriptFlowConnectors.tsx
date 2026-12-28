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
  highlightTop = highlighted,
  highlightBottom = highlighted,
}: {
  showTop?: boolean;
  showBottom: boolean;
  highlighted?: boolean;
  /** Override the incoming segment without changing the outgoing segment. */
  highlightTop?: boolean;
  /** Override the outgoing segment without changing the incoming segment. */
  highlightBottom?: boolean;
}) {
  return (
    <>
      {showTop && <StepConnector position="top" highlighted={highlightTop} />}
      {showBottom && <StepConnector position="bottom" highlighted={highlightBottom} />}
    </>
  );
}

/** Render the stable row used when a nested body has no statement yet. */
export function EmptyBodyRow({
  message,
  showBottom,
  highlighted = false,
  highlightTop = highlighted,
}: {
  message: string;
  showBottom: boolean;
  highlighted?: boolean;
  highlightTop?: boolean;
}) {
  return (
    <div className="redux-script-block-row redux-script-empty-body-row is-category-flow">
      <StepConnectorPair
        showBottom={showBottom}
        highlighted={highlighted}
        highlightTop={highlightTop}
      />
      <span className="redux-script-empty-body-hint">{message}</span>
    </div>
  );
}
