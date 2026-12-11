import { describe, expect, it } from "vitest";
import { adaptiveValid, comfortTemp, dailyMeans, runningMeanDaily, runningMeanHourly, tMax } from "../src/architect/overheating/adaptive";
import { countedMask, exposure, MAY1, OCT1, siteApplicability, tm52, tm59b } from "../src/architect/overheating/criteria";
import { fromEnergyResult, occupiedFromProfile, runningMeanFor, validateInput, type EnergyResultLike } from "../src/architect/overheating/adapter";
import { buildReport, hourlyRows, tm59aVerdict } from "../src/architect/overheating/report";
import { defaultSettings, normalizeSettings, parseThresholds } from "../src/architect/overheating/settings";

const N = 8760;
const fill = (v: number) => new Float32Array(N).fill(v);
const all = () => new Uint8Array(N).fill(1);

describe("adaptive model (EN 16798-1 B.2.2)", () => {
  it("comfort temperature and Category limits", () => {
    expect(comfortTemp(20)).toBeCloseTo(25.4, 10);
    expect(tMax(20)).toBeCloseTo(28.4, 10); // TM52: 0.33*20 + 21.8
    expect(tMax(20, "I")).toBeCloseTo(27.4, 10);
    expect(tMax(20, "III")).toBeCloseTo(29.4, 10);
  });
  it("validity 10-30 °C inclusive", () => {
    expect(adaptiveValid(10)).toBe(true);
    expect(adaptiveValid(30)).toBe(true);
    expect(adaptiveValid(30.01)).toBe(false);
    expect(adaptiveValid(9.99)).toBe(false);
    expect(adaptiveValid(NaN)).toBe(false);
  });
  it("running mean of a constant year is that constant", () => {
    const r = runningMeanHourly(fill(25));
    expect(r[0]).toBeCloseTo(25, 5);
    expect(r[N - 1]).toBeCloseTo(25, 5);
  });
  it("running mean follows the EN recursion (alpha 0.8) and the 7-day start", () => {
    const daily = Array.from({ length: 365 }, (_, d) => d % 10);
    const rm = runningMeanDaily(daily);
    const w = [1, 0.8, 0.6, 0.5, 0.4, 0.3, 0.2];
    const start = w.reduce((s, k, i) => s + k * daily[365 - 1 - i], 0) / 3.8;
    expect(rm[0]).toBeCloseTo(start, 10);
    expect(rm[1]).toBeCloseTo(0.2 * daily[0] + 0.8 * rm[0], 10);
    expect(rm[100]).toBeCloseTo(0.2 * daily[99] + 0.8 * rm[99], 10);
    expect(dailyMeans(fill(3)).length).toBe(365);
  });
});

describe("fixed-threshold exposure", () => {
  it("hours above, degree-hours and the longest run", () => {
    const t = fill(25);
    for (let h = 100; h < 110; h++) t[h] = 29; // 10 h run
    for (let h = 200; h < 204; h++) t[h] = 31; // 4 h run
    const ex = exposure(t, all(), [26, 28, 30, 32]);
    expect(ex.counted).toBe(N);
    expect(ex.rows[0]).toMatchObject({ threshold: 26, hours: 14, longestRun: 10, longestRunStart: 100 });
    expect(ex.rows[0].degreeHours).toBeCloseTo(10 * 3 + 4 * 5, 4);
    expect(ex.rows[2]).toMatchObject({ hours: 4, longestRun: 4, longestRunStart: 200 });
    expect(ex.rows[2].degreeHours).toBeCloseTo(4, 4);
    expect(ex.rows[3].hours).toBe(0);
    expect(ex.maxTemp).toBe(31);
  });
  it("an uncounted hour ends a run; exactly at the threshold is not above", () => {
    const t = fill(30);
    const occ = all();
    occ[50] = 0;
    const ex = exposure(t, countedMask(occ, "occupied", "year"), [29, 30]);
    expect(ex.rows[0].hours).toBe(N - 1);
    expect(ex.rows[0].longestRun).toBe(N - 51);
    expect(ex.rows[1].hours).toBe(0);
  });
  it("May-September mask", () => {
    const m = countedMask(null, "all", "mayToSep");
    expect(m.reduce((a, b) => a + b, 0)).toBe(153 * 24);
    expect(m[MAY1 - 1]).toBe(0);
    expect(m[MAY1]).toBe(1);
    expect(m[OCT1]).toBe(0);
  });
});

describe("CIBSE TM52 criteria", () => {
  const trm = fill(20); // Tmax = 28.4 everywhere: fully applicable
  it("passes a room always below Tmax", () => {
    const r = tm52(fill(25), all(), trm);
    expect(r.applicability).toBe("applicable");
    expect(r.assessed).toBe(153 * 24);
    expect(r.valid).toBe(r.assessed);
    expect(r.verdict).toBe("pass");
    expect(r.c1!.hours).toBe(0);
    expect(r.c2!.maxDaily).toBe(0);
    expect(r.c3!.pass).toBe(true);
  });
  it("criterion 1: 3 % of occupied hours with rounded ΔT >= 1", () => {
    const t = fill(25);
    const limit = 0.03 * 153 * 24; // 110.16
    // 29.0 - 28.4 = 0.6 -> rounds to 1 K
    for (let k = 0; k < 110; k++) t[MAY1 + k * 33] = 29.0;
    expect(tm52(t, all(), trm).c1).toMatchObject({ hours: 110, pass: true });
    t[MAY1 + 110 * 33] = 29.0;
    const r = tm52(t, all(), trm);
    expect(r.c1!.limit).toBeCloseTo(limit, 6);
    expect(r.c1!.pass).toBe(false);
    expect(r.failed).toBe(1);
    expect(r.verdict).toBe("pass"); // one failed criterion is not overheating
  });
  it("rounding: ΔT 0.49 counts as 0", () => {
    const t = fill(25);
    t[MAY1 + 5] = 28.4 + 0.49;
    expect(tm52(t, all(), trm).c1!.hours).toBe(0);
  });
  it("criterion 2: daily weighted exceedance above 6 fails", () => {
    const t = fill(25);
    const d0 = MAY1 + 24 * 10;
    for (let k = 0; k < 3; k++) t[d0 + 9 + k] = 28.4 + 2; // 3 h x 2 K = 6: passes
    expect(tm52(t, all(), trm).c2).toMatchObject({ maxDaily: 6, daysOver: 0, pass: true });
    t[d0 + 15] = 28.4 + 1; // 7
    const r = tm52(t, all(), trm);
    expect(r.c2).toMatchObject({ maxDaily: 7, daysOver: 1, worstDay: 130, pass: false });
  });
  it("criterion 3: a rounded ΔT above 4 K fails, 4 K passes", () => {
    const t = fill(25);
    t[MAY1 + 7] = 28.4 + 4.4; // rounds to 4
    expect(tm52(t, all(), trm).c3).toMatchObject({ hours: 0, maxDelta: 4, pass: true });
    t[MAY1 + 8] = 28.4 + 4.6; // rounds to 5
    expect(tm52(t, all(), trm).c3).toMatchObject({ hours: 1, pass: false });
  });
  it("two failed criteria = overheating", () => {
    const t = fill(25);
    for (let h = MAY1; h < MAY1 + 24 * 30; h++) t[h] = 28.4 + 3; // 720 h at +3 K
    const r = tm52(t, all(), trm);
    expect(r.c1!.pass).toBe(false);
    expect(r.c2!.pass).toBe(false);
    expect(r.c3!.pass).toBe(true);
    expect(r.verdict).toBe("fail");
  });
  it("only occupied hours count", () => {
    const t = fill(40);
    const occ = new Uint8Array(N);
    const r = tm52(t, occ, trm);
    expect(r.assessed).toBe(0);
    expect(r.verdict).toBe("none");
    expect(r.c1).toBeNull();
  });
});

describe("TM52 applicability (running mean above 30 °C)", () => {
  // A Baghdad-like summer: running mean 32 °C from 1 June to 31 August, 25 °C otherwise.
  const trm = fill(25);
  for (let h = 151 * 24; h < 243 * 24; h++) trm[h] = 32;
  it("masks the days outside 10-30 °C and gives no verdict above 20 % outside", () => {
    const r = tm52(fill(24), all(), trm);
    expect(r.assessed).toBe(153 * 24);
    expect(r.outside).toBe(92 * 24);
    expect(r.valid).toBe(61 * 24);
    expect(r.outsideShare).toBeCloseTo(92 / 153, 10);
    expect(r.applicability).toBe("notApplicable");
    expect(r.verdict).toBe("none"); // never a pass, though the valid hours pass
    expect(r.c1!.pass).toBe(true);
    expect(tm59aVerdict(r)).toBe("none");
  });
  it("a few HOT days left out: partial, and no pass (they are the hottest days); a fail still stands", () => {
    const t = fill(25);
    for (let h = 151 * 24; h < 156 * 24; h++) t[h] = 32;
    const r = tm52(fill(24), all(), t);
    expect(r.applicability).toBe("partial");
    expect(r.outsideHot).toBe(5 * 24);
    expect(r.verdict).toBe("none");
    expect(r.failed).toBe(0); // the cooler days would pass: shown for information only
    expect(tm59aVerdict(r)).toBe("none");
    const hot = fill(24 + 9); // ΔT ≈ +5 K on the valid days: fails C1, C2 and C3
    expect(tm52(hot, all(), t).verdict).toBe("fail");
    expect(tm59aVerdict(tm52(hot, all(), t))).toBe("fail");
  });
  it("review S1 reproduction: 28 days at θrm 33 °C and Top 45 °C left out no longer give a pass", () => {
    const top = new Float32Array(N), trm = new Float32Array(N);
    for (let h = 0; h < N; h++) { const d = Math.floor(h / 24); const hot = d >= 190 && d < 218; trm[h] = hot ? 33 : 28; top[h] = hot ? 45 : tMax(28) - 1; }
    const r = tm52(top, null, trm);
    expect(r.outsideShare).toBeCloseTo(28 / 153, 3);
    expect(r.applicability).toBe("partial");
    expect(r.verdict).toBe("none");
  });
  it("only COLD days (running mean below 10 °C) left out: a pass is still given", () => {
    const t = fill(25);
    for (let h = MAY1; h < MAY1 + 5 * 24; h++) t[h] = 8;
    const r = tm52(fill(24), all(), t);
    expect(r).toMatchObject({ applicability: "partial", outsideHot: 0, verdict: "pass" });
    expect(tm59aVerdict(r)).toBe("pass");
  });
  it("site numbers", () => {
    const s = siteApplicability(trm);
    expect(s.days).toBe(153);
    expect(s.daysAbove).toBe(92);
    expect(s.firstAbove).toBe(151);
    expect(s.lastAbove).toBe(242);
    expect(s.maxTrm).toBe(32);
    expect(s.monthly[0]).toBeCloseTo(25, 5);
    expect(s.monthly[2]).toBeCloseTo(32, 5);
  });
});

describe("TM59 criterion (b)", () => {
  it("32 night hours above 26 °C pass, 33 fail; day hours ignored; exactly 26 not above", () => {
    const t = fill(26);
    for (let h = 12; h < N; h += 24) t[h] = 35; // noon: never counted
    for (let d = 0; d < 32; d++) t[d * 24 + 23] = 27;
    const r = tm59b(t);
    expect(r.nightHours).toBe(9 * 365);
    expect(r).toMatchObject({ hoursOver: 32, pass: true });
    t[40 * 24 + 3] = 27;
    expect(tm59b(t)).toMatchObject({ hoursOver: 33, pass: false });
    t[40 * 24 + 7] = 30; // 07:00-08:00 is outside 22:00-07:00
    expect(tm59b(t).hoursOver).toBe(33);
  });
});

describe("settings", () => {
  it("defaults and normalisation", () => {
    expect(defaultSettings()).toEqual({ v: 1, thresholds: [26, 28, 30, 32], hours: "occupied", period: "year", category: "II" });
    expect(normalizeSettings({ thresholds: ["x"], hours: "nope", category: "IV" })).toEqual(defaultSettings());
    expect(normalizeSettings({ thresholds: [30, 27, 27], period: "mayToSep", category: "I" })).toMatchObject({ thresholds: [27, 30], period: "mayToSep", category: "I" });
    expect(parseThresholds("26, 28 ، 35;5")).toEqual([26, 28, 35]);
    expect(parseThresholds("abc")).toBeNull();
  });
});

describe("adapter from the energy result", () => {
  const res: EnergyResultLike = {
    options: { mode: "free-running" },
    zones: [{ roomId: "r1", operativeTemp: fill(27) }, { roomId: "store", operativeTemp: fill(40) }],
    outdoor: { dryBulb: fill(20), runningMean: fill(20) },
    stamp: { engine: "energyplus", engineVersion: "24.2.0", climateRelease: "2026.2b", modelSha: "abc" },
  };
  it("maps zones, names, occupancy and skips rooms not regularly occupied", () => {
    const occ = all();
    const i = fromEnergyResult(res, { rooms: [{ id: "r1", name: "Office 1", regularlyOccupied: true }, { id: "store", name: "Store", regularlyOccupied: false }], occupied: (id) => (id === "r1" ? occ : null), role: () => "bedroom" });
    expect(i.zones).toHaveLength(1);
    expect(i.zones[0]).toMatchObject({ zone: "r1", name: "Office 1", role: "bedroom" });
    expect(i.zones[0].occupied).toBe(occ);
    expect(i.freeRunning).toBe(true);
    expect(i.source).toBe("EnergyPlus 24.2.0, free-running");
    expect(runningMeanFor(i)!.from).toBe("result");
    expect(validateInput(i)).toEqual([]);
  });
  it("validates lengths and falls back to the climate for the running mean", () => {
    const bad = { zones: [{ zone: "a", operativeC: new Float32Array(10) }], source: "x", freeRunning: true };
    expect(validateInput(bad).map((p) => p.problem)).toEqual(["length"]);
    expect(runningMeanFor(bad)).toBeNull();
    expect(runningMeanFor(bad, fill(31))!.from).toBe("climate");
  });
  it("occupied hours from a day profile and the Iraqi week", () => {
    const wd = Array.from({ length: 24 }, (_, h) => (h >= 8 && h < 16 ? 1 : 0));
    const we = new Array(24).fill(0);
    const o = occupiedFromProfile(wd, we, [0, 1, 2, 3, 4], 0); // 1 Jan = Sunday
    expect(o[8]).toBe(1);
    expect(o[7]).toBe(0);
    expect(o[5 * 24 + 9]).toBe(0); // Friday
    expect(o.reduce((a, b) => a + b, 0)).toBe(8 * (52 * 5 + 1)); // 365 days from Sunday: 261 workdays
  });
});

describe("report", () => {
  it("builds rooms, lights and the hourly CSV", () => {
    const hot = fill(25);
    for (let h = MAY1; h < MAY1 + 24 * 30; h++) hot[h] = 31.5;
    const rep = buildReport({ zones: [{ zone: "a", operativeC: hot }, { zone: "b", operativeC: fill(22), role: "bedroom" }], source: "test", freeRunning: true }, defaultSettings(), fill(20));
    expect(rep.trmFrom).toBe("climate");
    expect(rep.zones[0].light).toBe("red");
    expect(rep.zones[0].occupancyAssumed).toBe(true);
    expect(rep.zones[1].light).toBe("green");
    expect(rep.zones[1].tm59b!.pass).toBe(true);
    const rows = hourlyRows(hot, fill(20), null);
    expect(rows).toHaveLength(N + 1);
    expect(rows[1]).toBe("0,1,1,0,25.00,20.00,28.40,1");
    expect(rows[N]).toMatch(/^8759,12,31,23,/);
    expect(hourlyRows(hot, fill(31), null)[1].split(",")[6]).toBe("");
  });
  it("not free-running: TM52 / TM59 (a) never make a room red", () => {
    const hot = fill(25);
    for (let h = MAY1; h < MAY1 + 24 * 30; h++) hot[h] = 31.5;
    const rep = buildReport({ zones: [{ zone: "a", operativeC: hot }], source: "test", freeRunning: false }, defaultSettings(), fill(20));
    expect(rep.zones[0].adaptive.verdict).toBe("fail");
    expect(rep.zones[0].light).toBe("amber");
  });
});
