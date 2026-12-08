import { describe, expect, it } from "vitest";
import { pickRelease } from "../src/project/climaterelease";

describe("project climate release", () => {
  const installed = ["2026.2c", "2026.2", "2025.2"]; // newest first
  it("loads the saved release when installed", () => {
    expect(pickRelease("2026.2", installed)).toEqual({ release: "2026.2", missing: null });
    expect(pickRelease("2025.2", installed)).toEqual({ release: "2025.2", missing: null });
  });
  it("falls back to the newest and reports the missing one", () => {
    expect(pickRelease("2024.1", installed)).toEqual({ release: "2026.2c", missing: "2024.1" });
  });
  it("new projects and files without a release use the newest", () => {
    expect(pickRelease(undefined, installed)).toEqual({ release: "2026.2c", missing: null });
    expect(pickRelease(null, installed)).toEqual({ release: "2026.2c", missing: null });
  });
  it("uses the explicit default, not the newest, for new projects and missing releases", () => {
    const shipped = ["2026.2b", "2026.2"];
    expect(pickRelease(undefined, shipped, "2026.2")).toEqual({ release: "2026.2", missing: null });
    expect(pickRelease("2025.1", shipped, "2026.2")).toEqual({ release: "2026.2", missing: "2025.1" });
    expect(pickRelease("2026.2b", shipped, "2026.2")).toEqual({ release: "2026.2b", missing: null }); // saved release kept
    expect(pickRelease(undefined, shipped, "2027.1")).toEqual({ release: "2026.2b", missing: null }); // default not installed
  });
  it("no installed file: nothing to load, nothing to report", () => {
    expect(pickRelease("2026.2", [])).toEqual({ release: null, missing: null });
  });
});
