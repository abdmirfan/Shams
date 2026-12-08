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
