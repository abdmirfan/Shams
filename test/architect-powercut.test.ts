// Power-cut survival study: pure parts (scenario, availability, hottest period, metrics, CSV).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseEpw } from "../src/climate/epw";
import {
  buildAvailability, cutsFor, dateOf, dayOfYear, defaultSettings, hottestPeriod, HOURS, normalizeSettings, parseThresholds, studyWindow, wrapsYear,
  type PowerCutSettings,
} from "../src/architect/powercut/scenario";
import { roomMetrics, worstRoom } from "../src/architect/powercut/metrics";
import { chartSvg, csvField, hourlyCsv, iso, tableRows, timeText } from "../src/architect/powercut/format";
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
    expect(cuts).toEqual([{ from: 22, to: 26 }, { from: 46, to: 48 }]);
  });
  it("a 24-hour daily cut is one continuous cut", () => {
    expect(cutsFor(S({ pattern: "daily", startHour: 6, durationH: 24 }), 72)).toEqual([{ from: 6, to: 72 }]);
  });
  it("once, clipped to the window", () => {
    expect(cutsFor(S({ pattern: "once", startHour: 12, durationH: 6 }), 168)).toEqual([{ from: 12, to: 18 }]);
    expect(cutsFor(S({ pattern: "once", startHour: 20, durationH: 100 }), 48)).toEqual([{ from: 20, to: 48 }]);
  });
  it("rotation: off then on, repeated from the start hour", () => {
    expect(cutsFor(S({ pattern: "rotation", startHour: 2, offH: 4, onH: 2 }), 24)).toEqual([{ from: 2, to: 6 }, { from: 8, to: 12 }, { from: 14, to: 18 }, { from: 20, to: 24 }]);
  });
  it("allOff and freeRunning cover the whole window", () => {
    expect(cutsFor(S({ pattern: "allOff" }), 48)).toEqual([{ from: 0, to: 48 }]);
    expect(cutsFor(S({ pattern: "freeRunning" }), 24)).toEqual([{ from: 0, to: 24 }]);
  });
  it("a window past 31 December wraps to 1 January", () => {
    const w = { start: dayOfYear(12, 31) * 24, hours: 48 };
    expect(wrapsYear(w)).toBe(true);
    const a = buildAvailability(w, cutsFor(S({ pattern: "daily", startHour: 22, durationH: 4 }), w.hours));
    expect(zeros(a)).toEqual([0, 1, 22, 23, 8758, 8759]);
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
  const series = (f: (o: number) => number) => { const t = new Float32Array(HOURS).fill(25); for (let o = -1; o < 30; o++) t[1000 + o] = f(o); return t; };

  it("hours above, degree-hours, time to threshold, peak", () => {
    // Cut from 6 to 12: +2 K per hour from 26 (hour 6 = 28 ... hour 11 = 38), then back to 26.
    const t = series((o) => (o >= 6 && o < 12 ? 26 + 2 * (o - 5) : 26));
    const m = roomMetrics("r", "Room", t, w, [{ from: 6, to: 12 }], [32, 35]);
    expect(m.peak).toBe(38);
    expect(m.peakAt).toBe(11);
    const [a, b] = m.byThreshold;
    // > 32: 34, 36, 38 (hours 8, 9, 10, 11 are 32? -> 26+2*3 = 32 is not above): hours 9, 10, 11
    expect(a.hoursAbove).toBe(3);
    expect(a.degreeHours).toBeCloseTo(2 + 4 + 6, 6);
    expect(a.hoursToCross).toBe(4); // hour 9 is the 4th hour of the cut
    expect(a.alreadyAbove).toBe(false);
    expect(b.hoursAbove).toBe(2); // 36, 38
    expect(b.degreeHours).toBeCloseTo(1 + 3, 6);
    expect(b.hoursToCross).toBe(5);
    expect(timeText(a, EN)).toBe(`${iso("4")} h`);
  });
  it("never crosses: null, and 'not reached'", () => {
    const m = roomMetrics("r", "Room", series(() => 30), w, [{ from: 0, to: 24 }], [32]);
    expect(m.byThreshold[0]).toMatchObject({ hoursAbove: 0, degreeHours: 0, hoursToCross: null, cutIndex: null, alreadyAbove: false });
    expect(timeText(m.byThreshold[0], EN)).toBe("not reached");
    expect(timeText(m.byThreshold[0], AR)).toBe("لم تُبلغ");
  });
  it("starts above the threshold: time 0, 'already above'", () => {
    const m = roomMetrics("r", "Room", series(() => 33), w, [{ from: 4, to: 8 }], [32]);
    expect(m.byThreshold[0]).toMatchObject({ hoursToCross: 0, alreadyAbove: true, hoursAbove: 24 });
    expect(timeText(m.byThreshold[0], EN)).toBe("already above");
  });
  it("the shortest time over several cuts, and the cut it came from", () => {
    // First cut: crosses after 3 h; second cut: after 1 h.
    const t = series((o) => (o === 2 + 2 ? 33 : o === 14 ? 34 : 26));
    const m = roomMetrics("r", "Room", t, w, [{ from: 2, to: 6 }, { from: 14, to: 18 }], [32]);
    expect(m.byThreshold[0]).toMatchObject({ hoursToCross: 1, cutIndex: 1 });
  });
  it("a cut at the very first hour of the year has no hour before it", () => {
    const t = new Float32Array(HOURS).fill(25);
    t[HOURS - 1] = 40; // 31 Dec 23:00 is not 'the hour before' 1 Jan 00:00 of the same run
    t[2] = 33;
    const m = roomMetrics("r", "Room", t, { start: 0, hours: 24 }, [{ from: 0, to: 6 }], [32]);
    expect(m.byThreshold[0]).toMatchObject({ hoursToCross: 3, alreadyAbove: false });
  });
  it("a window that wraps past year end reads 1 January", () => {
    const t = new Float32Array(HOURS).fill(25);
    t[1] = 36;
    const m = roomMetrics("r", "Room", t, { start: HOURS - 24, hours: 48 }, [{ from: 24, to: 30 }], [35]);
    expect(m.peak).toBe(36);
    expect(m.peakAt).toBe(25);
    expect(m.byThreshold[0]).toMatchObject({ hoursAbove: 1, hoursToCross: 2 });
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
    expect(s).toEqual({ v: 1, window: "date", month: 2, day: 28, days: 14, pattern: "once", startHour: 23, durationH: 14 * 24, onH: 1, offH: 24, programId: "office", constructionSetId: "iraq-typical", thresholds: [32, 35], baseline: false });
    expect(normalizeSettings({ pattern: "daily", durationH: 30 }).durationH).toBe(24);
    expect(normalizeSettings({ pattern: "nope" }).pattern).toBe("daily");
    expect(normalizeSettings({ programId: "school" }, { programs: ["apartment", "office"] }).programId).toBe("apartment");
  });
  it("thresholds: 25-50 °C, unique, sorted, at most three", () => {
    expect(parseThresholds("35, 32;30 ، 40 99")).toEqual([30, 32, 35]);
    expect(parseThresholds("abc")).toBeNull();
    expect(parseThresholds("33.33")).toEqual([33.3]);
  });
});

describe("format", () => {
  it("chart: SVG with shaded cuts, threshold lines and escaped text", () => {
    const t = new Float32Array(HOURS).fill(30);
    const svg = chartSvg({ window: { start: 0, hours: 48 }, cuts: [{ from: 12, to: 18 }, { from: 36, to: 42 }], indoor: t, baseline: t, outdoor: t, thresholds: [32, 35] }, EN);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg.match(/<rect /g)).toHaveLength(2);
    expect(svg.match(/stroke-dasharray="2 2"/g)).toHaveLength(2);
    expect(svg.match(/<polyline /g)).toHaveLength(3);
    expect(svg).not.toMatch(/NaN/);
    // A missing hour breaks the line instead of drawing NaN.
    const gap = Float32Array.from(t); gap[10] = NaN;
    expect(chartSvg({ window: { start: 0, hours: 48 }, cuts: [], indoor: gap, baseline: null, outdoor: t, thresholds: [32] }, AR).match(/<polyline /g)).toHaveLength(3);
  });
  it("table cells isolate numbers with units; room names get first-strong isolates", () => {
    const t = new Float32Array(HOURS).fill(25); t[5] = 36;
    const m = roomMetrics("r", "غرفة النوم", t, { start: 0, hours: 24 }, [{ from: 0, to: 24 }], [32, 35]);
    const [row] = tableRows([m], null, 0, AR);
    expect(row.name).toBe("⁨غرفة النوم⁩");
    expect(row.peak).toBe(iso("36.0 °C"));
    expect(row.cells[0].hours).toBe(`${iso("1")} ساعة`);
    expect(row.cells[1].dh).toBe(`${iso("1.0")} K·h`);
    expect(row.peakBase).toBeNull();
    expect(row.worst).toBe(true);
  });
  it("hourly CSV: comments, quoted names, one row per window hour, yields between slices", async () => {
    const t = new Float32Array(HOURS).fill(30.123);
    const out = new Float32Array(HOURS).fill(45);
    let yields = 0;
    const csv = await hourlyCsv({
      window: { start: HOURS - 2, hours: 4 }, cuts: [{ from: 1, to: 3 }], rooms: [{ id: "a", name: "Bed, north" }],
      scenario: new Map([["a", t]]), baseline: new Map([["a", t]]), outdoor: out, comments: ["Simulation estimate"],
    }, 2, async () => { yields++; });
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("# Simulation estimate");
    expect(lines[1]).toBe('date,time,hour_of_year,ac_available,outdoor_drybulb_C,"Bed, north operative_C","Bed, north operative_C (AC always available)"');
    expect(lines.slice(2)).toEqual([
      "12-31,22:00,8758,1,45.00,30.12,30.12",
      "12-31,23:00,8759,0,45.00,30.12,30.12",
      "01-01,00:00,0,0,45.00,30.12,30.12",
      "01-01,01:00,1,1,45.00,30.12,30.12",
    ]);
    expect(yields).toBe(1);
    expect(csvField('a"b')).toBe('"a""b"');
  });
  it("EnergyPlus progress lines give the fraction of the year", () => {
    expect(progressOfLine("Continuing Simulation at 07/01/2026 for RUNPERIOD 1")).toBeCloseTo(181 / 365, 6);
    expect(progressOfLine("Starting Simulation at 01/01 for RUNPERIOD 1")).toBe(0);
    expect(progressOfLine("Warming up")).toBeNull();
  });
});
