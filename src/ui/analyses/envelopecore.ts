/**
 * Pure helpers of the Solar access panel: the sun positions of an envelope
 * period, the lattice spacing under the engine's cap, the context triangles,
 * the translucent envelope mesh, and the summary numbers. No DOM; main-thread
 * loops yield through a Slicer.
 */
import * as THREE from "three";
import { paletteRgb, periodDays, srgbToLinear, sunVectors, type ColorSetName, type SunSite } from "../../analysis";
import { CONTEXT_BUDGET_BYTES } from "../../analysis/pool";
import { fromDayOfYear } from "../../solar/time";
import type { EnvelopeResult, SiteLattice } from "../../urban/envelope";
import type { Slicer } from "./urbancommon";

/** The engine's default cap on lattice points (siteLattice maxPoints); the panel coarsens the spacing to stay under it. */
export { ENVELOPE_MAX_POINTS } from "../../urban/envelope";
import { ENVELOPE_MAX_POINTS, envelopeMemoryEstimate } from "../../urban/envelope";

export interface DateRange { startMonth: number; startDay: number; endMonth: number; endDay: number }
export interface PeriodSpec {
  preset: "winter" | "yearRound" | "custom";
  custom: DateRange;
  /** First and last sun position of the day (whole hours, the last one included: 15 means up to 15:00). */
  hourFrom: number;
  hourTo: number;
  timestep: 1 | 2 | 4 | 6;
}

/** Date ranges and hours of a preset ("winter": 21 Dec 09:00-15:00; "yearRound": 21 Dec and 21 Jun, same hours). */
export function periodRanges(p: PeriodSpec): { ranges: DateRange[]; from: number; to: number } {
  const dec: DateRange = { startMonth: 12, startDay: 21, endMonth: 12, endDay: 21 };
  const jun: DateRange = { startMonth: 6, startDay: 21, endMonth: 6, endDay: 21 };
  if (p.preset === "winter") return { ranges: [dec], from: 9, to: 15 };
  if (p.preset === "yearRound") return { ranges: [dec, jun], from: 9, to: 15 };
  return { ranges: [p.custom], from: p.hourFrom, to: p.hourTo };
}

export interface EnvelopeSuns {
  count: number;
  vectors: Float32Array;
  /** Hour of year of each sun position (fraction = minutes), local standard time. */
  hoys: Float64Array;
}

/**
 * Sun positions above the horizon at every timestep from `from`:00 to `to`:00 inclusive, on every day of the
 * ranges. One day at a time, with a yield between days, so a year-long custom range does not block the UI.
 */
export async function envelopeSuns(site: SunSite, p: PeriodSpec, slicer: Slicer, signal?: AbortSignal): Promise<EnvelopeSuns> {
  const { ranges, from, to } = periodRanges(p);
  const vec: number[] = [], hoy: number[] = [];
  const seen = new Set<number>();
  for (const r of ranges) {
    for (const doy of periodDays({ ...r })) {
      if (seen.has(doy)) continue;
      seen.add(doy);
      const { month, day } = fromDayOfYear(doy);
      const set = sunVectors(site, { startMonth: month, startDay: day, endMonth: month, endDay: day, startHour: from, endHour: to, timestep: p.timestep });
      for (let i = 0; i < set.count; i++) {
        if (set.hoys[i] - doy * 24 > to + 1e-9) continue; // the hour `to` itself, not its later steps
        vec.push(set.vectors[3 * i], set.vectors[3 * i + 1], set.vectors[3 * i + 2]);
        hoy.push(set.hoys[i]);
      }
      await slicer.check(signal);
    }
  }
  return { count: hoy.length, vectors: Float32Array.from(vec), hoys: Float64Array.from(hoy) };
}

/** Lattice spacing (m) that keeps the site's lattice under the engine's cap; the asked spacing when it already fits. */
export function fitSpacing(polygon: ArrayLike<number>, spacing: number, maxPoints = ENVELOPE_MAX_POINTS): { spacing: number; coarsened: boolean } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < polygon.length; i += 2) {
    x0 = Math.min(x0, polygon[i]); x1 = Math.max(x1, polygon[i]);
    y0 = Math.min(y0, polygon[i + 1]); y1 = Math.max(y1, polygon[i + 1]);
  }
  const w = x1 - x0, hh = y1 - y0;
  const count = (s: number) => Math.max(1, Math.ceil(w / s)) * Math.max(1, Math.ceil(hh / s));
  let s = spacing;
  while (count(s) > maxPoints) s *= 1.05;
  if (s === spacing) return { spacing, coarsened: false };
  return { spacing: Math.ceil(s * 100) / 100, coarsened: true };
}

/**
 * Bytes the engine's per-sun tables need in all workers (engine's own upper bound per worker,
 * envelopeMemoryEstimate: one shared triangle copy plus kept indices per sun).
 */
export function frameBytes(suns: number, triangles: number, workers: number, siteExtent = 1000, spacing = 1): number {
  return workers * envelopeMemoryEstimate({ protectedTris: 0, obstacleTris: triangles, suns, siteExtent, binWidth: spacing });
}
export const FRAME_BUDGET_BYTES = CONTEXT_BUDGET_BYTES;

/** World-space triangles (9 floats each) of every mesh with role "context", copied in slices. */
export async function contextTriangles(root: THREE.Object3D, slicer: Slicer, signal?: AbortSignal): Promise<Float32Array> {
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.userData.role === "context" && m.geometry?.getAttribute("position")) meshes.push(m);
  });
  const chunks: Float32Array[] = [];
  let total = 0;
  const v = new THREE.Vector3();
  const STEP = 4000;
  for (const m of meshes) {
    const pos = m.geometry.getAttribute("position");
    const idx = m.geometry.getIndex();
    const nTri = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    const out = new Float32Array(9 * nTri);
    for (let t0 = 0; t0 < nTri; t0 += STEP) {
      for (let t = t0; t < Math.min(nTri, t0 + STEP); t++) {
        for (let c = 0; c < 3; c++) {
          const vi = idx ? idx.getX(3 * t + c) : 3 * t + c;
          v.fromBufferAttribute(pos, vi).applyMatrix4(m.matrixWorld);
          out[9 * t + 3 * c] = v.x; out[9 * t + 3 * c + 1] = v.y; out[9 * t + 3 * c + 2] = v.z;
        }
      }
      await slicer.check(signal);
    }
    chunks.push(out);
    total += out.length;
  }
  const all = new Float32Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return all;
}

// ------------------------------------------------------------------ mesh

export interface EnvelopeMesh { positions: Float32Array; colors: Float32Array; indices: Uint32Array }

/**
 * Heightfield surface over the lattice points (z = baseZ + height), with skirts down to baseZ along its
 * boundary. Colours from the palette by height (0..maxValue), linear sRGB for vertex colours.
 */
export async function envelopeMesh(lat: SiteLattice, heights: ArrayLike<number>, baseZ: number, maxValue: number, palette: ColorSetName, slicer: Slicer, signal?: AbortSignal): Promise<EnvelopeMesh> {
  const n = lat.count;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (let i = 0; i < n; i++) {
    pos.push(lat.points[2 * i], lat.points[2 * i + 1], baseZ + heights[i]);
    const rgb = paletteRgb(maxValue > 0 ? heights[i] / maxValue : 0, palette);
    col.push(srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2]));
  }
  const edges = new Map<number, number>();
  const edge = (a: number, b: number) => { const k = a < b ? a * n + b : b * n + a; edges.set(k, (edges.get(k) ?? 0) + 1); };
  const tri = (a: number, b: number, c: number) => { idx.push(a, b, c); edge(a, b); edge(b, c); edge(c, a); };
  const { nx, ny, index } = lat;
  for (let j = 0; j + 1 < ny; j++) {
    for (let i = 0; i + 1 < nx; i++) {
      const p00 = index[j * nx + i], p10 = index[j * nx + i + 1], p01 = index[(j + 1) * nx + i], p11 = index[(j + 1) * nx + i + 1];
      const valid = (p00 >= 0 ? 1 : 0) + (p10 >= 0 ? 1 : 0) + (p01 >= 0 ? 1 : 0) + (p11 >= 0 ? 1 : 0);
      if (valid === 4) { tri(p00, p10, p11); tri(p00, p11, p01); }
      else if (valid === 3) tri(...([p00, p10, p11, p01].filter((p) => p >= 0) as [number, number, number]));
    }
    if (j % 8 === 0) await slicer.check(signal);
  }
  // Skirts: an edge used by one triangle is on the boundary; a bottom vertex (darker) is made once per point.
  const bottom = new Int32Array(n).fill(-1);
  const bottomOf = (p: number) => {
    if (bottom[p] < 0) {
      bottom[p] = pos.length / 3;
      pos.push(lat.points[2 * p], lat.points[2 * p + 1], baseZ);
      col.push(col[3 * p] * 0.6, col[3 * p + 1] * 0.6, col[3 * p + 2] * 0.6);
    }
    return bottom[p];
  };
  let k = 0;
  for (const [key, c] of edges) {
    if (c !== 1) continue;
    const a = Math.floor(key / n), b = key - a * n;
    const ba = bottomOf(a), bb = bottomOf(b);
    idx.push(a, b, bb, a, bb, ba);
    if (++k % 4000 === 0) await slicer.check(signal);
  }
  return { positions: Float32Array.from(pos), colors: Float32Array.from(col), indices: Uint32Array.from(idx) };
}

export function meshGeometry(m: EnvelopeMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
  g.setAttribute("color", new THREE.BufferAttribute(m.colors, 3));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  return g;
}

// ------------------------------------------------------------------ summary

export interface EnvelopeSummary {
  points: number;
  /** Rights: volume (m³), max and mean height (m), points with no protected surface limiting them (height = the cap). */
  rightsVolume: number;
  rightsMax: number;
  rightsMean: number;
  rightsFree: number;
  collectionMax: number;
  collectionMean: number;
  bandVolume: number;
  conflicts: number;
}

export function summarize(r: EnvelopeResult): EnvelopeSummary {
  const n = r.lattice.count;
  let rMax = 0, rSum = 0, cMax = 0, cSum = 0, free = 0;
  for (let i = 0; i < n; i++) {
    rMax = Math.max(rMax, r.rights[i]); rSum += r.rights[i];
    cMax = Math.max(cMax, r.collection[i]); cSum += r.collection[i];
    free += r.rightsFree[i];
  }
  return {
    points: n, rightsVolume: r.rightsVolume, rightsMax: rMax, rightsMean: n ? rSum / n : 0, rightsFree: free,
    collectionMax: cMax, collectionMean: n ? cSum / n : 0, bandVolume: r.bandVolume, conflicts: r.conflicts,
  };
}

/** The lattice point nearest to (x, y). */
export function nearestPoint(lat: SiteLattice, x: number, y: number): number {
  let best = -1, bd = Infinity;
  for (let i = 0; i < lat.count; i++) {
    const d = (lat.points[2 * i] - x) ** 2 + (lat.points[2 * i + 1] - y) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/** The point whose rights height is highest among those a sun position limits (not the cap, not the ground); -1 if none. */
export function highestLimited(r: EnvelopeResult, which: "rights" | "collection"): number {
  const h = which === "rights" ? r.rights : r.collection, s = which === "rights" ? r.rightsSun : r.collectionSun;
  let best = -1;
  for (let i = 0; i < r.lattice.count; i++) if (s[i] >= 0 && (best < 0 || h[i] > h[best])) best = i;
  return best;
}
