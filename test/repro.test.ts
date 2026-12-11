import { describe, expect, it, vi } from "vitest";
import { effectiveRayOffset } from "../src/analysis";
import { parseModel } from "../src/import/parse";
import { csvReproComments, shortHash } from "../src/ui/repro";
import { periodWraps } from "../src/ui/period";
import { createHash } from "node:crypto";

describe("reproducibility lines", () => {
  const base = { sha256: "ab".repeat(32), sunFormula: "radiance" as const, colourSet: "original", glassTransmits: true };
  it("prints full hash, formula, colour set and the glass setting with 100 % vs 0.64", () => {
    const c = csvReproComments(base).join("\n");
    expect(c).toContain(`Model SHA-256: ${"ab".repeat(32)}`);
    expect(c).toContain("gendaymtx");
    expect(c).toContain("Colour set: original");
    expect(c).toMatch(/on \(glass is left out and passes 100 % of the sun, not Honeybee's visible transmittance of 0\.64/);
    expect(csvReproComments({ ...base, sunFormula: "noaa", glassTransmits: false, sha256: undefined }).join("\n")).toMatch(/NOAA.*\n.*\n.*off.*/s);
    expect(shortHash(base.sha256)).toBe("ab".repeat(6));
  });
  it("ray offset is the actual one: nominal near the origin, raised far away", () => {
    expect(effectiveRayOffset(0.1, 200)).toBe(0.1);
    expect(effectiveRayOffset(0.01, 100)).toBe(0.01);
    expect(effectiveRayOffset(0.1, 1e6)).toBeCloseTo(4, 6);
  });
  it("climate release comes from the built-in file list", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const { builtinRelease } = await import("../src/climate/builtin");
    expect(builtinRelease("baghdad")).toMatch(/^\d{4}\.\d[a-z]?$/);
    expect(builtinRelease("nowhere")).toBeNull();
  });
  it("custom period with start after end wraps the year", () => {
    expect(periodWraps({ startMonth: 11, startDay: 15, endMonth: 2, endDay: 10 })).toBe(true);
    expect(periodWraps({ startMonth: 2, startDay: 10, endMonth: 2, endDay: 10 })).toBe(false);
    expect(periodWraps({ startMonth: 6, startDay: 1, endMonth: 8, endDay: 31 })).toBe(false);
  });
});

describe("model hash", () => {
  it("SHA-256 of the source bytes lands in the import report", async () => {
    const bytes = new TextEncoder().encode("o a\nv 0 0 0\nv 1 0 0\nv 1 1 0\nf 1 2 3\n");
    const parsed = await parseModel({ name: "a.obj", bytes, companions: {} }, { rhino: async () => null, ifc: async () => null as never });
    expect(parsed.report.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
  });
});
