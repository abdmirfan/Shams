import { describe, expect, it } from "vitest";
import { DELTA0, glaser, psat, dewTemp, interiorFor } from "../src/architect/condensation/glaser";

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
    const h = interiorFor(0, 80, { humidityClass: 3 });
    expect(h.mode).toBe("heated");
    expect(h.ti).toBe(20);
    expect(h.pi - h.pe).toBeCloseTo(0.008 * 462 * ((293.15 + 273.15) / 2) * 1.1, 6);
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
    expect(good.surface!.fRsi).toBeCloseTo(1 - 0.25 / (0.13 + 2.6 + 0.04), 9);
  });
});

import { CONSTRUCTIONS, getMaterial, prop } from "../src/materials/library";
import { checkConstruction, monthlyClimate, vapourLayers, VAPOUR_TIGHT_SD } from "../src/architect/condensation/construction";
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
  it("steel door: air core mu = 1, steel vapour-tight, so it runs and passes no vapour", () => {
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
