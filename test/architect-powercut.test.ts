// Power-cut survival study: pure parts (scenario, availability, hottest period, metrics, CSV).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseEpw } from "../src/climate/epw";
import {
  asciiDigits, buildAvailability, cutsFor, dateOf, dayOfYear, defaultSettings, hottestPeriod, HOURS, normalizeSettings, parseThresholds, runPeriodOf, sliceWindow, studyWindow,
  type PowerCutSettings,
} from "../src/architect/powercut/scenario";
import { crossingTime, roomMetrics, worstRoom } from "../src/architect/powercut/metrics";
import { chartSvg, csvField, hourlyCsv, iso, noFormula, tableRows, timeText } from "../src/architect/powercut/format";
import { progressOfLine } from "../src/architect/powercut/run";
import { EN, AR } from "../src/architect/powercut/strings";

const S = (o: Partial<PowerCutSettings>) => ({ ...defaultSettings(), ...o });
const zeros = (a: Uint8Array) => [...a.keys()].filter((i) => a[i] === 0);

describe("dates", () => {
  it("day of year and back (non-leap year)", () => {
    expect(dayOfYear(1, 1)).toBe(0);
    expect(dayOfYear(3, 1)).toBe(59);
    expect(dayOfYear(12, 31)).toBe(364);
    expect(dayOfYear(2, 31)).toBe(58); // clamped to 28 Feb
    expect(dateOf(195)).toEqual({ month: 7, day: 15 });
    expect(dateOf(365)).toEqual({ month: 1, day: 1 }); // wraps
  });
});

describe("cuts and availability", () => {
  it("daily: one cut per day, the rest of the year keeps the AC", () => {
    const w = { start: dayOfYear(7, 1) * 24, hours: 3 * 24 };
    const cuts = cutsFor(S({ pattern: "daily", startHour: 12, durationH: 6 }), w.hours);
    expect(cuts).toEqual([{ from: 12, to: 18 }, { from: 36, to: 42 }, { from: 60, to: 66 }]);
    const a = buildAvailability(w, cuts);
    expect(a).toHaveLength(HOURS);
    expect(zeros(a)).toEqual([0, 1, 2].flatMap((d) => [12, 13, 14, 15, 16, 17].map((h) => w.start + d * 24 + h)));
  });
  it("daily cut spanning midnight; the last one is clipped at the window's end", () => {
    const cuts = cutsFor(S({ pattern: "daily", startHour: 22, durationH: 4 }), 48);
    expect(cuts).toEqual([{ from: 22, to: 26 }, { from: 46, to: 48, clipped: true }]);
  });
  it("a 24-hour daily cut is one continuous cut", () => {
    expect(cutsFor(S({ pattern: "daily", startHour: 6, durationH: 24 }), 72)).toEqual([{ from: 6, to: 72, clipped: true }]); // the last day's 24 h run past the end
  });
  it("once, clipped to the window", () => {
    expect(cutsFor(S({ pattern: "once", startHour: 12, durationH: 6 }), 168)).toEqual([{ from: 12, to: 18 }]);
    expect(cutsFor(S({ pattern: "once", startHour: 20, durationH: 100 }), 48)).toEqual([{ from: 20, to: 48, clipped: true }]);
    // The settings never ask for that: "once" is capped at the hours left after the start hour.
    expect(normalizeSettings({ pattern: "once", days: 2, startHour: 20, durationH: 100 }).durationH).toBe(28);
  });
  it("rotation: off then on, repeated from the start hour", () => {
    expect(cutsFor(S({ pattern: "rotation", startHour: 2, offH: 4, onH: 2 }), 24)).toEqual([{ from: 2, to: 6 }, { from: 8, to: 12 }, { from: 14, to: 18 }, { from: 20, to: 24 }]);
  });
  it("allOff and freeRunning cover the whole window", () => {
    expect(cutsFor(S({ pattern: "allOff" }), 48)).toEqual([{ from: 0, to: 48 }]);
    expect(cutsFor(S({ pattern: "freeRunning" }), 24)).toEqual([{ from: 0, to: 24 }]);
  });
  it("a chosen date too late for the length moves earlier and ends on 31 December (no wrap)", () => {
    const t = new Float32Array(HOURS).fill(20);
    const w = studyWindow(S({ window: "date", month: 12, day: 25, days: 14 }), t);
    expect(w).toEqual({ start: (365 - 14) * 24, hours: 14 * 24, shiftedFromDay: dayOfYear(12, 25) });
    expect(w.start + w.hours).toBe(HOURS);
    expect(runPeriodOf(w)).toEqual({ startDay: 351, days: 14, leadInDays: 14 });
    const a = buildAvailability(w, cutsFor(S({ pattern: "daily", startHour: 22, durationH: 4 }), w.hours));
    expect(a).toHaveLength(HOURS);
    expect(zeros(a).slice(0, 2)).toEqual([w.start + 22, w.start + 23]);
    expect(zeros(a).at(-1)).toBe(HOURS - 1);
    expect(zeros(a).every((i) => i >= w.start)).toBe(true);
    // A date that fits is not moved.
    expect(studyWindow(S({ window: "date", month: 12, day: 18, days: 14 }), t)).toEqual({ start: dayOfYear(12, 18) * 24, hours: 336 });
  });
  it("window slices are copies with the hour before first", () => {
    const year = Float32Array.from({ length: HOURS }, (_, i) => i);
    const s = sliceWindow(year, { start: 100, hours: 3 });
    expect([...s]).toEqual([99, 100, 101, 102]);
    expect(s.buffer).not.toBe(year.buffer);
    expect(sliceWindow(year, { start: 0, hours: 2 })[0]).toBeNaN();
  });
});

describe("hottest period", () => {
  it("finds the warmest run of whole days, earliest on a tie, skipping missing hours", () => {
    const t = new Float32Array(HOURS).fill(20);
    for (let h = 200 * 24; h < 207 * 24; h++) t[h] = 40;
    expect(hottestPeriod(t, 7)).toEqual({ startDay: 200, meanC: 40 });
    expect(hottestPeriod(t, 3).startDay).toBe(200);
    // A hotter single day elsewhere does not beat a hotter week.
    for (let h = 10 * 24; h < 11 * 24; h++) t[h] = 60;
    expect(hottestPeriod(t, 7).startDay).toBe(200);
    expect(hottestPeriod(t, 1).startDay).toBe(10);
    // NaN hours are left out of the mean.
    t[201 * 24] = NaN;
    expect(hottestPeriod(t, 7).meanC).toBe(40);
    expect(() => hottestPeriod(new Float32Array(HOURS).fill(NaN))).toThrow(/too few/);
  });
  it("Baghdad's climate file: the hottest week is in summer", () => {
    const epw = parseEpw(readFileSync(join(__dirname, "..", "data/epw/2026.2b/IRQ_Baghdad_ERA5-Shams_2026.2b.epw"), "utf8"));
    const h = hottestPeriod(epw.dryBulb, 7);
    const d = dateOf(h.startDay);
    expect(d.month).toBeGreaterThanOrEqual(6);
    expect(d.month).toBeLessThanOrEqual(8);
    expect(h.meanC).toBeGreaterThan(30);
    const w = studyWindow(S({ window: "hottest", days: 7 }), epw.dryBulb);
    expect(w).toEqual({ start: h.startDay * 24, hours: 168, hottestMeanC: h.meanC });
    expect(studyWindow(S({ window: "date", month: 7, day: 15, days: 2 }), epw.dryBulb)).toEqual({ start: dayOfYear(7, 15) * 24, hours: 48 });
  });
});

describe("metrics", () => {
  const w = { start: 1000, hours: 24 };
  const year = (f: (o: number) => number) => { const t = new Float32Array(HOURS).fill(25); for (let o = -1; o < 30; o++) t[1000 + o] = f(o); return t; };
  const series = (f: (o: number) => number) => sliceWindow(year(f), w);

  it("hours above, degree-hours, time to threshold, peak", () => {
    // Cut from 6 to 12: hourly means +2 K per hour from 26 (hour 6 = 28 ... hour 11 = 38), then back to 26.
    const t = series((o) => (o >= 6 && o < 12 ? 26 + 2 * (o - 5) : 26));
    const m = roomMetrics("r", "Room", t, 24, [{ from: 6, to: 12 }], [32, 35]);
    expect(m.peak).toBe(38);
    expect(m.peakAt).toBe(11);
    const [a, b] = m.byThreshold;
    // > 32: hours 9, 10, 11 (34, 36, 38); hour 8 is exactly 32, not above.
    expect(a.hoursAbove).toBe(3);
    expect(a.degreeHours).toBeCloseTo(2 + 4 + 6, 6);
    // Mid-hour points (2.5 h, 32) and (3.5 h, 34): 32 is passed at 2.5 h.
    expect(a.hoursToCross).toBeCloseTo(2.5, 6);
    expect(a.alreadyAbove).toBe(false);
    expect(b.hoursAbove).toBe(2); // 36, 38
    expect(b.degreeHours).toBeCloseTo(1 + 3, 6);
    expect(b.hoursToCross).toBeCloseTo(4, 6); // between (3.5 h, 34) and (4.5 h, 36)
    expect(timeText(a, EN)).toBe(`${iso("≈ 2.5")} h`);
    expect(timeText(b, AR)).toBe(`${iso("≈ 4")} ساعة`);
  });
  it("a linear rise from a steady room is timed exactly (hourly means at mid-hour)", () => {
    // AC holds 30 °C until the cut at offset 4; then T(t) = 30 + k t. The hourly mean of cut hour j is 30 + k (j + 0.5).
    for (const k of [1, 3, 0.4]) {
      const t = series((o) => (o < 4 ? 30 : 30 + k * (o - 4 + 0.5)));
      const c = { from: 4, to: 24 };
      expect(crossingTime(t, c, 32)).toBeCloseTo(2 / k, 6);
      expect(roomMetrics("r", "R", t, 24, [c], [32]).byThreshold[0].hoursToCross).toBeCloseTo(2 / k, 6);
    }
    // Rounded down to the half hour, "< 0.5 h" below that.
    const fast = roomMetrics("r", "R", series((o) => (o < 4 ? 30 : 30 + 6 * (o - 4 + 0.5))), 24, [{ from: 4, to: 24 }], [32]).byThreshold[0];
    expect(fast.hoursToCross).toBeCloseTo(1 / 3, 6);
    expect(timeText(fast, EN)).toBe(`${iso("< 0.5")} h`);
    expect(timeText({ ...fast, hoursToCross: 2.99 }, EN)).toBe(`${iso("≈ 2.5")} h`);
  });
  it("never crosses: null, and 'not reached'", () => {
    const m = roomMetrics("r", "Room", series(() => 30), 24, [{ from: 0, to: 24 }], [32]);
    expect(m.byThreshold[0]).toMatchObject({ hoursAbove: 0, degreeHours: 0, hoursToCross: null, cutIndex: null, alreadyAbove: false });
    expect(timeText(m.byThreshold[0], EN)).toBe("not reached");
    expect(timeText(m.byThreshold[0], AR)).toBe("لم تُبلغ");
  });
  it("starts above the threshold: time 0, 'already above'", () => {
    const m = roomMetrics("r", "Room", series(() => 33), 24, [{ from: 4, to: 8 }], [32]);
    expect(m.byThreshold[0]).toMatchObject({ hoursToCross: 0, alreadyAbove: true, hoursAbove: 24 });
    expect(timeText(m.byThreshold[0], EN)).toBe("already above");
  });
  it("the shortest time over several cuts, and the cut it came from", () => {
    // First cut (2-6): 33 in its 3rd hour; second cut (14-18): 34 in its 1st hour.
    const t = series((o) => (o === 4 ? 33 : o === 14 ? 34 : 26));
    const m = roomMetrics("r", "Room", t, 24, [{ from: 2, to: 6 }, { from: 14, to: 18 }], [32]);
    expect(m.byThreshold[0].cutIndex).toBe(1);
    expect(m.byThreshold[0].hoursToCross).toBeCloseTo(0.5 * 6 / 8, 6); // (0 h, 26) to (0.5 h, 34)
    expect(crossingTime(t, { from: 2, to: 6 }, 32)).toBeCloseTo(1.5 + 6 / 7, 6);
  });
  it("a cut at the very first hour of the year has no hour before it", () => {
    const t = new Float32Array(HOURS).fill(25);
    t[HOURS - 1] = 40; // 31 Dec 23:00 is not 'the hour before' 1 Jan 00:00
    t[2] = 33;
    const ws = sliceWindow(t, { start: 0, hours: 24 });
    const m = roomMetrics("r", "Room", ws, 24, [{ from: 0, to: 6 }], [32]);
    expect(m.byThreshold[0].alreadyAbove).toBe(false);
    expect(m.byThreshold[0].hoursToCross).toBeCloseTo(1.5 + 7 / 8, 6);
    // Above in the first hour with nothing before: counted as 0 (the safe side), not 'already above'.
    t[0] = 33;
    expect(roomMetrics("r", "Room", sliceWindow(t, { start: 0, hours: 24 }), 24, [{ from: 0, to: 6 }], [32]).byThreshold[0]).toMatchObject({ hoursToCross: 0, alreadyAbove: false });
  });
  it("missing hours (outside the simulated days) are skipped", () => {
    const t = series((o) => (o === 5 ? NaN : o >= 4 ? 34 : 30));
    const m = roomMetrics("r", "Room", t, 24, [{ from: 4, to: 8 }], [32]);
    expect(m.byThreshold[0].hoursToCross).toBeCloseTo(0.5 * 2 / 4, 6);
    expect(m.byThreshold[0].hoursAbove).toBe(19);
  });
  it("a room without AC gets no time to a threshold and is not ranked while others have AC", () => {
    const hot = roomMetrics("u", "Store", series(() => 40), 24, [{ from: 0, to: 24 }], [32], true);
    expect(hot.noAc).toBe(true);
    expect(hot.byThreshold[0].hoursToCross).toBeNull();
    expect(timeText(hot.byThreshold[0], EN, true)).toBe("no AC");
    const cool = roomMetrics("c", "Bed", series(() => 30), 24, [{ from: 0, to: 24 }], [32]);
    expect(worstRoom([hot, cool])).toBe(1);
    expect(worstRoom([hot])).toBe(0);
    expect(tableRows([hot], null, -1, EN)[0].name).toBe("⁨Store⁩ (not air-conditioned)");
  });
  it("the worst room: most degree-hours above the highest threshold, then the lowest, then the peak", () => {
    const mk = (id: string, dhHi: number, dhLo: number, peak: number) => ({ roomId: id, name: id, peak, peakAt: 0, min: 0, byThreshold: [
      { threshold: 32, hoursAbove: 0, degreeHours: dhLo, hoursToCross: null, cutIndex: null, alreadyAbove: false },
      { threshold: 35, hoursAbove: 0, degreeHours: dhHi, hoursToCross: null, cutIndex: null, alreadyAbove: false }] });
    expect(worstRoom([mk("a", 0, 5, 34), mk("b", 1, 2, 36), mk("c", 1, 3, 35)])).toBe(2);
    expect(worstRoom([mk("a", 0, 0, 30), mk("b", 0, 0, 31)])).toBe(1);
    expect(worstRoom([])).toBe(-1);
  });
});

describe("settings", () => {
  it("undefined and junk give the defaults", () => {
    expect(normalizeSettings(undefined)).toEqual(defaultSettings());
    expect(normalizeSettings([1, 2])).toEqual(defaultSettings());
    expect(defaultSettings()).toMatchObject({ window: "hottest", days: 7, pattern: "daily", startHour: 12, durationH: 6, thresholds: [32, 35], baseline: true, programId: "apartment", constructionSetId: "iraq-typical" });
  });
  it("clamps and validates each field", () => {
    const s = normalizeSettings({ window: "date", month: 2, day: 31, days: 40, pattern: "once", startHour: 30, durationH: 1000, onH: 0, offH: 99, programId: "office", constructionSetId: "bad id!", thresholds: [35, 32, 32, 70, "x"], baseline: false });
    expect(s).toEqual({ v: 1, window: "date", month: 2, day: 28, days: 14, pattern: "once", startHour: 23, durationH: 14 * 24 - 23, onH: 1, offH: 24, programId: "office", constructionSetId: "iraq-typical", thresholds: [32, 35], baseline: false, terrain: "suburbs" });
    expect(normalizeSettings({ pattern: "daily", durationH: 30 }).durationH).toBe(24);
    expect(normalizeSettings({ pattern: "nope" }).pattern).toBe("daily");
    expect(normalizeSettings({ programId: "school" }, { programs: ["apartment", "office"] }).programId).toBe("apartment");
  });
  it("thresholds: 25-50 °C, unique, sorted, at most three", () => {
    expect(parseThresholds("35, 32;30 ، 40 99")).toEqual([30, 32, 35]);
    expect(parseThresholds("abc")).toBeNull();
    expect(parseThresholds("33.33")).toEqual([33.3]);
    // Arabic-Indic and Extended Arabic-Indic digits, the Arabic comma and decimal separator.
    expect(asciiDigits("٣٢٫٥ ۳۵")).toBe("32.5 35");
    expect(parseThresholds("٣٢، ٣٥")).toEqual([32, 35]);
    expect(parseThresholds("32٫5")).toEqual([32.5]);
    expect(parseThresholds("۳۳")).toEqual([33]);
    // Only plain decimals: no hex, exponents or signs.
    expect(parseThresholds("0x20, 1e1, 3.5e1, +33, 34.")).toBeNull();
  });
});

describe("format", () => {
  it("chart: SVG with shaded cuts, threshold lines and escaped text", () => {
    const t = new Float32Array(49).fill(30);
    const svg = chartSvg({ window: { start: 0, hours: 48 }, cuts: [{ from: 12, to: 18 }, { from: 36, to: 42 }], indoor: t, baseline: t, outdoor: t, thresholds: [32, 35] }, EN);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg.match(/<rect /g)).toHaveLength(2);
    expect(svg.match(/stroke-dasharray="2 2"/g)).toHaveLength(2);
    expect(svg.match(/<polyline /g)).toHaveLength(3);
    expect(svg).not.toMatch(/NaN/);
    // A missing hour breaks the line instead of drawing NaN.
    const gap = Float32Array.from(t); gap[11] = NaN;
    expect(chartSvg({ window: { start: 0, hours: 48 }, cuts: [], indoor: gap, baseline: null, outdoor: t, thresholds: [32] }, AR).match(/<polyline /g)).toHaveLength(3);
  });
  it("table cells isolate numbers with units; room names get first-strong isolates", () => {
    const t = new Float32Array(25).fill(25); t[6] = 36;
    const m = roomMetrics("r", "غرفة النوم", t, 24, [{ from: 0, to: 24 }], [32, 35]);
    const [row] = tableRows([m], null, 0, AR);
    expect(row.name).toBe("⁨غرفة النوم⁩");
    expect(row.peak).toBe(iso("36.0 °C"));
    expect(row.cells[0].hours).toBe(`${iso("1")} ساعة`);
    expect(row.cells[1].dh).toBe(iso("1.0 K·h"));
    expect(row.peakBase).toBeNull();
    expect(row.worst).toBe(true);
  });
  it("hourly CSV: comments, quoted names with ids, hour ranges, one row per window hour, yields between slices", async () => {
    const t = new Float32Array(5).fill(30.123);
    const out = new Float32Array(5).fill(45);
    let yields = 0;
    const csv = await hourlyCsv({
      window: { start: HOURS - 4, hours: 4 }, cuts: [{ from: 1, to: 3 }], rooms: [{ id: "a", name: "Bed, north" }, { id: "b", name: "=SUM(A1)" }],
      scenario: new Map([["a", t], ["b", t]]), baseline: new Map([["a", t], ["b", t]]), outdoor: out, comments: ["Simulation estimate"],
    }, 2, async () => { yields++; });
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("# Simulation estimate");
    expect(lines[1]).toBe(`date,hour,hour_of_year,ac_available,outdoor_drybulb_C,"Bed, north [a] operative_C",'=SUM(A1) [b] operative_C,"Bed, north [a] operative_C (AC always available)",'=SUM(A1) [b] operative_C (AC always available)`);
    expect(lines.slice(2)).toEqual([
      "12-31,20:00-21:00,8756,1,45.00,30.12,30.12,30.12,30.12",
      "12-31,21:00-22:00,8757,0,45.00,30.12,30.12,30.12,30.12",
      "12-31,22:00-23:00,8758,0,45.00,30.12,30.12,30.12,30.12",
      "12-31,23:00-24:00,8759,1,45.00,30.12,30.12,30.12,30.12",
    ]);
    expect(yields).toBe(1);
    expect(csvField('a"b')).toBe('"a""b"');
    expect(["=x", "+x", "-x", "@x", "x"].map(noFormula)).toEqual(["'=x", "'+x", "'-x", "'@x", "x"]);
  });
  it("EnergyPlus progress lines give the fraction of the year", () => {
    expect(progressOfLine("Continuing Simulation at 07/01/2026 for RUNPERIOD 1")).toBeCloseTo(181 / 365, 6);
    expect(progressOfLine("Starting Simulation at 01/01 for RUNPERIOD 1")).toBe(0);
    expect(progressOfLine("Warming up")).toBeNull();
    // A part-year run: the fraction of the simulated days.
    expect(progressOfLine("Continuing Simulation at 07/01/2026 for RUNPERIOD 1", 171, 190)).toBeCloseTo(10 / 20, 6);
    expect(progressOfLine("Starting Simulation at 06/01 for RUNPERIOD 1", 171, 190)).toBe(0);
  });
});
