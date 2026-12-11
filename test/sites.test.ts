import { beforeAll, describe, expect, it, vi } from "vitest";
import { SITES, sortedSites } from "../src/site";

let B: typeof import("../src/climate/builtin");
beforeAll(async () => {
  // The i18n module reads localStorage at load time.
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  B = await import("../src/climate/builtin");
});

describe("built-in sites", () => {
  it("has the 18 governorate capitals with Arabic names, Baghdad first", () => {
    expect(SITES.length).toBe(18);
    expect(new Set(SITES.map((s) => s.id)).size).toBe(18);
    for (const s of SITES) expect(s.name.ar).toMatch(/[؀-ۿ]/);
    expect(sortedSites("en")[0].id).toBe("baghdad");
    expect(sortedSites("ar")[0].id).toBe("baghdad");
    const rest = sortedSites("en").slice(1).map((s) => s.name.en);
    expect(rest).toEqual([...rest].sort((a, b) => a.localeCompare(b, "en")));
  });

  it("a city without an installed file reports it clearly, Baghdad is installed", async () => {
    expect(B.hasBuiltinClimate("baghdad")).toBe(true);
    const id = SITES.find((s) => !B.hasBuiltinClimate(s.id))?.id;
    if (!id) return; // all files installed
    await expect(B.loadBuiltinClimate(id)).rejects.toBeInstanceOf(B.ClimateMissingError);
    await expect(B.loadBuiltinClimate(id)).rejects.toThrow(/not installed yet|غير مثبّتة/);
  });
});

describe("built-in climate text (for future-climate morphing)", () => {
  it("is the shipped file as text, fetched once per site and release, and parsed from the same text", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(String(url));
      const { readFileSync } = await import("node:fs");
      const { join } = await import("node:path");
      const file = String(url).split("?")[0].replace(/^.*\/data\/epw\//, "");
      return new Response(readFileSync(join(__dirname, "..", "data", "epw", file), "latin1"));
    });
    try {
      const a = await B.builtinClimateText("baghdad");
      const b = await B.builtinClimateText("baghdad");
      expect(a).toBe(b);
      expect(a.startsWith("LOCATION,")).toBe(true);
      expect(a.split("\n").filter((l) => /^\d{4},/.test(l)).length).toBe(8760);
      const src = await B.loadBuiltinClimate("baghdad");
      expect(src.data.dryBulb.length).toBe(8760);
      expect(calls.length).toBe(1);
    } finally {
      vi.unstubAllGlobals();
      vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    }
  });
});
