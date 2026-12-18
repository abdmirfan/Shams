/**
 * Sun-path data overlay (Ladybug's "Sunpath data overlay", own code): the
 * sun position of every daytime hour of a period, as a dot on the 3D sun
 * path coloured by a climate value of that hour.
 *
 * HOUR CONVENTION. An EPW record covers one hour: record i (0-based hour of
 * the year; EPW "hour" column i % 24 + 1) covers hh:00 to hh+1:00 local
 * standard time, hh = i % 24, and its values are that hour's (radiation is the
 * energy received during it). Each record is drawn at the sun position of the
 * middle of its hour, hh:30 local standard time, the same convention as
 * Noor's radiation sky (analysis/sky.ts) and Ladybug's sky matrix. The sun
 * path's hour lines (analemmas) are drawn at whole clock hours, so the dots
 * sit half-way between two hour lines: the dot between the 12:00 and 13:00
 * lines is the 12:00-13:00 record. A record counts as daytime when the sun is
 * above the horizon at that mid-hour (apparent altitude > 0, as the sun path
 * draws it); an hour in which the sun rises or sets at its edge is left out
 * when the sun is still below the horizon at hh:30.
 */
import * as THREE from "three";
import { sunPosition, sunVector } from "../solar/noaa";
import { REF_YEAR, fromDayOfYear } from "../solar/time";
import { niceTicks, valueToRgb, type Legend } from "../analysis/colors";

export type SunDataVar = "dryBulb" | "dni" | "ghi" | "rh";
export const SUN_DATA_VARS: SunDataVar[] = ["dryBulb", "dni", "ghi", "rh"];

/** Local standard time of the middle of EPW record i: date and decimal hour (hh + 0.5). */
export function recordMidTime(i: number): { month: number; day: number; hour: number } {
  const doy = Math.floor(i / 24);
  const { month, day } = fromDayOfYear(doy);
  return { month, day, hour: (i % 24) + 0.5 };
}

/** UTC milliseconds of the middle of EPW record i (time zone tz, hours east of UTC). */
export function recordMidUtc(i: number, tz: number): number {
  const doy = Math.floor(i / 24);
  return Date.UTC(REF_YEAR, 0, 1) + doy * 86_400_000 + ((i % 24) + 0.5 - tz) * 3_600_000;
}

export interface SunDataHour {
  /** EPW record, 0..8759. */
  record: number;
  /** Apparent altitude and azimuth (deg) at the middle of the record's hour. */
  altitude: number;
  azimuth: number;
}

/** Months (1..12) from `from` to `to` inclusive, wrapping over the new year. */
export function monthRange(from: number, to: number): number[] {
  const out: number[] = [];
  for (let m = from; ; m = (m % 12) + 1) {
    out.push(m);
    if (m === to || out.length >= 12) break;
  }
  return out;
}

/** Daytime records of the months asked for, with their mid-hour sun positions. */
export function sunDataHours(months: number[], lat: number, lon: number, tz: number): SunDataHour[] {
  const want = new Set(months);
  const out: SunDataHour[] = [];
  for (let i = 0; i < 8760; i++) {
    if (i % 24 === 0 && !want.has(fromDayOfYear(Math.floor(i / 24)).month)) { i += 23; continue; }
    const p = sunPosition(recordMidUtc(i, tz), lat, lon);
    if (p.altitude > 0) out.push({ record: i, altitude: p.altitude, azimuth: p.azimuth });
  }
  return out;
}

/** Smallest of 1, 2, 2.5, 5 x 10^k that is at least x. */
function niceStep(x: number): number {
  const mag = Math.pow(10, Math.floor(Math.log10(x)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= x * (1 - 1e-9)) return m * mag;
  return 10 * mag;
}

/**
 * Legend range of the dots from the values shown: their minimum and maximum
 * rounded out to a fine step (about a twentieth of the spread), so the colours
 * use the whole ramp; about 4 to 6 round-number ticks inside it (not necessarily at
 * the ends: the legend places them by value).
 */
export function dataLegendRange(min: number, max: number): { min: number; max: number; ticks: number[] } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, ticks: [0, 1] };
  if (max - min < 1e-6) { min -= 0.5; max += 0.5; }
  const step = niceStep((max - min) / 20);
  const lo = Math.floor(min / step + 1e-9) * step, hi = Math.ceil(max / step - 1e-9) * step;
  const r = (v: number) => Number(v.toFixed(6));
  const inside = (n: number) => niceTicks(lo, hi, n).filter((v) => v >= lo - step * 1e-6 && v <= hi + step * 1e-6);
  let ticks = inside(6);
  for (let n = 7; ticks.length < 4 && n <= 12; n++) ticks = inside(n);
  return { min: r(lo), max: r(hi), ticks };
}

/** Dots on the sun path; a child of the sun path's group (true-north axes, turned with it). */
export class SunDataOverlay {
  readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh | null = null;

  constructor() {
    this.group.name = "sunpath-data";
  }

  /** Dots for hours with a value (NaN = missing: no dot), radius R, coloured by the legend. */
  build(hours: SunDataHour[], values: ArrayLike<number>, legend: Legend, R: number, highlight?: (v: number) => boolean) {
    this.clear();
    const keep = hours.filter((h) => Number.isFinite(values[h.record]));
    if (!keep.length) return;
    const geo = new THREE.SphereGeometry(1, 10, 8);
    const mat = new THREE.MeshBasicMaterial({ toneMapped: false });
    const mesh = new THREE.InstancedMesh(geo, mat, keep.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const c = new THREE.Color();
    keep.forEach((h, k) => {
      const v = values[h.record];
      const [x, y, z] = sunVector(h.altitude, h.azimuth);
      p.set(x * R, y * R, z * R);
      s.setScalar(R * (highlight?.(v) ? 0.016 : 0.011));
      m.compose(p, q, s);
      mesh.setMatrixAt(k, m);
      const rgb = valueToRgb(v, legend);
      mesh.setColorAt(k, c.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.userData.noAO = true;
    mesh.castShadow = false;
    mesh.frustumCulled = false;
    this.mesh = mesh;
    this.group.add(mesh);
  }

  setVisible(v: boolean) {
    this.group.visible = v;
  }

  clear() {
    if (!this.mesh) return;
    this.group.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
    this.mesh = null;
  }
}
