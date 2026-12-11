/**
 * Where the oracle tests find noor-core-cli (review N3): NOOR_CORE_CLI, else
 * the release build in src-tauri/target, with ".exe" on Windows. When it is
 * missing the tests are skipped, and this says so once, with the command
 * that builds it, instead of skipping silently.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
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

/** Newest modification time of the core's sources (src/ and Cargo files; tests/ and benches/ are skipped). */
function newestSource(dir = join(__dirname, "../src-tauri/noor-core")): number {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      // Integration tests and benches are not part of the CLI binary: editing them must not mark it stale.
      if (!["target", "tests", "benches"].includes(e.name)) t = Math.max(t, newestSource(p));
    }
    else if (/\.(rs|toml)$/.test(e.name)) t = Math.max(t, statSync(p).mtimeMs);
  }
  return t;
}

/**
 * The CLI was built before the core's sources last changed (Windows triage 2026-12-11: seven
 * native tests failed against a CLI two days old). core-cli-fresh.test.ts fails loudly on it.
 */
export const CLI_STALE = HAVE_CLI && statSync(CLI).mtimeMs < newestSource();
