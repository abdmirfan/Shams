/**
 * PV runs on small scenes through the real worker code (in-process workers):
 * unshaded surfaces match the unshaded-plane kernel, shading lowers the yield,
 * inward-facing normals are handled, racks and system totals add up.
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { SunHoursPool, type WorkerLike } from "../../src/analysis/pool";
import { createWorkerHandler } from "../../src/analysis/worker-core";
import type { FromWorker, ToWorker } from "../../src/analysis/protocol";
import { collectMeshInputs } from "../../src/analysis/prepare";
import { parseEpw } from "../../src/climate/epw";
import { runPv, type PvRunInput } from "../../src/solar/pvrun";
import { PVWATTS_LOSSES } from "../../src/solar/pvmodel";
import { pvCells, pvDirs, pvHours, rackShadedFraction } from "../../src/solar/pvgrid";
import { rackCoverage } from "../../src/solar/pvrun";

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

  describe("racks: kernel", () => {
    const tilt = 30, beta = (tilt * Math.PI) / 180;
    const nrm = Float32Array.of(0, -Math.sin(beta), Math.cos(beta)); // facing south (model +Y = north)
    const spec = { mode: "pv" as const, efficiency: 0.19, gamma: -0.0037, arIndex: 1.29, tNoct: 49 };
    const one = (o: { rack: boolean; sky: boolean; h?: number; hrs?: typeof hours; gcr?: number }) => pvCells({
      normals: nrm, heights: Float32Array.of(o.h ?? 2), capacity: Float32Array.of(0), rack: Uint8Array.of(o.rack ? 1 : 0),
      skyBits: new Uint32Array(Math.ceil(dirs.count / 32)).fill(o.sky ? ~0 : 0), sunBits: new Uint32Array(Math.ceil(hours.sunCount / 32)).fill(~0),
    }, o.hrs ?? hours, dirs, { ...spec, rackGcr: o.gcr }, undefined);

    it("rows shade the beam by the 2-D row geometry: about 1.3 % of the annual beam at 30° and GCR 0.61 (pvlib rows model: 1.29 %)", () => {
      const noGround = pvHours(weather, 1, 0, 0, 0);
      const gcr = rackCoverage(tilt, weather.location.lat, 180);
      const flush = one({ rack: false, sky: false, hrs: noGround.hours }).poa[0];
      const rows = one({ rack: true, sky: false, hrs: noGround.hours, gcr }).poa[0];
      expect(1 - rows / flush).toBeGreaterThan(0.011);
      expect(1 - rows / flush).toBeLessThan(0.015);
    });
    it("rack cells use T_NOCT 45, flush cells 49: 0.9 % more DC (pvlib noct_sam, Baghdad 30°/180: 2126.0 vs 2106.6 kWh/kWp)", () => {
      const f = one({ rack: false, sky: true }).specific[0], r = one({ rack: true, sky: true }).specific[0];
      expect(r / f - 1).toBeGreaterThan(0.008);
      expect(r / f - 1).toBeLessThan(0.0105);
    });
    it("the roof under a rack reflects with the roof albedo", () => {
      const dark = pvHours(weather, 1, 0, 0.2, 0.0), bright = pvHours(weather, 1, 0, 0.2, 0.6);
      const a = one({ rack: true, sky: true, hrs: dark.hours }).poa[0], b = one({ rack: true, sky: true, hrs: bright.hours }).poa[0];
      expect(b).toBeGreaterThan(a);
      // 30° tilt sees (1 - cos 30)/2 = 6.7 % ground view: 0.6 x GHI x 0.067 = 4 % of the 2300 kWh/m2 on the plane (roughly).
      expect((b - a) / a).toBeGreaterThan(0.02);
      expect((b - a) / a).toBeLessThan(0.06);
    });
    it("the shaded fraction: 0 at a high sun, 1 at the horizon, matching the row geometry in between", () => {
      expect(rackShadedFraction(Math.PI / 2, beta, 0.6)).toBe(0);
      expect(rackShadedFraction(1e-6, beta, 0.6)).toBeGreaterThan(0.99);
      // Sun at the design altitude: the shadow edge is exactly at the row's lower edge.
      const psi = Math.atan2(0.6139 * Math.sin(beta), 1 - 0.6139 * Math.cos(beta));
      expect(rackShadedFraction(psi, beta, 0.6139)).toBeCloseTo(0, 3);
    });
    it("the winter-solstice rule: noon for south racks, 9:00 / 15:00 for east and west racks", () => {
      expect(rackCoverage(30, 33.3, 180)).toBeCloseTo(0.614, 2);
      expect(rackCoverage(30, 33.3, 90)).toBeLessThan(1);
      expect(rackCoverage(30, 33.3, 270)).toBeCloseTo(rackCoverage(30, 33.3, 90), 6);
      expect(rackCoverage(0, 33.3, 180)).toBe(1);
    });
  });

  describe("run options", () => {
    it("face-down panel faces (undersides, soffits) and walls drop out of a 'roofs' run; the tables are released after it", async () => {
      const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
      const release = vi.spyOn(pool, "callAll");
      const { grids } = await pool.prepare({ meshes: collectMeshInputs(sceneRoot()), cellSize: 2, ground: false });
      const r = await runPv({ pool, grids, weather, north: 0, density: 1, albedo: 0.2, mode: "pv", module: "standard", mounting: "roofMount", losses: noLoss, panelFilter: "roofs" });
      pool.dispose();
      expect(release).toHaveBeenCalledWith("pvRelease", {});
      expect(r.excluded).toBeGreaterThan(0);
      let roof = 0, other = 0;
      grids.forEach((g, gi) => { for (let c = 0; c < g.count; c++) { const z = g.centroids[3 * c + 2]; if (Number.isFinite(r.specific[gi][c])) { if (Math.abs(z - 6) < 1e-3) roof++; else other++; } } });
      expect(roof).toBeGreaterThan(0);
      expect(other).toBe(0);
    }, 60_000);
    it("a cancelled run releases the tables too, whether or not a worker request was in flight", async () => {
      const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
      const { grids } = await pool.prepare({ meshes: collectMeshInputs(sceneRoot()), cellSize: 2, ground: false });
      const release = vi.spyOn(pool, "callAll");
      const ctrl = new AbortController();
      const run = runPv({ pool, grids, weather, north: 0, density: 1, albedo: 0.2, mode: "pv", module: "standard", mounting: "roofMount", losses: noLoss, panelFilter: "roofs", signal: ctrl.signal });
      ctrl.abort();
      await expect(run).rejects.toMatchObject({ name: "AbortError" });
      expect(release).toHaveBeenCalledWith("pvRelease", {});
      // On workers that are gone it does nothing and settles.
      pool.dispose();
      await expect(pool.callAll("pvRelease", {})).resolves.toBeUndefined();
    }, 60_000);
    it("dust lowers the heat of a collector by more than its share (it acts on the optical term only)", async () => {
      const base = { mode: "thermal" as const, collectorType: "glazedFlatPlate" as const };
      const clean = await run(sceneRoot(), { ...base, losses: { ...noLoss, soiling: 0 }, panelFilter: "roofs" });
      const dusty = await run(sceneRoot(), { ...base, losses: { ...noLoss, soiling: 13.6 }, panelFilter: "roofs" });
      const ratio = dusty.r.system.annual / clean.r.system.annual;
      expect(ratio).toBeLessThan(1 - 0.136);
      expect(ratio).toBeGreaterThan(0.6);
    }, 60_000);
    it("the unshaded sweep still runs when the workers are recreated after the setup (it goes through mapChunks)", async () => {
      const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
      const { grids } = await pool.prepare({ meshes: collectMeshInputs(sceneRoot()), cellSize: 2, ground: false });
      const spy = vi.spyOn(pool, "call");
      await runPv({ pool, grids, weather, north: 0, density: 1, albedo: 0.2, mode: "pv", module: "standard", mounting: "roofMount", losses: noLoss });
      pool.dispose();
      expect(spy.mock.calls.map((c) => c[0])).toEqual(["pvSetup"]); // only the first setup; every later step re-runs it
    }, 60_000);
  });
});

describe("trees (U3) in PV", () => {
  // A crown so large that every upward ray from the roof (z = 6) crosses it once: crown base 1 m above the roof.
  const sky = (tau: number, bare = 1, deciduous = false) => ({ x: 0, y: 0, z: 0, height: 20007, crownBase: 7, crownRadius: 1e4, shape: "ellipsoid" as const, trunkRadius: 0, tauLeaf: tau, tauBare: bare, deciduous });
  it("roof under a crown covering its whole sky: POA scales by τ exactly; leaf-off months use the leafless τ", async () => {
    const base = await run(sceneRoot());
    const half = await run(sceneRoot(), { trees: [sky(0.5)] });
    const decid = await run(sceneRoot(), { trees: [sky(0.5, 1, true)], leafOffMonths: [6] });
    const none = await run(sceneRoot(), { trees: [{ ...sky(0.5), x: 500, y: 500, height: 8, crownBase: 2, crownRadius: 3 }] });
    const up: [number, number, number] = [0, 0, 1];
    const pBase = meanFacing(base.grids, base.r.poa, up), pHalf = meanFacing(half.grids, half.r.poa, up);
    expect(pHalf / pBase).toBeCloseTo(0.5, 6);
    expect(meanFacing(none.grids, none.r.poa, up)).toBe(pBase);
    // June unchanged (leafless crown τ 1), other months lower.
    const month = (r: typeof base, m: number) => { let s = 0, n = 0; r.grids.forEach((g, gi) => { for (let c = 0; c < g.count; c++) if (Math.abs(g.centroids[3 * c + 2] - 6) < 1e-3) { s += r.r.monthly[gi][12 * c + m]; n++; } }); return s / n; };
    // Per-cell AC uses the system's mean inverter efficiency, which shifts a little when the
    // crown dims the other eleven months, so June matches to 0.5 %, not exactly.
    expect(Math.abs(month(decid, 5) / month(base, 5) - 1)).toBeLessThan(0.005);
    expect(month(decid, 0)).toBeLessThan(0.6 * month(base, 0));
  }, 120_000);
});
