import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { parseEpw } from "../src/climate/epw";
import { cumulativeSky, skyPatches, unobstructedPlane } from "../src/analysis/sky";
import { computeVisibility, directionValues, integrateRadiation, radiationDirections, wordsPerCell } from "../src/analysis/radiation";
import { buildContext } from "../src/analysis/context";
import { groundGrid, surfaceGrid } from "../src/analysis/grid";
import { SunHoursPool, type WorkerLike } from "../src/analysis/pool";
import { createWorkerHandler } from "../src/analysis/worker-core";
import type { FromWorker, ToWorker } from "../src/analysis/protocol";
import { toModelAxes } from "../src/solar/time";

const EPW = parseEpw(readFileSync(new URL("../data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", import.meta.url), "utf8"));
const YEAR = { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 };
const SKY = cumulativeSky(EPW, YEAR);
const SKY2 = cumulativeSky(EPW, YEAR, { density: 2 });
// The shipped default release (data/epw/releases.json), for the open-ground check too.
const DEFAULT = (JSON.parse(readFileSync(new URL("../data/epw/releases.json", import.meta.url), "utf8")) as { default: string }).default;
const EPW_D = parseEpw(readFileSync(new URL(`../data/epw/${DEFAULT}/IRQ_Baghdad_ERA5-Shams_${DEFAULT}.epw`, import.meta.url), "utf8"));

const bit = (bits: Uint32Array, cell: number, W: number, j: number) => (bits[cell * W + (j >>> 5)] >>> (j & 31)) & 1;

/** One test point with a normal. */
function pt(x: number, y: number, z: number, nx: number, ny: number, nz: number) {
  return { points: new Float32Array([x, y, z]), normals: new Float32Array([nx, ny, nz]) };
}

describe("visibility", () => {
  it("an open horizontal plane sees the whole sky and no ground: half of all directions", () => {
    const dirs = radiationDirections(skyPatches(1));
    const { points, normals } = pt(0, 0, 0, 0, 0, 1);
    const bits = computeVisibility(points, normals, dirs, null, { twoSided: false });
    const W = wordsPerCell(dirs.count);
    let n = 0;
    for (let j = 0; j < dirs.count; j++) {
      const b = bit(bits, 0, W, j);
      n += b;
      expect(b).toBe(j < dirs.skyCount ? 1 : 0);
    }
    expect(n).toBe(dirs.count / 2);
  });

  it("a cell on a south-facing wall sees the southern half of sky and ground (front face)", () => {
    const wall = new THREE.PlaneGeometry(10, 6).rotateX(Math.PI / 2).translate(0, 0, 3); // faces -Y (south) after rotation
    const bvh = buildContext([wall]);
    const dirs = radiationDirections(skyPatches(1));
    const W = wordsPerCell(dirs.count);
    const { points, normals } = pt(0, 0, 3, 0, -1, 0);
    // One-sided: only the directions in front of the wall, all of them open.
    const one = computeVisibility(points, normals, dirs, bvh, { twoSided: false });
    // Two-sided: a lone sheet is open on both faces.
    const two = computeVisibility(points, normals, dirs, bvh, { twoSided: true });
    for (let j = 0; j < dirs.count; j++) {
      const y = dirs.vectors[3 * j + 1];
      expect(bit(one, 0, W, j)).toBe(y < 0 ? 1 : 0); // y = -cos(angle to the normal)
      if (y !== 0) expect(bit(two, 0, W, j)).toBe(1);
    }
    // The result keeps the brighter (south) face.
    const vals = directionValues(SKY);
    const r1 = integrateRadiation(one, normals, dirs, vals, false)[0];
    const r2 = integrateRadiation(two, normals, dirs, vals, true)[0];
    expect(r2).toBeCloseTo(r1, 3);
  });

  it("a cell under a closed box sees nothing", () => {
    const box = new THREE.BoxGeometry(10, 10, 5).translate(0, 0, 2.5);
    const bvh = buildContext([box]);
    const dirs = radiationDirections(skyPatches(1));
    const { points, normals } = pt(0, 0, 0.0, 0, 0, 1);
    const bits = computeVisibility(points, normals, dirs, bvh, { twoSided: false, offset: 0.05 });
    expect(Array.from(bits).every((w) => w === 0)).toBe(true);
    expect(integrateRadiation(bits, normals, dirs, directionValues(SKY), false)[0]).toBe(0);
  });
});

describe("incident radiation", () => {
  it("open ground gets the climate file's global horizontal total (within 1 %), 2026.2 and the default release", () => {
    for (const sky of [SKY, SKY2, cumulativeSky(EPW_D, YEAR), cumulativeSky(EPW_D, YEAR, { density: 2 })]) {
      const dirs = radiationDirections(sky.patches);
      const g = groundGrid(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(4, 4, 0)), 1, { margin: 0 });
      const bits = computeVisibility(g.centroids, g.normals, dirs, null, { twoSided: false });
      const r = integrateRadiation(bits, g.normals, dirs, directionValues(sky), false);
      for (const v of r) {
        expect(v).toBeCloseTo(unobstructedPlane(sky, 0, 0, 1), 2);
        expect(Math.abs(v / sky.ghi - 1)).toBeLessThan(0.01);
      }
    }
  });

  it("unobstructed south wall: equals an independent sum over the same matrix, ground share ~ rho GHI / 2", () => {
    for (const sky of [SKY, SKY2]) {
      const dirs = radiationDirections(sky.patches);
      const { points, normals } = pt(0, 0, 3, 0, -1, 0);
      const bits = computeVisibility(points, normals, dirs, null, { twoSided: false });
      const got = integrateRadiation(bits, normals, dirs, directionValues(sky), false)[0];
      // Independent: loop over the patches by their altitude and azimuth.
      const p = sky.patches;
      let skyPart = 0, groundPart = 0;
      for (let i = 0; i < p.count; i++) {
        const cosToSouth = -Math.cos(p.altitude[i]) * Math.cos(p.azimuth[i]); // n = (0, -1, 0)
        if (cosToSouth <= 0) continue;
        skyPart += cosToSouth * (sky.direct[i] + sky.diffuse[i]);
        groundPart += cosToSouth * sky.groundRadiance * p.solidAngle[i];
      }
      expect(got).toBeCloseTo(skyPart + groundPart, 2);
      const ghiPart = (sky.groundReflectance * sky.ghi) / 2;
      console.log(`[radiation] m${sky.patches.density} south wall ${got.toFixed(1)} kWh/m2 (sky ${skyPart.toFixed(1)}, ground ${groundPart.toFixed(1)} vs rho*GHI/2 = ${ghiPart.toFixed(1)})`);
      expect(Math.abs(groundPart / ghiPart - 1)).toBeLessThan(0.02);
    }
    // Facades in Baghdad: south > east ~ west > north.
    const face = (nx: number, ny: number) => unobstructedPlane(SKY, nx, ny, 0);
    expect(face(0, -1)).toBeGreaterThan(face(1, 0));
    expect(face(1, 0)).toBeGreaterThan(face(0, 1));
    expect(Math.abs(face(1, 0) / face(-1, 0) - 1)).toBeLessThan(0.1);
  });

  it("follows the north angle: a wall facing true south gives the same total in a rotated model", () => {
    for (const north of [0, 30, 90, -135]) {
      const n = toModelAxes([0, -1, 0], north);
      const dirs = radiationDirections(SKY.patches, north);
      const { points, normals } = pt(0, 0, 0, n[0], n[1], n[2]);
      const bits = computeVisibility(points, normals, dirs, null, { twoSided: false });
      expect(integrateRadiation(bits, normals, dirs, directionValues(SKY), false)[0]).toBeCloseTo(unobstructedPlane(SKY, 0, -1, 0), 1);
    }
  });

  it("a tall wall to the south shades the ground behind it; direct + diffuse add up", () => {
    const wall = new THREE.BoxGeometry(40, 0.3, 12).translate(0, 0, 6);
    const bvh = buildContext([wall]);
    const dirs = radiationDirections(SKY.patches);
    const pts = new Float32Array([0, 2, 0, 0, 8, 0, 0, 30, 0, 0, -4, 0]);
    const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const bits = computeVisibility(pts, nrm, dirs, bvh, { twoSided: false });
    const tot = integrateRadiation(bits, nrm, dirs, directionValues(SKY), false);
    const dir = integrateRadiation(bits, nrm, dirs, directionValues(SKY, "direct"), false);
    const dif = integrateRadiation(bits, nrm, dirs, directionValues(SKY, "diffuse"), false);
    for (let i = 0; i < 4; i++) expect(dir[i] + dif[i]).toBeCloseTo(tot[i], 1);
    // North of the wall (y > 0): darker the closer it is; south of it (y < 0) almost open.
    expect(tot[0]).toBeLessThan(tot[1]);
    expect(tot[1]).toBeLessThan(tot[2]);
    expect(tot[0]).toBeLessThan(0.6 * SKY.ghi);
    expect(tot[3]).toBeGreaterThan(0.85 * SKY.ghi);
    // 2 m behind a 12 m wall: only early-morning and late-evening summer sun (from the north-east and north-west) gets there.
    expect(dir[0]).toBeLessThan(0.3 * dir[2]);
  });

  it("closed box: walls get their outer face whatever the winding (two-sided)", () => {
    const box = new THREE.BoxGeometry(8, 8, 6, 2, 2, 2).translate(0, 0, 3);
    const flipped = box.clone();
    const idx = flipped.getIndex()!.array as Uint16Array;
    for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    flipped.computeVertexNormals();
    const bvh = buildContext([box]);
    const dirs = radiationDirections(SKY.patches);
    const vals = directionValues(SKY);
    const ga = surfaceGrid([box], 2), gb = surfaceGrid([flipped], 2);
    const ra = integrateRadiation(computeVisibility(ga.centroids, ga.normals, dirs, bvh), ga.normals, dirs, vals);
    const rb = integrateRadiation(computeVisibility(gb.centroids, gb.normals, dirs, bvh), gb.normals, dirs, vals);
    const mean = (g: typeof ga, r: Float32Array) => { let s = 0, a = 0; for (let i = 0; i < g.count; i++) { s += r[i] * g.areas[i]; a += g.areas[i]; } return s / a; };
    expect(mean(gb, rb)).toBeCloseTo(mean(ga, ra), 0);
    // The roof sees the whole sky: the global horizontal total.
    for (let i = 0; i < ga.count; i++) if (ga.normals[3 * i + 2] > 0.99) expect(Math.abs(ra[i] / unobstructedPlane(SKY, 0, 0, 1) - 1)).toBeLessThan(1e-3);
  });
});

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

describe("radiation on the worker pool", () => {
  it("matches the single-thread visibility, and sun hours still run on the same pool", async () => {
    const tower = new THREE.BoxGeometry(10, 10, 20).translate(0, 0, 10);
    const bvh = buildContext([tower]);
    const grid = groundGrid([tower], 2, { margin: 10 });
    const dirs = radiationDirections(skyPatches(2), 20);
    const pool = new SunHoursPool({ workers: 3, createWorker: () => new FakeWorker() });
    pool.setContext(bvh);
    const progress: number[] = [];
    const bits = await pool.runVisibility({ points: grid.centroids, normals: grid.normals, dirs, twoSided: false }, { chunkSize: 37, onProgress: (f) => progress.push(f) });
    const ref = computeVisibility(grid.centroids, grid.normals, dirs, bvh, { twoSided: false });
    expect(bits.length).toBe(grid.count * wordsPerCell(dirs.count));
    expect(Array.from(bits)).toEqual(Array.from(ref));
    expect(progress[progress.length - 1]).toBe(1);
    const ctrl = new AbortController();
    const p = pool.runVisibility({ points: grid.centroids, normals: grid.normals, dirs }, { signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    pool.dispose();
  });
});
