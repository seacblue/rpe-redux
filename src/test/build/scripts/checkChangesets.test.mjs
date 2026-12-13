/**
 * Verifies the Changeset gate: pull requests must add one valid bilingual
 * Changeset (never multiple stacked Changesets), deleting an existing Changeset
 * never satisfies `--require`, and every active Changeset must use whitelisted
 * category headings.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  checkChangesets,
  isChangesetPath,
  parseChangedEntries,
  validatePullRequestChangesets,
} from "../../../../scripts/checkChangesets.mjs";

const VALID_CHANGESET = `---
"rpe-redux": patch
---

### 中文

**改进**

- 改进校验流程。

### English

**Improvements**

- Improve validation checks.
`;

/** Build a throwaway tree with a `.changeset` directory and clean it up afterwards. */
function withChangesetTree(files, run) {
  const root = mkdtempSync(join(tmpdir(), "redux-changeset-gate-"));
  try {
    mkdirSync(join(root, ".changeset"), { recursive: true });
    writeFileSync(join(root, ".changeset", "README.md"), "# Changesets\n");
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(root, ".changeset", name), content);
    }
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("matches active changeset files and ignores README or unrelated paths", () => {
  assert.equal(isChangesetPath(".changeset/fix-gate.md"), true);
  assert.equal(isChangesetPath(".changeset\\fix-gate.md"), true);
  assert.equal(isChangesetPath(".changeset/README.md"), false);
  assert.equal(isChangesetPath(".changeset/readme.md"), false);
  assert.equal(isChangesetPath(".changeset/config.json"), false);
  assert.equal(isChangesetPath(".changeset/nested/foo.md"), false);
  assert.equal(isChangesetPath("docs/testing.md"), false);
});

test("parses git diff --no-renames --name-status output", () => {
  const entries = parseChangedEntries(
    "A\t.changeset/one.md\nM\t.changeset/existing.md\nD\t.changeset/old.md\nM\tscripts/checkChangesets.mjs\n",
  );
  assert.deepEqual(entries, [
    { status: "A", path: ".changeset/one.md" },
    { status: "M", path: ".changeset/existing.md" },
    { status: "D", path: ".changeset/old.md" },
    { status: "M", path: "scripts/checkChangesets.mjs" },
  ]);
});

test("requires a changeset and refuses deletion-only diffs", () => {
  assert.throws(
    () => validatePullRequestChangesets([{ status: "M", path: "src/index.ts" }]),
    /must add a \.changeset\/\*\.md file/u,
  );
  assert.throws(
    () => validatePullRequestChangesets([{ status: "M", path: ".changeset/README.md" }]),
    /must add a \.changeset\/\*\.md file/u,
  );
  assert.throws(
    () => validatePullRequestChangesets([{ status: "D", path: ".changeset/old.md" }]),
    /must add a \.changeset\/\*\.md file/u,
  );
});

test("rejects pull requests that add more than one changeset file", () => {
  assert.throws(
    () =>
      validatePullRequestChangesets([
        { status: "A", path: ".changeset/first.md" },
        { status: "A", path: ".changeset/second.md" },
      ]),
    /must add at most one \.changeset\/\*\.md file; found 2/u,
  );
  assert.throws(
    () =>
      validatePullRequestChangesets([
        { status: "A", path: ".changeset/first.md" },
        { status: "A", path: ".changeset/second.md" },
        { status: "A", path: ".changeset/third.md" },
      ]),
    /found 3/u,
  );
});

test("rejects modifying multiple existing changesets without adding one", () => {
  assert.throws(
    () =>
      validatePullRequestChangesets([
        { status: "M", path: ".changeset/first.md" },
        { status: "M", path: ".changeset/second.md" },
      ]),
    /must modify at most one \.changeset\/\*\.md file/u,
  );
});

test("allows one added changeset, one modified changeset, or one added plus existing cleanup", () => {
  assert.deepEqual(
    validatePullRequestChangesets([
      { status: "A", path: ".changeset/own.md" },
      { status: "M", path: ".changeset/README.md" },
    ]),
    { added: [".changeset/own.md"], modified: [] },
  );
  assert.deepEqual(
    validatePullRequestChangesets([{ status: "M", path: ".changeset/existing.md" }]),
    { added: [], modified: [".changeset/existing.md"] },
  );
  assert.deepEqual(
    validatePullRequestChangesets([
      { status: "A", path: ".changeset/own.md" },
      { status: "M", path: ".changeset/existing.md" },
    ]),
    { added: [".changeset/own.md"], modified: [".changeset/existing.md"] },
  );
});

test("checkChangesets validates every active file against the category whitelist", () => {
  withChangesetTree({ "valid.md": VALID_CHANGESET }, (root) => {
    const result = checkChangesets({
      root,
      requireChangeset: true,
      diffEntries: [{ status: "A", path: ".changeset/valid.md" }],
    });
    assert.equal(result.files.length, 1);
  });

  const invalid = VALID_CHANGESET.replace("**Improvements**", "**Changed**");
  withChangesetTree({ "invalid.md": invalid }, (root) => {
    assert.throws(
      () => checkChangesets({ root, requireChangeset: false }),
      /unsupported English category "\*\*Changed\*\*"/u,
    );
  });
});
