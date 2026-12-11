/**
 * Street canyon tracing for the Sky view panel (pure code, no DOM).
 *
 * The user gives two ground points on the street's centre line. Samples are
 * taken along it (about every 2 m, at most MAX_SAMPLES), at eye height 1.1 m.
 * At each sample, on each side, a horizontal ray perpendicular to the axis
 * finds the facing wall (its distance is that side's half width). The wall
 * height is found by raising the ray's elevation in steps until it stops
 * hitting the facing obstruction, then halving the last step (bisection): the
 * top is the height of the highest hit. A hit counts as the same obstruction
 * while its horizontal distance is within FACING_DEPTH of the wall's, so a
 * building behind a gap is not taken for the wall.
 *
 * Rays are cast one at a time with the model's picking structures (cast()),
 * on the main thread. The number of rays is capped (MAX_SAMPLES x 2 sides x
 * MAX_RAYS_PER_SIDE) and the work is sliced: the slicer yields between sides
 * so no slice runs longer than its budget (the longest is reported).
 */
import * as THREE from "three";
import { pickObject } from "../../import/objectroles";
import { abortErr, type Slicer } from "./urbancommon";

/** Eye height of the samples (m), also the pedestrian height of the ground SVF. */
export const EYE_HEIGHT = 1.1;
/** Along-street sample spacing (m). */
export const SAMPLE_SPACING = 2;
/** Most samples of one run; a longer line gets a larger spacing. */
export const MAX_SAMPLES = 400;
/** Farthest wall searched on each side (m). */
export const MAX_SEARCH = 100;
/** Elevation steps while looking for the wall top (degrees) and bisection steps after. */
export const ANGLE_STEP = 5;
export const BISECTIONS = 10;
/** A hit belongs to the facing obstruction while its horizontal distance is at most the wall's plus this (m). */
export const FACING_DEPTH = 4;
/** Rays per side: 1 horizontal + up to 17 steps + bisections. */
export const MAX_RAYS_PER_SIDE = 1 + Math.floor(90 / ANGLE_STEP) - 1 + BISECTIONS;
export const MAX_RAYS = MAX_SAMPLES * 2 * MAX_RAYS_PER_SIDE;

/** First hit of a ray (origin, unit direction) within maxDist: its distance, or null. */
export type Cast = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number) => number | null;

/** The cast of a model: its picking BVHs (import/objectroles) once the model has them, a plain raycast otherwise (small models, tests). */
export function modelCast(root: THREE.Object3D): Cast {
  if (root.userData.raw) {
    const origin = new THREE.Vector3(), dir = new THREE.Vector3(), ray = new THREE.Ray(origin, dir);
    return (ox, oy, oz, dx, dy, dz, maxDist) => {
      origin.set(ox, oy, oz);
      dir.set(dx, dy, dz);
      const hit = pickObject(root, ray);
      return hit && hit.distance <= maxDist ? hit.distance : null;
    };
  }
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  const rc = new THREE.Raycaster();
  return (ox, oy, oz, dx, dy, dz, maxDist) => {
    rc.set(new THREE.Vector3(ox, oy, oz), new THREE.Vector3(dx, dy, dz));
    rc.near = 0;
    rc.far = maxDist;
    const hits = rc.intersectObjects(meshes, false);
    return hits.length ? hits[0].distance : null;
  };
}

export interface SideTrace {
  /** A wall was found on this side. */
  found: boolean;
  /** Distance from the street axis to the wall (m). */
  distance: number;
  /** Height of the wall top above the street (m); NaN when no wall. */
  height: number;
  rays: number;
}

/** Wall distance and height on one side of a sample. dx, dy: horizontal unit direction away from the axis. */
export function traceSide(cast: Cast, ox: number, oy: number, oz: number, dx: number, dy: number, groundZ: number, o: { maxSearch?: number; angleStep?: number; bisections?: number; facingDepth?: number } = {}): SideTrace {
  const maxSearch = o.maxSearch ?? MAX_SEARCH, step = o.angleStep ?? ANGLE_STEP, nb = o.bisections ?? BISECTIONS, depth = o.facingDepth ?? FACING_DEPTH;
  let rays = 1;
  const w = cast(ox, oy, oz, dx, dy, 0, maxSearch);
  if (w == null) return { found: false, distance: NaN, height: NaN, rays };
  /** Distance of a hit at elevation angle a that belongs to the facing obstruction, else null. */
  const hitAt = (a: number): number | null => {
    const r = Math.PI / 180 * a, c = Math.cos(r), s = Math.sin(r);
    rays++;
    const d = cast(ox, oy, oz, dx * c, dy * c, s, (w + depth) / c);
    return d != null && d * c <= w + depth ? d : null;
  };
  let lo = 0, loDist = w, hi = 90;
  for (let a = step; a < 90; a += step) {
    const d = hitAt(a);
    if (d != null) { lo = a; loDist = d; } else { hi = a; break; }
  }
  for (let i = 0; i < nb && hi - lo > 1e-6; i++) {
    const mid = (lo + hi) / 2;
    const d = hitAt(mid);
    if (d != null) { lo = mid; loDist = d; } else hi = mid;
  }
  const top = oz + loDist * Math.sin((Math.PI / 180) * lo);
  return { found: true, distance: w, height: top - groundZ, rays };
}

export interface TraceSample {
  index: number;
  /** Distance along the street from the first point (m). */
  s: number;
  x: number;
  y: number;
  left: SideTrace;
  right: SideTrace;
}

export interface CanyonTrace {
  samples: TraceSample[];
  /** Street length between the two points (m) and the spacing actually used. */
  length: number;
  spacing: number;
  /** Axis direction, model axes, unit. */
  axis: [number, number];
  /** Axis azimuth from true north, degrees 0..180 (a street has no direction: 90 = east-west). */
  orientation: number;
  rays: number;
  /** Longest main-thread slice (ms). */
  maxSliceMs: number;
}

/** Azimuth of an axis direction (model axes) from true north, 0..180 degrees; north: degrees counter-clockwise from +Y to true north. */
export function axisAzimuth(ax: number, ay: number, northDeg: number): number {
  const bearing = (Math.atan2(ax, ay) * 180) / Math.PI; // clockwise from model +Y
  const az = (((bearing + northDeg) % 360) + 360) % 360;
  const v = az % 180;
  return Math.abs(v - 180) < 1e-9 ? 0 : v;
}

export interface TraceOptions {
  a: [number, number];
  b: [number, number];
  /** Ground level of the street (m). */
  groundZ: number;
  north: number;
  cast: Cast;
  slicer: Slicer;
  eye?: number;
  spacing?: number;
  maxSamples?: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/** Walls, heights and orientation along a street centre line. Yields between sides through the slicer. */
export async function traceCanyon(o: TraceOptions): Promise<CanyonTrace> {
  const [x0, y0] = o.a, [x1, y1] = o.b;
  const L = Math.hypot(x1 - x0, y1 - y0);
  if (!(L >= 0.5)) throw new Error("The two points are too close together.");
  const ax = (x1 - x0) / L, ay = (y1 - y0) / L;
  const spacing0 = o.spacing ?? SAMPLE_SPACING, cap = o.maxSamples ?? MAX_SAMPLES;
  const n = Math.min(cap, Math.max(1, Math.round(L / spacing0)));
  const z = o.groundZ + (o.eye ?? EYE_HEIGHT);
  const samples: TraceSample[] = [];
  let rays = 0;
  for (let i = 0; i < n; i++) {
    const s = ((i + 0.5) / n) * L;
    const x = x0 + ax * s, y = y0 + ay * s;
    // Left of the direction of travel: (-ay, ax); right: (ay, -ax).
    const left = traceSide(o.cast, x, y, z, -ay, ax, o.groundZ);
    await o.slicer.check(o.signal);
    const right = traceSide(o.cast, x, y, z, ay, -ax, o.groundZ);
    rays += left.rays + right.rays;
    samples.push({ index: i, s, x, y, left, right });
    await o.slicer.check(o.signal);
    o.onProgress?.((i + 1) / n);
    if (o.signal?.aborted) throw abortErr();
  }
  o.slicer.finish();
  return { samples, length: L, spacing: L / n, axis: [ax, ay], orientation: axisAzimuth(ax, ay, o.north), rays, maxSliceMs: o.slicer.maxMs };
}

// ------------------------------------------------------------------ per sample and averaged results

export interface CanyonSample {
  index: number;
  s: number;
  x: number;
  y: number;
  /** Street width between the walls (m); NaN when a side has no wall. */
  width: number;
  hLeft: number;
  hRight: number;
  /** Mean of the two wall heights (m). */
  height: number;
  hw: number;
  /** Traced SVF at eye height. */
  svf: number;
  /** The analytic value at the same height as the traced one: cos(atan(2(H − z)/W)), z = 1.1 m. */
  svfAnalytic: number;
  /** Summer sun hours at the sample, sun-up hours, and their difference. */
  sunHours: number;
  shadedHours: number;
}

export interface CanyonMeans {
  /** Samples with a wall on both sides. */
  valid: number;
  total: number;
  width: number;
  hLeft: number;
  hRight: number;
  height: number;
  /** Mean H over mean W. */
  hw: number;
  svf: number;
  /** cos(atan(2(H − z)/W)) of the mean H and W, z = 1.1 m (as the traced value). */
  svfAnalytic: number;
  shadedHours: number;
  sunUpHours: number;
}

const finite = (v: number) => Number.isFinite(v);

/**
 * The analytic SVF on the centre line of an infinite symmetric canyon at height z above its floor:
 * the walls rise H − z above the point, half the width away, so cos(atan(2(H − z)/W)) (1 when z ≥ H).
 * The canyon tool traces at z = 1.1 m and compares with this at the same height (review S10); H/W
 * stays measured from the ground, as Oke defines it.
 */
export const analyticSvfAt = (height: number, width: number, z = EYE_HEIGHT) => Math.cos(Math.atan((2 * Math.max(0, height - z)) / width));

/** Per-sample results from a trace and the SVF and sun hours at its points. */
export function canyonSamples(tr: CanyonTrace, svf: ArrayLike<number>, sunHours: ArrayLike<number>, sunUpHours: number): CanyonSample[] {
  return tr.samples.map((s, i) => {
    const both = s.left.found && s.right.found;
    const width = both ? s.left.distance + s.right.distance : NaN;
    const hLeft = s.left.height, hRight = s.right.height;
    const height = both ? (hLeft + hRight) / 2 : NaN;
    const hw = both ? height / width : NaN;
    return {
      index: s.index, s: s.s, x: s.x, y: s.y, width, hLeft: s.left.found ? hLeft : NaN, hRight: s.right.found ? hRight : NaN, height, hw,
      svf: svf[i], svfAnalytic: both ? analyticSvfAt(height, width) : NaN, sunHours: sunHours[i], shadedHours: Math.max(0, sunUpHours - sunHours[i]),
    };
  });
}

/** Averages over the samples that have a wall on both sides. */
export function canyonMeans(samples: CanyonSample[], sunUpHours: number): CanyonMeans {
  const ok = samples.filter((s) => finite(s.width) && finite(s.height));
  const mean = (f: (s: CanyonSample) => number) => (ok.length ? ok.reduce((a, s) => a + f(s), 0) / ok.length : NaN);
  const width = mean((s) => s.width), height = mean((s) => s.height);
  const hw = ok.length ? height / width : NaN;
  return {
    valid: ok.length, total: samples.length, width, hLeft: mean((s) => s.hLeft), hRight: mean((s) => s.hRight), height, hw,
    svf: mean((s) => s.svf), svfAnalytic: ok.length ? analyticSvfAt(height, width) : NaN, shadedHours: mean((s) => s.shadedHours), sunUpHours,
  };
}

// ------------------------------------------------------------------ section sketch

export interface SketchLabels { street: string; left: string; right: string; sky: string }

/** Small section through the street: two walls, the street, and the sky opening seen from the street centre. SVG text. */
export function canyonSketchSvg(m: { width: number; hLeft: number; hRight: number }, labels: SketchLabels): string {
  const W = 260, H = 150, ground = 118, pad = 10;
  const w = m.width, hl = m.hLeft, hr = m.hRight;
  if (!(w > 0) || !finite(hl) || !finite(hr)) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" direction="ltr"></svg>`;
  const k = Math.min((W - 2 * pad - 36) / w, (ground - 22) / Math.max(hl, hr, 1e-6));
  const sw = w * k, x0 = (W - sw) / 2, x1 = x0 + sw, cx = W / 2;
  const yl = ground - hl * k, yr = ground - hr * k;
  const thL = (Math.atan((hl) / (w / 2)) * 180) / Math.PI, thR = (Math.atan((hr) / (w / 2)) * 180) / Math.PI;
  const sky = Math.max(0, 180 - thL - thR);
  const f = (v: number) => v.toFixed(1);
  const e = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const wallW = 16;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" class="sky-sketch" viewBox="0 0 ${W} ${H}" width="100%" role="img" direction="ltr" aria-label="${e(labels.street)}">`,
    `<path d="M${f(cx)} ${ground} L${f(x0)} ${f(yl)} L${f(x0)} ${f(yl - 6)} L${f(x1)} ${f(yr - 6)} L${f(x1)} ${f(yr)} Z" fill="#6aa9e8" fill-opacity="0.22" stroke="none"/>`,
    `<rect class="wall" x="${f(x0 - wallW)}" y="${f(yl)}" width="${wallW}" height="${f(hl * k)}" fill="currentColor" fill-opacity="0.35" stroke="currentColor"/>`,
    `<rect class="wall" x="${f(x1)}" y="${f(yr)}" width="${wallW}" height="${f(hr * k)}" fill="currentColor" fill-opacity="0.35" stroke="currentColor"/>`,
    `<line x1="${f(pad)}" x2="${f(W - pad)}" y1="${ground}" y2="${ground}" stroke="currentColor" stroke-width="1.5"/>`,
    `<line x1="${f(cx)}" y1="${ground}" x2="${f(x0)}" y2="${f(yl)}" stroke="#2f6fdb" stroke-width="1" stroke-dasharray="3 2"/>`,
    `<line x1="${f(cx)}" y1="${ground}" x2="${f(x1)}" y2="${f(yr)}" stroke="#2f6fdb" stroke-width="1" stroke-dasharray="3 2"/>`,
    `<circle cx="${f(cx)}" cy="${ground}" r="2.5" fill="#2f6fdb"/>`,
    `<text x="${f(cx)}" y="${ground - 34}" text-anchor="middle" font-size="9" fill="#2f6fdb">${e(labels.sky)} ${f(sky)}°</text>`,
    `<line x1="${f(x0)}" x2="${f(x1)}" y1="${ground + 12}" y2="${ground + 12}" stroke="currentColor" stroke-width="0.8"/>`,
    `<text x="${f(cx)}" y="${ground + 24}" text-anchor="middle" font-size="9" fill="currentColor">${e(labels.street)} W = ${f(w)} m</text>`,
    `<text x="${f(x0 - wallW - 3)}" y="${f(Math.max(10, yl + 9))}" text-anchor="end" font-size="9" fill="currentColor">${e(labels.left)} ${f(hl)} m</text>`,
    `<text x="${f(x1 + wallW + 3)}" y="${f(Math.max(10, yr + 9))}" text-anchor="start" font-size="9" fill="currentColor">${e(labels.right)} ${f(hr)} m</text>`,
    "</svg>",
  ].join("");
}
