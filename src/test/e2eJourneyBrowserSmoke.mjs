/** Run the browser-compatible smoke journeys against the browser development loop. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BrowserSmokeRunner } from "./e2e/browserRunner.mjs";
import { journeys } from "./e2e/journeyGroups.mjs";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const REPORT_DIR = join(ROOT, ".scratch", "e2e-smoke-quality", "artifacts");

function argument(name, fallback = undefined) {
  const prefix = `${name}=`;
  const value = process.argv.find((entry) => entry.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

async function main() {
  const scenario = argument("--scenario", "all");
  const url = argument("--url");
  console.log("[browser-smoke] entry", JSON.stringify({ scenario, url }));
  const entries = Object.entries(journeys).filter(([, journey]) => journey.startsAtHome === true);
  const selected = scenario === "all" ? entries : entries.filter(([name]) => name === scenario);
  if (!selected.length) {
    throw new Error(
      `Unknown browser smoke scenario ${scenario}; choose one of ${entries.map(([name]) => name).join(", ")}`,
    );
  }
  const runner = new BrowserSmokeRunner({ url });
  try {
    await runner.start();
    for (const [name, journey] of selected) {
      try {
        await runner.scenario(name, () => journey(runner));
      } catch (error) {
        console.error(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    mkdirSync(REPORT_DIR, { recursive: true });
    const report = {
      generatedAt: new Date().toISOString(),
      runner: "src/test/e2eJourneyBrowserSmoke.mjs",
      url,
      selected: selected.map(([name]) => name),
      checks: runner.checks,
      scenarios: runner.results,
      passed: runner.results.every((result) => result.status === "passed"),
    };
    writeFileSync(
      join(REPORT_DIR, "journey-report-browser.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    console.log(`Browser journey report: ${join(REPORT_DIR, "journey-report-browser.json")}`);
    console.log(`Assertions: ${runner.checks}`);
    for (const result of runner.results) {
      console.log(
        `  ${result.status.toUpperCase().padEnd(6)} ${result.name} ` +
          `(${result.checks} assertions, ${result.elapsedMs}ms)`,
      );
    }
    if (!report.passed) {
      process.exitCode = 1;
    }
  } finally {
    await runner.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(
    `FAIL e2eJourneyBrowserSmoke: ${error instanceof Error ? error.stack : String(error)}`,
  );
  process.exitCode = 1;
}
