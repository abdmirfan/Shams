import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildContext } from "../../src/analysis/context";
import { groundGrid } from "../../src/analysis/grid";
import { SunHoursPool, type WorkerLike } from "../../src/analysis/pool";
import type { FromWorker, ToWorker } from "../../src/analysis/protocol";
import { computeVisibility } from "../../src/analysis/radiation";
import { createWorkerHandler } from "../../src/analysis/worker-core";
import { runSvf } from "../../src/urban/svf";
import { buildTreeIndex, traceTrees, treeFactors, treeRayScratch, TREE_PRESETS, validateTree, type Tree } from "../../src/urban/trees";

const tree = (p: Partial<Tree> = {}): Tree => ({ x: 0, y: 0, z: 0, height: 8, crownBase: 3, crownRadius: 3, shape: "ellipsoid", trunkRadius: 0.2, tauLeaf: 0.1, tauBare: 0.5, deciduous: false, ...p });

/** Point inside the crown solid / trunk (reference by definition). */
function inCrown(t: Tree, x: number, y: number, z: number): boolean {
  const r2 = (x - t.x) ** 2 + (y - t.y) ** 2, z0 = t.z + t.crownBase, z1 = t.z + t.height;
  if (z < z0 || z > z1) return false;
  if (t.shape === "ellipsoid") {
    const zc = (z0 + z1) / 2, c = (z1 - z0) / 2;
    return r2 / t.crownRadius ** 2 + ((z - zc) / c) ** 2 <= 1;
  }
  return Math.sqrt(r2) <= t.crownRadius * (z1 - z) / (z1 - z0);
}
function inTrunk(t: Tree, x: number, y: number, z: number): boolean {
  return t.trunkRadius > 0 && z >= t.z && z <= t.z + t.crownBase && (x - t.x) ** 2 + (y - t.y) ** 2 <= t.trunkRadius ** 2;
}
/** Brute force: march the ray in small steps. */
function brute(trees: Tree[], o: number[], d: number[], step = 0.004, far = 60): { on: number; off: number } {
  let on = 1, off = 1;
  for (const t of trees) {
    let crown = false;
    for (let s = step / 2; s < far; s += step) {
      const x = o[0] + d[0] * s, y = o[1] + d[1] * s, z = o[2] + d[2] * s;
      if (inTrunk(t, x, y, z)) return { on: 0, off: 0 };
      if (!crown && inCrown(t, x, y, z)) crown = true;
    }
    if (crown) { on *= t.tauLeaf; off *= t.deciduous ? t.tauBare : t.tauLeaf; }
  }
  return { on, off };
}
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

describe("trees: tracing", () => {
  it("analytic: a sun ray through a sphere crown gets τ, one past its edge gets 1, the trunk blocks", () => {
    const t = tree({ crownBase: 2, height: 8, crownRadius: 3 }); // sphere, centre z 5, radius 3
    const idx = buildTreeIndex([t]);
    const s = treeRayScratch(idx);
    const up = (x: number, y: number, z: number, d: number[]) => { traceTrees(idx, s, x, y, z, d[0], d[1], d[2]); return s.on; };
    // Sun at 45° from +x: ray from a ground point that passes through the centre (5 m up, 5 m across).
    const d = [Math.SQRT1_2, 0, Math.SQRT1_2];
    expect(up(-5, 0, 0, d)).toBe(0.1);
    // Distance from the centre to the line through (x0, 0, 0): |x0 + 5 − ... | geometry: offset the start by 3/sin45 + ε along x.
    expect(up(-5 - 3 * Math.SQRT2 - 0.01, 0, 0, d)).toBe(1);
    expect(up(-5 - 3 * Math.SQRT2 + 0.01, 0, 0, d)).toBe(0.1);
    // Horizontal ray at 1 m hits the trunk.
    expect(up(-10, 0, 1, [1, 0, 0])).toBe(0);
    // Same ray at 1 m but 0.25 m to the side misses the 0.2 m trunk.
    expect(up(-10, 0.25, 1, [1, 0, 0])).toBe(1);
    // Ray going away from the tree.
    expect(up(-5, 0, 0, [-Math.SQRT1_2, 0, Math.SQRT1_2])).toBe(1);
  });
  it("two crowns multiply; deciduous trees use the leafless value", () => {
    const a = tree({ x: 0, tauLeaf: 0.2, deciduous: true, tauBare: 0.6 }), b = tree({ x: 10, tauLeaf: 0.3 });
    const idx = buildTreeIndex([a, b]);
    const s = treeRayScratch(idx);
    traceTrees(idx, s, -10, 0, 5.5, 1, 0, 0);
    expect(s.on).toBeCloseTo(0.06, 12);
    expect(s.off).toBeCloseTo(0.18, 12);
  });
  it("a point inside a crown is filtered in every direction", () => {
    const idx = buildTreeIndex([tree()]);
    const s = treeRayScratch(idx);
    for (const d of [[0, 0, 1], [1, 0, 0], [0.3, -0.4, 0.866]]) { traceTrees(idx, s, 0.5, 0.5, 5.5, d[0], d[1], d[2]); expect(s.on).toBe(0.1); }
  });
  it("matches a brute-force march on random trees (ellipsoids and cones) and rays", () => {
    const r = rng(7);
    const trees: Tree[] = [];
    for (let i = 0; i < 40; i++) {
      const h = 3 + 12 * r(), cb = h * (0.1 + 0.6 * r()), R = 0.8 + 4 * r();
      trees.push(tree({ x: 60 * r() - 30, y: 60 * r() - 30, z: 2 * r(), height: h, crownBase: cb, crownRadius: R, shape: r() < 0.4 ? "cone" : "ellipsoid", trunkRadius: r() < 0.2 ? 0 : 0.1 + 0.3 * r(), tauLeaf: 0.05 + 0.5 * r(), tauBare: 0.5 + 0.4 * r(), deciduous: r() < 0.5 }));
    }
    const idx = buildTreeIndex(trees);
    const s = treeRayScratch(idx);
    let mism = 0, crossed = 0;
    for (let k = 0; k < 1500; k++) {
      const o = [70 * r() - 35, 70 * r() - 35, 3 * r()];
      const z = k % 10 === 0 ? 0 : r(), ph = 2 * Math.PI * r(), rr = Math.sqrt(1 - z * z);
      const d = [rr * Math.cos(ph), rr * Math.sin(ph), z];
      traceTrees(idx, s, o[0], o[1], o[2], d[0], d[1], d[2]);
      const b = brute(trees, o, d, 0.01, 90);
      if (b.on < 1) crossed++;
      if (Math.abs(b.on - s.on) > 1e-9 || Math.abs(b.off - s.off) > 1e-9) mism++;
    }
    // The brute force can miss a crown grazed over less than a step: allow a handful of such cases.
    expect(crossed).toBeGreaterThan(200);
    expect(mism).toBeLessThanOrEqual(3);
  });
  it("presets are valid and carry a basis", () => {
    for (const p of TREE_PRESETS) {
      expect(validateTree({ x: 0, y: 0, z: 0, ...p.tree }), p.id).toBeNull();
      expect(p.note.length).toBeGreaterThan(10);
      if (p.tauBasis === "assumed") expect(p.note).toMatch(/assumed/);
    }
    expect(validateTree(tree({ crownBase: 9 }))).toMatch(/crown base/);
    expect(validateTree(tree({ tauLeaf: 1.2 }))).toMatch(/transmittance/);
  });
});

describe("trees: factors on a visibility result", () => {
  it("only visible directions that cross a crown are stored; values match direct tracing", () => {
    const t = tree({ x: 3, y: 0, crownRadius: 2.5, crownBase: 2, height: 7 });
    const idx = buildTreeIndex([t]);
    // Ground cells along x, rays over the upper hemisphere (no buildings: every upward bit set).
    const pts = new Float32Array([0, 0, 0, 3, 0, 0, 10, 0, 0, 30, 0, 0]), nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const nd = 64, v = new Float32Array(3 * nd);
    for (let i = 0; i < nd; i++) { const z = (i + 0.5) / nd, r = Math.sqrt(1 - z * z), p = i * 2.39996; v[3 * i] = r * Math.cos(p); v[3 * i + 1] = r * Math.sin(p); v[3 * i + 2] = z; }
    const dirs = { count: nd, vectors: v };
    const bits = computeVisibility(pts, nrm, dirs, null, { twoSided: false, offset: 0.1 });
    const f = treeFactors({ points: pts, normals: nrm, dirs, bits, twoSided: false, offset: 0.1 }, idx);
    expect(f.start.length).toBe(5);
    const per = (c: number) => f.start[c + 1] - f.start[c];
    expect(per(1)).toBeGreaterThan(per(0)); // under the crown more directions are filtered
    expect(per(3)).toBe(0); // 30 m away: nothing
    const s = treeRayScratch(idx);
    for (let e = 0; e < f.dir.length; e++) {
      const c = f.start.findIndex((st, i) => i < 4 && e >= st && e < f.start[i + 1]);
      const j = f.dir[e];
      traceTrees(idx, s, pts[3 * c], pts[3 * c + 1], pts[3 * c + 2] + 0.1, v[3 * j], v[3 * j + 1], v[3 * j + 2]);
      expect(f.on[e]).toBeCloseTo(s.on, 6);
    }
  });
});

class FakeWorker implements WorkerLike {
  onmessage: ((ev: { data: FromWorker }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  terminated = false;
  private handle = createWorkerHandler((msg) => { const data = structuredClone(msg); setTimeout(() => { if (!this.terminated) this.onmessage?.({ data }); }, 0); });
  postMessage(msg: ToWorker): void { const data = structuredClone(msg); setTimeout(() => { if (!this.terminated) this.handle(data); }, 0); }
  terminate(): void { this.terminated = true; }
}

describe("trees in the sky view factor", () => {
  it("ground point under a sphere crown: SVF = 1 − (1 − τ)·(R/d)² (cap of half-angle asin(R/d)); leafless value in the bare season", async () => {
    const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
    pool.setContext(buildContext([new THREE.BoxGeometry(1, 1, 1).translate(500, 500, 0.5)])); // far away: no effect
    const g = groundGrid(new THREE.Box3(new THREE.Vector3(-0.1, -0.1, 0), new THREE.Vector3(0.1, 0.1, 0)), 0.2, { margin: 0, z: 0 });
    // Sphere crown: centre 6 m above the cell, radius 3 (crown base 3, top 9); no trunk.
    const t = tree({ x: g.centroids[0], y: g.centroids[1], height: 9, crownBase: 3, crownRadius: 3, trunkRadius: 0, tauLeaf: 0.1, tauBare: 0.6, deciduous: true });
    const [plain] = await runSvf({ pool, grids: [g], north: 0, measure: "svf", offset: 0.01 });
    const [none] = await runSvf({ pool, grids: [g], north: 0, measure: "svf", offset: 0.01, trees: [tree({ x: 300, y: 300 })] });
    const [leaf] = await runSvf({ pool, grids: [g], north: 0, measure: "svf", offset: 0.01, trees: [t] });
    const [bare] = await runSvf({ pool, grids: [g], north: 0, measure: "svf", offset: 0.01, trees: [t], treeSeason: "bare" });
    pool.dispose();
    expect(none[0]).toBeCloseTo(plain[0], 6);
    expect(plain[0]).toBeCloseTo(1, 3);
    const cap = (3 / 6) ** 2;
    expect(Math.abs(leaf[0] - (1 - 0.9 * cap))).toBeLessThan(0.006);
    expect(Math.abs(bare[0] - (1 - 0.4 * cap))).toBeLessThan(0.006);
    process.stderr.write(`tree SVF: leaf ${leaf[0].toFixed(4)} (exact ${(1 - 0.9 * cap).toFixed(4)}), bare ${bare[0].toFixed(4)} (exact ${(1 - 0.4 * cap).toFixed(4)})\n`);
  }, 60_000);
});
