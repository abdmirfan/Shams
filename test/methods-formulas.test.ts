/**
 * The Methods page equations (src/ui/methods-formulas.ts):
 * 1. every TeX string has its pre-rendered MathML, without Temml errors;
 * 2. the text is complete in both languages, and Arabic text keeps
 *    formulas in left-to-right [[...]] runs (so "V < 0" is not shown as "0 > V");
 * 3. the equations AS PRINTED reproduce the code: each check below is an
 *    independent implementation typed from the page, compared with the
 *    function the app runs. If the code changes, the page must change too.
 */
import { describe, expect, it } from "vitest";
import { allTex, FORMULAS, FORMULA_LABELS } from "../src/ui/methods-formulas";
import { MATHML } from "../src/ui/methods-formulas.mathml";
import { SECTION_IDS } from "../src/ui/methods-content";
import { sunPosition, sunTimes } from "../src/solar/noaa";
import { airMass, eccentricity, shortFormulaSun, skyPatches } from "../src/analysis/sky";
import { pmv, pmvAshrae55, ppd, adaptiveAshrae55, standardEffectiveTemperature } from "../src/climate/comfort";
import { enthalpy, satPressure, specificVolume, wFromRh, wFromWetBulb } from "../src/climate/psychro";
import { sectorOf } from "../src/climate/stats";
import { constructionUValue } from "../src/materials/uvalue";
import { gapConductance, glazingPerformance, IGDB } from "../src/materials/glazing";
import { effectiveRayOffset } from "../src/analysis/sunhours";
import { COLLECTORS, collectorHeat, iamPhysical, inverterAc, noctRisePerWm2, PVWATTS_LOSSES, soilingLoss, totalLoss, windFactor, MODULES } from "../src/solar/pvmodel";
import { rackCoverage } from "../src/solar/pvrun";
import { optimumTilt } from "../src/solar/pvtilt";
import { radiationDirections } from "../src/analysis/radiation";
import { packOccluder } from "../src/analysis/sunhours";
import { mrtCells, mrtTables, PERSON, planeWeights, SIGMA, tmrtFromPlanes, WORLD_PLANES, type MrtSetup } from "../src/urban/mrt";
import { makeClosestHit } from "../src/urban/mrtrays";
import { buildTreeIndex, traceTrees, treeRayScratch, type Tree } from "../src/urban/trees";
import { UTCI_LIMITS, utci, utciFromPoly, utciHourPoly, utciVapourPressureKPa } from "../src/climate/utci";

const RAD = Math.PI / 180;

describe("Methods equations: rendering and text", () => {
  it("every TeX string has MathML and none has a Temml error", () => {
    const { display, inline } = allTex();
    expect(display.length).toBeGreaterThan(60);
    for (const t of display) expect(MATHML["D" + t], t).toMatch(/^<math[\s>]/);
    for (const t of inline) expect(MATHML["I" + t], t).toMatch(/^<math[\s>]/);
    for (const m of Object.values(MATHML)) expect(m).not.toMatch(/merror|tml-error|#b22222/);
  });

  it("only known sections, every title and symbol in both languages", () => {
    for (const [id, sec] of Object.entries(FORMULAS)) {
      expect(SECTION_IDS).toContain(id);
      if (sec!.diagram) expect(FORMULA_LABELS.ar.figures[sec!.diagram]).toBeTruthy();
      for (const g of sec!.groups) {
        expect(g.en && g.ar).toBeTruthy();
        for (const e of g.eqs) {
          expect(e.en && e.ar, e.en).toBeTruthy();
          expect(Boolean(e.noteEn)).toBe(Boolean(e.noteAr));
          for (const w of e.where ?? []) expect(w.en && w.ar, w.tex).toBeTruthy();
        }
      }
    }
  });

  it("Arabic text keeps comparisons and equals signs inside [[...]] runs", () => {
    const ar: string[] = [...Object.values(FORMULA_LABELS.ar.figures)];
    for (const sec of Object.values(FORMULAS)) for (const g of sec!.groups) for (const e of g.eqs) {
      ar.push(e.ar, e.noteAr ?? "", ...(e.where ?? []).map((w) => w.ar));
    }
    for (const s of ar) {
      const outside = s.replace(/\[\[.+?\]\]/g, "");
      expect(outside, s).not.toMatch(/[<>=≤≥⇒]/);
    }
  });
});

describe("Methods equations reproduce the code", () => {
  it("NOAA sun position (eqs 3.1 to 3.9)", () => {
    const lat = 33.31, lon = 44.36;
    for (const iso of ["2026-06-21T09:30:00Z", "2026-12-21T05:10:00Z", "2026-03-20T12:00:00Z", "2026-09-23T14:45:00Z"]) {
      const ms = Date.parse(iso);
      const JD = ms / 86400000 + 2440587.5, T = (JD - 2451545) / 36525;
      const L0 = (((280.46646 + 36000.76983 * T + 0.0003032 * T * T) % 360) + 360) % 360;
      const M = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
      const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;
      const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M * RAD) + (0.019993 - 0.000101 * T) * Math.sin(2 * M * RAD) + 0.000289 * Math.sin(3 * M * RAD);
      const Om = 125.04 - 1934.136 * T;
      const lam = L0 + C - 0.00569 - 0.00478 * Math.sin(Om * RAD);
      const eps0 = 23 + (26 + (21.448 - 46.815 * T - 0.00059 * T * T + 0.001813 * T ** 3) / 60) / 60;
      const eps = eps0 + 0.00256 * Math.cos(Om * RAD);
      const dec = Math.asin(Math.sin(eps * RAD) * Math.sin(lam * RAD)) / RAD;
      const y = Math.tan((eps / 2) * RAD) ** 2;
      const E = (4 * 180) / Math.PI * (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) - 0.5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD));
      const d = new Date(ms);
      const mUtc = d.getUTCHours() * 60 + d.getUTCMinutes();
      const ts = (((mUtc + E + 4 * lon) % 1440) + 1440) % 1440;
      const h = ts / 4 - 180;
      const cz = Math.sin(lat * RAD) * Math.sin(dec * RAD) + Math.cos(lat * RAD) * Math.cos(dec * RAD) * Math.cos(h * RAD);
      const a0 = 90 - Math.acos(cz) / RAD;
      const A = (((Math.atan2(Math.sin(h * RAD), Math.cos(h * RAD) * Math.sin(lat * RAD) - Math.tan(dec * RAD) * Math.cos(lat * RAD)) / RAD + 180) % 360) + 360) % 360;
      const ta = Math.tan(a0 * RAD);
      const R = a0 > 85 ? 0 : a0 > 5 ? 58.1 / ta - 0.07 / ta ** 3 + 0.000086 / ta ** 5 : a0 > -0.575 ? 1735 - 518.2 * a0 + 103.4 * a0 ** 2 - 12.79 * a0 ** 3 + 0.711 * a0 ** 4 : -20.772 / ta;
      const p = sunPosition(ms, lat, lon);
      expect(p.declination).toBeCloseTo(dec, 9);
      expect(p.equationOfTime).toBeCloseTo(E, 8);
      expect(p.trueAltitude).toBeCloseTo(a0, 8);
      expect(p.altitude).toBeCloseTo(a0 + R / 3600, 8);
      expect(p.azimuth).toBeCloseTo(A, 8);
    }
  });

  it("solar noon (eq. 3.10)", () => {
    const t = sunTimes(2026, 6, 21, 33.31, 44.36, 3);
    const E = sunPosition(Date.UTC(2026, 5, 21, 9, 0) , 33.31, 44.36).equationOfTime;
    expect(t.solarNoon).toBeCloseTo((720 - 4 * 44.36 - E) / 60 + 3, 2);
  });

  it("ray start offset", () => {
    expect(effectiveRayOffset(0.01, 1000)).toBe(0.01);
    expect(effectiveRayOffset(0.01, 1e6)).toBeCloseTo(Math.max(0.01, 4e-6 * 1e6), 12);
  });

  it("sky patches: count, rows and solid angles", () => {
    for (const m of [1, 2] as const) {
      const sky = skyPatches(m);
      const dth = (Math.PI / 2) / (7 * m + 0.5);
      expect(sky.count).toBe(1 + m * m * 144);
      let sum = 0;
      for (let i = 0; i < sky.count; i++) sum += sky.solidAngle[i];
      expect(sum).toBeCloseTo(2 * Math.PI, 10);
      const r0 = sky.rows[0];
      expect(r0.count).toBe(m * 30);
      expect(sky.solidAngle[0]).toBeCloseTo((2 * Math.PI * (Math.sin(dth) - Math.sin(0))) / r0.count, 12);
      expect(sky.solidAngle[sky.count - 1]).toBeCloseTo(2 * Math.PI * (1 - Math.cos(dth / 2)), 12);
    }
  });

  it("gendaymtx short sun formula, Kasten air mass, Spencer eccentricity", () => {
    const J = 172, t = 12.5, lat = 33.31, lon = 44.36, z = 3;
    const dec = 0.4093 * Math.sin((2 * Math.PI * (J - 81)) / 365);
    const ts = t + 0.17 * Math.sin((4 * Math.PI * (J - 80)) / 373) - 0.129 * Math.sin((2 * Math.PI * (J - 8)) / 355) + (lon - 15 * z) / 15;
    const alt = Math.asin(Math.sin(lat * RAD) * Math.sin(dec) - Math.cos(lat * RAD) * Math.cos(dec) * Math.cos((Math.PI * ts) / 12));
    expect(shortFormulaSun(J, t, lat, lon, z)[0]).toBeCloseTo(alt, 12);
    const Z = 1.1;
    expect(airMass(Z)).toBeCloseTo(1 / (Math.cos(Z) + 0.15 * (93.885 - Z / RAD) ** -1.253), 12);
    const G = (2 * Math.PI * (J - 1)) / 365;
    expect(eccentricity(J)).toBeCloseTo(1.00011 + 0.034221 * Math.cos(G) + 0.00128 * Math.sin(G) + 0.000719 * Math.cos(2 * G) + 0.000077 * Math.sin(2 * G), 12);
  });

  it("psychrometrics", () => {
    const t = 30, T = t + 273.15;
    const lnW = -5800.2206 / T + 1.3914993 - 4.8640239e-2 * T + 4.1764768e-5 * T * T - 1.4452093e-8 * T ** 3 + 6.5459673 * Math.log(T);
    expect(satPressure(t)).toBeCloseTo(Math.exp(lnW), 8);
    const Ti = -10 + 273.15;
    const lnI = -5674.5359 / Ti + 6.3925247 - 9.677843e-3 * Ti + 6.2215701e-7 * Ti * Ti + 2.0747825e-9 * Ti ** 3 - 9.484024e-13 * Ti ** 4 + 4.1635019 * Math.log(Ti);
    expect(satPressure(-10)).toBeCloseTo(Math.exp(lnI), 8);
    const p = 100_000, phi = 0.4, pw = phi * satPressure(t), W = (0.621945 * pw) / (p - pw);
    expect(wFromRh(t, phi, p)).toBeCloseTo(W, 12);
    expect(enthalpy(t, W)).toBeCloseTo(1.006 * t + W * (2501 + 1.86 * t), 12);
    expect(specificVolume(t, W, p)).toBeCloseTo((287.042 * (t + 273.15) * (1 + 1.607858 * W)) / p, 12);
    const ts = 20, Ws = (0.621945 * satPressure(ts)) / (p - satPressure(ts));
    expect(wFromWetBulb(t, ts, p)).toBeCloseTo(((2501 - 2.326 * ts) * Ws - 1.006 * (t - ts)) / (2501 + 1.86 * t - 4.186 * ts), 12);
  });

  it("PMV, PPD and adaptive comfort as printed", () => {
    const cases = [
      { ta: 22, tr: 22, vel: 0.1, rh: 60, met: 1.2, clo: 0.5 },
      { ta: 27, tr: 30, vel: 0.3, rh: 50, met: 1.0, clo: 0.5 },
      { ta: 19, tr: 18, vel: 0.15, rh: 40, met: 1.6, clo: 1.0 },
    ];
    for (const c of cases) {
      const M = 58.15 * c.met, Icl = 0.155 * c.clo, W = 0;
      const pa = 10 * c.rh * Math.exp(16.6536 - 4030.183 / (c.ta + 235));
      const fcl = Icl <= 0.078 ? 1 + 1.29 * Icl : 1.05 + 0.645 * Icl;
      // t_cl by plain bisection of the printed equation (a different solver from the code's).
      const hc = (tcl: number) => Math.max(2.38 * Math.abs(tcl - c.ta) ** 0.25, 12.1 * Math.sqrt(c.vel));
      const f = (tcl: number) => 35.7 - 0.028 * (M - W) - Icl * (3.96e-8 * fcl * ((tcl + 273) ** 4 - (c.tr + 273) ** 4) + fcl * hc(tcl) * (tcl - c.ta)) - tcl;
      let lo = -10, hi = 50;
      for (let i = 0; i < 100; i++) { const mid = (lo + hi) / 2; if (f(mid) > 0) lo = mid; else hi = mid; }
      const tcl = (lo + hi) / 2;
      const sweat = M - W > 58.15 ? 0.42 * (M - W - 58.15) : 0;
      const v = (0.303 * Math.exp(-0.036 * M) + 0.028) * ((M - W) - 3.05e-3 * (5733 - 6.99 * (M - W) - pa) - sweat - 1.7e-5 * M * (5867 - pa) - 0.0014 * M * (34 - c.ta) - 3.96e-8 * fcl * ((tcl + 273) ** 4 - (c.tr + 273) ** 4) - fcl * hc(tcl) * (tcl - c.ta));
      const r = pmv(c);
      expect(r.tcl).toBeCloseTo(tcl, 2);
      expect(r.pmv).toBeCloseTo(v, 2);
      expect(ppd(v)).toBeCloseTo(100 - 95 * Math.exp(-0.03353 * v ** 4 - 0.2179 * v ** 2), 12);
    }
    // Elevated air speed as printed: SET equal in still air at ta − CE, tr − CE; PMV there at 0.1 m/s.
    for (const c of cases) {
      const r = pmvAshrae55(c);
      if (c.vel <= 0.1) { expect(r.ce).toBe(0); expect(r.pmv).toBe(pmv(c).pmv); continue; }
      expect(standardEffectiveTemperature({ ...c, ta: c.ta - r.ce, tr: c.tr - r.ce, vel: 0.1 })).toBeCloseTo(standardEffectiveTemperature(c), 2);
      expect(r.pmv).toBeCloseTo(pmv({ ...c, ta: c.ta - r.ce, tr: c.tr - r.ce, vel: 0.1 }).pmv, 12);
    }
    const a = adaptiveAshrae55(25);
    expect(a.neutral).toBeCloseTo(0.31 * 25 + 17.8, 12);
    expect(a.hi80 - a.neutral).toBeCloseTo(3.5, 12);
    expect(a.neutral - a.lo90).toBeCloseTo(2.5, 12);
  });

  it("wind rose sector", () => {
    for (const [theta, N] of [[0, 16], [11.24, 16], [11.25, 16], [348.75, 16], [359.9, 8], [200, 36]] as const) {
      const w = 360 / N;
      expect(sectorOf(theta, N)).toBe(Math.min(N - 1, Math.floor((((theta + w / 2) % 360) + 360) % 360 / w)));
    }
  });

  it("ISO 6946 combined method", () => {
    const k: Record<string, number> = { brick: 0.5, mortar: 0.9, plaster: 0.4 };
    const layers = [{ material: "plaster", thickness: 0.02 }, { material: "brick", thickness: 0.24, bridge: { material: "mortar", fraction: 0.15 } }, { material: "plaster", thickness: 0.015 }];
    const r = constructionUValue("wall", layers as never, (m) => k[m]);
    const rs = 0.13 + 0.04;
    const lower = rs + 0.02 / 0.4 + 0.24 / (0.85 * 0.5 + 0.15 * 0.9) + 0.015 / 0.4;
    const upper = 1 / (0.85 / (rs + 0.02 / 0.4 + 0.24 / 0.5 + 0.015 / 0.4) + 0.15 / (rs + 0.02 / 0.4 + 0.24 / 0.9 + 0.015 / 0.4));
    expect(r.rLower).toBeCloseTo(lower, 12);
    expect(r.rUpper).toBeCloseTo(upper, 12);
    expect(r.uValue).toBeCloseTo(2 / (lower + upper), 12);
  });

  it("EN 673 / EN 410 glazing", () => {
    const g = IGDB.clear6;
    const single = glazingPerformance({ panes: [g], gaps: [] } as never);
    const hi = 3.6 + (4.4 * g.irBack) / 0.837;
    expect(single.uValue).toBeCloseTo(1 / (1 / 25 + 0.006 / 1.0 + 1 / hi), 12);
    const a = 1 - g.solTrans - g.solReflFront;
    expect(single.shgc).toBeCloseTo(g.solTrans + (a * 8) / (8 + 23), 12);
    const s = 0.012, Tm = 283, dT = 15, rho = 1.232, mu = 1.761e-5, lam = 0.02496, c = 1008;
    const Gr = (9.81 * s ** 3 * dT * rho * rho) / (Tm * mu * mu), Pr = (mu * c) / lam;
    const Nu = Math.max(1, 0.035 * (Gr * Pr) ** 0.38);
    const hr = 4 * 5.67e-8 * Tm ** 3 / (1 / 0.84 + 1 / 0.84 - 1);
    expect(gapConductance(s, 0.84, 0.84).hs).toBeCloseTo(hr + (Nu * lam) / s, 12);
  });
});

describe("PV and solar hot-water equations reproduce the code", () => {
  // Typed from the page (section "Solar energy"), not from pvmodel.ts.
  const fresnel = (ni: number, nj: number, ci: number, cj: number) => ({
    s: ((ni * ci - nj * cj) / (ni * ci + nj * cj)) ** 2,
    p: ((ni * cj - nj * ci) / (ni * cj + nj * ci)) ** 2,
  });
  const iamPage = (cosT: number, n2: number) => {
    const n1 = 1, n3 = 1.526, K = 4, L = 0.002;
    const s1 = Math.sqrt(1 - cosT * cosT);
    const s2 = s1 / n2, c2 = Math.sqrt(1 - s2 * s2);
    const s3 = (n2 / n3) * s2, c3 = Math.sqrt(1 - s3 * s3);
    const a = fresnel(n1, n2, cosT, c2), b = fresnel(n2, n3, c2, c3);
    const tau = (x: "s" | "p") => ((1 - a[x]) * (1 - b[x])) / (1 - a[x] * b[x]) * Math.exp(-(K * L) / c3);
    const r0a = ((n1 - n2) / (n1 + n2)) ** 2, r0b = ((n2 - n3) / (n2 + n3)) ** 2;
    const tau0 = ((1 - r0a) * (1 - r0b)) / (1 - r0a * r0b) * Math.exp(-K * L);
    return (tau("s") + tau("p")) / 2 / tau0;
  };

  it("incidence-angle modifier of the module glass, with and without the coating", () => {
    for (const deg of [0, 15, 40, 60, 75, 85]) {
      const c = Math.cos(deg * RAD);
      expect(iamPhysical(c, 1.29)).toBeCloseTo(iamPage(c, 1.29), 12);
      expect(iamPhysical(c)).toBeCloseTo(iamPage(c, 1.526), 12);
    }
  });

  it("NOCT cell temperature, wind factor, and PVWatts DC power", () => {
    for (const [tn, eta, v, z] of [[49, 0.19, 3.2, 8], [45, 0.21, 0, 1], [45, 0.18, 6.5, 12]] as const) {
      const f = z > 3 ? 0.61 : 0.51;
      expect(windFactor(z)).toBe(f);
      const k = ((tn - 20) / 800) * (1 - eta / 0.9) * (9.5 / (5.7 + 3.8 * f * v));
      expect(noctRisePerWm2(tn, eta, f * v)).toBeCloseTo(k, 14);
      const Ta = 31, G = 870, Ge = 840, gamma = MODULES.standard.gamma;
      const Tc = Ta + k * G;
      const pdc = Math.max(0, (Ge / 1000) * (1 + gamma * (Tc - 25)));
      // the kernel's own line: p = (gEf / 1000) * (1 + gamma * (tc - 25)) with tc = tAir + k * gGl
      expect((Ge / 1000) * (1 + gamma * (Ta + noctRisePerWm2(tn, eta, f * v) * G - 25))).toBeCloseTo(pdc, 14);
    }
    expect([MODULES.standard.efficiency, MODULES.premium.efficiency, MODULES.thinFilm.efficiency]).toEqual([0.19, 0.21, 0.18]);
    expect([MODULES.standard.gamma, MODULES.premium.gamma, MODULES.thinFilm.gamma]).toEqual([-0.0037, -0.0035, -0.0032]);
  });

  it("losses multiply, and the dust presets are the averages of the page", () => {
    const L = { soiling: 13.6, shading: 0, snow: 1, mismatch: 2, wiring: 2, connections: 0.5, lid: 1.5, nameplate: 1, age: 3, availability: 3 };
    let keep = 1;
    for (const v of Object.values(L)) keep *= 1 - v / 100;
    expect(totalLoss(L)).toBeCloseTo(1 - keep, 14);
    expect(totalLoss(PVWATTS_LOSSES)).toBeCloseTo(0.14075660688264469, 12);
    const d1 = 6.24, d7 = 11.8, d30 = 18.74;
    expect(soilingLoss("daily")).toBeCloseTo(d1 / 2, 12);
    expect(soilingLoss("weekly")).toBeCloseTo((1 / 7) * (d1 / 2 + 6 * ((d1 + d7) / 2)), 12);
    expect(soilingLoss("monthly")).toBeCloseTo((1 / 30) * (d1 / 2 + 6 * ((d1 + d7) / 2) + 23 * ((d7 + d30) / 2)), 12);
    expect(soilingLoss("pvwatts")).toBe(2);
  });

  it("inverter part-load curve and clipping", () => {
    const pdc0 = 800;
    for (const pdc of [10, 80, 400, 800, 960, 1500]) {
      const z = pdc / pdc0;
      const eta = (0.96 / 0.9637) * (-0.0162 * z - 0.0059 / z + 0.9858);
      expect(inverterAc(pdc, pdc0)).toBeCloseTo(Math.min(0.96 * pdc0, eta * pdc), 12);
    }
    expect(inverterAc(0, pdc0)).toBe(0);
    expect(inverterAc(-5, pdc0)).toBe(0);
  });

  it("collector efficiency curve", () => {
    for (const [type, c] of Object.entries(COLLECTORS)) {
      for (const [G, Ge, Ta] of [[900, 870, 30], [300, 280, 10], [100, 95, 35]]) {
        const dT = c.tFluid - Ta;
        const q = Math.max(0, c.eta0 * Ge - c.a1 * dT - c.a2 * dT * dT);
        expect(collectorHeat(c, G, Ge, Ta, c.tFluid), type).toBeCloseTo(q, 12);
      }
      expect(collectorHeat(c, 0, 0, 20, c.tFluid)).toBe(0);
    }
    expect(COLLECTORS.glazedFlatPlate).toMatchObject({ eta0: 0.78, a1: 3.2, a2: 0.015, tFluid: 50 });
    expect(COLLECTORS.evacuatedTube).toMatchObject({ eta0: 0.76, a1: 1.2, a2: 0.008, tFluid: 50 });
    expect(COLLECTORS.unglazed).toMatchObject({ eta0: 0.9, a1: 20, a2: 0, tFluid: 30 });
  });

  it("rack coverage ratio and the optimum tilt", () => {
    for (const [beta, phi] of [[20, 33.3], [30, 36], [10, 31], [45, 55]]) {
      const h = (90 - phi - 23.44) * RAD;
      expect(rackCoverage(beta, phi)).toBeCloseTo(Math.min(1, 1 / (Math.cos(beta * RAD) + Math.sin(beta * RAD) / Math.tan(h))), 12);
    }
    expect(rackCoverage(0, 33)).toBe(1);
    expect(rackCoverage(30, 70)).toBe(0.2);
    const p = 33.3;
    expect(optimumTilt(p)).toBeCloseTo(1.3793 + 1.2011 * p - 0.014404 * p * p + 0.000080509 * p ** 3, 10);
    expect(optimumTilt(-p)).toBe(optimumTilt(p));
    expect(optimumTilt(80)).toBe(optimumTilt(65));
  });
});

describe("Outdoor comfort equations reproduce the code", () => {
  const patches = skyPatches(1), P = patches.count, H = 24;
  const omega = new Float64Array(2 * P);
  omega.set(patches.solidAngle); omega.set(patches.solidAngle, P);
  const dirs = radiationDirections(patches, 0).vectors;
  const NORMALS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  // Plane weights as printed: w = π c Ω / Σ c Ω, c = max(s·n, 0).
  const printedWeights = () => {
    const c = NORMALS.map((n) => Array.from({ length: 2 * P }, (_, d) => Math.max(0, dirs[3 * d] * n[0] + dirs[3 * d + 1] * n[1] + dirs[3 * d + 2] * n[2])));
    const sum = c.map((ci) => ci.reduce((a, v, d) => a + v * omega[d], 0));
    return { c, sum, w: c.map((ci, i) => ci.map((v, d) => (Math.PI * v * omega[d]) / sum[i])) };
  };

  it("plane weights: w = π c Ω / Σ c Ω, summing to π; the unscaled sums are within 1 % of π", () => {
    const { c, sum, w } = printedWeights();
    const code = planeWeights(dirs, omega);
    for (let i = 0; i < 6; i++) {
      let tot = 0;
      for (let d = 0; d < 2 * P; d++) {
        expect(code.w[6 * d + i]).toBeCloseTo(w[i][d], 12);
        expect(code.cos[6 * d + i]).toBeCloseTo(c[i][d], 12);
        tot += w[i][d];
      }
      expect(tot).toBeCloseTo(Math.PI, 12);
      expect(sum[i] / Math.PI).toBeGreaterThan(0.991);
      expect(sum[i] / Math.PI).toBeLessThan(1.0055);
    }
    expect(2 * P).toBe(290);
  });

  it("mean radiant temperature: S = α_k Σ F K + ε_p Σ F L, T = (S/(ε_p σ))^¼ − 273.15; F adds to 1; uniform longwave gives itself", () => {
    expect([PERSON.fSide, PERSON.fSide, PERSON.fSide, PERSON.fSide, PERSON.fVertical, PERSON.fVertical].reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(PERSON).toMatchObject({ absorptance: 0.7, emissivity: 0.97, fSide: 0.22, fVertical: 0.06, fCylinder: 0.28 });
    expect(SIGMA).toBe(5.670374419e-8);
    const F = [0.22, 0.22, 0.22, 0.22, 0.06, 0.06];
    const K = [310, 95, 140, 20, 640, 120], L = [520, 540, 505, 560, 430, 610];
    const beam = 520; // B cos γ
    let S = 0.7 * 0.28 * beam;
    for (let i = 0; i < 6; i++) S += 0.7 * F[i] * K[i] + 0.97 * F[i] * L[i];
    expect(tmrtFromPlanes(K, L, beam)).toBeCloseTo((S / (0.97 * 5.670374419e-8)) ** 0.25 - 273.15, 10);
    for (const t of [-5, 20, 47.3]) {
      const l = 5.670374419e-8 * (t + 273.15) ** 4;
      expect(tmrtFromPlanes([0, 0, 0, 0, 0, 0], new Array(6).fill(l))).toBeCloseTo(t, 9);
    }
  });

  it("radiances of the kinds, tree mixing, plane sums and direct sun: the printed equations against a day-time run over open ground with a tree", () => {
    const h = 12, tAirC = 38, ir = 410, tg = 52, irr = 800, rho = 0.25, eps = 0.93, dni = 700;
    const diffuse = new Float32Array(H * P);
    for (let p = 0; p < P; p++) diffuse[h * P + p] = 1.5 + ((p * 7) % 13) / 6;
    const sun = [0.3, -0.4, 0.8660254];
    const sl = Math.hypot(sun[0], sun[1], sun[2]);
    const sv = sun.map((v) => v / sl);
    const s: MrtSetup = {
      field: { points: new Float32Array(0), normals: new Float32Array(0), temp: new Float32Array(0), irr: new Float32Array(0), albedo: new Float32Array(0), emissivity: new Float32Array(0), size: 1 },
      open: { temp: new Float32Array(H).fill(tg), irr: new Float32Array(H).fill(irr), albedo: rho, emissivity: eps },
      groundZ: 0, hours: H, planes: WORLD_PLANES, dirs, omega, patches: P, diffuse, ir: new Float32Array(H).fill(ir), tAir: new Float32Array(H).fill(tAirC),
      sunVectors: Float32Array.from(sv), sunHour: Int32Array.of(h), dni: Float32Array.of(dni), leafOff: new Uint8Array(H),
    };
    const tree: Tree = { x: 6, y: 0, z: 0, height: 8, crownBase: 3, crownRadius: 3, shape: "ellipsoid", trunkRadius: 0.8, tauLeaf: 0.1, tauBare: 0.5, deciduous: false };
    const idx = buildTreeIndex([tree]);
    const r = mrtCells(s, mrtTables(s), { points: Float32Array.of(0, 0, 1.1) }, makeClosestHit(packOccluder(null)), { index: idx, scratch: treeRayScratch(idx) });
    // The same, written from the page.
    const sc = treeRayScratch(idx), { c, w } = printedWeights();
    const Ta4 = (SIGMA * (tAirC + 273.15) ** 4) / Math.PI;
    const K = new Array(6).fill(0), L = new Array(6).fill(0), taus: number[] = [];
    for (let d = 0; d < 2 * P; d++) {
      const dx = dirs[3 * d], dy = dirs[3 * d + 1], dz = dirs[3 * d + 2];
      const sky = dz > 0; // S: no model, so up is sky and down is the open ground (C)
      traceTrees(idx, sc, 0, 0, 1.1, dx, dy, dz, sky ? Infinity : 1.1 / -dz);
      const tau = sc.on;
      taus.push(tau);
      // Open ground: k_c = 1, it reflects the sky's infrared.
      const ell = sky ? ir / Math.PI : (eps * SIGMA * (tg + 273.15) ** 4 + (1 - eps) * ir) / Math.PI;
      const ellP = tau * ell + (1 - tau) * Ta4;
      const rr = sky ? 0 : (rho * irr) / Math.PI; // r = (1 − α) E / π, with 1 − α the albedo
      for (let i = 0; i < 6; i++) {
        K[i] += (sky ? tau * diffuse[h * P + d] * c[i][d] : 0) + tau * rr * w[i][d];
        L[i] += w[i][d] * ellP;
      }
    }
    traceTrees(idx, sc, 0, 0, 1.1, sv[0], sv[1], sv[2]);
    const tauSun = sc.on;
    const B = 1 * tauSun * dni, sinG = sv[2], cosG = Math.hypot(sv[0], sv[1]);
    K[4] += B * sinG; // the up plane
    let S = 0.7 * 0.28 * B * cosG; // the cylinder
    for (let i = 0; i < 6; i++) S += (i < 4 ? 0.22 : 0.06) * (0.7 * K[i] + 0.97 * L[i]);
    const want = (S / (0.97 * SIGMA)) ** 0.25 - 273.15;
    expect(taus.some((t) => t > 0 && t < 1)).toBe(true); // crowns are crossed
    expect(taus.some((t) => t === 0)).toBe(true); // and the trunk
    expect(r.unmatched).toBe(0);
    expect(r.tmrt[h]).toBeCloseTo(want, 3);
  });

  it("vapour pressure P_a = RH/100 · exp(g(T))/1000 with the printed g", () => {
    for (const [ta, rh] of [[-10, 80], [20, 50], [45, 15]]) {
      const T = ta + 273.15;
      const g = 2.7150305 * Math.log(T) - 2836.5744 / T ** 2 - 6028.076559 / T + 19.54263612 - 0.02737830188 * T + 1.6261698e-5 * T ** 2 + 7.0229056e-10 * T ** 3 - 1.8680009e-13 * T ** 4;
      expect(utciVapourPressureKPa(ta, rh)).toBeCloseTo((rh / 100) * Math.exp(g) / 1000, 12);
    }
  });

  it("UTCI: the hour's seven coefficients and the Horner sum equal the 210-term value; c_k are the coefficients of D^k", () => {
    const c = new Float64Array(7);
    for (const [ta, tmrt, v, rh] of [[45, 75, 1, 15], [32.6, 61.8, 2.4, 22], [10, 12, 6, 70], [-3, 5, 0.5, 90]]) {
      utciHourPoly(ta, v, rh, c);
      const D = tmrt - ta;
      const horner = c[0] + D * (c[1] + D * (c[2] + D * (c[3] + D * (c[4] + D * (c[5] + D * c[6])))));
      expect(horner).toBeCloseTo(utci(ta, tmrt, v, rh), 8);
      expect(utciFromPoly(c, D)).toBe(horner);
    }
    // c_k as printed are the coefficients of D^k of utci(Ta, Ta + D, v, RH): recovered from 7 values of D.
    const ta = 33, v = 3, rh = 35, nodes = [-30, -20, -10, 0, 10, 20, 30];
    const A = nodes.map((D) => Array.from({ length: 7 }, (_, k) => (D / 30) ** k).concat(utci(ta, ta + D, v, rh)));
    for (let col = 0; col < 7; col++) {
      let piv = col;
      for (let r = col + 1; r < 7; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
      [A[col], A[piv]] = [A[piv], A[col]];
      for (let r = 0; r < 7; r++) {
        if (r === col) continue;
        const f = A[r][col] / A[col][col];
        for (let k = col; k <= 7; k++) A[r][k] -= f * A[col][k];
      }
    }
    utciHourPoly(ta, v, rh, c);
    for (let k = 0; k < 7; k++) expect(A[k][7] / A[k][k]).toBeCloseTo(c[k] * 30 ** k, 6);
  });

  it("wind under 0.5 m/s is evaluated at 0.5 (v = max(v10, 0.5)); the limits are the printed ones", () => {
    expect(utci(30, 50, 0.2, 40)).toBe(utci(30, 50, 0.5, 40));
    expect(utci(30, 50, 3, 40)).not.toBe(utci(30, 50, 0.5, 40));
    expect(UTCI_LIMITS).toMatchObject({ taMin: -50, taMax: 50, dMin: -30, dMax: 70, vaMin: 0.5, vaMax: 17, rhMin: 0, rhMax: 100, paMin: 0, paMax: 5 });
  });
});
