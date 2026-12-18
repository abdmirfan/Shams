import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sunPosition, sunTimes } from "../src/solar/noaa";
import { REF_YEAR, sunAt } from "../src/solar/time";

const csv = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8")
  .split(/\r?\n/).filter((l) => l && !l.startsWith('"#') && !l.startsWith("#"));
const azDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe("solar position vs NREL SPA (pvlib), 10 Iraqi cities, hourly 2026", () => {
  const [, ...rows] = csv("spa_reference.csv");
  let maxAlt = 0, maxAz = 0, n = 0;
  for (const r of rows) {
    const [, lat, lon, utc, appEl, , az] = r.split(",");
    const ref = Number(appEl);
    if (ref <= 5) continue; // spec: tolerance applies with the sun above 5 deg
    const p = sunPosition(Number(utc) * 1000, Number(lat), Number(lon));
    maxAlt = Math.max(maxAlt, Math.abs(p.altitude - ref));
    maxAz = Math.max(maxAz, azDiff(p.azimuth, Number(az)));
    n++;
  }
  console.log(`SPA: ${n} cases, max alt err ${maxAlt.toFixed(4)}, max az err ${maxAz.toFixed(4)}`);
  it(`altitude within 0.05 deg (${n} cases)`, () => expect(maxAlt).toBeLessThan(0.05));
  it("azimuth within 0.05 deg", () => expect(maxAz).toBeLessThan(0.05));
});

describe("solar position vs Ladybug reference table", () => {
  const [, ...rows] = csv("sun_positions.csv");
  let maxAlt = 0, maxAz = 0;
  for (const r of rows) {
    const [, lat, lon, month, day, hour, alt, az] = r.split(",").map(Number) as number[];
    if (alt <= 0) continue;
    // Ladybug table: clock time UTC+3, non-leap default year
    const utc = Date.UTC(2017, month - 1, day) + (hour - 3) * 3600000;
    const p = sunPosition(utc, lat, lon);
    maxAlt = Math.max(maxAlt, Math.abs(p.altitude - alt));
    maxAz = Math.max(maxAz, azDiff(p.azimuth, az));
  }
  console.log(`Ladybug: max alt err ${maxAlt.toFixed(4)}, max az err ${maxAz.toFixed(4)}`);
  it("altitude within 0.02 deg", () => expect(maxAlt).toBeLessThan(0.02));
  it("azimuth within 0.02 deg", () => expect(maxAz).toBeLessThan(0.02));
});

describe("sunrise / sunset vs Ladybug (0.833 deg depression)", () => {
  const [, ...rows] = csv("sunrise_sunset.csv");
  const coords: Record<string, [number, number]> = {};
  for (const r of csv("sun_positions.csv").slice(1)) {
    const [c, la, lo] = r.split(",");
    coords[c] = [Number(la), Number(lo)];
  }
  const hm = (s: string) => { const [h, m] = s.split(":").map(Number); return h + m / 60; };
  let worst = 0;
  for (const r of rows) {
    const [city, month, day, dep, rise, noon, set] = r.split(",");
    if (Number(dep) !== 0.833) continue;
    const [lat, lon] = coords[city];
    const t = sunTimes(2017, Number(month), Number(day), lat, lon, 3, 0.833);
    for (const [ours, ref] of [[t.sunrise, rise], [t.solarNoon, noon], [t.sunset, set]] as const)
      worst = Math.max(worst, Math.abs(ours - hm(ref)) * 60);
  }
  console.log(`Sunrise/noon/sunset worst ${worst.toFixed(2)} min`);
  // reference is rounded to the minute, so allow 1 min rounding + 1 min tolerance
  it("within 1 minute (+ rounding)", () => expect(worst).toBeLessThanOrEqual(1.5));
});

/**
 * The app's own path (review ACC-7): the time bar evaluates every date in REF_YEAR (2026), while
 * the Ladybug table above is for 2017. The same date and clock time in another year moves the sun
 * slightly (the leap-year cycle shifts the solar longitude by up to ~0.25 day), so the app path
 * differs from that table by more than the algorithm does; Methods and docs state both figures.
 */
describe("app path (REF_YEAR) vs the Ladybug 2017 table", () => {
  const [, ...rows] = csv("sun_positions.csv");
  const coords: Record<string, [number, number]> = {};
  let maxAlt = 0, maxAz = 0, n = 0;
  for (const r of rows) {
    const [c, lat, lon, month, day, hour, alt, az] = r.split(",");
    coords[c] = [Number(lat), Number(lon)];
    if (Number(alt) <= 0) continue;
    const p = sunAt({ month: Number(month), day: Number(day), minutes: Number(hour) * 60 }, Number(lat), Number(lon), 3);
    maxAlt = Math.max(maxAlt, Math.abs(p.altitude - Number(alt)));
    maxAz = Math.max(maxAz, azDiff(p.azimuth, Number(az)));
    n++;
  }
  const hm = (x: string) => { const [h, m] = x.split(":").map(Number); return h + m / 60; };
  let worst = 0;
  for (const r of csv("sunrise_sunset.csv").slice(1)) {
    const [city, month, day, dep, rise, , set] = r.split(",");
    if (Number(dep) !== 0.833) continue;
    const [lat, lon] = coords[city];
    const t = sunTimes(REF_YEAR, Number(month), Number(day), lat, lon, 3, 0.833);
    for (const [ours, ref] of [[t.sunrise, rise], [t.sunset, set]] as const) worst = Math.max(worst, Math.abs(ours - hm(ref)) * 60);
  }
  console.log(`App path ${REF_YEAR} vs Ladybug 2017 (${n} cases): max alt ${maxAlt.toFixed(4)}, max az ${maxAz.toFixed(4)}, sunrise/sunset ${worst.toFixed(2)} min`);
  it("stated figures: altitude within 0.08 deg, azimuth within 0.12 deg, sunrise and sunset within 1 minute", () => {
    expect(REF_YEAR).toBe(2026);
    expect(maxAlt).toBeLessThan(0.08);
    expect(maxAz).toBeLessThan(0.12);
    expect(worst).toBeLessThan(1);
    // Larger than the algorithm's own difference (same year), which the table above checks to 0.02 deg.
    expect(maxAz).toBeGreaterThan(0.02);
  });
});
