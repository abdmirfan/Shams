/**
 * Site-analysis booklet (src/architect/booklet): Mahoney tables against a worked case and hand
 * cases, every page's numbers against independent computations, EN/AR parity, the PDF writer,
 * the worker client. Pages, PDF and render smoke test: architect-booklet-render.test.ts.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mahoney, recommendations, humidityGroup, amtBand, COMFORT_LIMITS, REC_GROUP, type MahoneyMonth } from "../src/architect/booklet/mahoney";
import { computeBooklet, exceededBy, shadingDesign, sunPath, FACADES, MAX_HSA, SHAMAL_SECTORS } from "../src/architect/booklet/compute";
import { deriveGuidelines, GUIDE_REC_GROUPS, RULES, RULE_SHORT, SHOW, WINTER_SUN_OK } from "../src/architect/booklet/guidelines";
import { closeIsolates, guidelineText, isoNums, langFor, monthList, compass, nf, num } from "../src/architect/booklet/format";
import { AR, EN, fill } from "../src/architect/booklet/strings";
import { defaultSettings, normalizeSettings } from "../src/architect/booklet/settings";
import { parseEpw, MONTH_START } from "../src/climate/epw";
import { sunPosition } from "../src/solar/noaa";
import { REF_YEAR } from "../src/solar/time";

const root = join(__dirname, "..");
const BAGHDAD = readFileSync(join(root, "data/epw/2026.2d/IRQ_Baghdad_ERA5-Shams_2026.2d.epw"), "utf8");
const { data: B, epw: E } = computeBooklet(BAGHDAD);

// ------------------------------------------------------------------ Mahoney

/**
 * "Middle City" monthly data from the University of Wisconsin-Milwaukee exercise "Mahoney Tables"
 * (ARCH 455/555, reproducing UN 1971 Tables 1-5). The handout gives the data only; the solution
 * below is our hand derivation from the published tables:
 *  AMT = (33.6 + (-4.0)) / 2 = 14.8 °C → "below 15" band; AMR = 37.6 K.
 *  Average RH 50.5-63.5 % every month → humidity group 3 → day 19-26 °C, night 12-19 °C.
 *  Day: C in Jan, Feb, Mar (17.7), Nov (17.3), Dec; comfortable Apr (23.8), Oct (23.7); H May-Sep.
 *  Night: C Jan-Apr, Oct-Dec; comfortable May, Jun, Aug, Sep; H Jul (19.4 > 19).
 *  Ranges 14.2-16.6 K (all ≥ 10) with HG 3 → A1 in all 12 months; H1 needs range < 10 → 0;
 *  A2 needs HG 1-2 → 0; H2 needs HG 4 → 0; rain ≤ 81 mm → H3 0; A3 = 5 (day C).
 *  Schedule: A1 12 with A3 5 → 1; H1 0 → 5; H1 0, H2 0 → 8; A1 12 & A3 5 (not 0-1) → 11;
 *  A1 ≥ 3 → 13; A1 ≥ 6 → 15; A2 0 → no 16; H3 0 → no 17.
 */
const MIDDLE_CITY: MahoneyMonth[] = [
  [11.9, -4.0, 72, 46, 14], [13.9, -2.0, 71, 40, 13], [17.7, 1.1, 67, 34, 23], [23.8, 7.3, 69, 32, 27],
  [28.1, 12.5, 75, 36, 81], [32.0, 17.6, 76, 36, 71], [33.6, 19.4, 76, 40, 57], [32.9, 18.6, 78, 41, 47],
  [28.8, 14.6, 81, 46, 56], [23.7, 8.5, 78, 45, 52], [17.3, 1.3, 74, 47, 12], [12.9, -2.6, 71, 46, 15],
].map(([tMax, tMin, rhMax, rhMin, rain]) => ({ tMax, tMin, rhMax, rhMin, rain }));

describe("Mahoney tables", () => {
  it("Middle City worked case (UWM data, hand-derived solution)", () => {
    const r = mahoney(MIDDLE_CITY);
    expect(r.amt).toBeCloseTo(14.8, 9);
    expect(r.amr).toBeCloseTo(37.6, 9);
    expect(r.band).toBe("below15");
    expect(r.months.map((m) => m.hg)).toEqual(Array(12).fill(3));
    expect(r.months.map((m) => m.day).join("")).toBe("CCCOHHHHHOCC");
    expect(r.months.map((m) => m.night).join("")).toBe("CCCCOOHOOCCC");
    expect(r.totals).toEqual({ H1: 0, H2: 0, H3: 0, A1: 12, A2: 0, A3: 5 });
    expect(r.recs).toEqual([1, 5, 8, 11, 13, 15]);
  });

  it("comfort limits table and bands as published (UN 1971 Table 3)", () => {
    expect(COMFORT_LIMITS.over20[0]).toEqual([26, 34, 17, 25]);
    expect(COMFORT_LIMITS.over20[3]).toEqual([22, 27, 17, 21]);
    expect(COMFORT_LIMITS["15to20"][1]).toEqual([22, 30, 14, 22]);
    expect(COMFORT_LIMITS.below15[2]).toEqual([19, 26, 12, 19]);
    expect([amtBand(20.01), amtBand(20), amtBand(15), amtBand(14.99)]).toEqual(["over20", "15to20", "15to20", "below15"]);
    expect([humidityGroup(29.9), humidityGroup(30), humidityGroup(50), humidityGroup(50.1), humidityGroup(70), humidityGroup(70.1)]).toEqual([1, 2, 2, 3, 3, 4]);
  });

  it("indicators on hand-built months", () => {
    // A hot humid year (AMT > 20): every month 33/25 °C, RH 90/60 → HG 4 (avg 75), day H (33 > 27), range 8.
    const humid = mahoney(Array.from({ length: 12 }, () => ({ tMax: 33, tMin: 25, rhMax: 90, rhMin: 60, rain: 250 })));
    expect(humid.totals).toEqual({ H1: 12, H2: 0, H3: 12, A1: 0, A2: 0, A3: 0 });
    // H1 12 → open spacing (3), single-banked (6), A1 0 & A3 0 → large openings (9), light walls (12), light roofs (14), rain (17).
    expect(humid.recs).toEqual([1, 3, 6, 9, 12, 14, 17]);
    // H2: comfortable day with HG 4. 25/20 °C, RH 95/60 (avg 77.5). AMT = 22.5 → over20, HG4 day 22-27.
    const h2 = mahoney(Array.from({ length: 12 }, () => ({ tMax: 25, tMin: 20, rhMax: 95, rhMin: 60, rain: 0 })));
    expect(h2.totals.H2).toBe(12);
    expect(h2.recs).toContain(7); // H1 0 and H2 ≥ 2
    // H1 with HG 2-3 needs range < 10: 35/27 (range 8), RH 60/40 (avg 50, HG 2) → H1; same with 38/24 (range 14) → A1 not H1.
    const narrow = mahoney(Array.from({ length: 12 }, () => ({ tMax: 35, tMin: 27, rhMax: 60, rhMin: 40, rain: 0 })));
    expect(narrow.months[0].hg).toBe(2);
    expect(narrow.totals.H1).toBe(12);
    const wide = mahoney(Array.from({ length: 12 }, () => ({ tMax: 38, tMin: 24, rhMax: 60, rhMin: 40, rain: 0 })));
    expect(wide.totals.H1).toBe(0);
    expect(wide.totals.A1).toBe(12);
    // A2 second case: day H, night O, HG 1-2, range > 10. AMT 31 → over20; HG 2 night 17-24; 38/24 → night O.
    expect(wide.totals.A2).toBe(12);
    // A2 first case: hot night with HG 1: 44/30 with RH 20/10 → night 30 > 25.
    const hotNight = mahoney(Array.from({ length: 12 }, () => ({ tMax: 44, tMin: 30, rhMax: 20, rhMin: 10, rain: 0 })));
    expect(hotNight.months[0].night).toBe("H");
    expect(hotNight.totals.A2).toBe(12);
    // A1 boundary: range exactly 10 counts for A1 (≥ 10), not for H1 (< 10).
    const ten = mahoney(Array.from({ length: 12 }, () => ({ tMax: 36, tMin: 26, rhMax: 60, rhMin: 40, rain: 0 })));
    expect(ten.totals.A1).toBe(12);
    expect(ten.totals.H1).toBe(0);
  });

  it("schedule of recommendations: each group's ranges", () => {
    const t = (o: Partial<Record<"H1" | "H2" | "H3" | "A1" | "A2" | "A3", number>>) => recommendations({ H1: 0, H2: 0, H3: 0, A1: 0, A2: 0, A3: 0, ...o });
    expect(t({ A1: 10 })[0]).toBe(1);
    expect(t({ A1: 11, A3: 5 })[0]).toBe(1);
    expect(t({ A1: 11, A3: 4 })[0]).toBe(2);
    expect(t({ H1: 11 })[1]).toBe(3);
    expect(t({ H1: 2 })[1]).toBe(4);
    expect(t({ H1: 1 })[1]).toBe(5);
    expect(t({ H1: 3 })[2]).toBe(6);
    expect(t({ H1: 2, A1: 5 })[2]).toBe(6);
    expect(t({ H1: 2, A1: 6 })[2]).toBe(7);
    expect(t({ H1: 0, H2: 2 })[2]).toBe(7);
    expect(t({ H1: 0, H2: 1 })[2]).toBe(8);
    expect(t({ A1: 1, A3: 0 })[3]).toBe(9);
    expect(t({ A1: 1, A3: 1 })[3]).toBe(11);
    expect(t({ A1: 12, A3: 1 })[3]).toBe(10);
    expect(t({ A1: 12, A3: 2 })[3]).toBe(11);
    expect(t({ A1: 2 })[4]).toBe(12);
    expect(t({ A1: 3 })[4]).toBe(13);
    expect(t({ A1: 5 })[5]).toBe(14);
    expect(t({ A1: 6 })[5]).toBe(15);
    expect(t({ A2: 1 })).not.toContain(16);
    expect(t({ A2: 2 })).toContain(16);
    expect(t({ H3: 2 })).not.toContain(17);
    expect(t({ H3: 3 })).toContain(17);
  });

  it("Baghdad: inputs come from the daily extremes of the file", () => {
    const jul = { a: MONTH_START[6], b: MONTH_START[7] };
    let sx = 0, sn = 0, rx = 0, rn = 0, n = 0;
    for (let d = jul.a; d < jul.b; d += 24) {
      const t = Array.from(E.dryBulb.subarray(d, d + 24)), r = Array.from(E.rh.subarray(d, d + 24));
      sx += Math.max(...t); sn += Math.min(...t); rx += Math.max(...r); rn += Math.min(...r); n++;
    }
    const m = B.months[6];
    expect(m.tDailyMax).toBeCloseTo(sx / n, 9);
    expect(m.tDailyMin).toBeCloseTo(sn / n, 9);
    expect(m.rhDailyMax).toBeCloseTo(rx / n, 9);
    expect(m.rhDailyMin).toBeCloseTo(rn / n, 9);
    expect(B.mahoney.months[6].rhAvg).toBeCloseTo((rx / n + rn / n) / 2, 9);
    // Baghdad: hot dry summers with a wide daily range → A1 most of the year, no humid indicators.
    expect(B.mahoney.totals.H1).toBe(0);
    expect(B.mahoney.totals.A1).toBeGreaterThanOrEqual(9);
    expect(B.mahoney.band).toBe("over20");
  });
});

// ------------------------------------------------------------------ page numbers

describe("temperature, extremes and percentiles", () => {
  const t = Array.from(E.dryBulb);
  it("hours of heat and the hottest/coldest hour", () => {
    expect(B.extremes.h40).toBe(t.filter((v) => v >= 40).length);
    expect(B.extremes.h45).toBe(t.filter((v) => v >= 45).length);
    expect(B.extremes.h50).toBe(t.filter((v) => v >= 50).length);
    expect(B.extremes.h44).toBe(t.filter((v) => v > 44).length);
    expect(B.months.reduce((a, m) => a + m.h40, 0)).toBe(B.extremes.h40);
    expect(B.extremes.hottest.t).toBe(Math.max(...t));
    expect(B.extremes.coldest.t).toBe(Math.min(...t));
  });
  it("percentiles: exceeded by 35 / 87 / 175 hours (ceil of 0.4 / 1 / 2 % of 8760)", () => {
    const desc = [...t].sort((a, b) => b - a), asc = [...t].sort((a, b) => a - b);
    expect(B.extremes.cool04).toBe(desc[35]); // rank 36: 35 hours lie above
    expect(B.extremes.cool1).toBe(desc[87]);
    expect(B.extremes.cool2).toBe(desc[175]);
    expect(B.extremes.heat996).toBe(asc[35]);
    expect(B.extremes.heat99).toBe(asc[87]);
    expect(desc.filter((v) => v > B.extremes.cool04).length).toBeLessThanOrEqual(35);
    expect(exceededBy([5, 4, 3, 2, 1, NaN], 0.2)).toBe(5);
    expect(exceededBy([5, 4, 3, 2, 1], 0.4)).toBe(4);
  });
  it("monthly means match a direct mean", () => {
    let s = 0;
    for (let i = MONTH_START[0]; i < MONTH_START[1]; i++) s += E.dryBulb[i];
    expect(B.months[0].tMean).toBeCloseTo(s / 744, 6);
    const rain = Array.from(E.rainDepth).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    expect(B.annual.rain).toBeCloseTo(rain, 3);
  });
});

describe("wind", () => {
  it("seasons partition the year, shamal share counted directly", () => {
    const year = B.wind.find((w) => w.season === "year")!;
    const seasons = B.wind.filter((w) => w.season !== "year");
    expect(seasons.reduce((a, w) => a + w.rose.total, 0)).toBe(year.rose.total);
    const summer = B.wind.find((w) => w.season === "summer")!;
    let n = 0, tot = 0;
    for (let i = 0; i < 8760; i++) {
      if (![6, 7, 8].includes(E.month[i]) || !Number.isFinite(E.windSpeed[i])) continue;
      tot++;
      const d = E.windDir[i];
      if (E.windSpeed[i] >= 0.5 && d >= 281.25 && d < 348.75) n++;
    }
    expect(summer.rose.total).toBe(tot);
    expect(summer.shamalPct).toBeCloseTo((100 * n) / tot, 9);
    expect(SHAMAL_SECTORS).toEqual([13, 14, 15]);
    // Baghdad's summer wind is the shamal: prevailing NW.
    expect(summer.prevailingDeg).toBe(315);
    expect(summer.shamalPct).toBeGreaterThan(50);
  });
});

describe("facade radiation", () => {
  const R = B.radiation;
  it("the roof gets the file's global horizontal irradiation (patch-centre sky, within 2 %)", () => {
    const ghi = R.ghi.reduce((a, b) => a + b, 0);
    expect(Math.abs(R.annual.H - ghi) / ghi).toBeLessThan(0.02);
    for (let m = 0; m < 12; m++) expect(Math.abs(R.monthly.H[m] - R.ghi[m]) / R.ghi[m]).toBeLessThan(0.04);
  });
  it("orientation physics at 33° N: south wall gets most in winter, least of E/S/W in summer; E ≈ W", () => {
    for (const m of [0, 11]) expect(R.monthly.S[m]).toBeGreaterThan(Math.max(R.monthly.E[m], R.monthly.W[m], R.monthly.N[m]));
    expect(R.monthly.S[6]).toBeLessThan(Math.min(R.monthly.E[6], R.monthly.W[6]));
    expect(Math.abs(R.annual.E - R.annual.W) / R.annual.W).toBeLessThan(0.1);
    expect(R.annual.N).toBeLessThan(R.annual.E);
    for (const f of FACADES) expect(R.monthly[f]).toHaveLength(12);
  });
});

describe("sun path and overhangs", () => {
  const { lat, lon, tz } = B.location;
  it("noon altitudes on the solstices: 90 − φ ± 23.44° (within 0.3°)", () => {
    const S = sunPath(lat, lon, tz);
    const jun = S.keyDays.find((k) => k.month === 6)!, dec = S.keyDays.find((k) => k.month === 12)!;
    expect(jun.noonAlt).toBeCloseTo(90 - lat + 23.44, 0);
    expect(Math.abs(jun.noonAlt - (90 - lat + 23.44))).toBeLessThan(0.3);
    expect(Math.abs(dec.noonAlt - (90 - lat - 23.44))).toBeLessThan(0.3);
    expect(jun.sunset - jun.sunrise).toBeGreaterThan(14);
    expect(S.days).toHaveLength(12);
  });
  it("overhang: D/H = 1/tan(min VSA) over the overheated hours, VSA recomputed by hand at the critical time", () => {
    // Synthetic file: every hour of June-August at 40 °C, the rest of the year cold.
    const db = new Float32Array(8760).fill(0);
    for (let i = MONTH_START[5]; i < MONTH_START[8]; i++) db[i] = 40;
    const sh = shadingDesign(lat, lon, tz, db, Array(12).fill(30));
    expect(sh.months).toEqual([6, 7, 8]);
    const s = sh.facades.S!;
    expect(s.ratio).toBeCloseTo(1 / Math.tan((s.vsaMin * Math.PI) / 180), 9);
    expect(s.ratio90).toBeLessThanOrEqual(s.ratio);
    expect(s.hours).toBeGreaterThan(0);
    expect(s.hours).toBeLessThanOrEqual(sh.overheated);
    const p = sunPosition(Date.UTC(REF_YEAR, s.at.month - 1, s.at.day) + (s.at.hour - tz) * 3_600_000, lat, lon);
    const hsa = p.azimuth - 180;
    expect(Math.abs(hsa)).toBeLessThanOrEqual(MAX_HSA);
    const vsa = (Math.atan(Math.tan((p.altitude * Math.PI) / 180) / Math.cos((hsa * Math.PI) / 180)) * 180) / Math.PI;
    expect(vsa).toBeCloseTo(s.vsaMin, 9);
    // At solar noon HSA = 0, so VSA = altitude: the minimum can be no higher than the lowest noon altitude of the period (late August).
    const aug31noon = 90 - lat + 8.5; // declination on 31 Aug ≈ +8.5°
    expect(s.vsaMin).toBeLessThanOrEqual(aug31noon + 0.5);
    // East and west need much deeper overhangs than south (low morning/evening sun).
    expect(sh.facades.W!.ratio).toBeGreaterThan(s.ratio * 2);
    expect(sh.southWinterSunlit).toBeCloseTo(Math.max(0, 1 - s.ratio * Math.tan((sh.decNoonAlt * Math.PI) / 180)), 9);
    expect(sh.southWinterSunlit90).toBeGreaterThanOrEqual(sh.southWinterSunlit);
  });
  it("overhang: only hours above the month's limit count (one hot noon hour sizes it alone)", () => {
    const db = new Float32Array(8760).fill(20);
    const i = MONTH_START[6] + 14 * 24 + 12; // 15 July, 12:00-13:00
    db[i] = 45;
    const sh = shadingDesign(lat, lon, tz, db, Array(12).fill(30));
    expect(sh.overheated).toBe(1);
    expect(sh.months).toEqual([7]);
    const s = sh.facades.S!;
    expect(s.hours).toBe(1);
    expect(s.at).toMatchObject({ month: 7, day: 15 });
    expect(s.at.hour).toBeGreaterThan(12);
    expect(s.at.hour).toBeLessThan(13);
    // Near noon in July the sun is high: a shallow overhang suffices.
    expect(s.ratio).toBeLessThan(0.3);
    // Nothing overheated: no overhang, the winter sun is all in.
    const none = shadingDesign(lat, lon, tz, new Float32Array(8760).fill(20), Array(12).fill(30));
    expect(none.facades.S).toBeNull();
    expect(none.southWinterSunlit).toBe(1);
  });
});

describe("guidelines", () => {
  it("each guideline traces to computed numbers and cites a rule", () => {
    const ids = B.guidelines.map((g) => g.id);
    expect(ids).toEqual(deriveGuidelines(B).map((g) => g.id));
    for (const g of B.guidelines) {
      expect(g.rules.length).toBeGreaterThan(0);
      for (const r of g.rules) { expect(RULES[r]).toBeTruthy(); expect(RULE_SHORT[r]).toBeTruthy(); }
    }
    const o = B.guidelines.find((g) => g.id === "orientation")!;
    const sumW = B.radiation.monthly.W[5] + B.radiation.monthly.W[6] + B.radiation.monthly.W[7];
    expect(o.vars.sW).toBe(Math.round(sumW));
    const s = B.guidelines.find((g) => g.id === "southOverhang")!;
    expect(s.vars.ratio).toBe(Math.round(B.shading.facades.S!.ratio * 100) / 100);
    expect(s.vars.depth).toBe(Math.round(B.shading.facades.S!.ratio * SHOW.windowHeight * 100) / 100);
    const ev = B.guidelines.find((g) => g.id === "evap")!;
    expect(ev.vars.hours).toBe(B.givoni.strategy.evapDirect);
    // Baghdad: Mahoney gives the courtyard plan, and the guideline says so.
    expect(B.mahoney.recs).toContain(2);
    expect(ids).toContain("courtyard");
  });
  it("a guideline is not shown when its numbers do not support it", () => {
    const cold = { ...B, mahoney: { ...B.mahoney, recs: [1, 5, 8, 11, 12, 14] as never, totals: { ...B.mahoney.totals, A1: 0, A2: 0, A3: 0 } }, givoni: { ...B.givoni, strategy: { ...B.givoni.strategy, evapDirect: 0, massNight: 0, passiveSolar: 0 } } };
    const ids = deriveGuidelines(cold).map((g) => g.id);
    for (const id of ["courtyard", "mass", "nightVent", "evap", "windCatcher", "outdoorSleep", "winterSun"]) expect(ids).not.toContain(id);
  });
  it("texts fill every placeholder in both languages", () => {
    for (const code of ["en", "ar"] as const) {
      const L = langFor(code);
      for (const g of B.guidelines) {
        const t = guidelineText(L, g);
        expect(t.text, `${code} ${g.id}`).not.toMatch(/\{\w+\}/);
        expect(t.title).not.toMatch(/\{\w+\}/);
        expect(t.text).not.toMatch(/NaN|undefined/);
      }
    }
  });
});


// ------------------------------------------------------------------ golden numbers and every city

describe("golden: Baghdad (ERA5-Shams 2026.2d)", () => {
  it("Mahoney, heat hours, radiation and the south overhang", () => {
    const m = B.mahoney;
    expect(m.amt).toBeCloseTo(26.38, 2);
    expect(m.amr).toBeCloseTo(38.49, 2);
    expect(m.totals).toEqual({ H1: 0, H2: 0, H3: 0, A1: 11, A2: 6, A3: 3 });
    expect(m.recs).toEqual([2, 5, 8, 11, 13, 15, 16]);
    expect([B.extremes.h40, B.extremes.h45, B.extremes.h50]).toEqual([981, 234, 11]);
    expect(B.extremes.hottest.t).toBeCloseTo(50.9, 3);
    const a = B.radiation.annual;
    expect(a.N).toBeCloseTo(513.9, 0);
    expect(a.E).toBeCloseTo(1126.4, 0);
    expect(a.S).toBeCloseTo(1431.6, 0);
    expect(a.W).toBeCloseTo(1138.5, 0);
    expect(a.H).toBeCloseTo(2022.7, 0);
    expect(B.shading.facades.S!.ratio).toBeCloseTo(1.355, 2);
    expect(B.shading.southWinterSunlit).toBeCloseTo(0.11, 1);
  });
});

describe("every city: the text never says more than the numbers", () => {
  const dir = join(root, "data/epw/2026.2d");
  const files = readdirSync(dir).filter((f) => f.endsWith(".epw"));
  it("18 files", () => expect(files.length).toBe(18));
  const all = files.map((f) => ({ f, data: computeBooklet(readFileSync(join(dir, f), "utf8")).data }));
  it("B1: winter sun is claimed only when the fixed overhang leaves ≥ 50 % of a south window sunlit on 21 Dec", () => {
    for (const { f, data } of all) {
      const g = data.guidelines.find((x) => x.id === "winterSun");
      if (!g) continue;
      const want = !data.shading.facades.S ? "winterSunNoShade" : data.shading.southWinterSunlit >= WINTER_SUN_OK ? "winterSunOk" : "winterSunLow";
      expect(g.extra, f).toContain(want);
      for (const code of ["en", "ar"] as const) {
        const L = langFor(code);
        const t = guidelineText(L, g).text;
        const pre = (k: "winterSunOk" | "winterSunLow" | "winterSunNoShade") => L.S.extras[k].split("{")[0];
        for (const k of ["winterSunOk", "winterSunLow", "winterSunNoShade"] as const) {
          if (k === want) expect(t, `${f} ${code}`).toContain(pre(k)); else expect(t, `${f} ${code}`).not.toContain(pre(k));
        }
      }
    }
  });
  it("B2: a guideline restates only Mahoney recommendations of its own subject that the schedule gave", () => {
    for (const { f, data } of all) for (const g of data.guidelines) {
      for (const r of g.recs ?? []) {
        expect(data.mahoney.recs, `${f} ${g.id} ${r}`).toContain(r);
        expect(GUIDE_REC_GROUPS[g.id] ?? [], `${f} ${g.id} ${r}`).toContain(REC_GROUP[r]);
      }
      if (g.id === "orientation") {
        for (const code of ["en", "ar"] as const) expect(guidelineText(langFor(code), g).text).not.toMatch(/\b2\b|⁦2⁩/);
      }
    }
  });
});

describe("isoNums / closeIsolates", () => {
  it("isolates bare numbers with their unit, leaves isolated runs and identifiers alone", () => {
    expect(isoNums("نحو 35 h")).toBe("نحو ⁦35⁩ h");
    expect(isoNums("حتى 45 %")).toBe("حتى ⁦45 %⁩");
    expect(isoNums("من 12–19 °C")).toBe("من ⁦12–19 °C⁩");
  });
  it("units and comparisons stay inside the number's isolate (laptop check of main ffad36e)", () => {
    const L = langFor("ar");
    // "{t} °م" with t filled through num(): the unit joins the number ("° 44م" before).
    expect(isoNums(fill(AR.hottestHour, { t: num(L, 44), date: "x", time: "y" }))).toContain("⁦44 °م⁩");
    expect(isoNums("ساعات ≥ 40 °م")).toBe("ساعات ⁦≥ 40 °م⁩");
    expect(isoNums("إلى ⁦12⁩° ولشمس")).toBe("إلى ⁦12°⁩ ولشمس");
    // "> 10 × (شرقًا) و> 10 ×": each comparison with its number and × in one run (one was mirrored).
    const ew = B.guidelines.find((g) => g.id === "ewScreens")!;
    const t = isoNums(guidelineText(L, { ...ew, vars: { ...ew.vars, rE: { gt: 10 }, rW: { gt: 10 } } }).text);
    expect(t.split("⁦> 10 ×⁩").length - 1).toBe(2);
    // No comparison sign, degree or × left outside an isolate in any guideline.
    for (const g of B.guidelines) {
      const out = isoNums(guidelineText(L, g).text).replace(/[⁦⁧⁨][^⁩]*⁩/g, "");
      expect(out, g.id).not.toMatch(/[<>≤≥°×]/);
    }
    expect(isoNums("−3.3 و 1.35")).toBe("⁦−3.3⁩ و ⁦1.35⁩");
    expect(isoNums("سبق ⁦1.35⁩ هنا")).toBe("سبق ⁦1.35⁩ هنا");
    expect(isoNums("ERA5 و CMIP6")).toBe("ERA5 و CMIP6");
    expect(isoNums("شمال - جنوب")).toBe("شمال - جنوب");
  });
  it("closes isolates a cut left open", () => {
    expect(closeIsolates("ab ⁦12")).toBe("ab ⁦12⁩");
    expect(closeIsolates("ab ⁦12⁩")).toBe("ab ⁦12⁩");
  });
});

// ------------------------------------------------------------------ strings and formatting

function shape(v: unknown): unknown {
  if (Array.isArray(v)) return v.length;
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape((v as Record<string, unknown>)[k])]));
  return typeof v;
}
function placeholders(v: unknown, path = "", out: Record<string, string[]> = {}) {
  if (typeof v === "string") out[path] = [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  else if (Array.isArray(v)) v.forEach((x, i) => placeholders(x, `${path}[${i}]`, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) placeholders(x, `${path}.${k}`, out);
  return out;
}

describe("strings (EN / AR parity)", () => {
  it("same keys, array lengths and placeholders; no empty text", () => {
    expect(shape(AR)).toEqual(shape(EN));
    expect(placeholders(AR)).toEqual(placeholders(EN));
    const walk = (v: unknown, p: string) => {
      if (typeof v === "string") expect(v.trim().length, p).toBeGreaterThan(0);
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${p}.${k}`);
    };
    walk(AR, "AR");
    walk(EN, "EN");
    expect(AR.compass).toHaveLength(16);
    expect(AR.methods).toHaveLength(EN.methods.length);
  });
  it("bidi: Arabic numbers are isolated; lists and compass words", () => {
    const L = langFor("ar");
    expect(guidelineText(L, B.guidelines[0]).text).toMatch(/⁦\d+⁩/);
    expect(monthList(langFor("en"), [5, 6, 7, 8, 9, 10])).toBe("May–Oct");
    expect(monthList(langFor("en"), [12, 1, 2])).toBe("Dec–Feb");
    expect(monthList(langFor("en"), [1, 3, 4])).toBe("Jan, Mar–Apr");
    expect(monthList(L, [12, 1, 2])).toBe("كانون الأول–شباط");
    expect(compass(langFor("en"), 315)).toBe("north-west");
    expect(compass(L, 315)).toBe("الشمال الغربي");
    expect(nf(-0.04, 1)).toBe("0.0");
    expect(nf(-3.26, 1)).toBe("−3.3");
  });
  it("settings", () => {
    expect(normalizeSettings(undefined)).toEqual(defaultSettings());
    expect(normalizeSettings({ paper: "A3", dpi: 300, lang: "ar", project: "x".repeat(500), date: 5 })).toMatchObject({ paper: "A3", dpi: 300, lang: "ar", date: "" });
    expect(normalizeSettings({ project: "x".repeat(500) }).project).toHaveLength(200);
    expect(normalizeSettings({ paper: "A1", dpi: 72, lang: "fr" })).toEqual(defaultSettings());
  });
});


describe("title block and board settings", () => {
  it("cover rows keep only filled fields, in order, and none when left off", async () => {
    const { coverRows } = await import("../src/architect/booklet/pages");
    const { langFor } = await import("../src/architect/booklet/format");
    const S = langFor("en").S;
    const meta = { project: "Court house", author: "Sara", university: "", supervisors: "Dr. A", stage: " ", date: "2026-12-18", city: "Baghdad" };
    expect(coverRows(S, meta).map((r) => r[1])).toEqual(["Sara", "Court house", "Dr. A", "2026-12-18"]);
    expect(coverRows(S, { ...meta, titleBlock: false })).toEqual([]);
  });
  it("normalizes the board and title-block settings", () => {
    const d = defaultSettings();
    expect(d).toMatchObject({ format: "booklet", boardPaper: "A1", boardOrientation: "portrait", titleBlock: true, supervisors: "", stage: "" });
    expect(normalizeSettings({ format: "board", boardPaper: "B1", boardOrientation: "portrait", titleBlock: false, supervisors: "x", stage: "Final" }))
      .toMatchObject({ format: "board", boardPaper: "B1", boardOrientation: "portrait", titleBlock: false, supervisors: "x", stage: "Final" });
    expect(normalizeSettings({ format: "poster", boardPaper: "A0", boardOrientation: "diagonal" })).toMatchObject({ format: "booklet", boardPaper: "A1", boardOrientation: "portrait" });
  });
});

describe("pictures look at the building's front", () => {
  it("frontGuess picks the wall direction with the most sky-exposed area", async () => {
    const { frontGuess } = await import("../src/architect/booklet/building");
    // Groups: 0 N, 4 S, 6 W, 8 roof. The south wall is open, the west party wall sees little sky.
    const grid = { kind: "surface", count: 4, areas: new Float32Array([10, 10, 30, 50]), centroids: new Float32Array([0, 5, 0, 0, -5, 0, -5, 0, 0, 0, 0, 5]) };
    const st = { north: 0, grids: [grid], groups: [new Uint8Array([0, 4, 6, 8])], exposure: [new Float32Array([0.3, 0.9, 0.1, 1])] };
    expect(frontGuess(st as never)).toBe(180);
    // A deep south loggia (more exposed wall area) loses to the west side that faces the open street/ground.
    const ground = { kind: "ground", count: 2, areas: new Float32Array([100, 5]), centroids: new Float32Array([-15, 0, 0, 0, -15, 0]) };
    const wide = { kind: "surface", count: 2, areas: new Float32Array([60, 40]), centroids: new Float32Array([0, -3, 0, -3, 0, 0]) };
    const st2 = { north: 0, grids: [wide, ground], groups: [new Uint8Array([4, 6]), new Uint8Array([10, 10])], exposure: [new Float32Array([0.5, 0.45]), new Float32Array(2)] };
    expect(frontGuess(st2 as never)).toBe(270);
    expect(frontGuess({ grids: [], groups: [], exposure: [] } as never)).toBeNull();
  });
  it("both views look at the front, from 45° either side", async () => {
    const { viewBearings, compass8 } = await import("../src/architect/booklet/views");
    expect(viewBearings(180)).toEqual({ sw: 135, ne: 225 });
    expect(viewBearings(0)).toEqual({ sw: 315, ne: 45 });
    expect(compass8(135)).toBe(3);
  });
  it("normalizes the front and board DPI settings", () => {
    expect(defaultSettings()).toMatchObject({ front: "auto", boardDpi: 300 });
    expect(normalizeSettings({ front: 90, boardDpi: 150 })).toMatchObject({ front: 90, boardDpi: 150 });
    expect(normalizeSettings({ front: 100, boardDpi: 72 })).toMatchObject({ front: "auto", boardDpi: 300 });
  });
});
