import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Re-review S-2: MIT and Apache-2.0 notices must travel with the binary, and the About box points to the file.
describe("third-party notices", () => {
  const root = join(__dirname, "..");
  it("THIRD_PARTY_NOTICES.md is a Tauri bundle resource next to the app", () => {
    const conf = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
    const res = conf.bundle.resources as Record<string, string>;
    expect(res["../THIRD_PARTY_NOTICES.md"]).toBe("THIRD_PARTY_NOTICES.md");
    expect(existsSync(join(root, "THIRD_PARTY_NOTICES.md"))).toBe(true);
  });
});
