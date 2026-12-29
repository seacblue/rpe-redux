/** Keep functional unit tests free of frontend and design source dependencies. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SRC = join(ROOT, "src");
const TEST_ROOT = join(SRC, "test");
const UI_ROOTS = [join(SRC, "frontend"), join(SRC, "design")];
const UI_SOURCE_REFERENCE = /(?:^|[^A-Za-z0-9_-])(?:src[/\\])?(?:frontend|design)[/\\]/u;
const TEST_FILE = /\.(?:test|spec)\.[^.]+$/u;

/** Recursively collect files below a directory, skipping missing directories. */
function filesBelow(directory) {
  if (!existsSync(directory)) {
    return [];
  }
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...filesBelow(path));
    } else if (entry.isFile()) {
      files.push(path);
    }
  }
  return files;
}

const display = (path) => relative(ROOT, path).replaceAll("\\", "/");
const failures = [];

for (const root of UI_ROOTS) {
  for (const file of filesBelow(root)) {
    if (TEST_FILE.test(file)) {
      failures.push(`${display(file)}: frontend and design modules do not carry unit tests`);
    }
  }
}

const unitTests = filesBelow(TEST_ROOT).filter((file) => file.endsWith(".test.mjs"));
for (const file of unitTests) {
  const source = readFileSync(file, "utf8");
  if (UI_SOURCE_REFERENCE.test(source)) {
    failures.push(
      `${display(file)}: functional unit tests must not import or read frontend/design source`,
    );
  }
}

if (failures.length > 0) {
  console.error("Test boundary check failed:");
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exitCode = 1;
} else {
  console.log(
    `Test boundaries ok: ${unitTests.length} functional unit tests stay free of frontend/design source.`,
  );
}
