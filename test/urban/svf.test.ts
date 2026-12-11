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
import { canyonFloorSvf, runSvf } from "../../src/urban/svf";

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

async function canyon(h: number, w: number, measure: "svf" | "exposure" = "svf") {
  const L = 4000; // long enough that the open ends add < 0.001
  const t = 0.5;
  const walls = [
    new THREE.BoxGeometry(t, L, h).translate(-(w / 2 + t / 2), 0, h / 2),
    new THREE.BoxGeometry(t, L, h).translate(w / 2 + t / 2, 0, h / 2),
  ];
  const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
  pool.setContext(buildContext(walls));
  const grid = centreLine();
  const [v] = await runSvf({ pool, grids: [grid], north: 0, measure, offset: 0.01 });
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
});
