/**
 * SVF validation (spec U2): analytic infinite canyon (Oke 1981), open field, open wall,
 * sky exposure vs its analytic value. Acceptance: analytic +-0.01 at every point.
 */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { SunHoursPool, type WorkerLike } from "../../src/analysis/pool";
import { createWorkerHandler } from "../../src/analysis/worker-core";
import type { FromWorker, ToWorker } from "../../src/analysis/protocol";
import { buildContext } from "../../src/analysis/context";
import { groundGrid, type AnalysisGrid } from "../../src/analysis/grid";
import { canyonFloorSvf, hemisphereDirections, runSvf } from "../../src/urban/svf";
import { skyPatches } from "../../src/analysis/sky";
import { toModelAxes } from "../../src/solar/time";

class FakeWorker implements WorkerLike {
  onmessage: ((ev: { data: FromWorker }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  terminated = false;
  private handle = createWorkerHandler((msg) => { const data = structuredClone(msg); setTimeout(() => { if (!this.terminated) this.onmessage?.({ data }); }, 0); });
  postMessage(msg: ToWorker): void { const data = structuredClone(msg); setTimeout(() => { if (!this.terminated) this.handle(data); }, 0); }
  terminate(): void { this.terminated = true; }
}

/** Ground cells along the canyon centre line (a 0.2 m wide strip, 1 m cells, 10 cells long). */
function centreLine(): AnalysisGrid {
  return groundGrid(new THREE.Box3(new THREE.Vector3(-0.1, -5, 0), new THREE.Vector3(0.1, 5, 0)), 0.2, { margin: 0, z: 0 });
}

async function canyon(h: number, w: number, measure: "svf" | "exposure" = "svf", north = 0) {
  const L = 4000; // long enough that the open ends add < 0.001
  const t = 0.5;
  const walls = [
    new THREE.BoxGeometry(t, L, h).translate(-(w / 2 + t / 2), 0, h / 2),
    new THREE.BoxGeometry(t, L, h).translate(w / 2 + t / 2, 0, h / 2),
  ];
  const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
  pool.setContext(buildContext(walls));
  const grid = centreLine();
  const [v] = await runSvf({ pool, grids: [grid], north, measure, offset: 0.01 });
  pool.dispose();
  return Array.from(v);
}

describe("sky view factor", () => {
  it.each([0.25, 0.5, 1, 2, 4])("infinite canyon H/W %f: SVF = cos(atan(2H/W)) within 0.01", async (hw) => {
    const v = await canyon(10 * hw, 10);
    const ref = canyonFloorSvf(hw);
    for (const x of v) expect(Math.abs(x - ref)).toBeLessThan(0.01);
    process.stderr.write(`H/W ${hw}: ref ${ref.toFixed(4)} got ${(v.reduce((a, b) => a + b) / v.length).toFixed(4)}\n`);
  }, 60_000);

  it("sky exposure (no cosine weighting), canyon H/W 0.5 = 0.50 (research/urban-analysis.md U2)", async () => {
    // Visible sky from the floor centre: the wedge between the two wall tops, half-angle
    // 90° - atan(2H/W) = 45° from the zenith across the street. Its share of the hemisphere's
    // solid angle is (pi - 2 atan(2H/W)) / pi = 0.5.
    const v = await canyon(5, 10, "exposure");
    for (const x of v) expect(Math.abs(x - 0.5)).toBeLessThan(0.01);
  }, 60_000);

  it("open ground = 1; an open wall = 0.5", async () => {
    const pool = new SunHoursPool({ workers: 1, createWorker: () => new FakeWorker() });
    pool.setContext(null);
    const g = centreLine();
    const wall: AnalysisGrid = { ...g, kind: "surface", normals: Float32Array.from({ length: 3 * g.count }, (_, i) => (i % 3 === 0 ? 1 : 0)) };
    const [a, b] = await runSvf({ pool, grids: [g, wall], north: 0, measure: "svf" });
    for (const x of a) expect(x).toBeCloseTo(1, 3);
    for (const x of b) expect(x).toBeCloseTo(0.5, 2);
    pool.dispose();
  }, 60_000);

  it("any north angle: ray-cast canyon H/W 2 at north 37.5° (the lattice's worst case) within 0.01", async () => {
    const v = await canyon(20, 10, "svf", 37.5);
    const ref = canyonFloorSvf(2);
    for (const x of v) expect(Math.abs(x - ref)).toBeLessThan(0.01);
    process.stderr.write(`H/W 2, north 37.5°: ref ${ref.toFixed(4)} got ${(v.reduce((a, b) => a + b) / v.length).toFixed(4)}\n`);
  }, 60_000);

  it("quadrature error of the 2048-direction lattice ≤ 0.006 at every north angle; 145/577-patch skies are 2–8× worse", () => {
    // Pure quadrature (no ray casting): the canyon floor centre sees direction d iff |d_x| < d_z · W/(2H).
    // Measured maxima over north 0–180° in 0.5° steps, H/W 0.25/0.5/1/2/4: lattice 0.0024/0.0041/0.0046/0.0053/0.0047;
    // Tregenza 145 patches 0.011/0.031/0.033/0.041/0.037; Reinhart 577 patches 0.005/0.009/0.010/0.015/0.015.
    for (const hw of [0.25, 0.5, 1, 2, 4]) {
      const k = 1 / (2 * hw), ref = canyonFloorSvf(hw);
      let lattice = 0, tregenza = 0, reinhart = 0;
      for (let north = 0; north < 180; north += 0.5) {
        const d = hemisphereDirections(2048, north);
        let s = 0;
        for (let i = 0; i < d.count; i++) if (Math.abs(d.vectors[3 * i]) < k * d.vectors[3 * i + 2]) s += (d.vectors[3 * i + 2] * 2) / 2048;
        lattice = Math.max(lattice, Math.abs(s - ref));
        if (north % 5 !== 0) continue;
        for (const density of [1, 2] as const) {
          const P = skyPatches(density);
          let t = 0;
          for (let i = 0; i < P.count; i++) {
            const m = toModelAxes([P.vectors[3 * i], P.vectors[3 * i + 1], P.vectors[3 * i + 2]], north);
            if (Math.abs(m[0]) < k * m[2]) t += (m[2] * P.solidAngle[i]) / Math.PI;
          }
          if (density === 1) tregenza = Math.max(tregenza, Math.abs(t - ref)); else reinhart = Math.max(reinhart, Math.abs(t - ref));
        }
      }
      expect(lattice).toBeLessThan(0.006);
      expect(tregenza).toBeGreaterThan(3 * lattice);
      expect(reinhart).toBeGreaterThan(lattice);
    }
  });
});
