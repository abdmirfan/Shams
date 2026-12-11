import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { epwLabel, parseEpw } from "../src/climate/epw";

let B: typeof import("../src/climate/builtin");
beforeAll(async () => {
  // The i18n module (imported by builtin.ts) reads localStorage at load time.
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  B = await import("../src/climate/builtin");
});

describe("built-in climate releases", () => {
  it("orders releases newest first, lettered variants before the plain release", () => {
    const r = ["2026.2", "2027.1", "2026.2c", "2026.1", "2026.2b"].sort(B.compareReleases);
    expect(r).toEqual(["2027.1", "2026.2c", "2026.2b", "2026.2", "2026.1"]);
  });
  it("lists the installed releases of a city", () => {
    expect(B.builtinReleases("baghdad")).toContain("2026.2");
    // New projects get the manifest default, not simply the newest installed release.
    const manifest = JSON.parse(readFileSync("data/epw/releases.json", "utf8"));
    expect(B.builtinReleases("baghdad")).toContain(manifest.default);
    expect(B.builtinRelease("baghdad")).toBe(manifest.default);
  });
  it("labels a lettered release", () => {
    const text = readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8")
      .replace("climate data release 2026.2.", "climate data release 2026.2c.");
    expect(epwLabel(parseEpw(text))).toBe("Baghdad ERA5 2026.2c");
  });
});
