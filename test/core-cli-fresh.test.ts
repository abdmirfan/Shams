/** The native tests must run against a CLI built from the current core (Windows triage 2026-12-11). */
import { expect, it } from "vitest";
import { CLI, CLI_STALE, HAVE_CLI } from "./core-cli";

it.skipIf(!HAVE_CLI)("noor-core-cli is built from the current core sources", () => {
  expect(CLI_STALE, `${CLI} is older than the core's sources: rebuild it with "cd src-tauri; cargo build --release -p noor-core"`).toBe(false);
});
