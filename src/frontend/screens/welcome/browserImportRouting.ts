/** Routes browser importer results so unclaimed formats reach their native importer. */

/** Error raised when every chart importer rejects the selected file. */
export class UnsupportedChartImportError extends Error {
  readonly name = "UnsupportedChartImportError";
  readonly code = "unsupported_chart_format";

  /** Create a stable failure that the feedback policy can turn into a warning Toast. */
  constructor(cause?: unknown) {
    super("No chart importer supports the selected file(s).");
    if (cause !== undefined) {
      Object.defineProperty(this, "cause", { configurable: true, value: cause });
    }
  }
}

/** Return an external import result, or null so another importer can try. */
export function externalImportResult(projectId: string | null): readonly string[] | null {
  return projectId ? [projectId] : null;
}

/** Create the user-facing failure for a selection no importer can handle. */
export function unsupportedChartImportError(
  _fileNames: readonly string[],
  cause?: unknown,
): UnsupportedChartImportError {
  return new UnsupportedChartImportError(cause);
}
