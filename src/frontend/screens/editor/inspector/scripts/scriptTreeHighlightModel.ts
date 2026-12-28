/** Owns the pure tree relationships used to highlight selected and target connectors. */

import type { DropTarget, ScriptChildListId, StepPath } from "./scriptEditorTypes.ts";
import { listKey, pathKey } from "./scriptEditorOperations.tsx";

/** The stable location of one step in its tree, independent of DOM layout. */
export type TreeNodeLocation = {
  readonly path: StepPath;
  readonly parentPath: StepPath | null;
  readonly childListId: ScriptChildListId;
  readonly index: number;
  readonly rootPath: StepPath;
};

/** The connector side at the front of a list insertion boundary. */
export type TreeConnectorSide = "top" | "bottom";

/** Locate a step and expose the tree facts shared by selection and drag feedback. */
export function locateTreeNode(path: StepPath): TreeNodeLocation | null {
  const last = path.at(-1);
  if (!last) {
    return null;
  }
  return {
    path,
    parentPath: path.length > 1 ? path.slice(0, -1) : null,
    childListId: last.childListId,
    index: last.index,
    rootPath: [path[0]],
  };
}

/** Return the parent step path for a node, or null for a root-flow node. */
export function parentTreePath(path: StepPath): StepPath | null {
  return locateTreeNode(path)?.parentPath ?? null;
}

/** Return every sibling path in the node's ordered child list. */
export function siblingTreePaths(path: StepPath, siblingCount: number): readonly StepPath[] {
  const location = locateTreeNode(path);
  if (!location || siblingCount <= 0) {
    return [];
  }
  const prefix = location.parentPath ?? [];
  return Array.from({ length: siblingCount }, (_, index) => [
    ...prefix,
    { childListId: location.childListId, index },
  ]);
}

/** Return the stable identity of the connector owned by a node's left edge. */
export function leftConnectorKey(path: StepPath, side: TreeConnectorSide = "top"): string {
  return `${pathKey(path)}:${side}`;
}

/** Return whether a target belongs to the exact child list, not its parent node. */
export function isTargetList(
  target: DropTarget | null,
  pathPrefix: StepPath,
  childListId: ScriptChildListId,
): boolean {
  return Boolean(
    target &&
    target.pathPrefix !== undefined &&
    listKey(target.pathPrefix, target.childListId ?? "root") === listKey(pathPrefix, childListId),
  );
}
