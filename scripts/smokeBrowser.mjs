/**
 * Run the browser-compatible smoke journeys against the running browser loop.
 *
 * Start `npm run dev -- --no-open` first, or pass an explicit development URL.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { journeys } from "../src/test/e2e/journeyGroups.mjs";

const root = resolve(import.meta.dirname, "..");
const scenarios = Object.entries(journeys)
  .filter(([, journey]) => journey.startsAtHome === true)
  .map(([name]) => name);
const args = process.argv.slice(2);

/** Read one `--name=value` argument, or `undefined` when it is absent. */
function argument(name) {
  const prefix = `${name}=`;
  return process.argv.find((entry) => entry.startsWith(prefix))?.slice(prefix.length);
}

function developmentUrl() {
  const explicit = argument("--url") ?? process.env.REDUX_SMOKE_URL;
  if (explicit) {
    return explicit.replace(/\/$/u, "");
  }
  const portsFile = join(root, ".scratch", "dev", "ports.json");
  if (existsSync(portsFile)) {
    const ports = JSON.parse(readFileSync(portsFile, "utf8"));
    if (Number.isInteger(ports.frontendPort)) {
      return `http://127.0.0.1:${ports.frontendPort}`;
    }
  }
  throw new Error(
    "No development URL found. Start `npm run dev -- --no-open` first or pass --url=http://127.0.0.1:<port>.",
  );
}

if (args.includes("--help") || args.includes("-h")) {
  console.log("Browser smoke groups:\n" + scenarios.map((name) => `  ${name}`).join("\n"));
  console.log(
    "\nUsage: npm run smoke:browser [-- --scenario=<group>] [-- --list] [-- --url=<url>]",
  );
  process.exit(0);
}
if (args.includes("--list")) {
  console.log(scenarios.join("\n"));
  process.exit(0);
}

const selected = argument("--scenario");
if (selected && !scenarios.includes(selected)) {
  console.error(`Unknown browser smoke group: ${selected}. Available: ${scenarios.join(", ")}`);
  process.exit(2);
}

const url = developmentUrl();
const failures = [];
for (const scenario of selected ? [selected] : scenarios) {
  console.log(`\n=== browser-smoke:${scenario} ===`);
  const result = spawnSync(
    process.execPath,
    ["src/test/e2eJourneyBrowserSmoke.mjs", `--scenario=${scenario}`, `--url=${url}`],
    { cwd: root, stdio: "inherit" },
  );
  if (result.status !== 0) {
    failures.push(scenario);
  }
}

if (failures.length) {
  console.error(`\nFAIL browser-smoke: ${failures.join(", ")}`);
  process.exitCode = 1;
} else {
  console.log(`\nPASS browser-smoke: ${selected ? 1 : scenarios.length} session(s)`);
}
