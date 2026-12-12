/** Validate active Changeset files and enforce the bilingual release-note contract. */
import { execFileSync } from "node:child_process";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { changesetFiles, readChangeset } from "./releaseNotes.mjs";

/** Return whether a repository-relative path is an active Changeset Markdown file. */
export function isChangesetPath(file) {
  const normalized = file.replace(/\\/gu, "/");
  return /^\.changeset\/[^/]+\.md$/iu.test(normalized) && !/\/readme\.md$/iu.test(normalized);
}

/**
 * Parse `git diff --no-renames --name-status` output into status/path entries.
 * Each entry keeps its single-letter Git status (`A`, `M`, `D`, etc.) and normalized path.
 */
export function parseChangedEntries(output) {
  const entries = [];
  for (const rawLine of output.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const [status, ...rest] = line.split("\t");
    const path = rest.join("\t").replace(/\\/gu, "/");
    if (status && path) {
      entries.push({ status: status[0], path });
    }
  }
  return entries;
}

/** Read the diff status entries between the PR base and head when CI supplied both SHAs. */
function readPullRequestDiffEntries(root) {
  const base = process.env.CHANGESET_BASE_SHA;
  const head = process.env.CHANGESET_HEAD_SHA;
  if (!base || !head) {
    return null;
  }
  const output = execFileSync("git", ["diff", "--no-renames", "--name-status", base, head], {
    cwd: root,
    encoding: "utf8",
  });
  return parseChangedEntries(output);
}

/**
 * Validate the Changeset files touched by one pull request under `--require`.
 *
 * A non-release pull request must add a Changeset (or update a single existing
 * one) and must never add more than one `.changeset/*.md` file, which blocks
 * stacked branches from carrying multiple Changesets into one squash merge.
 * Deleting an existing Changeset never satisfies the requirement.
 */
export function validatePullRequestChangesets(entries) {
  const changesets = (entries ?? []).filter((entry) => isChangesetPath(entry.path));
  const added = changesets
    .filter((entry) => entry.status === "A" || entry.status === "C")
    .map((entry) => entry.path);
  const modified = changesets
    .filter((entry) => entry.status === "M" || entry.status === "T")
    .map((entry) => entry.path);

  if (added.length > 1) {
    throw new Error(
      `A pull request must add at most one .changeset/*.md file; found ${added.length}: ${added.join(", ")}.`,
    );
  }
  if (added.length === 0 && modified.length === 0) {
    throw new Error("Every non-release pull request must add a .changeset/*.md file.");
  }
  if (added.length === 0 && modified.length > 1) {
    throw new Error(
      `A pull request must modify at most one .changeset/*.md file when adding none; found ${modified.length}: ${modified.join(", ")}.`,
    );
  }
  return { added, modified };
}

/** Validate every active Changeset under `root`, and enforce the PR diff gate when requested. */
export function checkChangesets({
  root,
  requireChangeset = false,
  diffEntries = null,
  log = () => {},
}) {
  if (requireChangeset) {
    validatePullRequestChangesets(diffEntries ?? []);
  }
  const files = changesetFiles(root);
  for (const file of files) {
    readChangeset(file, relative(root, file).split("\\").join("/"));
  }
  log(
    files.length === 0
      ? "Changeset check passed: no active changesets."
      : `Changeset check passed: ${files.length} active changeset${files.length === 1 ? "" : "s"}.`,
  );
  return { files };
}

const invokedAsScript =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedAsScript) {
  const root = join(import.meta.dirname, "..");
  const requireChangeset = process.argv.includes("--require");
  checkChangesets({
    root,
    requireChangeset,
    diffEntries: requireChangeset ? readPullRequestDiffEntries(root) : null,
    log: console.log,
  });
}
