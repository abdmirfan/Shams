/**
 * Where the oracle tests find noor-core-cli (review N3): NOOR_CORE_CLI, else
 * the release build in src-tauri/target, with ".exe" on Windows. When it is
 * missing the tests are skipped, and this says so once, with the command
 * that builds it, instead of skipping silently.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

const exe = process.platform === "win32" ? "noor-core-cli.exe" : "noor-core-cli";
export const CLI = process.env.NOOR_CORE_CLI ?? join(__dirname, "../src-tauri/target/release", exe);
export const HAVE_CLI = existsSync(CLI);

let told = false;
/** Logs why the native tests are skipped (once per test file). */
export function noteSkip(what: string): void {
  if (HAVE_CLI || told) return;
  told = true;
  console.warn(`[${what}] SKIPPED: ${CLI} not found. Build it with "cd src-tauri; cargo build --release -p noor-core" or set NOOR_CORE_CLI to its path.`);
}
