import { describe, expect, it } from "vitest";
import { DELTA0, glaser, psat, dewTemp, interiorFor, classDp, startingMonth, HUMIDITY_CLASS_DP } from "../src/architect/condensation/glaser";

const flat = (v: number) => new Array(12).fill(v);

describe("ISO 13788 Glaser", () => {
  it("saturation pressure (ISO 13788 eqs) and its inverse", () => {
    expect(psat(0)).toBeCloseTo(610.5, 6);
    expect(psat(20)).toBeCloseTo(2337, 0);
    expect(psat(-10)).toBeCloseTo(259.3, 0); // over ice
    for (const t of [-20, -3, 0, 7.5, 25, 40]) expect(dewTemp(psat(t))).toBeCloseTo(t, 9);
  });

  it("vapour-open wall, mild outside: no condensation, pressure line straight", () => {
    const r = glaser([{ name: "brick", R: 0.3, sd: 2 }, { name: "plaster", R: 0.03, sd: 0.2 }], { te: flat(12), rhe: flat(70) }, { humidityClass: 2 }, 0.13);
    expect(r.startMonth).toBe(-1);
    expect(r.maxAccum).toBe(0);
    const m = r.months[0];
    // linear in s_d: p at the brick|plaster interface (inside plaster has s_d 0.2 of total 2.2)
    expect(m.p[1]).toBeCloseTo(m.pi + (0.2 / 2.2) * (m.pe - m.pi), 6);
  });

  it("insulation inside a vapour-tight outer skin: condensation rate matches the hand formula", () => {
    const layers = [{ name: "membrane", R: 0.01, sd: 100 }, { name: "insulation", R: 2, sd: 0.1 }]; // outside first
    const te = -5, rhe = 80;
    const r = glaser(layers, { te: flat(te), rhe: flat(rhe) }, { humidityClass: 3 }, 0.13);
    const jan = r.months[0];
    // interface between insulation (inside) and membrane (outside) = index 1
    const RT = 0.13 + 2.01 + 0.04;
    const tc = 20 - ((0.13 + 2) / RT) * 25;
    const pc = psat(tc);
    const expected = DELTA0 * ((jan.pi - pc) / 0.1 - (pc - jan.pe) / 100) * 31 * 86400;
    expect(jan.temps[1]).toBeCloseTo(tc, 9);
    expect(jan.gc[1]).toBeCloseTo(expected, 12);
    expect(jan.gc[1]).toBeGreaterThan(0);
    // constant winter all year never dries: water left at the end
    expect(r.remaining).toBeGreaterThan(0);
  });

  it("winter condensation dries out in summer (mass balance over the cycle)", () => {
    const layers = [{ name: "board", R: 0.01, sd: 3 }, { name: "insulation", R: 2, sd: 0.1 }];
    const te = [-5, -3, 2, 8, 14, 22, 28, 27, 20, 12, 4, -2];
    const r = glaser(layers, { te, rhe: flat(75) }, { humidityClass: 2, coolTo: null }, 0.13);
    expect(r.startMonth).toBeGreaterThanOrEqual(0);
    expect(r.maxAccum).toBeGreaterThan(0);
    let sumG = 0;
    for (const m of r.months) sumG += m.gc[1];
    // remaining = accumulated condensation - evaporation (evaporation capped at the water present)
    expect(r.remaining).toBeLessThanOrEqual(Math.max(0, sumG) + 1e-12);
    expect(r.remaining).toBe(0);
  });

  it("interior rules: humidity class excess, heated / cooled / free months", () => {
    // ISO 13788:2012 Annex A class upper limits (CEN class limits, Janssens et al. AIVC 2003 Table 2):
    // dp < 270 - 13.5 te, 540 - 27 te, 810 - 40.5 te, 1080 - 54 te Pa; constant below 0 C, 0 at 20 C.
    // ISO 13788:2012 4.3.2 formula 2: p_i = p_e + dp, no 1.10 factor (that was ISO 13788:2001 4.2.4 c) 1)).
    expect(HUMIDITY_CLASS_DP).toEqual({ 1: 270, 2: 540, 3: 810, 4: 1080, 5: 1350 });
    for (const [c, a, b] of [[1, 270, 13.5], [2, 540, 27], [3, 810, 40.5], [4, 1080, 54]] as const)
      for (const te of [0, 5, 10, 19]) expect(classDp(c, te)).toBeCloseTo(a - b * te, 9);
    expect(classDp(3, -10)).toBe(810);
    expect(classDp(3, 20)).toBe(0);
    expect(classDp(3, 30)).toBe(0);
    const h = interiorFor(0, 80, { humidityClass: 3 });
    expect(h.mode).toBe("heated");
    expect(h.ti).toBe(20);
    expect(h.pi - h.pe).toBeCloseTo(810, 9);
    // a given monthly mean vapour pressure is used as p_e
    expect(interiorFor(0, 80, { humidityClass: 3 }, 500).pi).toBeCloseTo(1310, 9);
    expect(interiorFor(35, 20, { humidityClass: 3 }).mode).toBe("cooled");
    expect(interiorFor(23, 40, { humidityClass: 3 }).mode).toBe("free");
    expect(interiorFor(35, 20, { humidityClass: 3, coolTo: null }).mode).toBe("free");
  });

  it("surface mould check: poorly insulated wall in cold humid months fails, insulated passes", () => {
    const climate = { te: flat(0), rhe: flat(85) };
    const bad = glaser([{ name: "concrete", R: 0.1, sd: 13 }], climate, { humidityClass: 2 }, 0.13);
    const good = glaser([{ name: "concrete", R: 0.1, sd: 13 }, { name: "insulation", R: 2.5, sd: 0.15 }], climate, { humidityClass: 2 }, 0.13);
    expect(bad.surface!.mouldOk).toBe(false);
    expect(good.surface!.mouldOk).toBe(true);
    // ISO 13788:2012 4.4.1: Rsi = 0.25 for the surface check, whatever Rsi the interstitial check uses
    expect(good.surface!.fRsi).toBeCloseTo(1 - 0.25 / (0.25 + 2.6 + 0.04), 9);
  });

  it("starting month follows ISO 13788 6.4.3 (step back from a wet trial month)", () => {
    // Reviewer's synthetic case: condensation in September and October; the cycle must start in September.
    const layers = [{ name: "board", R: 0.01, sd: 3 }, { name: "insulation", R: 2, sd: 0.1 }];
    const te = [12, 13, 15, 18, 20, 22, 23, 22, -2, -2, 12, 12];
    const r = glaser(layers, { te, rhe: flat(80) }, { humidityClass: 2, coolTo: null }, 0.13);
    expect(r.startMonth).toBe(8);
    expect(r.remaining).toBe(0);
    // two months of condensation accumulate before any drying
    const sep = r.months[8], oct = r.months[9];
    expect(oct.Ma[1]).toBeCloseTo(sep.gc[1] + oct.gc[1], 9);
    expect(r.maxAccum).toBeCloseTo(oct.Ma[1], 9);
    expect(r.maxAccum).toBeGreaterThan(sep.Ma[1]);
  });

  it("startingMonth: the three cases of 6.4.3", () => {
    const wet = (ms: number[]) => (m: number) => ms.includes(m);
    expect(startingMonth(wet([8, 9]), 9)).toBe(8); // trial wet: back to Aug (dry), start Sep
    expect(startingMonth(wet([8, 9]), 5)).toBe(8); // trial dry: forward to the first wet month
    expect(startingMonth(wet([11, 0, 1]), 0)).toBe(11); // across the year end
    expect(startingMonth(wet([]), 3)).toBe(-1); // free of condensation
    expect(startingMonth(() => true, 4)).toBe(4); // every month wet: start at the trial month
  });
});

import { CONSTRUCTIONS, getMaterial, prop } from "../src/materials/library";
import { checkConstruction, monthlyClimate, vapourLayers, VAPOUR_TIGHT_SD } from "../src/architect/condensation/construction";
import { AIR_GAP } from "../src/materials/uvalue";
const metal = (id: string) => getMaterial(id)?.category === "metal";
import { parseEpw } from "../src/climate/epw";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("library constructions in Iraqi climates", () => {
  for (const city of ["Baghdad", "Basra", "Sulaymaniyah"]) {
    it(`${city}: every construction either runs or names the materials missing mu`, () => {
      const epw = parseEpw(readFileSync(join(__dirname, "..", "data", "epw", "2026.2", `IRQ_${city}_ERA5-Shams_2026.2.epw`), "utf8"));
      const climate = monthlyClimate(epw.dryBulb, epw.rh);
      for (const c of CONSTRUCTIONS) {
        const r = checkConstruction(c, prop, climate, { humidityClass: 2 }, metal);
        if (r.skipped) expect(r.skipped).toBe(c.exposure);
        else if (r.result) {
          expect(Number.isFinite(r.result.maxAccum)).toBe(true);
          expect(r.result.months.length).toBe(12);
        } else expect(r.missingMu.length).toBeGreaterThan(0);
      }
    });
  }
});

describe("layer rules", () => {
  const epw = parseEpw(readFileSync(join(__dirname, "..", "data", "epw", "2026.2", "IRQ_Baghdad_ERA5-Shams_2026.2.epw"), "utf8"));
  const climate = monthlyClimate(epw.dryBulb, epw.rh);
  it("air layers: s_d = 0.01 m whatever the thickness (ISO 13788:2012 4.1)", () => {
    const c = { id: "t", names: { en: "t", ar: "t" }, kind: "wall" as const, layers: [{ material: AIR_GAP, thickness: 0.05 }, { material: "a", thickness: 0.1 }], note: "" };
    const l = vapourLayers(c, [0.18, 0.1], ((_: string, k: string) => (k === "mu" ? 10 : 1)) as never).layers;
    expect(l[0].sd).toBeCloseTo(0.01, 12);
    expect(l[1].sd).toBeCloseTo(1, 12);
  });
  it("monthly p_e is the mean of the hourly vapour pressures", () => {
    const t = Array.from({ length: 8760 }, (_, h) => (h % 2 ? 10 : 30));
    const rh = Array.from({ length: 8760 }, (_, h) => (h % 2 ? 90 : 30));
    const c = monthlyClimate(t, rh);
    expect(c.te[0]).toBeCloseTo(20, 9);
    expect(c.pe![0]).toBeCloseTo((0.9 * psat(10) + 0.3 * psat(30)) / 2, 6);
    expect(c.pe![0]).not.toBeCloseTo(0.6 * psat(20), 0);
  });
  it("steel door: air core s_d 0.01 m, steel vapour-tight, so it runs and passes no vapour", () => {
    const c = CONSTRUCTIONS.find((x) => x.id === "door-steel")!;
    const r = checkConstruction(c, prop, climate, { humidityClass: 2 }, metal);
    expect(r.missingMu).toEqual([]);
    expect(r.result).not.toBeNull();
    expect(r.result!.maxAccum).toBe(0);
  });
  it("partitions and ground slabs are skipped, not checked against outdoor air", () => {
    for (const c of CONSTRUCTIONS.filter((x) => x.exposure && x.exposure !== "exterior")) {
      const r = checkConstruction(c, prop, climate, { humidityClass: 2 }, metal);
      expect(r.skipped).toBe(c.exposure);
      expect(r.result).toBeNull();
    }
  });
  it("a missing mu is reported, never substituted", () => {
    const c = { id: "t", names: { en: "t", ar: "t" }, kind: "wall" as const, layers: [{ material: "no-such", thickness: 0.2 }], note: "" };
    const r = checkConstruction(c, (id, k) => (k === "conductivity" ? 1 : undefined), climate, { humidityClass: 2 });
    expect(r.result).toBeNull();
    expect(r.missingMu).toEqual(["no-such"]);
  });
  it("bridged layer: parallel vapour paths (permeances add by area)", () => {
    const c = { id: "t", names: { en: "t", ar: "t" }, kind: "wall" as const, layers: [{ material: "a", thickness: 0.1, bridge: { material: "b", fraction: 0.2 } }], note: "" };
    const p = (id: string, k: string) => (k === "conductivity" ? 1 : id === "a" ? 10 : 40);
    expect(vapourLayers(c, [0.1], p as never).layers[0].sd).toBeCloseTo(0.1 / 0.085, 12); // 1/mu = 0.8/10 + 0.2/40
    // Tight main material: only the bridge passes vapour, sd = mu_b * d / f.
    expect(vapourLayers(c, [0.1], p as never, (id) => id === "a").layers[0].sd).toBeCloseTo(40 * 0.1 / 0.2, 12);
    expect(checkConstruction(c, p as never, climate, { humidityClass: 2 }, (id) => id === "a").missingMu).toEqual([]);
    expect(VAPOUR_TIGHT_SD).toBeGreaterThan(1000);
  });
});
