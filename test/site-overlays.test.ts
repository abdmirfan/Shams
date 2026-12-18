import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { HOURS, parseEpw } from "../src/climate/epw";
import { roseFor, roseLayout } from "../src/climate/charts/windrose";
import { compassPoint, compassToModel, roseRadius, roseWedges } from "../src/viewport/windrosegeom";
import { monthRange, recordMidTime, recordMidUtc, sunDataHours } from "../src/viewport/sundata";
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
