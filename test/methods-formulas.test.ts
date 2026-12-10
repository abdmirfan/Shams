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
import { pmv, ppd, adaptiveAshrae55 } from "../src/climate/comfort";
import { enthalpy, satPressure, specificVolume, wFromRh, wFromWetBulb } from "../src/climate/psychro";
import { sectorOf } from "../src/climate/stats";
import { constructionUValue } from "../src/materials/uvalue";
import { gapConductance, glazingPerformance, IGDB } from "../src/materials/glazing";
import { effectiveRayOffset } from "../src/analysis/sunhours";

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
