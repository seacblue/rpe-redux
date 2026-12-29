/** Chrome CDP runner for the browser-hosted smoke journeys. */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient, reservePort, terminateProcess, waitForTarget } from "../cdpHarness.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO = resolve(HERE, "../../..");
const ARTIFACTS = join(REPO, ".scratch", "e2e-smoke-quality", "artifacts");
const START_ATTEMPTS = 3;

function sleep(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

/** Locate an explicitly configured or conventionally installed Chromium browser. */
export function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    process.platform === "win32"
      ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
      : null,
    process.platform === "win32"
      ? "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
      : null,
    process.platform === "win32"
      ? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
      : null,
    process.platform === "win32"
      ? "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
      : null,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error("Chrome was not found; set CHROME_PATH to a Chromium executable.");
}

/**
 * Run the shared browser-compatible journeys against the browser development loop.
 *
 * The runner starts a throwaway Chromium profile, attaches over CDP, and exposes
 * the same methods as the desktop smoke runner so journey code stays shared.
 */
export class BrowserSmokeRunner {
  constructor({ url, timeoutMs = 45000, executable = findBrowserExecutable() } = {}) {
    this.url = url;
    this.timeoutMs = timeoutMs;
    this.executable = executable;
    this.profileDir = null;
    this.port = 0;
    this.process = null;
    this.client = null;
    this.currentScenario = "bootstrap";
    this.checks = 0;
    this.results = [];
  }

  async start() {
    if (!this.url) {
      throw new Error("Browser smoke requires a running development server URL");
    }
    let lastError;
    for (let attempt = 1; attempt <= START_ATTEMPTS; attempt += 1) {
      try {
        return await this.startOnce();
      } catch (error) {
        lastError = error;
        await this.close({ crash: true }).catch(() => undefined);
        if (attempt === START_ATTEMPTS) {
          break;
        }
        await sleep(1000 * attempt);
      }
    }
    throw lastError;
  }

  /** One browser launch attempt; start() retries transient startup failures. */
  async startOnce() {
    this.port = await reservePort();
    this.profileDir = mkdtempSync(join(tmpdir(), "rpe-redux-browser-smoke-"));
    this.process = spawn(
      this.executable,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-default-apps",
        "--disable-extensions",
        "--disable-features=Translate,BackForwardCache",
        "--disable-sync",
        "--autoplay-policy=no-user-gesture-required",
        "--mute-audio",
        "--force-device-scale-factor=1",
        `--window-size=${process.env.REDUX_SMOKE_WINDOW_SIZE ?? "1600,1000"}`,
        `--remote-debugging-port=${this.port}`,
        `--user-data-dir=${this.profileDir}`,
        "about:blank",
      ],
      { stdio: "ignore", windowsHide: true },
    );
    const target = await waitForTarget(this.port, Date.now() + this.timeoutMs, this.process);
    this.client = new CdpClient(target.webSocketDebuggerUrl);
    await this.client.command("Page.enable");
    await this.client.command("Page.addScriptToEvaluateOnNewDocument", {
      source: "globalThis.__REDUX_TEST_API__=true;",
    });
    const targetUrl = this.url.endsWith("/") ? this.url : `${this.url}/`;
    await this.client.command("Page.navigate", { url: targetUrl });
    const deadline = Date.now() + this.timeoutMs;
    await this.waitFor(
      "window.redux installation",
      () => this.evaluate("Boolean(globalThis.window?.redux)"),
      deadline,
    );
    await this.waitFor(
      "home screen mount",
      () =>
        this.evaluate(
          "document.querySelector('.redux-app-shell')?.dataset.atHome === 'true' && document.querySelector('#home')?.hidden === false",
        ),
      deadline,
    );
    return this;
  }

  async evaluate(expression) {
    if (!this.client) {
      throw new Error("Browser smoke runner is not connected");
    }
    // Vite may compile lazy editor chunks on the first document open, so allow
    // more than the CDP default for one evaluation in the development loop.
    return this.client.evaluate(expression, { timeoutMs: 30000 });
  }

  /** Invoke a fixed browser function with structured CDP arguments. */
  async callFunction(functionDeclaration, args = []) {
    if (!this.client) {
      throw new Error("Browser smoke runner is not connected");
    }
    return this.client.callFunction(functionDeclaration, args, { timeoutMs: 30000 });
  }

  /** Send a browser-protocol input command to the headless page. */
  async command(method, params = {}) {
    if (!this.client) {
      throw new Error("Browser smoke runner is not connected");
    }
    return this.client.command(method, params);
  }

  /** Refresh the mounted page and wait for the home surface to return. */
  async reload() {
    await this.command("Page.reload", { ignoreCache: false });
    const deadline = Date.now() + this.timeoutMs;
    await this.waitFor(
      "window.redux after refresh",
      () => this.evaluate("Boolean(globalThis.window?.redux)"),
      deadline,
    );
    await this.waitFor(
      "app shell after refresh",
      () => this.evaluate("Boolean(document.querySelector('.redux-app-shell'))"),
      deadline,
    );
  }

  async callApi(expression) {
    return this.evaluate(`(async () => {
      const redux = globalThis.window?.redux;
      if (!redux) throw new Error("window.redux is not installed");
      return await (${expression});
    })()`);
  }

  async waitFor(label, predicate, deadline = Date.now() + this.timeoutMs) {
    let lastError = "predicate was false";
    while (Date.now() < deadline) {
      try {
        if (await predicate()) {
          return;
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      await sleep(100);
    }
    throw new Error(`Timed out waiting for ${label}: ${lastError}`);
  }

  assert(condition, message) {
    if (!condition) {
      throw new Error(`[${this.currentScenario}] ${message}`);
    }
    this.checks += 1;
  }

  async scenario(name, action) {
    this.currentScenario = name;
    const before = this.checks;
    const started = Date.now();
    try {
      await action();
      this.results.push({
        name,
        status: "passed",
        checks: this.checks - before,
        elapsedMs: Date.now() - started,
      });
    } catch (error) {
      this.results.push({
        name,
        status: "failed",
        checks: this.checks - before,
        elapsedMs: Date.now() - started,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  async screenshot(name) {
    mkdirSync(ARTIFACTS, { recursive: true });
    const result = await this.client.command("Page.captureScreenshot", { format: "png" });
    const path = join(ARTIFACTS, `${name}.png`);
    writeFileSync(path, Buffer.from(result.data, "base64"));
    return path;
  }

  async close({ crash = false } = {}) {
    if (!crash && this.client) {
      try {
        await Promise.race([
          this.client.closeBrowser(),
          new Promise((resolvePromise) => setTimeout(resolvePromise, 1000)),
        ]);
      } catch {
        // The browser may close the socket before acknowledging Browser.close.
      }
    }
    this.client?.close();
    await terminateProcess(this.process);
    this.client = null;
    this.process = null;
    if (this.profileDir) {
      try {
        rmSync(this.profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch (error) {
        if (error?.code !== "EPERM" && error?.code !== "EBUSY") {
          console.warn(`Could not remove the browser smoke profile: ${this.profileDir}`, error);
        }
      }
      this.profileDir = null;
    }
  }
}
