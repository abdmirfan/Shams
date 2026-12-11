/**
 * Solar envelope exactness and policy (review of U5: B1, B2, S1–S5, S7).
 * - Pointwise kernel against a dense barycentric brute force (the review's adversarial test).
 * - Cells: the reported cell height is never above the pointwise height anywhere in the cell
 *   (dense sampling, edges included), including a 0.4 m protected window between lattice points.
 * - A triangle lying in the slicing plane, NaN suns, minAltitude and cut-off hours, the binding sun
 *   at height 0, scanline lattice, facing filters, shadow fences, memory of the per-sun tables.
 */
import { describe, expect, it } from "vitest";
import { SunHoursPool, type WorkerLike } from "../../src/analysis/pool";
import { createWorkerHandler } from "../../src/analysis/worker-core";
import type { FromWorker, ToWorker } from "../../src/analysis/protocol";
import { sunPosition, sunTimes, sunVector } from "../../src/solar/noaa";
import { REF_YEAR, toModelAxes, utcMs } from "../../src/solar/time";
import {
  envelopeAt, envelopeFrames, envelopeMemoryEstimate, fenceTriangles, hoursFromSolarNoon, insidePolygon, isUsableSun,
  runEnvelope, siteLattice, usedSunIndices, type EnvelopeSetup,
} from "../../src/urban/envelope";

class FakeWorker implements WorkerLike {
  onmessage: ((ev: { data: FromWorker }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  terminated = false;
  private handle = createWorkerHandler((msg) => { const data = structuredClone(msg); setTimeout(() => { if (!this.terminated) this.onmessage?.({ data }); }, 0); });
  postMessage(msg: ToWorker): void { const data = structuredClone(msg); setTimeout(() => { if (!this.terminated) this.handle(data); }, 0); }
  terminate(): void { this.terminated = true; }
}

const rad = Math.PI / 180;
const log = (s: string) => process.stderr.write(s + "\n");
function sun(az: number, alt: number): number[] {
  return [Math.sin(az * rad) * Math.cos(alt * rad), Math.cos(az * rad) * Math.cos(alt * rad), Math.sin(alt * rad)];
}
function frames(suns: number[], prot: number[], obst: number[], bounds: [number, number, number, number], extra: Partial<EnvelopeSetup> = {}) {
  return envelopeFrames({
    key: 1, suns: Float32Array.from(suns), protectedTris: Float32Array.from(prot), obstacleTris: Float32Array.from(obst),
    siteBounds: bounds, binWidth: 1, minAltitude: 0, ...extra,
  });
}
function rng(seed: number) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Four random triangles (40 % vertical), alternately protected and obstacle, as in the review. */
function randomScene(rnd: () => number, spread = 60) {
  const prot: number[] = [], obst: number[] = [];
  for (let k = 0; k < 4; k++) {
    const cx = (rnd() - 0.5) * spread, cy = (rnd() - 0.5) * spread, cz = rnd() * 15;
    const tri: number[] = [];
    if (rnd() < 0.4) {
      const a = rnd() * Math.PI, L = 3 + rnd() * 10;
      const dx = Math.cos(a) * L, dy = Math.sin(a) * L;
      tri.push(cx, cy, cz, cx + dx, cy + dy, cz + rnd() * 3, cx + dx * rnd(), cy + dy * rnd(), cz + 3 + rnd() * 8);
    } else for (let v = 0; v < 3; v++) tri.push(cx + (rnd() - 0.5) * 15, cy + (rnd() - 0.5) * 15, cz + (rnd() - 0.5) * 6);
    (k % 2 ? obst : prot).push(...tri);
  }
  return { prot, obst };
}

// Brute force (review): dense barycentric sampling of each triangle near the vertical plane through p along u.
function brute(s: number[], prot: number[], obst: number[], px: number, py: number, eps: number, N: number) {
  const f32 = Float32Array.from(s);
  const hl = Math.hypot(f32[0], f32[1]);
  const ux = f32[0] / hl, uy = f32[1] / hl, t = f32[2] / hl;
  const P = Float32Array.from(prot), O = Float32Array.from(obst);
  const pxp = ux * px + uy * py, pyp = -uy * px + ux * py;
  let r = Infinity, c = -Infinity;
  const scan = (T: Float32Array, cb: (xp: number, z: number) => void) => {
    for (let k = 0; k < T.length; k += 9) for (let i = 0; i <= N; i++) for (let j = 0; j <= N - i; j++) {
      const a = i / N, b = j / N, g = 1 - a - b;
      const x = a * T[k] + b * T[k + 3] + g * T[k + 6], y = a * T[k + 1] + b * T[k + 4] + g * T[k + 7], z = a * T[k + 2] + b * T[k + 5] + g * T[k + 8];
      const xp = ux * x + uy * y, yp = -uy * x + ux * y;
      if (Math.abs(yp - pyp) <= eps) cb(xp, z);
    }
  };
  scan(P, (xp, z) => { if (xp <= pxp) r = Math.min(r, z + (pxp - xp) * t); });
  scan(O, (xp, z) => { if (xp >= pxp) c = Math.max(c, z - (xp - pxp) * t); });
  return { r, c };
}

describe("pointwise kernel (cell 0)", () => {
  it("S1: a triangle lying in the slicing plane (sun exactly due south) gives the exact 8.660", () => {
    const s = [0, -Math.cos(30 * rad), Math.sin(30 * rad)];
    const tri = [0, 10, 10, 0, 20, 10, 0, 15, 0];
    const r = envelopeAt(frames(s, tri, [], [-1, -1, 1, 1]), Float64Array.from([0, 0]));
    const t = Math.tan(30 * rad);
    expect(r.rights[0]).toBeCloseTo(15 * t, 5); // 8.660 (tan α of the Float32 sun vector), at the middle vertex the old reduction dropped
    expect(15 * t).toBeCloseTo(8.66, 3);
    // The same for collection: an obstacle triangle in the plane, in front of p (south).
    const ob = [0, -10, 0, 0, -20, 0, 0, -15, 12];
    const c = envelopeAt(frames(s, [], ob, [-1, -1, 1, 1]), Float64Array.from([0, 0]));
    expect(c.collection[0]).toBeCloseTo(12 - 15 * t, 5);
  });

  it("random triangles vs dense-sampling brute force: never less conservative", () => {
    const rnd = rng(12345);
    let worstR = 0, worstC = 0, unsafe = 0;
    for (let trial = 0; trial < 250; trial++) {
      const { prot, obst } = randomScene(rnd);
      const s = sun(rnd() * 360, 3 + rnd() * 80);
      const px = (rnd() - 0.5) * 20, py = (rnd() - 0.5) * 20;
      const res = envelopeAt(frames(s, prot, obst, [-10, -10, 10, 10], { binWidth: 0.7 }), Float64Array.from([px, py]));
      let b = brute(s, prot, obst, px, py, 0.01, 700);
      if (b.r < res.rights[0] - 0.05 || b.c > res.collection[0] + 0.05) b = brute(s, prot, obst, px, py, 0.0005, 6000);
      if (Number.isFinite(b.r)) { worstR = Math.max(worstR, Math.abs(res.rights[0] - b.r)); if (b.r < res.rights[0] - 0.1) unsafe++; }
      if (Number.isFinite(b.c)) { worstC = Math.max(worstC, Math.abs(res.collection[0] - b.c)); if (b.c > res.collection[0] + 0.1) unsafe++; }
    }
    log(`pointwise vs brute: worst |rights − brute| ${worstR.toFixed(3)}, |collection − brute| ${worstC.toFixed(3)}, unsafe ${unsafe}`);
    expect(unsafe).toBe(0);
  }, 120_000);

  it("pruning by zTop/zFloor does not change clipped results (points and cells)", () => {
    const rnd = rng(777);
    let diffs = 0;
    for (const cellSize of [0, 1]) for (let trial = 0; trial < 100; trial++) {
      const prot: number[] = [], obst: number[] = [];
      for (let k = 0; k < 20; k++) {
        const cx = (rnd() - 0.5) * 80, cy = (rnd() - 0.5) * 80, cz = rnd() * 40 - 5;
        const tri: number[] = [];
        for (let v = 0; v < 3; v++) tri.push(cx + (rnd() - 0.5) * 10, cy + (rnd() - 0.5) * 10, cz + (rnd() - 0.5) * 10);
        (k % 2 ? obst : prot).push(...tri);
      }
      const suns: number[] = [];
      for (let s = 0; s < 5; s++) suns.push(...sun(rnd() * 360, 2 + rnd() * 85));
      const pts: number[] = [];
      for (let i = 0; i < 50; i++) pts.push((rnd() - 0.5) * 19, (rnd() - 0.5) * 19);
      const P = Float64Array.from(pts);
      const a = envelopeAt(frames(suns, prot, obst, [-10, -10, 10, 10], { cellSize }), P);
      const b = envelopeAt(frames(suns, prot, obst, [-10, -10, 10, 10], { cellSize, zTop: 12, zFloor: 0 }), P);
      for (let i = 0; i < 50; i++) {
        const ca = Math.min(12, Math.max(0, a.rights[i])), cb = Math.min(12, Math.max(0, b.rights[i]));
        const ka = Math.min(12, Math.max(0, a.collection[i])), kb = Math.min(12, Math.max(0, b.collection[i]));
        if (Math.abs(ca - cb) > 1e-9 || Math.abs(ka - kb) > 1e-9) diffs++;
      }
    }
    expect(diffs).toBe(0);
  });
});

describe("B1: cell heights are safe for the whole cell", () => {
  /** Pointwise heights on a (k+1)² grid over the square cell (edges and corners included). */
  function sampled(fr: ReturnType<typeof frames>, cx: number, cy: number, s: number, k: number) {
    const pts: number[] = [];
    for (let i = 0; i <= k; i++) for (let j = 0; j <= k; j++) pts.push(cx - s / 2 + (s * i) / k, cy - s / 2 + (s * j) / k);
    const r = envelopeAt(fr, Float64Array.from(pts));
    let minR = Infinity, maxC = -Infinity;
    for (let i = 0; i < r.rights.length; i++) { minR = Math.min(minR, r.rights[i]); maxC = Math.max(maxC, r.collection[i]); }
    return { minR, maxC };
  }

  it("smooth case (review): wide strip 10 m north, sun due south at 30°, 1 m cells: 5.485 at the cell's north edge, not 5.774", () => {
    const s = [0, -Math.cos(30 * rad), Math.sin(30 * rad)];
    const strip = [-100, 10, 0, 100, 10, 0, 100, 12, 0, -100, 10, 0, 100, 12, 0, -100, 12, 0];
    const t = Math.tan(30 * rad);
    const point = envelopeAt(frames(s, strip, [], [-1, -1, 1, 1]), Float64Array.from([0, 0]));
    const cell = envelopeAt(frames(s, strip, [], [-1, -1, 1, 1], { cellSize: 1 }), Float64Array.from([0, 0]));
    expect(point.rights[0]).toBeCloseTo(10 * t, 6); // 5.774
    expect(cell.rights[0]).toBeCloseTo(9.5 * t, 6); // 5.485
    // Oblique sun (south-east, 30°): the binding point is the cell's north-west corner (−0.5, 0.5), 9.5·√2 m from the strip along −u.
    const se = sun(135, 30);
    const c2 = envelopeAt(frames(se, strip, [], [-1, -1, 1, 1], { cellSize: 1 }), Float64Array.from([0, 0]));
    expect(c2.rights[0]).toBeCloseTo(9.5 * Math.SQRT2 * t, 4); // d from the corner (·, 0.5) along the diagonal
  });

  it("narrow case (review): a 0.4 m protected window 20 m north, between 1 m lattice points, is caught", () => {
    const s = [0, -Math.cos(30 * rad), Math.sin(30 * rad)];
    const win = [0.3, 20, 2, 0.7, 20, 2, 0.7, 20, 3, 0.3, 20, 2, 0.7, 20, 3, 0.3, 20, 3];
    const t = Math.tan(30 * rad);
    const pts = Float64Array.from([0, 0, 1, 0]);
    const point = envelopeAt(frames(s, win, [], [-1, -1, 2, 1]), pts);
    expect(Array.from(point.rights)).toEqual([Infinity, Infinity]); // what the pointwise lattice reported
    const cell = envelopeAt(frames(s, win, [], [-1, -1, 2, 1], { cellSize: 1 }), pts);
    // Both cells reach the window (x 0.3–0.5 and 0.5–0.7); their north edge is 19.5 m from it.
    expect(cell.rights[0]).toBeCloseTo(2 + 19.5 * t, 6);
    expect(cell.rights[1]).toBeCloseTo(2 + 19.5 * t, 6);
    expect(cell.rights[0]).toBeLessThan(13.55);
  });

  it("random scenes: no sample inside a cell is lower (rights) or higher (collection) than the cell's height", () => {
    const rnd = rng(4242);
    let unsafe = 0, cells = 0, constrained = 0, gapSum = 0;
    for (let trial = 0; trial < 120; trial++) {
      const { prot, obst } = randomScene(rnd, 40);
      const suns: number[] = [];
      const nSun = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < nSun; k++) suns.push(...sun(rnd() * 360, 3 + rnd() * 80));
      const s = [0.5, 1, 2][Math.floor(rnd() * 3)];
      const pts: number[] = [];
      for (let i = 0; i < 6; i++) pts.push((rnd() - 0.5) * 16, (rnd() - 0.5) * 16);
      const bounds: [number, number, number, number] = [-8 - s, -8 - s, 8 + s, 8 + s];
      const fc = frames(suns, prot, obst, bounds, { cellSize: s, binWidth: s });
      const fp = frames(suns, prot, obst, bounds, { binWidth: 0.37 });
      const res = envelopeAt(fc, Float64Array.from(pts));
      for (let i = 0; i < 6; i++) {
        const { minR, maxC } = sampled(fp, pts[2 * i], pts[2 * i + 1], s, 24);
        cells++;
        if (minR < res.rights[i] - 1e-9) unsafe++;
        if (maxC > res.collection[i] + 1e-9) unsafe++;
        if (Number.isFinite(minR)) { constrained++; gapSum += minR - res.rights[i]; }
      }
    }
    log(`cells vs dense samples: ${cells} cells (${constrained} constrained), unsafe ${unsafe}, mean (sampled min − cell) ${(gapSum / Math.max(1, constrained)).toFixed(4)} m`);
    expect(unsafe).toBe(0);
  }, 120_000);

  it("runEnvelope reports cells safe against dense samples (pool run, 1 m lattice)", async () => {
    const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
    const rnd = rng(99);
    const prot: number[] = [], obst: number[] = [];
    for (let k = 0; k < 30; k++) {
      const { prot: p, obst: o } = randomScene(rnd, 60);
      prot.push(...p); obst.push(...o);
    }
    const suns = [...sun(120, 25), ...sun(180, 35), ...sun(240, 20)];
    const polygon = [-8, -8, 8, -8, 8, 8, -8, 8];
    const res = await runEnvelope({
      pool, polygon, spacing: 1, baseZ: 0, suns: Float32Array.from(suns),
      protectedTris: Float32Array.from(prot), obstacleTris: Float32Array.from(obst), maxHeight: 40,
    });
    const fp = frames(suns, prot, obst, [-9, -9, 9, 9], { binWidth: 0.5 });
    let unsafe = 0;
    for (let i = 0; i < res.lattice.count; i++) {
      const { minR, maxC } = sampled(fp, res.lattice.points[2 * i], res.lattice.points[2 * i + 1], 1, 10);
      if (Math.min(40, Math.max(0, minR)) < res.rights[i] - 1e-4) unsafe++;
      if (Math.min(40, Math.max(0, maxC)) > res.collection[i] + 1e-4) unsafe++;
    }
    expect(unsafe).toBe(0);
    pool.dispose();
  }, 60_000);
});

describe("which suns count (S2, S4)", () => {
  it("S4: a NaN sun is dropped by the one predicate; frames and reported indices agree", async () => {
    const suns = Float32Array.from([NaN, 0.5, 0.5, ...sun(180, 30), 0.3, NaN, 0.8, ...sun(200, 25)]);
    expect(usedSunIndices(suns)).toEqual([1, 3]);
    const fr = envelopeFrames({ key: 1, suns, protectedTris: Float32Array.from([-100, 10, 0, 100, 10, 0, 0, 12, 0]), obstacleTris: new Float32Array(), siteBounds: [-1, -1, 1, 1], binWidth: 1 });
    expect(fr.map((f) => f.sun)).toEqual([1, 3]);
    const pool = new SunHoursPool({ workers: 1, createWorker: () => new FakeWorker() });
    const res = await runEnvelope({
      pool, polygon: [-2, -2, 2, -2, 2, 2, -2, 2], spacing: 1, baseZ: 0, suns,
      protectedTris: Float32Array.from([-100, 10, 0, 100, 10, 0, 100, 12, 0, -100, 10, 0, 100, 12, 0, -100, 12, 0]), obstacleTris: new Float32Array(), maxHeight: 50,
    });
    for (const s of res.rightsSun) expect([1, 3]).toContain(s);
    expect(Array.from(res.usedSuns!)).toEqual([1, 3]);
    pool.dispose();
  });

  it("S2: minAltitude (default 10°) and cut-off hours around apparent solar noon", () => {
    expect(isUsableSun(...(sun(180, 9.9) as [number, number, number]))).toBe(false);
    expect(isUsableSun(...(sun(180, 10.1) as [number, number, number]))).toBe(true);
    expect(isUsableSun(...(sun(180, 2) as [number, number, number]), { minAltitude: 0 })).toBe(true);
    // Baghdad, 21 December, every 30 min; model north rotated by 25°.
    const lat = 33.31, lon = 44.36, tz = 3, north = 25;
    const { solarNoon } = sunTimes(REF_YEAR, 12, 21, lat, lon, tz);
    const suns: number[] = [], hrs: number[] = [];
    for (let m = 6 * 60; m <= 18 * 60; m += 30) {
      const p = sunPosition(utcMs({ month: 12, day: 21, minutes: m }, tz), lat, lon);
      if (p.altitude <= 0) continue;
      suns.push(...toModelAxes(sunVector(p.altitude, p.azimuth), north));
      hrs.push(m / 60 - solarNoon);
    }
    let worst = 0;
    for (let i = 0; i < hrs.length; i++) worst = Math.max(worst, Math.abs(hoursFromSolarNoon(suns[3 * i], suns[3 * i + 1], suns[3 * i + 2], lat, north) - hrs[i]));
    expect(worst).toBeLessThan(0.02); // refraction and the day's drift only
    const kept = usedSunIndices(Float32Array.from(suns), { minAltitude: 0, cutoff: { hours: 2, latitude: lat, north } });
    // Clock samples every 30 min: those clearly inside ±2 h are kept, those clearly outside dropped.
    hrs.forEach((h, i) => {
      if (Math.abs(h) < 2 - 0.02) expect(kept).toContain(i);
      if (Math.abs(h) > 2 + 0.02) expect(kept).not.toContain(i);
    });
    expect(kept.length).toBeGreaterThanOrEqual(7);
  });
});

describe("S3, S7: binding sun at 0, fences, facing", () => {
  it("S3: a protected surface that forces height 0 is reported with its sun", async () => {
    const pool = new SunHoursPool({ workers: 1, createWorker: () => new FakeWorker() });
    const res = await runEnvelope({
      pool, polygon: [-2, -2, 2, -2, 2, 2, -2, 2], spacing: 1, baseZ: 0, suns: Float32Array.from([...sun(150, 20), ...sun(180, 30)]),
      // A protected sunken court just north of the site, 3 m below its ground.
      protectedTris: Float32Array.from([-50, 2, -3, 50, 2, -3, 50, 4, -3, -50, 2, -3, 50, 4, -3, -50, 4, -3]), obstacleTris: new Float32Array(), maxHeight: 50,
    });
    for (let i = 0; i < res.lattice.count; i++) {
      expect(res.rights[i]).toBe(0);
      expect(res.rightsFree[i]).toBe(0);
      expect(res.rightsSun[i]).toBeGreaterThanOrEqual(0);
    }
    pool.dispose();
  });

  it("shadow fence: fenceTriangles (property line at a height) and fenceHeight (above the protected surfaces)", () => {
    const s = sun(180, 30), t = Math.tan(30 * rad);
    const fence = Array.from(fenceTriangles([-50, 10, 50, 10], 3.7));
    expect(envelopeAt(frames(s, fence, [], [-1, -1, 1, 1]), Float64Array.from([0, 0])).rights[0]).toBeCloseTo(3.7 + 10 * t, 5);
    expect(envelopeAt(frames(s, fence, [], [-1, -1, 1, 1], { cellSize: 1 }), Float64Array.from([0, 0])).rights[0]).toBeCloseTo(3.7 + 9.5 * t, 5);
    const ground = [-50, 10, 0, 50, 10, 0, 50, 30, 0, -50, 10, 0, 50, 30, 0, -50, 30, 0];
    expect(envelopeAt(frames(s, ground, [], [-1, -1, 1, 1], { fenceHeight: 2 }), Float64Array.from([0, 0])).rights[0]).toBeCloseTo(2 + 10 * t, 5);
    expect(fenceTriangles([0, 0, 1, 0, 1, 1], 0, true).length).toBe(27);
  });

  it("facing filters: sun-facing and BRE 209 south-facing (within 90° of due south)", () => {
    const s = sun(180, 30);
    // Two windows 20 m north of the site: one facing the site (south, normal −y), one facing north.
    const southWin = [-5, 20, 2, 5, 20, 2, 5, 20, 3], northWin = [-5, 30, 2, 5, 30, 2, 5, 30, 3];
    const normals = Float32Array.from([0, -1, 0, 0, 1, 0]);
    const t = Math.tan(30 * rad);
    const p = Float64Array.from([0, 0]);
    const all = envelopeAt(frames(s, [...southWin, ...northWin], [], [-1, -1, 1, 1]), p);
    expect(all.rights[0]).toBeCloseTo(2 + 20 * t, 5);
    const onlyNorth = (extra: Partial<EnvelopeSetup>) => envelopeAt(frames(s, northWin, [], [-1, -1, 1, 1], { protectedNormals: Float32Array.from([0, 1, 0]), ...extra }), p).rights[0];
    expect(onlyNorth({})).toBeCloseTo(2 + 30 * t, 5); // default: protected at every sun
    expect(onlyNorth({ sunFacingOnly: true })).toBe(Infinity);
    expect(onlyNorth({ southFacing: { north: 0 } })).toBe(Infinity);
    const both = envelopeAt(frames(s, [...southWin, ...northWin], [], [-1, -1, 1, 1], { protectedNormals: normals, sunFacingOnly: true }), p);
    expect(both.rights[0]).toBeCloseTo(2 + 20 * t, 5);
    // With north rotated 180°, model −y is true north: the window with normal −y now faces north.
    expect(envelopeAt(frames(s, southWin, [], [-1, -1, 1, 1], { protectedNormals: Float32Array.from([0, -1, 0]), southFacing: { north: 180 } }), p).rights[0]).toBe(Infinity);
  });
});

describe("S5: scanline site lattice", () => {
  it("matches insidePolygon on random concave polygons, with holes", () => {
    const rnd = rng(5);
    for (let trial = 0; trial < 30; trial++) {
      const poly: number[] = [];
      const n = 5 + Math.floor(rnd() * 20);
      for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n, r = 5 + rnd() * 15; poly.push(r * Math.cos(a) + 3, r * Math.sin(a) - 2); }
      const hole = [2, -3, 5, -3, 5, 0, 2, 0];
      const L = siteLattice(poly, 0.7, undefined, trial % 2 ? [hole] : []);
      let expected = 0;
      for (let j = 0; j < L.ny; j++) for (let i = 0; i < L.nx; i++) {
        const x = L.x0 + i * 0.7, y = L.y0 + j * 0.7;
        const inside = insidePolygon(x, y, poly) !== (trial % 2 === 1 && insidePolygon(x, y, hole));
        const k = L.index[j * L.nx + i];
        expect(k >= 0).toBe(inside);
        if (inside) { expect(L.points[2 * k]).toBe(x); expect(L.points[2 * k + 1]).toBe(y); expected++; }
      }
      expect(L.count).toBe(expected);
    }
  });

  it("a 200 000-vertex site polygon: no spread RangeError, and the cap counts points inside, not the bounding box", () => {
    const n = 200_000, poly = new Float64Array(2 * n);
    for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n; poly[2 * i] = 50 * Math.cos(a); poly[2 * i + 1] = 50 * Math.sin(a); }
    const t0 = performance.now();
    const L = siteLattice(poly, 1);
    log(`scanline lattice, 200k vertices: ${L.count} points in ${(performance.now() - t0).toFixed(0)} ms`);
    expect(Math.abs(L.count - Math.PI * 2500)).toBeLessThan(200);
    // A thin diagonal site: bounding box 700 × 700 = 490 000 lattice points, about 2 000 inside.
    const thin = siteLattice([0, 0, 700, 699, 700, 700, 1, 0], 1);
    expect(thin.count).toBeLessThan(5000);
  });
});

describe("B2: per-sun tables hold indices only", () => {
  it("50 000 triangles × 2 sets × 100 suns: frames memory and the estimate", () => {
    const nT = 50_000, nS = 100;
    const measure = (tris: Float32Array, label: string) => {
      const suns: number[] = [];
      for (let s = 0; s < nS; s++) suns.push(...sun(90 + s, 30));
      const t0 = performance.now();
      const f = envelopeFrames({ key: 1, suns: Float32Array.from(suns), protectedTris: tris, obstacleTris: tris, siteBounds: [-20, -20, 20, 20], binWidth: 1, zTop: 30, zFloor: 0, cellSize: 1 });
      const ms = performance.now() - t0;
      let bytes = 0;
      for (const x of f) bytes += x.rStart.byteLength + x.rList.byteLength + x.oStart.byteLength + x.oList.byteLength + x.levelStart.byteLength;
      for (const x of f) { expect(x.rTri).toBe(tris); expect(x.oTri).toBe(tris); } // shared, not copied
      const est = envelopeMemoryEstimate({ protectedTris: nT, obstacleTris: nT, suns: nS, siteExtent: 40, binWidth: 1 });
      log(`frames (${label}): ${nT} tris x 2 sets x ${nS} suns -> ${(bytes / 1e6).toFixed(1)} MB per-sun tables (+ ${(2 * tris.byteLength / 1e6).toFixed(1)} MB shared triangles), estimate ${(est / 1e6).toFixed(1)} MB, ${ms.toFixed(0)} ms`);
      expect(bytes + 2 * tris.byteLength).toBeLessThan(est);
      return bytes;
    };
    // The review's benchmark: large random triangles over ±500 m (most cross the site's strip).
    const big = new Float32Array(nT * 9);
    for (let i = 0; i < big.length; i++) big[i] = (i % 3 === 2 ? 5 : (i * 7919) % 1000) - (i % 3 === 2 ? 0 : 500);
    expect(measure(big, "review benchmark")).toBeLessThan(100e6);
    // A neighbourhood: 50 000 small triangles (≤ 3 m) over 1 km × 1 km.
    const rnd = rng(1);
    const small = new Float32Array(nT * 9);
    for (let k = 0; k < nT; k++) {
      const cx = (rnd() - 0.5) * 1000, cy = (rnd() - 0.5) * 1000, cz = rnd() * 20;
      for (let v = 0; v < 3; v++) { small[9 * k + 3 * v] = cx + (rnd() - 0.5) * 3; small[9 * k + 3 * v + 1] = cy + (rnd() - 0.5) * 3; small[9 * k + 3 * v + 2] = cz + rnd() * 3; }
    }
    measure(small, "neighbourhood");
  }, 60_000);

  it("deterministic and independent of chunking", () => {
    const rnd = rng(31);
    const prot: number[] = [], obst: number[] = [];
    for (let k = 0; k < 10; k++) { const s = randomScene(rnd, 50); prot.push(...s.prot); obst.push(...s.obst); }
    const suns = [...sun(130, 25), ...sun(180, 35), ...sun(230, 25)];
    const pts: number[] = [];
    for (let i = 0; i < 200; i++) pts.push((rnd() - 0.5) * 18, (rnd() - 0.5) * 18);
    const P = Float64Array.from(pts);
    const fr = frames(suns, prot, obst, [-10, -10, 10, 10], { cellSize: 1 });
    const a = envelopeAt(fr, P), b = envelopeAt(frames(suns, prot, obst, [-10, -10, 10, 10], { cellSize: 1 }), P);
    const c1 = envelopeAt(fr, P.slice(0, 200)), c2 = envelopeAt(fr, P.slice(200));
    expect(Array.from(a.rights)).toEqual(Array.from(b.rights));
    expect(Array.from(a.rightsSun)).toEqual(Array.from(b.rightsSun));
    expect(Array.from(a.collection)).toEqual([...c1.collection, ...c2.collection]);
    expect(Array.from(a.rights)).toEqual([...c1.rights, ...c2.rights]);
  });
});
