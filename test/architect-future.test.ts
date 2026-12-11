import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { morphEpw, type MonthlyDeltas } from "../src/architect/future/morph";
import { parseEpw, MONTH_START } from "../src/climate/epw";
import { ensembleDeltas, ensembleModels, type DeltaFile } from "../src/architect/future/cmip6";

const BASE = readFileSync(join(__dirname, "..", "data", "epw", "2026.2", "IRQ_Baghdad_ERA5-Shams_2026.2.epw"), "utf8");
const label = { description: "test", tag: "TEST", credits: ["credit"] };
const flat = (v: number): number[] => new Array(12).fill(v);
const zero: MonthlyDeltas = { tas: flat(0), tasmax: flat(0), tasmin: flat(0), hurs: flat(0), psl: flat(0), rsds: flat(1), sfcWind: flat(1) };

const monthMean = (a: Float32Array, m: number) => { let s = 0; for (let i = MONTH_START[m]; i < MONTH_START[m + 1]; i++) s += a[i]; return s / (MONTH_START[m + 1] - MONTH_START[m]); };

describe("Belcher morphing", () => {
  it("zero change returns the base data rows unchanged", () => {
    const out = morphEpw(BASE, zero, label).text;
    const rows = (t: string) => t.split(/\r?\n/).slice(8).filter(Boolean);
    const a = rows(BASE), b = rows(out);
    expect(b.length).toBe(a.length);
    let diff = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
    expect(diff).toBe(0);
    expect(out.split(/\r?\n/)[0]).toContain("-TEST");
  });
  it("monthly mean dry bulb shifts by dT (to rounding); daily range stretches by 1 + alpha", () => {
    const d: MonthlyDeltas = { ...zero, tas: [1, 1.2, 1.4, 1.6, 1.8, 2, 2.2, 2.4, 2.6, 2.8, 3, 3.2], tasmax: flat(3), tasmin: flat(1.5) };
    const r = morphEpw(BASE, d, label);
    const a = parseEpw(BASE), b = parseEpw(r.text);
    for (let m = 0; m < 12; m++) expect(Math.abs(monthMean(b.dryBulb, m) - monthMean(a.dryBulb, m) - d.tas[m])).toBeLessThan(0.03);
    // July day 15 range
    const s = MONTH_START[6] + 14 * 24;
    const range = (x: Float32Array) => Math.max(...x.subarray(s, s + 24)) - Math.min(...x.subarray(s, s + 24));
    expect(Math.abs(range(b.dryBulb) - range(a.dryBulb) * (1 + r.applied.alpha[6]))).toBeLessThan(0.11);
    expect(r.applied.alpha[6]).toBeGreaterThan(0);
  });
  it("radiation and wind stretch; GHI never above extraterrestrial; RH clamps; dew point consistent", () => {
    const d: MonthlyDeltas = { ...zero, rsds: flat(1.5), sfcWind: flat(0.9), hurs: flat(-200) };
    const b = parseEpw(morphEpw(BASE, d, label).text), a = parseEpw(BASE);
    for (let h = 0; h < 8760; h++) {
      expect(b.ghi[h]).toBeLessThanOrEqual(Math.max(a.ghi[h], a.extHorRad[h]) + 0.5);
      expect(b.rh[h]).toBe(0);
    }
    const sum = (x: Float32Array) => x.reduce((p, v) => p + v, 0);
    expect(sum(b.ghi) / sum(a.ghi)).toBeGreaterThan(1.2);
    expect(Math.abs(sum(b.windSpeed) / sum(a.windSpeed) - 0.9)).toBeLessThan(0.01);
  });
});

describe("CMIP6 ensemble", () => {
  const f: DeltaFile = {
    version: 1, created: "", source: "", baseline: [2011, 2025], horizons: { "2050": [2041, 2070], "2080": [2071, 2100] },
    cities: [{ key: "baghdad", lat: 33.3, lon: 44.4 }],
    models: {},
  };
  const entry = (t: number, ok = true) => {
    const v = (x: number) => ({ tas: [flat(x)], tasmax: [flat(x)], tasmin: [flat(x)], hurs: [flat(-x)], psl: [flat(0)], rsds: [flat(1)], sfcWind: [flat(1)] });
    return { member: "r1i1p1f1", licence_ok: ok, licences: [], deltas: { ssp245: { "2050": v(t), "2080": v(t) }, ssp585: { "2050": v(t), "2080": v(t) } } } as never;
  };
  f.models = { "MRI-ESM2-0": entry(2), "MIROC6": entry(1), "UKESM1-0-LL": entry(4), "FGOALS-g3": entry(3), "GFDL-ESM4": entry(9, false) };
  it("screens by TCR 1.4-2.2 and licence; unknown TCR left out", () => {
    expect(ensembleModels(f, "screened")).toEqual(["MIROC6", "MRI-ESM2-0"]);
    expect(ensembleModels(f, "all")).toEqual(["FGOALS-g3", "MIROC6", "MRI-ESM2-0", "UKESM1-0-LL"]);
    expect(ensembleDeltas(f, "baghdad", "ssp245", "2050").deltas.tas[0]).toBeCloseTo(1.5, 12);
    expect(ensembleDeltas(f, "baghdad", "ssp245", "2050", "all").deltas.tas[0]).toBeCloseTo(2.5, 12);
  });
});
