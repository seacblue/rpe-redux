/** Owns machine-readable schemas for public chart, transaction, and script contracts. */
import { chartSchema, type ChartSchemaDocument, type ChartSchemaKind } from "./chartSchema.ts";
import { apiCall } from "./support.ts";
import type { ApiResult } from "./contract.ts";

/** Return one named public contract schema. */
export const schema = Object.freeze({
  get(kind: ChartSchemaKind = "chart"): ApiResult<ChartSchemaDocument> {
    return apiCall(() => chartSchema(kind));
  },
});

export type SchemaHandle = typeof schema;
