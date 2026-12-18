import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { epwLabel, HOURS, meanOf, parseEpw, EpwError } from "../src/climate/epw";
import { dewPoint, enthalpy, satPressure, satW, stateFromRh, wetBulb, wFromRh, rhFromW, pressureAtElevation } from "../src/climate/psychro";
import { adaptiveAshrae55, coolingEffect, inAshrae55Range, monthlyAdaptive, pmv, pmvAshrae55, prevailingMeans, givoniHours, givoniZonesAt, GIVONI_ZONES, standardEffectiveTemperature } from "../src/climate/comfort";
import { sunPosition } from "../src/solar/noaa";
import { hourlyHumidityRatio, hourMask, monthlyStats, sectorOf, windRose } from "../src/climate/stats";

const DIR = "data/epw/2026.2/";
const text = readFileSync(DIR + "IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8");
const epw = parseEpw(text);
const report = JSON.parse(readFileSync(DIR + "IRQ_Baghdad_ERA5-Shams_2026.2_report.json", "utf8"));
const monthlyCsv = readFileSync(DIR + "IRQ_Baghdad_ERA5-Shams_2026.2_monthly.csv", "utf8").trim().split("\n").slice(1).map((l) => l.split(",").map(Number));

function csv(name: string): number[][] {
  return readFileSync(`research/ladybug-reference/${name}`, "utf8").trim().split("\n").slice(2).map((l) => l.split(",").map(Number));
}

describe("EPW parser, bundled Baghdad ERA5 2026.2", () => {
  it("reads the header and 8760 hourly rows", () => {
    expect(epw.header).toHaveLength(8);
    expect(epw.location.city).toBe("Baghdad");
    expect(epw.location.lat).toBeCloseTo(33.3152, 4);
    expect(epw.location.lon).toBeCloseTo(44.3661, 4);
    expect(epw.location.tz).toBe(3);
    expect(epw.location.elevation).toBe(34);
    expect(epw.dryBulb).toHaveLength(HOURS);
    expect(epwLabel(epw)).toBe("Baghdad ERA5 2026.2");
    expect(epw.comments[0]).toMatch(/Copernicus/);
  });
  it("first row: 1 Jan 2015 hour 1", () => {
    expect([epw.year[0], epw.month[0], epw.day[0], epw.hour[0]]).toEqual([2015, 1, 1, 0]);
    expect(epw.dryBulb[0]).toBeCloseTo(8.0, 5);
    expect(epw.dewPoint[0]).toBeCloseTo(6.5, 5);
    expect(epw.rh[0]).toBe(90);
    expect(epw.pressure[0]).toBe(101702);
    expect(epw.horIR[0]).toBe(266);
    expect(epw.ghi[0]).toBe(0);
    expect(epw.windDir[0]).toBe(316);
    expect(epw.windSpeed[0]).toBeCloseTo(1.6, 5);
    expect(epw.totalSky[0]).toBe(0);
  });
  it("last row: 31 Dec hour 24", () => {
    expect([epw.month[HOURS - 1], epw.day[HOURS - 1], epw.hour[HOURS - 1]]).toEqual([12, 31, 23]);
    expect(epw.dryBulb[HOURS - 1]).toBeCloseTo(8.9, 5);
  });
  it("missing-value codes become NaN", () => {
    // Illuminance (999999), visibility (9999), AOD (.999), albedo (999) are missing in this file.
    expect(epw.ghIllum[0]).toBeNaN();
    expect(epw.visibility[0]).toBeNaN();
    expect(epw.aod[0]).toBeNaN();
    expect(epw.albedo[0]).toBeNaN();
    expect(epw.ceiling[0]).toBeNaN();
    expect(epw.rainDepth[0]).toBe(0);
  });
  it("a user file with 99.9 / 999 codes, CRLF and a leap day", () => {
    const lines = text.split("\n").filter(Boolean);
    const rows = lines.slice(8);
    // Leap year: insert 24 rows for 29 Feb after 28 Feb, then mark one hour missing.
    const feb28 = rows.findIndex((r) => r.split(",")[1] === "3") ;
    const leap = rows.slice(feb28 - 24, feb28).map((r) => r.replace(/^(\d+),2,28,/, "$1,2,29,"));
    const all = [...rows.slice(0, feb28), ...leap, ...rows.slice(feb28)];
    const c = all[5].split(",");
    c[6] = "99.9"; c[8] = "999"; c[21] = "999";
    all[5] = c.join(",");
    const d = parseEpw([...lines.slice(0, 8), ...all].join("\r\n"));
    expect(d.dryBulb[5]).toBeNaN();
    expect(d.rh[5]).toBeNaN();
    expect(d.windSpeed[5]).toBeNaN();
    expect(d.dryBulb[59 * 24]).toBe(epw.dryBulb[59 * 24]); // 1 March unchanged
  });
  it("rejects files that are not EPW or not a full year", () => {
    expect(() => parseEpw("hello")).toThrow(EpwError);
    expect(() => parseEpw(text.split("\n").slice(0, 100).join("\n"))).toThrow(/missing/);
  });
});

describe("cross-check against the release's _report.json and _monthly.csv", () => {
  const ms = monthlyStats(epw);
  it("annual means", () => {
    // The report is computed before the EPW's 0.1-unit rounding: allow 0.01.
    expect(Math.abs(meanOf(epw.dryBulb) - report.annual.dry_bulb_mean_C)).toBeLessThan(0.01);
    expect(Math.abs(meanOf(epw.windSpeed) - report.annual.wind_mean_ms)).toBeLessThan(0.01);
    const ghi = ms.reduce((s, m) => s + m.ghi, 0), dni = ms.reduce((s, m) => s + m.dni, 0), dhi = ms.reduce((s, m) => s + m.dhi, 0);
    expect(Math.abs(ghi - report.annual.ghi_kWh_m2)).toBeLessThan(0.15);
    expect(Math.abs(dni - report.annual.dni_kWh_m2)).toBeLessThan(0.15);
    expect(Math.abs(dhi - report.annual.dhi_kWh_m2)).toBeLessThan(0.15);
  });
  it("monthly temperature, humidity, radiation and wind", () => {
    for (const [m, tMean, tMax, tMin, rh, ghi, dni, dhi, wind] of monthlyCsv) {
      const s = ms[m - 1];
      expect(Math.abs(s.tMean - tMean)).toBeLessThanOrEqual(0.01);
      expect(s.tMax).toBeCloseTo(tMax, 4);
      expect(s.tMin).toBeCloseTo(tMin, 4);
      expect(Math.abs(s.rhMean - rh)).toBeLessThanOrEqual(0.1);
      expect(Math.abs(s.ghi - ghi)).toBeLessThanOrEqual(0.1);
      expect(Math.abs(s.dni - dni)).toBeLessThanOrEqual(0.1);
      expect(Math.abs(s.dhi - dhi)).toBeLessThanOrEqual(0.1);
      expect(Math.abs(s.windMean - wind)).toBeLessThanOrEqual(0.01);
    }
  });
  it("wind rose: every valid hour counted once, mean speed matches the report", () => {
    const r = windRose(epw);
    const binned = r.counts.flat().reduce((a, b) => a + b, 0);
    expect(r.total).toBe(HOURS);
    expect(binned + r.calm).toBe(HOURS);
    expect(Math.abs(r.meanSpeed - report.annual.wind_mean_ms)).toBeLessThan(0.01);
    // Baghdad's prevailing wind is north-westerly (sector NW = 14 or WNW/NNW).
    expect([13, 14, 15]).toContain(r.prevailing);
    // Filters: summer only covers 92 days.
    const summer = windRose(epw, hourMask(epw, { period: "summer", startHour: 0, endHour: 23 }));
    expect(summer.total).toBe(92 * 24);
    const night = windRose(epw, hourMask(epw, { period: "year", startHour: 22, endHour: 3 }));
    expect(night.total).toBe(365 * 6);
  });
  it("wind rose: a calm hour with a missing direction still counts as calm", () => {
    const d = { ...epw, windSpeed: new Float32Array(HOURS).fill(3), windDir: new Float32Array(HOURS).fill(90) } as typeof epw;
    d.windSpeed[0] = 0; d.windDir[0] = NaN; // calm, direction 999 in the file
    d.windSpeed[1] = 0.2; d.windDir[1] = NaN; // below the 0.5 m/s threshold
    d.windSpeed[2] = 4; d.windDir[2] = NaN; // windy but no direction: cannot be binned
    const r = windRose(d);
    expect(r.calm).toBe(2);
    expect(r.total).toBe(HOURS - 1);
    expect(r.counts[4].reduce((a, b) => a + b, 0)).toBe(HOURS - 3);
  });
  it("sector binning is centred on north", () => {
    expect(sectorOf(0, 16)).toBe(0);
    expect(sectorOf(360, 16)).toBe(0);
    expect(sectorOf(11.24, 16)).toBe(0);
    expect(sectorOf(11.25, 16)).toBe(1);
    expect(sectorOf(348.75, 16)).toBe(0);
    expect(sectorOf(348.7, 16)).toBe(15);
    expect(sectorOf(90, 16)).toBe(4);
    expect(sectorOf(180, 36)).toBe(18);
  });
});

describe("psychrometrics, ASHRAE Fundamentals 2017 ch. 1", () => {
  it("saturation pressure vs ASHRAE 2017 Table 3", () => {
    // t °C, pws kPa (Table 3, thermodynamic properties of water at saturation).
    const table: [number, number][] = [[-20, 0.10326], [-10, 0.25990], [0, 0.61115], [10, 1.2282], [20, 2.3393], [25, 3.1699], [30, 4.2470], [40, 7.3849], [50, 12.3505]];
    for (const [t, p] of table) expect(Math.abs(satPressure(t) / 1000 / p - 1)).toBeLessThan(5e-4);
  });
  it("saturation humidity ratio, ideal-gas eq. 23 (ASHRAE Table 2 adds a real-gas enhancement factor, ~0.4 % higher)", () => {
    const table: [number, number][] = [[0, 0.003789], [10, 0.007661], [20, 0.014758], [30, 0.027329], [40, 0.049141]];
    for (const [t, ws] of table) {
      const r = satW(t) / ws;
      expect(r).toBeLessThan(1);
      expect(r).toBeGreaterThan(0.993);
    }
  });
  it("spot check 25 °C, 50 % (methods note P1)", () => {
    const s = stateFromRh(25, 0.5);
    expect(s.pws).toBeCloseTo(3169.216, 2);
    expect(s.w * 1000).toBeCloseTo(9.881, 3);
    expect(s.h).toBeCloseTo(50.322, 2);
    expect(s.dewPoint).toBeCloseTo(13.864, 2);
    // Ladybug prints 17.909; eq. 33 solved to 1e-6 K gives 17.889. Ladybug's own
    // iteration stops early (its sweep errors vs eq. 33 scatter ±0.04 K).
    expect(Math.abs(s.wetBulb - 17.909)).toBeLessThan(0.03);
  });
  it("sweep −10..55 °C, 5..100 % RH, two pressures (Ladybug/PsychroLib reference): ≤ 0.1 %, ≤ 0.05 K", () => {
    const rows = csv("psychrometrics.csv");
    expect(rows.length).toBeGreaterThan(300);
    for (const [t, rh, p, pws, w, h, dp, wb] of rows) {
      expect(Math.abs(satPressure(t) / pws - 1)).toBeLessThan(1e-3);
      const W = wFromRh(t, rh / 100, p);
      expect(Math.abs(W / w - 1)).toBeLessThan(1e-3);
      if (h !== 0) expect(Math.abs(enthalpy(t, W) - h)).toBeLessThan(0.05);
      expect(Math.abs(dewPoint(t, W, p) - dp)).toBeLessThan(0.05);
      expect(Math.abs(wetBulb(t, W, p) - wb)).toBeLessThan(0.05);
      expect(rhFromW(t, W, p)).toBeCloseTo(rh / 100, 6);
    }
  });
  it("pressure at elevation", () => {
    expect(pressureAtElevation(0)).toBeCloseTo(101325, 0);
    expect(pressureAtElevation(1500) / 1000).toBeCloseTo(84.556, 1); // ASHRAE 2017 Table 1
  });
});

describe("PMV / PPD (ISO 7730)", () => {
  it("ISO 7730:2005 Annex D Table D.1 examples (±0.1 PMV; we reach ±0.01)", () => {
    // ta, tr, va, rh, met, clo, PMV, PPD
    const cases = [
      [22, 22, 0.1, 60, 1.2, 0.5, -0.75, 17],
      [27, 27, 0.1, 60, 1.2, 0.5, 0.77, 17],
      [27, 27, 0.3, 60, 1.2, 0.5, 0.44, 9],
      [23.5, 25.5, 0.1, 60, 1.2, 0.5, -0.01, 5],
      [23.5, 25.5, 0.3, 60, 1.2, 0.5, -0.55, 11],
      [19, 19, 0.1, 40, 1.2, 1.0, -0.6, 13],
      [22, 22, 0.1, 60, 1.6, 0.5, 0.05, 5],
      [27, 27, 0.1, 60, 1.6, 0.5, 1.17, 34],
      [27, 27, 0.3, 60, 1.6, 0.5, 0.95, 24],
    ];
    for (const [ta, tr, vel, rh, met, clo, P, D] of cases) {
      const r = pmv({ ta, tr, vel, rh, met, clo });
      expect(Math.abs(r.pmv - P)).toBeLessThanOrEqual(0.015);
      expect(Math.abs(r.ppd - D)).toBeLessThanOrEqual(0.6);
    }
  });
  it("Ladybug reference grid, still air (v ≤ 0.1 m/s): PMV within 0.01", () => {
    const rows = csv("pmv.csv").filter((r) => r[2] <= 0.1);
    expect(rows.length).toBeGreaterThan(500);
    let worst = 0;
    for (const [ta, tr, vel, rh, met, clo, P, D] of rows) {
      const r = pmv({ ta, tr, vel, rh, met, clo });
      worst = Math.max(worst, Math.abs(r.pmv - P));
      if (Math.abs(P) < 3) expect(Math.abs(r.ppd - D)).toBeLessThan(0.5);
    }
    expect(worst).toBeLessThan(0.01);
  });
});

describe("PMV at elevated air speed: ASHRAE 55-2020 SET cooling effect (audit ACC-2)", () => {
  it("summer cases of the audit match Ladybug: 30/30/26 °C at 0.8 m/s, met 1.2, clo 0.5, RH 50", () => {
    // ta, tr, Ladybug PMV (pmv.csv); plain ISO PMV was +1.22, +0.40, +0.01.
    for (const [ta, tr, P] of [[30, 30, 0.5], [28, 28, -0.07], [26, 30, -0.37]]) {
      const r = pmvAshrae55({ ta, tr, vel: 0.8, rh: 50, met: 1.2, clo: 0.5 });
      expect(Math.abs(r.pmv - P)).toBeLessThan(0.01);
      expect(r.ce).toBeGreaterThan(3);
    }
  });
  it("still air is plain PMV; the cooling effect is 0 at 0.1 m/s and grows with speed", () => {
    const base = { ta: 28, tr: 28, rh: 50, met: 1.2, clo: 0.5 };
    expect(pmvAshrae55({ ...base, vel: 0.1 })).toEqual({ ...pmv({ ...base, vel: 0.1 }), ce: 0 });
    const ce = [0.2, 0.4, 0.8, 1.5].map((vel) => coolingEffect({ ...base, vel }));
    for (let k = 1; k < ce.length; k++) expect(ce[k]).toBeGreaterThan(ce[k - 1]);
    // The CE definition: same SET in still air at ta − CE, tr − CE.
    const s = standardEffectiveTemperature({ ...base, vel: 0.8 });
    expect(standardEffectiveTemperature({ ...base, ta: 28 - ce[2], tr: 28 - ce[2], vel: 0.1 })).toBeCloseTo(s, 2);
  });
  it("SET vs Ladybug over the whole grid (2376 cases): median within 0.01 K, 95 % within 0.03 K", () => {
    const rows = csv("pmv.csv");
    const e = rows.map(([ta, tr, vel, rh, met, clo, , , S]) => Math.abs(standardEffectiveTemperature({ ta, tr, vel, rh, met, clo }) - S)).sort((a, b) => a - b);
    expect(e.length).toBe(2376);
    expect(e[e.length >> 1]).toBeLessThan(0.01);
    expect(e[Math.floor(0.95 * e.length)]).toBeLessThan(0.03);
    expect(e[e.length - 1]).toBeLessThan(1); // the cold, lightly dressed and the sweat-limited corners (Methods says so)
  });
  it("PMV above 0.1 m/s vs Ladybug (1782 cases): median 0.002, 95 % within 0.02, all within 0.3; within 0.1 where |PMV| ≤ 1", () => {
    const rows = csv("pmv.csv").filter((r) => r[2] > 0.1);
    expect(rows.length).toBe(1782);
    const e: number[] = [];
    let near = 0;
    for (const [ta, tr, vel, rh, met, clo, P] of rows) {
      const d = Math.abs(pmvAshrae55({ ta, tr, vel, rh, met, clo }).pmv - P);
      e.push(d);
      if (Math.abs(P) <= 1) near = Math.max(near, d);
    }
    e.sort((a, b) => a - b);
    expect(e[e.length >> 1]).toBeLessThan(0.002);
    expect(e[Math.floor(0.95 * e.length)]).toBeLessThan(0.02);
    expect(e[e.length - 1]).toBeLessThan(0.3);
    expect(near).toBeLessThan(0.1);
  });
  it("range flag follows the method: ASHRAE 55-2020 limits with a fan, ISO 7730 in still air (review)", () => {
    const fan = { ta: 32, tr: 32, vel: 0.8, rh: 40, met: 1.2, clo: 0.5 };
    expect(pmvAshrae55(fan).inRange).toBe(true);           // ISO would flag 32 °C air
    expect(pmv(fan).inRange).toBe(false);
    expect(inAshrae55Range({ ...fan, ta: 40, tr: 40, rh: 30 })).toBe(true);  // pa ≈ 2.2 kPa
    expect(pmvAshrae55({ ...fan, ta: 41 }).inRange).toBe(false);
    expect(pmvAshrae55({ ...fan, met: 2.5 }).inRange).toBe(false);  // ISO allows up to 4 met
    expect(pmvAshrae55({ ...fan, clo: 1.8 }).inRange).toBe(false);
    expect(pmvAshrae55({ ...fan, vel: 2 }).inRange).toBe(false);
    expect(pmvAshrae55({ ...fan, rh: 70, ta: 35, tr: 35 }).inRange).toBe(false); // pa > 2.7 kPa
    const still = { ...fan, vel: 0.1 };
    expect(pmvAshrae55(still).inRange).toBe(false);         // still air keeps ISO's 30 °C limit
    expect(pmvAshrae55({ ...still, ta: 28, tr: 28 }).inRange).toBe(true);
  });
});

describe("adaptive comfort, ASHRAE 55-2020", () => {
  it("neutral temperature vs Ladybug reference, exact to 0.01", () => {
    for (const [tp, n] of csv("adaptive.csv")) expect(adaptiveAshrae55(tp).neutral).toBeCloseTo(n, 2);
  });
  it("bands and applicability", () => {
    const a = adaptiveAshrae55(20);
    expect(a.neutral).toBeCloseTo(24, 10);
    expect([a.lo80, a.hi80, a.lo90, a.hi90]).toEqual([20.5, 27.5, 21.5, 26.5]);
    expect(adaptiveAshrae55(9.9).inRange).toBe(false);
    expect(adaptiveAshrae55(33.5).inRange).toBe(true);
    expect(adaptiveAshrae55(34).inRange).toBe(false);
  });
  it("Baghdad: prevailing mean from the EPW; July and August out of range", () => {
    const prev = prevailingMeans(epw);
    expect(prev).toHaveLength(365);
    const m = monthlyAdaptive(epw);
    expect(m[6].inRange).toBe(false);
    expect(m[7].inRange).toBe(false);
    expect(m[0].inRange).toBe(true);
    expect(m[6].tPrevailing).toBeGreaterThan(33.5);
  });
});

describe("shipped default climate release: internal consistency (audit ACC-4)", () => {
  const manifest = JSON.parse(readFileSync("data/epw/releases.json", "utf8")) as { default: string; releases: { release: string; files: string[] }[] };
  const rel = manifest.default;
  const files = manifest.releases.find((r) => r.release === rel)!.files;
  it("GHI = DNI × cos z + DHI in every daylight hour of every city file (sun at hh:30), within 5 W/m²", () => {
    expect(files.length).toBe(18);
    let worst = 0, where = "";
    for (const f of files) {
      const d = parseEpw(readFileSync(`data/epw/${rel}/${f}`, "utf8"));
      const { lat, lon, tz } = d.location;
      for (let i = 0; i < HOURS; i++) {
        const day = Math.floor(i / 24), hh = (i % 24) + 0.5;
        const alt = sunPosition(Date.UTC(2026, 0, 1) + day * 86_400_000 + (hh - tz) * 3_600_000, lat, lon).trueAltitude;
        const cz = Math.max(0, Math.sin((alt * Math.PI) / 180));
        const e = Math.abs(d.dni[i] * cz + d.dhi[i] - d.ghi[i]);
        if (e > worst) { worst = e; where = `${f} hour ${i}`; }
      }
    }
    console.log(`[climate] ${rel}: worst |DNI cos z + DHI - GHI| ${worst.toFixed(2)} W/m2 (${where})`);
    expect(worst).toBeLessThan(5);
  });
  it("Baghdad annual sums equal the release's build report (which Methods quotes)", () => {
    const d = parseEpw(readFileSync(`data/epw/${rel}/IRQ_Baghdad_ERA5-Shams_${rel}.epw`, "utf8"));
    const rep = JSON.parse(readFileSync(`data/epw/${rel}/IRQ_Baghdad_ERA5-Shams_${rel}_report.json`, "utf8")).annual;
    const kwh = (a: ArrayLike<number>) => { let t = 0; for (let i = 0; i < a.length; i++) t += a[i]; return t / 1000; };
    expect(kwh(d.ghi)).toBeCloseTo(rep.ghi_kWh_m2, 0);
    expect(kwh(d.dni)).toBeCloseTo(rep.dni_kWh_m2, 0);
    expect(kwh(d.dhi)).toBeCloseTo(rep.dhi_kWh_m2, 0);
  });
});

describe("adaptive comfort on the shipped climate file (audit ACC-5)", () => {
  it("Baghdad, default release: June to September are outside the model, as the Methods page says", () => {
    const rel = JSON.parse(readFileSync("data/epw/releases.json", "utf8")).default as string;
    const d = parseEpw(readFileSync(`data/epw/${rel}/IRQ_Baghdad_ERA5-Shams_${rel}.epw`, "utf8"));
    const out = monthlyAdaptive(d).flatMap((m, i) => (m.inRange ? [] : [i + 1]));
    expect(out).toEqual([6, 7, 8, 9]);
  });
});

describe("Givoni zones (1992, hot developing countries)", () => {
  const at = (t: number, rh: number) => givoniZonesAt(t, wFromRh(t, rh / 100));
  const atW = (t: number, wg: number) => givoniZonesAt(t, wg / 1000);
  it("hand-picked points", () => {
    expect(at(24, 50)).toEqual(["comfort", "evapDirect"]);
    expect(at(28.5, 40)).toContain("comfort");
    expect(at(35, 20).sort()).toEqual(["evapDirect", "evapIndirect", "massNight"].sort());
    expect(atW(31, 10).sort()).toEqual(["evapDirect", "evapIndirect", "mass", "massNight", "ventilation"].sort());
    expect(at(40, 15).sort()).toEqual(["evapDirect", "evapIndirect"]);
    expect(at(46, 10)).toEqual([]);
    expect(at(15, 50)).toEqual(["passiveSolar"]);
    expect(at(5, 60)).toEqual([]);
    expect(atW(25, 2)).toEqual(["evapDirect"]); // dry: direct evaporation humidifies; roof ponds do not
    expect(atW(26, 19)).toEqual(["ventilation"]); // humid: only air movement helps
    expect(atW(30, 20)).toEqual([]);
  });
  it("hours for Baghdad add up", () => {
    const w = hourlyHumidityRatio(epw);
    const r = givoniHours(epw.dryBulb, w, GIVONI_ZONES);
    expect(r.total).toBe(HOURS);
    expect(r.covered + r.outside.heating + r.outside.cooling + r.outside.dry).toBe(HOURS);
    expect(r.comfort).toBeGreaterThan(1000);
    expect(r.strategy.evapDirect).toBeGreaterThan(r.strategy.mass);
    const none = givoniHours(epw.dryBulb, w, ["comfort"]);
    expect(none.covered).toBe(r.comfort);
  });
});

describe("Givoni hours from a cached zone mask (review S9)", () => {
  it("gives the same counts as the per-hour classification and is computed once per file", async () => {
    const { readFileSync } = await import("node:fs");
    const { parseEpw } = await import("../src/climate/epw");
    const G = await import("../src/climate/givoni");
    const { hourlyHumidityRatio, meanPressure } = await import("../src/climate/stats");
    const d = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
    const w = hourlyHumidityRatio(d), p = meanPressure(d);
    // reference: the zones of each hour, one by one (givoniZonesAt)
    const ref = { total: 0, comfort: 0, strategy: {} as Record<string, number> };
    for (let i = 0; i < d.dryBulb.length; i++) {
      ref.total++;
      const zs = G.givoniZonesAt(d.dryBulb[i], w[i], p);
      if (zs.includes("comfort")) { ref.comfort++; continue; } // strategies count hours outside comfort
      for (const z of zs) ref.strategy[z] = (ref.strategy[z] ?? 0) + 1;
    }
    const mask = G.givoniZoneMask(d.dryBulb, w, p);
    const r = G.givoniHoursFromMask(mask, d.dryBulb, w);
    expect(r.total).toBe(ref.total);
    expect(r.comfort).toBe(ref.comfort);
    for (const [z, n] of Object.entries(r.strategy)) if (n || ref.strategy[z]) expect(n, z).toBe(ref.strategy[z] ?? 0);
    expect(G.givoniHours(d.dryBulb, w, G.GIVONI_ZONES, p)).toEqual(r);
    expect(r.covered + r.outside.heating + r.outside.cooling + r.outside.dry).toBe(r.total);
    // counting again from the mask is cheap
    const t0 = performance.now();
    for (let k = 0; k < 20; k++) G.givoniHoursFromMask(mask, d.dryBulb, w, ["mass", "ventilation"]);
    expect((performance.now() - t0) / 20).toBeLessThan(10);
    // the chart and the panel share one result
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    const { psychroHours } = await import("../src/climate/charts/psychro");
    const src = { data: d, label: "", credit: "" };
    const a = psychroHours(src, {} as never), b = psychroHours(src, {} as never);
    expect(a).toBe(b);
    expect(a).toEqual(G.givoniHours(d.dryBulb, w, G.GIVONI_ZONES, p));
  });
});
