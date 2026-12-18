import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { HOURS, parseEpw } from "../src/climate/epw";
import { roseFor, roseLayout } from "../src/climate/charts/windrose";
import { compassPoint, compassToModel, ringLabelBearing, roseBandRgb, roseRadius, roseWedges } from "../src/viewport/windrosegeom";
import { bandColor } from "../src/climate/charts/windrose";
import { oklabLightness, rgbToHex } from "../src/analysis/colors";
import { cleanSiteOverlays, migrate, readShams, SCHEMA_VERSION, SITE_OVERLAY_DEFAULTS, writeShams, type ProjectState } from "../src/project/format";
import { dataLegendRange, monthRange, recordMidTime, recordMidUtc, sunDataHours } from "../src/viewport/sundata";
import { sunPosition } from "../src/solar/noaa";
import { REF_YEAR } from "../src/solar/time";

const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
const BAGHDAD = { lat: 33.3152, lon: 44.3661, tz: 3 };

describe("wind rose on the site", () => {
  // Every hour: wind FROM the east (90 deg) at 3 m/s.
  const east = { ...epw, windSpeed: new Float32Array(HOURS).fill(3), windDir: new Float32Array(HOURS).fill(90) } as typeof epw;

  it("a wind from the east makes one petal, pointing east (towards where the wind comes from)", () => {
    const rose = roseFor(east);
    const L = roseLayout(rose);
    const wedges = roseWedges(rose, L, 100, 20);
    expect(wedges.length).toBe(1);
    expect(wedges[0].sector).toBe(4);
    expect(wedges[0].az).toBe(90);
    expect(wedges[0].pct).toBeCloseTo(100, 9);
    const [x, y] = compassPoint(wedges[0].az, 1);
    expect(x).toBeCloseTo(1, 12);
    expect(y).toBeCloseTo(0, 12);
  });

  it("north angle turns the rose counter-clockwise from +Y, like the sun path", () => {
    // North angle 0: east petal along +X. 90: true north points to -X, so east points to +Y. -30: east turns clockwise.
    const cases: [number, [number, number]][] = [[0, [1, 0]], [90, [0, 1]], [-30, [Math.cos(-Math.PI / 6), Math.sin(-Math.PI / 6)]]];
    for (const [north, [ex, ey]] of cases) {
      const [x, y] = compassToModel(90, 1, north);
      expect(x).toBeCloseTo(ex, 12);
      expect(y).toBeCloseTo(ey, 12);
      // The drawn group: geometry in true-north axes, group.rotation.z = north (SiteWindRose.setNorth).
      const g = new THREE.Object3D();
      g.rotation.z = (north * Math.PI) / 180;
      g.updateMatrixWorld();
      const p = new THREE.Vector3(...compassPoint(90, 1), 0).applyMatrix4(g.matrixWorld);
      expect(p.x).toBeCloseTo(ex, 12);
      expect(p.y).toBeCloseTo(ey, 12);
    }
  });

  it("petal lengths are the chart's sector shares (same binning and layout code)", () => {
    for (const period of ["year", "summer"] as const) {
      const rose = roseFor(epw, { period, startHour: 0, endHour: 23 });
      const L = roseLayout(rose);
      const R = 50, r0 = 12;
      const wedges = roseWedges(rose, L, R, r0);
      let sum = L.calmPct;
      for (let s = 0; s < rose.sectors; s++) {
        const mine = wedges.filter((w) => w.sector === s);
        const pct = mine.reduce((a, w) => a + w.pct, 0);
        expect(pct).toBeCloseTo(L.sectorPct[s], 9);
        // The outermost wedge ends where the chart's sector total ends on the same radial scale.
        if (mine.length) expect(Math.max(...mine.map((w) => w.rOut))).toBeCloseTo(roseRadius(L.sectorPct[s], L, R, r0), 9);
        // Stacked: each wedge starts where the previous one ended.
        for (let k = 1; k < mine.length; k++) expect(mine[k].rIn).toBeCloseTo(mine[k - 1].rOut, 9);
        sum += L.sectorPct[s];
        // Same numbers as counting the hours directly.
        const n = rose.counts[s].reduce((a, b) => a + b, 0);
        expect(L.sectorPct[s]).toBeCloseTo((100 * n) / rose.total, 9);
      }
      expect(sum).toBeCloseTo(100, 6);
      expect(roseRadius(L.ringMax, L, R, r0)).toBeCloseTo(R, 12);
      expect(roseRadius(0, L, R, r0)).toBe(r0);
    }
  });
});

describe("climate on the sun path: hour mapping", () => {
  it("record i is the hour hh:00-hh+1:00 of the file's own date columns, drawn at hh:30", () => {
    for (let i = 0; i < HOURS; i++) {
      const m = recordMidTime(i);
      expect(m.month).toBe(epw.month[i]);
      expect(m.day).toBe(epw.day[i]);
      expect(m.hour).toBe(epw.hour[i] + 0.5); // epw.hour = EPW hour column - 1
    }
    expect(recordMidTime(0)).toEqual({ month: 1, day: 1, hour: 0.5 });
    expect(recordMidTime(8759)).toEqual({ month: 12, day: 31, hour: 23.5 });
  });

  it("the sun of a record is the NOAA sun at the middle of its hour, local standard time", () => {
    for (let i = 0; i < HOURS; i += 37) {
      const { month, day, hour } = recordMidTime(i);
      const utc = Date.UTC(REF_YEAR, month - 1, day, Math.floor(hour), 30) - BAGHDAD.tz * 3600000;
      expect(recordMidUtc(i, BAGHDAD.tz)).toBe(utc);
    }
    const june = sunDataHours([6], BAGHDAD.lat, BAGHDAD.lon, BAGHDAD.tz);
    // 21 June, record 12 = 12:00-13:00, sun at 12:30.
    const rec = (31 + 28 + 31 + 30 + 31 + 20) * 24 + 12;
    const h = june.find((x) => x.record === rec)!;
    const p = sunPosition(Date.UTC(REF_YEAR, 5, 21, 12, 30) - 3 * 3600000, BAGHDAD.lat, BAGHDAD.lon);
    expect(h.altitude).toBe(p.altitude);
    expect(h.azimuth).toBe(p.azimuth);
    expect(h.azimuth).toBeGreaterThan(180); // just past solar noon (about 12:03 in Baghdad)
    // Only June records, only with the sun up at mid-hour.
    for (const x of june) {
      expect(epw.month[x.record]).toBe(6);
      expect(x.altitude).toBeGreaterThan(0);
    }
    // About 14 daylight hours a day in June in Baghdad.
    expect(june.length / 30).toBeGreaterThan(13);
    expect(june.length / 30).toBeLessThan(15);
    // The 05:00-06:00 record (sun rises about 04:50): daytime at 05:30. The 04:00-05:00 record is not.
    const day = (31 + 28 + 31 + 30 + 31 + 20) * 24;
    expect(june.some((x) => x.record === day + 5)).toBe(true);
    expect(june.some((x) => x.record === day + 4)).toBe(false);
  });

  it("month ranges wrap over the new year", () => {
    expect(monthRange(5, 9)).toEqual([5, 6, 7, 8, 9]);
    expect(monthRange(11, 2)).toEqual([11, 12, 1, 2]);
    expect(monthRange(1, 12)).toHaveLength(12);
    expect(monthRange(3, 3)).toEqual([3]);
  });
});

describe("site overlay drawing details", () => {
  it("ring labels sit near the quietest sector, half-way between the sun path's 30 degree labels", () => {
    for (const n of [8, 16, 36]) for (let q = 0; q < n; q++) {
      const b = ringLabelBearing(q, n);
      expect(((b - 15) % 30 + 30) % 30).toBeCloseTo(0, 9);
      const qa = ((q + 0.5) * 360) / n;
      const diff = Math.abs(((b - qa + 540) % 360) - 180);
      expect(diff).toBeLessThanOrEqual(15 + 1e-9);
    }
  });

  it("3D band colours stand out on both backdrops and keep the chart's colour where it already does", () => {
    for (const dark of [false, true]) {
      for (let b = 0; b < 5; b++) {
        const rgb = roseBandRgb(b, 5, dark);
        const L = oklabLightness(rgb);
        if (dark) expect(L).toBeGreaterThanOrEqual(0.5 - 1e-6); else expect(L).toBeLessThanOrEqual(0.78 + 1e-6);
      }
    }
    // The 2-4 m/s band (b = 1) is the pale one on the light backdrop: changed there.
    expect(oklabLightness(roseBandRgb(1, 5, false))).toBeLessThan(oklabLightness(roseBandRgb(1, 5, true)) + 1e-9);
    expect(rgbToHex(roseBandRgb(4, 5, false))).toBe(bandColor(4, 5, false)); // red already contrasts: same as the chart
  });

  it("dot legend range follows the data of the period, rounded out to a fine step", () => {
    const year = sunDataHours(monthRange(1, 12), BAGHDAD.lat, BAGHDAD.lon, BAGHDAD.tz);
    for (const key of ["dryBulb", "dni", "ghi", "rh"] as const) {
      let min = Infinity, max = -Infinity;
      for (const h of year) { const v = epw[key][h.record]; if (Number.isFinite(v)) { min = Math.min(min, v); max = Math.max(max, v); } }
      const r = dataLegendRange(min, max);
      expect(r.min).toBeLessThanOrEqual(min);
      expect(r.max).toBeGreaterThanOrEqual(max);
      // Rounded out by at most a twentieth-ish step on each side (not to the next ten).
      expect(min - r.min).toBeLessThanOrEqual((max - min) / 10);
      expect(r.max - max).toBeLessThanOrEqual((max - min) / 10);
      for (const t of r.ticks) { expect(t).toBeGreaterThanOrEqual(r.min - 1e-9); expect(t).toBeLessThanOrEqual(r.max + 1e-9); }
      expect(r.ticks.length).toBeGreaterThanOrEqual(2);
    }
    // Baghdad's daytime air temperature: not 0-60 any more.
    let tMin = Infinity, tMax = -Infinity;
    for (const h of year) { tMin = Math.min(tMin, epw.dryBulb[h.record]); tMax = Math.max(tMax, epw.dryBulb[h.record]); }
    const tr = dataLegendRange(tMin, tMax);
    expect(tr.max).toBeLessThan(55);
    expect(tr.min).toBeGreaterThan(0);
    expect(tr.ticks.length).toBeGreaterThanOrEqual(4);
    expect(dataLegendRange(5, 5).max).toBeGreaterThan(5);
  });
});

describe("site overlay settings in the project file", () => {
  const minimal = {
    name: "p", created: "", modified: "", site: { id: "baghdad", lat: 33.3, lon: 44.4, tz: 3, elevation: 34 }, north: 0,
    moment: { month: 6, day: 21, minutes: 720 }, timeOptions: { clock: "24", base: "local", step: 15, speed: 1 },
    display: "shaded", showSunPath: true, showShadows: true, camera: { position: [1, 1, 1], target: [0, 0, 0], ortho: false, zoom: 1 },
  };
  it("old files without them still load (both overlays off)", () => {
    expect(migrate({ schemaVersion: SCHEMA_VERSION, ...minimal }).siteOverlays).toBeUndefined();
    expect(migrate({ schemaVersion: 4, ...minimal }).siteOverlays).toBeUndefined();
    expect(migrate({ schemaVersion: SCHEMA_VERSION, ...minimal, siteOverlays: "yes" }).siteOverlays).toBeUndefined();
  });
  it("are checked field by field and survive a save and open", () => {
    const set = { ...SITE_OVERLAY_DEFAULTS, wind: true, windPeriod: "m7" as const, windSectors: 36 as const, windScale: 3, sun: true, sunVar: "ghi" as const, sunPeriod: "custom" as const, sunFrom: 11, sunTo: 2, hotT: 31.5 };
    expect(cleanSiteOverlays(set)).toEqual(set);
    const bad = cleanSiteOverlays({ wind: "on", windPeriod: "m13", windSectors: 12, windScale: 99, sun: true, sunVar: "wind", sunPeriod: "spring", sunFrom: 0, sunTo: 12.6, hotT: NaN })!;
    expect(bad).toEqual({ ...SITE_OVERLAY_DEFAULTS, sun: true, windScale: 5, sunFrom: 1, sunTo: 12 });
    const state = { ...migrate({ schemaVersion: SCHEMA_VERSION, ...minimal }), siteOverlays: set } as ProjectState;
    expect(readShams(writeShams(state, null, null)).state.siteOverlays).toEqual(set);
  });
});
