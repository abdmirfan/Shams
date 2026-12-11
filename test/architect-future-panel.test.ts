import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { DeltaFile } from "../src/architect/future/cmip6";
import { ensembleDeltas, morphLabel } from "../src/architect/future/cmip6";
import { morphEpw } from "../src/architect/future/morph";
import { computeFuture, futureFileName, hasCity } from "../src/architect/future/compute";
import { defaultSettings, normalizeSettings } from "../src/architect/future/settings";
import { futureEpwText, makeRecipe } from "../src/architect/future/recipe";
import { chartSvg, monthRows, summaryRows } from "../src/architect/future/format";
import { AR, EN } from "../src/architect/future/strings";
import { runFutureJob } from "../src/architect/future/run";
import { FutureClient } from "../src/architect/future/client";
import { parseEpw } from "../src/climate/epw";

const root = join(__dirname, "..");
const BASE = readFileSync(join(root, "data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw"), "utf8");
const F = JSON.parse(readFileSync(join(root, "data/future/cmip6-deltas.json"), "utf8")) as DeltaFile;
const S = defaultSettings();

describe("future settings", () => {
  it("defaults and normalisation", () => {
    expect(S).toEqual({ v: 1, scenario: "ssp245", horizon: "2050", ensemble: "screened" });
    expect(normalizeSettings(null)).toEqual(S);
    expect(normalizeSettings({ scenario: "x", horizon: 2050, ensemble: "all" })).toEqual({ ...S, ensemble: "all" });
    expect(normalizeSettings({ scenario: "ssp585", horizon: "2080" })).toMatchObject({ scenario: "ssp585", horizon: "2080" });
  });
  it("strings: same keys in EN and AR", () => {
    expect(Object.keys(AR).sort()).toEqual(Object.keys(EN).sort());
    expect(AR.notes).toHaveLength(EN.notes.length);
    expect(AR.months).toHaveLength(12);
  });
});

describe("future result", () => {
  const t0 = performance.now();
  const r = computeFuture(BASE, F, "baghdad", S);
  const ms = performance.now() - t0;
  it("the compute is heavy enough to need the worker; the panel never runs it on the UI thread", () => {
    computeFuture(BASE, F, "baghdad", S); // warm
    const t = performance.now();
    computeFuture(BASE, F, "baghdad", S);
    console.log(`future compute: first ${ms.toFixed(0)} ms, warm ${(performance.now() - t).toFixed(0)} ms (Node; runs in a Web Worker in the app)`);
    const panelSrc = readFileSync(join(root, "src/architect/future/panel.ts"), "utf8");
    expect(panelSrc).not.toMatch(/computeFuture\s*\(/);
    expect(panelSrc).toContain("FutureClient");
  });
  it("runFutureJob (the worker's job) gives the same result and reports unknown city / no base", async () => {
    const o = await runFutureJob({ baseText: BASE, siteId: "baghdad", settings: S }, F);
    expect(o.status === "ok" && o.result.text).toBe(r.text);
    expect((await runFutureJob({ baseText: BASE, siteId: "atlantis", settings: S }, F)).status).toBe("unknownCity");
    expect((await runFutureJob({ baseText: null, siteId: "baghdad", settings: S }, F)).status).toBe("noBase");
    expect((await new FutureClient().run({ baseText: null, siteId: "atlantis", settings: S })).status).toBe("unknownCity");
  });
  it("summary agrees with an independent computation from the morphed file", () => {
    const { deltas, models } = ensembleDeltas(F, "baghdad", "ssp245", "2050", "screened");
    const text = morphEpw(BASE, deltas, morphLabel(F, "ssp245", "2050", models, "screened")).text;
    expect(text).toBe(r.text);
    const b = parseEpw(BASE).dryBulb, f = parseEpw(text).dryBulb;
    let sb = 0, sf = 0, b35 = 0, f35 = 0, b40 = 0, f40 = 0;
    for (let i = 0; i < 8760; i++) { sb += b[i]; sf += f[i]; if (b[i] > 35) b35++; if (f[i] > 35) f35++; if (b[i] > 40) b40++; if (f[i] > 40) f40++; }
    expect(r.annual.dTmean).toBeCloseTo((sf - sb) / 8760, 9);
    expect(r.annual.h35).toEqual([b35, f35, f35 - b35]);
    expect(r.annual.h40).toEqual([b40, f40, f40 - b40]);
    expect(r.annual.dTmean).toBeGreaterThan(0.5);
    expect(r.annual.h35[2]).toBeGreaterThan(0);
    expect(r.annual.dHottest).toBeCloseTo(Math.max(...r.futureT) - Math.max(...r.baseT), 9);
    expect(r.annual.solarRatio).toBeGreaterThan(0.8);
    expect(r.annual.windRatio).toBeGreaterThan(0.8);
    expect(r.dT).toHaveLength(12);
    expect(r.models.length).toBeGreaterThan(3);
  });
  it("formats rows, summary and chart", () => {
    expect(monthRows(r, EN)).toHaveLength(12);
    expect(summaryRows(r, AR)).toHaveLength(7);
    expect(chartSvg(r, EN)).toMatch(/^<svg[\s\S]*<\/svg>$/);
    expect(chartSvg(r, EN)).not.toContain("NaN");
  });
  it("file name", () => {
    expect(r.fileName).toBe("IRQ_Baghdad_ERA5-Shams_2026.2_SSP245-2050.epw");
    expect(futureFileName(parseEpw(BASE), { ...S, scenario: "ssp585", horizon: "2080" })).toBe("IRQ_Baghdad_ERA5-Shams_2026.2_SSP585-2080.epw");
  });
});

describe("unknown city and attribution", () => {
  it("reports an unknown site", () => {
    expect(hasCity(F, "baghdad")).toBe(true);
    expect(hasCity(F, "atlantis")).toBe(false);
    expect(() => computeFuture(BASE, F, "atlantis", S)).toThrow(/no future-climate signals for atlantis/);
    expect(EN.unknownCity).toContain("no nearby city");
  });
  it("attribution is in the EPW header COMMENTS 1", () => {
    for (const ens of ["screened", "all"] as const) {
      const r = computeFuture(BASE, F, "baghdad", { ...S, ensemble: ens });
      const c1 = r.text.split(/\r?\n/).find((l) => l.startsWith("COMMENTS 1"))!;
      expect(c1).toContain("Contains CMIP6 model output (Eyring et al. 2016) from");
      expect(c1).toContain("licensed CC BY 4.0");
      expect(c1).toContain("changed by Noor (monthly change factors; Belcher et al. 2005 morphing)");
      for (const m of r.models) expect(c1).toContain(m);
      expect(r.attribution).toContain(r.models[0]);
      expect(c1.includes("GISS-E2-1-G: CC0")).toBe(r.models.includes("GISS-E2-1-G"));
    }
    expect(computeFuture(BASE, F, "baghdad", { ...S, ensemble: "all" }).attribution).toContain("(GISS-E2-1-G: CC0)");
  });
});

describe("recipe", () => {
  const rec = makeRecipe({ ...S, scenario: "ssp585", horizon: "2080" }, "baghdad", "2026.2", F);
  it("is deterministic and matches the panel's file", () => {
    const a = futureEpwText(rec, BASE, F), b = futureEpwText(rec, BASE, F);
    expect(a.text).toBe(b.text);
    expect(a.models.length).toBeGreaterThan(0);
    expect(computeFuture(BASE, F, "baghdad", { ...S, scenario: "ssp585", horizon: "2080" }).text).toBe(a.text);
  });
  it("throws on a mismatched version, method or site", () => {
    expect(() => futureEpwText({ ...rec, deltaVersion: "0:old" }, BASE, F)).toThrow(/delta file/);
    expect(() => futureEpwText({ ...rec, method: "belcher2005-v0" }, BASE, F)).toThrow(/method/);
    expect(() => futureEpwText({ ...rec, site: "atlantis" }, BASE, F)).toThrow(/atlantis/);
  });
});
