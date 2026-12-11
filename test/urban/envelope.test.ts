/**
 * Solar access (U5): solar envelope (exact half-line method) against hand geometry,
 * and the vertical sky component against its analytic values (BRE 209: 39.6 % open window).
 */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { SunHoursPool, type WorkerLike } from "../../src/analysis/pool";
import { createWorkerHandler } from "../../src/analysis/worker-core";
import type { FromWorker, ToWorker } from "../../src/analysis/protocol";
import { buildContext } from "../../src/analysis/context";
import type { AnalysisGrid } from "../../src/analysis/grid";
import { envelopeAt, envelopeFrames, insidePolygon, runEnvelope, runVsc, siteLattice, VSC_OPEN_VERTICAL } from "../../src/urban/envelope";

class FakeWorker implements WorkerLike {
  onmessage: ((ev: { data: FromWorker }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  terminated = false;
  private handle = createWorkerHandler((msg) => { const data = structuredClone(msg); setTimeout(() => { if (!this.terminated) this.onmessage?.({ data }); }, 0); });
  postMessage(msg: ToWorker): void { const data = structuredClone(msg); setTimeout(() => { if (!this.terminated) this.handle(data); }, 0); }
  terminate(): void { this.terminated = true; }
}

const rad = Math.PI / 180;
/** Unit vector towards a sun at azimuth (deg from north, clockwise) and altitude; model +y = north. */
function sun(az: number, alt: number): number[] {
  return [Math.sin(az * rad) * Math.cos(alt * rad), Math.cos(az * rad) * Math.cos(alt * rad), Math.sin(alt * rad)];
}
/** Horizontal rectangle x0..x1, y0..y1 at height z as two triangles. */
function hRect(x0: number, x1: number, y0: number, y1: number, z: number): number[] {
  return [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z];
}
/** Vertical rectangle in the plane y = y0, x0..x1, z 0..h. */
function vRectY(x0: number, x1: number, y0: number, h: number): number[] {
  return [x0, y0, 0, x1, y0, 0, x1, y0, h, x0, y0, 0, x1, y0, h, x0, y0, h];
}
function frames(suns: number[][], prot: number[], obst: number[], bounds: [number, number, number, number]) {
  return envelopeFrames({ key: 1, suns: Float32Array.from(suns.flat()), protectedTris: Float32Array.from(prot), obstacleTris: Float32Array.from(obst), siteBounds: bounds, binWidth: 1 });
}

describe("solar rights envelope (exact)", () => {
  const strip = hRect(-200, 200, 0, 2, 0); // protected strip north of the site
  const pts = Float64Array.from([0, -5, 3.3, -10, -7.1, -20]);
  it("one protected line and a sun due south: a plane of slope tan(alt), ±0.01 m", () => {
    const r = envelopeAt(frames([sun(180, 30)], strip, [], [-10, -25, 10, -1]), pts);
    for (let i = 0; i < 3; i++) expect(Math.abs(r.rights[i] - -pts[2 * i + 1] * Math.tan(30 * rad))).toBeLessThan(0.01);
    expect(Array.from(r.rightsSun)).toEqual([0, 0, 0]);
    expect(Array.from(r.collection)).toEqual([-Infinity, -Infinity, -Infinity]);
  });
  it("a raised protected line adds its height; a south-east sun reaches it along the diagonal", () => {
    const r = envelopeAt(frames([sun(135, 30)], hRect(-200, 200, 0, 2, 3), [], [-10, -25, 10, -1]), pts);
    for (let i = 0; i < 3; i++) expect(r.rights[i]).toBeCloseTo(3 + -pts[2 * i + 1] * Math.SQRT2 * Math.tan(30 * rad), 4);
  });
  it("several suns: the lowest (binding) one wins and is reported", () => {
    const r = envelopeAt(frames([sun(135, 30), sun(180, 30), sun(225, 20)], strip, [], [-10, -25, 10, -1]), pts);
    for (let i = 0; i < 3; i++) {
      const d = -pts[2 * i + 1];
      const cands = [d * Math.SQRT2 * Math.tan(30 * rad), d * Math.tan(30 * rad), d * Math.SQRT2 * Math.tan(20 * rad)];
      expect(r.rights[i]).toBeCloseTo(Math.min(...cands), 4);
      expect(r.rightsSun[i]).toBe(cands.indexOf(Math.min(...cands)));
    }
  });
  it("protected surfaces on the sunny side or beside the shadow line do not constrain", () => {
    const south = hRect(-200, 200, -60, -50, 0); // south of the points: the shadow falls north, away from it
    const r = envelopeAt(frames([sun(180, 30)], south, [], [-10, -25, 10, -1]), pts);
    expect(Array.from(r.rights)).toEqual([Infinity, Infinity, Infinity]);
    const beside = hRect(50, 60, -100, 100, 0); // east of the site, sun due south
    expect(Array.from(envelopeAt(frames([sun(180, 30)], beside, [], [-10, -25, 10, -1]), pts).rights)).toEqual([Infinity, Infinity, Infinity]);
  });
  it("a sloped protected roof: the nearest edge is not always binding", () => {
    // Roof plane from y=0 (z=10) rising... falling to y=10 (z=0): along the half-line the bound is
    // z(y) + (y + D) tan a = 10 - y + (y + D) tan 30 -> minimum at y = 10 (tan 30 < 1): (10 + D) tan 30.
    const roof = [-200, 0, 10, 200, 0, 10, 200, 10, 0, -200, 0, 10, 200, 10, 0, -200, 10, 0];
    const r = envelopeAt(frames([sun(180, 30)], roof, [], [-10, -25, 10, -1]), Float64Array.from([0, -5]));
    expect(r.rights[0]).toBeCloseTo(15 * Math.tan(30 * rad), 6);
  });
});

describe("solar collection envelope (exact)", () => {
  it("a long wall south of the site: h = H − d·tan(alt)", () => {
    const wall = vRectY(-200, 200, -10, 8);
    const pts = Float64Array.from([0, 0, 0, 2, 4, 5]);
    const r = envelopeAt(frames([sun(180, 30)], [], wall, [-5, -1, 5, 6]), pts);
    for (let i = 0; i < 3; i++) expect(r.collection[i]).toBeCloseTo(8 - (pts[2 * i + 1] + 10) * Math.tan(30 * rad), 6);
    expect(Array.from(r.rights)).toEqual([Infinity, Infinity, Infinity]);
  });
});

describe("site lattice and pool run", () => {
  it("lattice keeps points inside the polygon", () => {
    const L = siteLattice([0, 0, 10, 0, 10, 10, 0, 10], 1);
    expect(L.count).toBe(100);
    const tri = siteLattice([0, 0, 10, 0, 0, 10], 1);
    for (let i = 0; i < tri.count; i++) expect(insidePolygon(tri.points[2 * i], tri.points[2 * i + 1], [0, 0, 10, 0, 0, 10])).toBe(true);
    expect(tri.count).toBe(45);
  });
  it("runEnvelope on the pool: heights above base, volume, cap, sun index", async () => {
    const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
    const suns = Float32Array.from([...sun(0, -5), ...sun(180, 30)]); // first below the horizon: skipped
    const res = await runEnvelope({
      pool, polygon: [-5, -15, 5, -15, 5, -5, -5, -5], spacing: 0.5, baseZ: 0, suns,
      protectedTris: Float32Array.from(hRect(-200, 200, 0, 2, 0)), obstacleTris: new Float32Array(), maxHeight: 50,
    });
    const t = Math.tan(30 * rad);
    expect(res.lattice.count).toBe(400);
    expect(res.cellSize).toBe(0.5);
    expect(Array.from(res.usedSuns!)).toEqual([1]);
    // Per cell: the height at the cell's north edge, 0.25 m nearer the protected strip than its centre.
    for (let i = 0; i < res.lattice.count; i++) {
      expect(res.rights[i]).toBeCloseTo((-res.lattice.points[2 * i + 1] - 0.25) * t, 4);
      expect(res.rightsSun[i]).toBe(1);
    }
    expect(res.rightsVolume).toBeCloseTo((1000 - 100 * 0.25) * t, 2); // ∫∫ (−y − s/2) tan a over the site
    expect(res.conflicts).toBe(0);
    const capped = await runEnvelope({
      pool, polygon: [-5, -15, 5, -15, 5, -5, -5, -5], spacing: 0.5, baseZ: 1, suns,
      protectedTris: Float32Array.from(hRect(-200, 200, 0, 2, 0)), obstacleTris: new Float32Array(), maxHeight: 5,
    });
    for (let i = 0; i < capped.lattice.count; i++) expect(capped.rights[i]).toBeCloseTo(Math.min(5, (-capped.lattice.points[2 * i + 1] - 0.25) * t - 1), 4);
    const free = await runEnvelope({
      pool, polygon: [-5, -15, 5, -15, 5, -5, -5, -5], spacing: 1, baseZ: 0, suns, protectedTris: new Float32Array(), obstacleTris: new Float32Array(), maxHeight: 30,
    });
    expect(free.rightsFree.every((f) => f === 1)).toBe(true);
    expect(free.rightsVolume).toBeCloseTo(100 * 30, 6);
    pool.dispose();
  }, 60_000);
});

describe("vertical sky component (CIE overcast)", () => {
  function cells(points: number[], normals: number[]): AnalysisGrid {
    return { kind: "surface", count: points.length / 3, centroids: Float32Array.from(points), normals: Float32Array.from(normals) } as AnalysisGrid;
  }
  /** VSC of a vertical window facing +y with an infinitely long horizontal obstruction edge at elevation theta (deg), by quadrature. */
  function analyticVsc(theta: number): number {
    const n = 2000;
    let s = 0;
    for (let a = 0; a < n; a++) {
      const phi = -Math.PI / 2 + ((a + 0.5) / n) * Math.PI; // azimuth from the window normal
      const g0 = Math.atan(Math.tan(theta * rad) * Math.cos(phi));
      for (let b = 0; b < n; b++) {
        const g = g0 + ((b + 0.5) / n) * (Math.PI / 2 - g0);
        s += ((1 + 2 * Math.sin(g)) / 3) * Math.cos(g) * Math.cos(phi) * Math.cos(g) * (Math.PI / n) * ((Math.PI / 2 - g0) / n);
      }
    }
    return s / (7 * Math.PI / 9);
  }
  it("open window 39.6 %, open roof light 100 %, obstruction at 25° matches quadrature within 0.005", async () => {
    expect(analyticVsc(0)).toBeCloseTo(VSC_OPEN_VERTICAL, 4);
    expect(VSC_OPEN_VERTICAL).toBeCloseTo(0.396, 3);
    const pool = new SunHoursPool({ workers: 1, createWorker: () => new FakeWorker() });
    const [open] = await runVsc({ pool, grids: [cells([0, 0, 1, 0, 0, 1], [0, 1, 0, 0, 0, 1])], north: 0, offset: 0.01 });
    expect(Math.abs(open[0] - VSC_OPEN_VERTICAL)).toBeLessThan(0.005);
    expect(Math.abs(open[1] - 1)).toBeLessThan(0.005);
    // Obstruction: a long block 20 m away whose top is tan 25° · 20 m above the window; the
    // window sits on the face y = 0 of its own building (behind it, y < 0).
    const h = Math.tan(25 * rad) * 20 + 1;
    pool.setContext(buildContext([
      new THREE.BoxGeometry(4000, 2, h).translate(0, 21, h / 2),
      new THREE.BoxGeometry(4000, 10, 6).translate(0, -5, 3),
    ]));
    const [obs] = await runVsc({ pool, grids: [cells([0, 0, 1], [0, 1, 0])], north: 0, offset: 0.01 });
    const ref = analyticVsc(25);
    process.stderr.write(`VSC 25°: ref ${ref.toFixed(4)} got ${obs[0].toFixed(4)}\n`);
    expect(Math.abs(obs[0] - ref)).toBeLessThan(0.005);
    // S6: a flipped (inward) normal gives the same value by default; side "normal" trusts it and sees the building.
    const [flipped] = await runVsc({ pool, grids: [cells([0, 0, 1], [0, -1, 0])], north: 0, offset: 0.01 });
    expect(flipped[0]).toBeCloseTo(obs[0], 6);
    const [trusted] = await runVsc({ pool, grids: [cells([0, 0, 1], [0, -1, 0])], north: 0, offset: 0.01, side: "normal" });
    expect(trusted[0]).toBeLessThan(0.01);
    pool.dispose();
  }, 60_000);
});
