/** English and Chinese catalogs expose the same keys and interpolation slots. */
import assert from "node:assert/strict";
import test from "node:test";
import { CAPABILITY_CATALOG } from "../../../core/extensions/capabilityCatalog.ts";
import { DIAGNOSTIC_CODES } from "../../../core/scripts/compiler/diagnostics.ts";
import { enDeferred, zhDeferred } from "../../../i18n/deferred.ts";
import { en, zh } from "../../../i18n/messages/index.ts";

// The runtime catalogs are split between the startup graph and the editor
// shell; the contract is still that their merged forms are complete pairs.
const enFull = { ...en, ...enDeferred };
const zhFull = { ...zh, ...zhDeferred };

const placeholders = (value) =>
  [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1]);

const CAPABILITY_KEY_PREFIX = "settings.extensions.capability.";

/** Trailing closing quotes or brackets a sentence may carry after its full stop. */
const CLOSERS = /["'”’»)\]]+$/;

/** Whether `value` ends as a sentence in a language whose stop marks are `marks`. */
const endsSentence = (value, marks) => marks.test(value.trim().replace(CLOSERS, ""));

test("both catalogs declare the same message keys", () => {
  assert.deepEqual(Object.keys(zhFull).sort(), Object.keys(enFull).sort());
});

test("every catalog value is a non-empty string", () => {
  for (const [key, value] of Object.entries(enFull)) {
    assert.equal(typeof value, "string", `en.${key} is not a string`);
    assert.ok(value.trim().length > 0, `en.${key} is empty`);
  }
  for (const [key, value] of Object.entries(zhFull)) {
    assert.equal(typeof value, "string", `zh.${key} is not a string`);
    assert.ok(value.trim().length > 0, `zh.${key} is empty`);
  }
});

test("settings descriptions close as a sentence in both catalogs", () => {
  const EN_STOP = /[.!?…]$/;
  const ZH_STOP = /[。！？…]$/;
  const keys = Object.keys(enFull).filter((key) => /^settings\..+\.description$/.test(key));
  assert.ok(keys.length > 0, "no settings description keys found");
  for (const key of keys) {
    assert.ok(
      endsSentence(enFull[key], EN_STOP),
      `en.${key} does not end with a full stop: ${enFull[key]}`,
    );
    assert.ok(
      endsSentence(zhFull[key], ZH_STOP),
      `zh.${key} does not end with a full stop: ${zhFull[key]}`,
    );
  }
});

test("paired entries interpolate the same parameters", () => {
  for (const key of Object.keys(enFull)) {
    assert.deepEqual(
      placeholders(zhFull[key]).sort(),
      placeholders(enFull[key]).sort(),
      `${key} has mismatched placeholders`,
    );
  }
});

test("the capability catalog has matching English and Chinese keys and no extras", () => {
  const expected = new Set(CAPABILITY_CATALOG.flatMap((row) => [row.labelKey, row.descriptionKey]));
  assert.equal(expected.size, CAPABILITY_CATALOG.length * 2);
  for (const key of expected) {
    assert.equal(typeof enFull[key], "string", `en.${key} is missing`);
    assert.ok(enFull[key].trim().length > 0, `en.${key} is empty`);
    assert.equal(typeof zhFull[key], "string", `zh.${key} is missing`);
    assert.ok(zhFull[key].trim().length > 0, `zh.${key} is empty`);
  }
  for (const catalog of [enFull, zhFull]) {
    const actual = Object.keys(catalog).filter((key) => key.startsWith(CAPABILITY_KEY_PREFIX));
    assert.deepEqual(actual.sort(), [...expected].sort());
  }
});

const SCRIPT_DIAGNOSTIC_RUNTIME_KEYS = [
  "timeout",
  "cancelled",
  "loopLimit",
  "statementLimit",
  "depthLimit",
  "divisionByZero",
  "moduloByZero",
  "unknownParameter",
  "unknownProcedure",
  "unknownVariable",
  "invalidHandle",
  "readOnly",
  "stalePlan",
  "targetNotFound",
  "invalidEventValue",
  "unavailable",
  "generic",
];

const SCRIPT_DIAGNOSTIC_TYPE_KEYS = [
  "number",
  "string",
  "boolean",
  "beat",
  "color",
  "array",
  "lineId",
  "noteId",
  "eventId",
  "object",
  "unknown",
  "error",
];

test("scriptDiagnostics catalogs cover every compiler code, runtime error, and type name", () => {
  const expectedCodes = DIAGNOSTIC_CODES.map((code) => `scriptDiagnostics.code.${code}`).sort();
  const expectedRuntime = SCRIPT_DIAGNOSTIC_RUNTIME_KEYS.map(
    (key) => `scriptDiagnostics.runtime.${key}`,
  ).sort();
  const expectedTypes = SCRIPT_DIAGNOSTIC_TYPE_KEYS.map(
    (key) => `scriptDiagnostics.type.${key}`,
  ).sort();

  for (const catalog of [enFull, zhFull]) {
    const actualCodes = Object.keys(catalog)
      .filter((key) => key.startsWith("scriptDiagnostics.code."))
      .sort();
    const actualRuntime = Object.keys(catalog)
      .filter((key) => key.startsWith("scriptDiagnostics.runtime."))
      .sort();
    const actualTypes = Object.keys(catalog)
      .filter((key) => key.startsWith("scriptDiagnostics.type."))
      .sort();

    assert.deepEqual(actualCodes, expectedCodes);
    assert.deepEqual(actualRuntime, expectedRuntime);
    assert.deepEqual(actualTypes, expectedTypes);
  }
});
