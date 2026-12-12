/**
 * Shared Go `redux-service` harness for real Node-to-Go Code Cell and MCP
 * integration tests.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../..", import.meta.url));
const defaultBinary = join(
  root,
  "src-tauri",
  "resources",
  process.platform === "win32" ? "redux-service.exe" : "redux-service",
);

/** Minimal 1x1 PNG used by frame capture transport assertions. */
export const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
export const SAMPLE_PNG_BYTES = Buffer.from(SAMPLE_PNG_BASE64, "base64");

let resolvedBinary = null;
let builtTempDir = null;

/** Resolve an executable `redux-service` binary, building one in temp dir when needed. */
export function resolveServerBinary() {
  if (resolvedBinary && existsSync(resolvedBinary)) {
    return resolvedBinary;
  }
  const explicit = process.env.REDUX_SERVER_BIN;
  if (explicit && existsSync(explicit)) {
    resolvedBinary = explicit;
    return resolvedBinary;
  }
  if (existsSync(defaultBinary)) {
    resolvedBinary = defaultBinary;
    return resolvedBinary;
  }
  const temp = mkdtempSync(join(tmpdir(), "redux-mcp-e2e-bin-"));
  const output = join(temp, process.platform === "win32" ? "redux-service.exe" : "redux-service");
  const build = spawnSync(
    "go",
    ["-C", join(root, "src", "backend"), "build", "-o", output, "./cmd/redux-service"],
    {
      encoding: "utf8",
      windowsHide: true,
    },
  );
  if (build.status !== 0 || !existsSync(output)) {
    rmSync(temp, { recursive: true, force: true });
    return null;
  }
  builtTempDir = temp;
  resolvedBinary = output;
  return resolvedBinary;
}

/** Remove any temporary binary directory created by `resolveServerBinary`. */
export function cleanupBuiltBinary() {
  if (builtTempDir) {
    rmSync(builtTempDir, { recursive: true, force: true });
    builtTempDir = null;
  }
}

/** Start an isolated `redux-service` instance on ephemeral loopback ports. */
export function startServer(binary) {
  const directory = mkdtempSync(join(tmpdir(), "redux-mcp-e2e-data-"));
  const dbPath = join(directory, "redux.db");
  const child = spawn(
    binary,
    ["--port", "0", "--db", dbPath, "--collab-port", "0", "--ai-port", "0"],
    { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  return new Promise((resolve, reject) => {
    let buffer = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      if (!buffer.includes("\n")) {
        return;
      }
      try {
        resolve({
          child,
          ready: JSON.parse(buffer.split("\n")[0]),
          directory,
          dbPath,
          cleanup: async () => {
            if (child.exitCode === null && !child.killed) {
              const exited = new Promise((resolveExit) => {
                const timer = setTimeout(resolveExit, 2_000);
                child.once("exit", () => {
                  clearTimeout(timer);
                  resolveExit();
                });
              });
              try {
                child.kill();
              } catch {
                // Ignore already-exited process.
              }
              await exited;
            }
            try {
              rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
            } catch {
              // Windows may briefly retain SQLite handles after termination.
            }
          },
        });
      } catch (error) {
        reject(error);
      }
    });
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`sidecar exited early (${code}): ${stderr}`)));
  });
}
