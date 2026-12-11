/**
 * PV runs on small scenes through the real worker code (in-process workers):
 * unshaded surfaces match the unshaded-plane kernel, shading lowers the yield,
 * inward-facing normals are handled, racks and system totals add up.
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { SunHoursPool, type WorkerLike } from "../../src/analysis/pool";
import { createWorkerHandler } from "../../src/analysis/worker-core";
import type { FromWorker, ToWorker } from "../../src/analysis/protocol";
import { collectMeshInputs } from "../../src/analysis/prepare";
import { parseEpw } from "../../src/climate/epw";
import { runPv, type PvRunInput } from "../../src/solar/pvrun";
import { PVWATTS_LOSSES } from "../../src/solar/pvmodel";
import { pvCells, pvDirs, pvHours } from "../../src/solar/pvgrid";

class FakeWorker implements WorkerLike {
  onmessage: ((ev: { data: FromWorker }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  terminated = false;
  private handle = createWorkerHandler((msg) => {
    const data = structuredClone(msg);
    setTimeout(() => { if (!this.terminated) this.onmessage?.({ data }); }, 0);
  });
  postMessage(msg: ToWorker): void {
    const data = structuredClone(msg);
    setTimeout(() => { if (!this.terminated) this.handle(data); }, 0);
  }
  terminate(): void { this.terminated = true; }
}

const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
const weather = { location: epw.location, dni: epw.dni, dhi: epw.dhi, ghi: epw.ghi, dryBulb: epw.dryBulb, windSpeed: epw.windSpeed };
const noLoss = { ...PVWATTS_LOSSES, soiling: 0, shading: 0, mismatch: 0, wiring: 0, connections: 0, lid: 0, nameplate: 0, availability: 0 };

function sceneRoot(opts: { tower?: boolean; flip?: boolean } = {}): THREE.Object3D {
  const root = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 6).translate(0, 0, 3), new THREE.MeshBasicMaterial());
  if (opts.flip) {
    // Reverse every triangle's winding: normals point into the building.
    const g = box.geometry.toNonIndexed();
    const p = g.getAttribute("position").array as Float32Array;
    for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) { const t = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = t; }
    g.computeVertexNormals();
    box.geometry = g;
  }
  box.userData.role = "analysis";
  root.add(box);
  if (opts.tower) {
    // 30 m tower 6 m south of the box (model +Y = north).
    const tower = new THREE.Mesh(new THREE.BoxGeometry(30, 6, 30).translate(0, -14, 15), new THREE.MeshBasicMaterial());
    tower.userData.role = "context";
    root.add(tower);
  }
  return root;
}

async function run(root: THREE.Object3D, extra: Partial<PvRunInput> = {}) {
  const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
  const { grids } = await pool.prepare({ meshes: collectMeshInputs(root), cellSize: 2, ground: false });
  const r = await runPv({ pool, grids, weather, north: 0, density: 1, albedo: 0.2, mode: "pv", module: "standard", mounting: "roofMount", losses: noLoss, ...extra });
  pool.dispose();
  return { grids, r };
}

/** Mean value over the cells of one face of the 10 x 10 x 6 box: the face where the centroid's coordinate is extreme. */
function meanFacing(grids: Awaited<ReturnType<typeof run>>["grids"], v: Float32Array[], d: [number, number, number]): number {
  let s = 0, n = 0;
  const at = d[2] > 0 ? 6 : 5;
  grids.forEach((g, gi) => {
    for (let c = 0; c < g.count; c++) {
      const p = g.centroids[3 * c] * d[0] + g.centroids[3 * c + 1] * d[1] + g.centroids[3 * c + 2] * d[2];
      if (Math.abs(p - at) < 1e-3 && Number.isFinite(v[gi][c])) { s += v[gi][c]; n++; }
    }
  });
  return s / n;
}

describe("PV runs on scenes", () => {
  const { hours, patches } = pvHours(weather, 1, 0, 0.2);
  const dirs = pvDirs(patches, 0);
  const free = (nx: number, ny: number, nz: number, h = 6) => pvCells({
    normals: Float32Array.of(nx, ny, nz), heights: Float32Array.of(h), capacity: Float32Array.of(0),
    skyBits: new Uint32Array(Math.ceil(dirs.count / 32)).fill(~0), sunBits: new Uint32Array(Math.ceil(hours.sunCount / 32)).fill(~0),
  }, hours, dirs, { mode: "pv", efficiency: 0.19, gamma: -0.0037, arIndex: 1.29, tNoct: 49 }).specific[0];

  it("an isolated box: roof and walls match unshaded planes; inward normals give the same", async () => {
    const a = await run(sceneRoot());
    const b = await run(sceneRoot({ flip: true }));
    const k = a.r.lossFraction === 0 ? a.r.inverterMean : NaN; // per-cell AC = DC x inverter mean
    const roof = meanFacing(a.grids, a.r.specific, [0, 0, 1]) / k;
    expect(roof / free(0, 0, 1) - 1).toBeCloseTo(0, 3);
    // Walls also see the open ground (no ground mesh in the scene).
    const south = meanFacing(a.grids, a.r.specific, [0, -1, 0]) / k;
    expect(Math.abs(south / free(0, -1, 0, 3) - 1)).toBeLessThan(0.003);
    const roofB = meanFacing(b.grids, b.r.specific, [0, 0, 1]) / b.r.inverterMean;
    expect(roofB / roof - 1).toBeCloseTo(0, 4);
    // Everything here is unshaded: every roof cell is usable; the system adds up.
    expect(a.r.system.kWp).toBeGreaterThan(0);
    expect(a.r.inverterMean).toBeGreaterThan(0.9);
    expect(a.r.inverterMean).toBeLessThan(0.97);
    const monthSum = a.r.system.monthly.reduce((x, y) => x + y, 0);
    expect(monthSum / a.r.system.annual - 1).toBeCloseTo(0, 6);
    expect(a.r.system.hourly.reduce((x, y) => x + y, 0) / a.r.system.annual - 1).toBeCloseTo(0, 4);
  }, 60_000);

  it("a tower to the south shades the roof, most in winter", async () => {
    const a = await run(sceneRoot());
    const t = await run(sceneRoot({ tower: true }));
    const roofA = meanFacing(a.grids, a.r.specific, [0, 0, 1]);
    const roofT = meanFacing(t.grids, t.r.specific, [0, 0, 1]);
    expect(roofT).toBeLessThan(0.9 * roofA);
    // December loses more (share) than June.
    const month = (x: typeof a, m: number) => {
      let s = 0;
      x.grids.forEach((g, gi) => { for (let c = 0; c < g.count; c++) if (Math.abs(g.centroids[3 * c + 2] - 6) < 1e-3) s += x.r.monthly[gi][12 * c + m]; });
      return s;
    };
    expect(month(t, 11) / month(a, 11)).toBeLessThan(month(t, 5) / month(a, 5));
  }, 60_000);

  it("racks on the flat roof at 30° south beat flat panels per kWp, with a winter-noon coverage ratio", async () => {
    const flat = await run(sceneRoot());
    const rack = await run(sceneRoot(), { rack: { tilt: 30, azimuth: 180 } });
    const f = meanFacing(flat.grids, flat.r.specific, [0, 0, 1]);
    const r = meanFacing(rack.grids, rack.r.specific, [0, 0, 1]);
    expect(r).toBeGreaterThan(1.05 * f);
    // Baghdad: noon altitude on 21 Dec = 90 - 33.3 - 23.44 = 33.3°, GCR = 1 / (cos 30 + sin 30 / tan 33.3) = 0.61.
    expect(rack.r.coverage.rack).toBeCloseTo(0.61, 2);
    // The optimum of the unshaded sweep faces south at a moderate tilt.
    expect(rack.r.sweep.best.azimuth).toBe(180);
    expect(rack.r.sweep.best.tilt).toBeGreaterThanOrEqual(20);
    expect(rack.r.sweep.best.tilt).toBeLessThanOrEqual(35);
  }, 60_000);
});
