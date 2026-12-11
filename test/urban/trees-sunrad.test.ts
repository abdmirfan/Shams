/**
 * Trees (U3) in Sun Hours and Radiation: the tree pass leaves results unchanged when no crown is
 * on any ray, scales them by exactly τ when every ray leaves one crown, splits deciduous crowns by
 * month, and the leaf-on / leaf-off skies add up to the period's sky.
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildContext } from "../../src/analysis/context";
import { groundGrid } from "../../src/analysis/grid";
import { SunHoursPool, type WorkerLike } from "../../src/analysis/pool";
import type { FromWorker, ToWorker } from "../../src/analysis/protocol";
import { directionValues, radiationDirections } from "../../src/analysis/radiation";
import { cumulativeSky, type SkyMatrix } from "../../src/analysis/sky";
import { sunVectors } from "../../src/analysis/sunvectors";
import { createWorkerHandler } from "../../src/analysis/worker-core";
import { parseEpw } from "../../src/climate/epw";
import { fromDayOfYear } from "../../src/solar/time";
import { integrateWithTrees, sunHoursWithTrees } from "../../src/urban/treerun";
import type { Tree } from "../../src/urban/trees";
import { splitSkyByLeaf } from "../../src/urban/treesky";

class FakeWorker implements WorkerLike {
  onmessage: ((ev: { data: FromWorker }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  terminated = false;
  private handle = createWorkerHandler((msg) => { const data = structuredClone(msg); setTimeout(() => { if (!this.terminated) this.onmessage?.({ data }); }, 0); });
  postMessage(msg: ToWorker): void { const data = structuredClone(msg); setTimeout(() => { if (!this.terminated) this.handle(data); }, 0); }
  terminate(): void { this.terminated = true; }
}

const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
const weather = { location: epw.location, dni: epw.dni, dhi: epw.dhi, ghi: epw.ghi };
const site = { lat: epw.location.lat, lon: epw.location.lon, tz: epw.location.tz, northDeg: 0 };

const tree = (p: Partial<Tree> = {}): Tree => ({ x: 0, y: 0, z: 0, height: 8, crownBase: 3, crownRadius: 3, shape: "ellipsoid", trunkRadius: 0.2, tauLeaf: 0.1, tauBare: 0.5, deciduous: false, ...p });
/** A sphere crown of radius 10 km around the origin: every ray from the scene leaves it once. */
const around = (p: Partial<Tree> = {}) => tree({ z: -1e4, height: 2e4, crownBase: 0, crownRadius: 1e4, trunkRadius: 0, ...p });
/** A tree far from everything: no ray of the scene meets it. */
const far = tree({ x: 900, y: 900 });

/** A 10 x 10 x 6 block with a ground grid around it; returns the pool and the grids (ground + a roof/wall sample). */
async function scene() {
  const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
  const box = new THREE.BoxGeometry(10, 10, 6).translate(0, 0, 3);
  pool.setContext(buildContext([box]));
  const ground = groundGrid(new THREE.Box3(new THREE.Vector3(-12, -12, 0), new THREE.Vector3(12, 12, 6)), 3, { margin: 0, z: 0 });
  // A few wall and roof cells (both faces two-sided like building cells).
  const pts = new Float32Array([0, -5, 3, 5, 0, 3, -5, 2, 1, 0, 0, 6, 3, 3, 6]);
  const nrm = new Float32Array([0, -1, 0, 1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 1]);
  return { pool, ground, pts, nrm };
}

const winter = new Uint8Array(12); winter[11] = winter[0] = winter[1] = 1;

describe("trees in Sun Hours", () => {
  it("far tree = plain run; inside a crown = τ × plain; deciduous = τ on leaf-on suns + τ_bare on leaf-off suns; batching changes nothing", async () => {
    const { pool, ground, pts, nrm } = await scene();
    const sun = sunVectors(site, { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, timestep: 1 });
    const cases = [
      { points: ground.centroids, normals: ground.normals, twoSided: false },
      { points: pts, normals: nrm, twoSided: true },
    ];
    for (const c of cases) {
      const plain = await pool.run({ ...c, sun });
      const run = (trees: Tree[], leafOff = new Uint8Array(12), blockBytes?: number) => sunHoursWithTrees({ pool, trees, leafOff, ...c, sun, blockBytes });
      const none = await run([far]);
      for (let i = 0; i < plain.length; i++) expect(Math.abs(none.hours[i] - plain[i])).toBeLessThan(1e-3);
      expect(plain.some((v) => v > 1000)).toBe(true);
      const dense = await run([around({ tauLeaf: 0.3 })]);
      for (let i = 0; i < plain.length; i++) expect(dense.hours[i]).toBeCloseTo(0.3 * plain[i], 2);
      // Deciduous: suns of Dec–Feb through τ_bare 1, the rest through τ_leaf 0.3.
      const sunW = { ...sun, weights: Float32Array.from(sun.weights, (w, s) => (winter[fromDayOfYear(Math.floor(sun.hoys[s] / 24)).month - 1] ? w : 0)) };
      const plainWinter = await pool.run({ ...c, sun: sunW });
      const dec = await run([around({ tauLeaf: 0.3, tauBare: 1, deciduous: true })], winter);
      for (let i = 0; i < plain.length; i++) expect(dec.hours[i]).toBeCloseTo(0.3 * (plain[i] - plainWinter[i]) + plainWinter[i], 2);
      expect(plainWinter.some((v) => v > 100)).toBe(true);
      // Visibility in tiny batches (one cell each) gives the same result.
      const small = await run([around({ tauLeaf: 0.3, tauBare: 1, deciduous: true })], winter, 4 * Math.ceil(sun.count / 32));
      expect(Array.from(small.hours)).toEqual(Array.from(dec.hours));
    }
    pool.dispose();
  }, 120_000);
});

describe("trees in Radiation", () => {
  it("leaf-on + leaf-off skies add up to the period's sky", () => {
    const period = { startMonth: 11, startDay: 15, endMonth: 3, endDay: 10, startHour: 0, endHour: 23 }; // wraps over New Year
    const whole = cumulativeSky(weather, period, { density: 1 });
    const { on, off } = splitSkyByLeaf(weather, period, { density: 1 }, winter);
    expect(on.hours + off.hours).toBe(whole.hours);
    expect(on.groundRadiance + off.groundRadiance).toBeCloseTo(whole.groundRadiance, 9);
    expect(on.dni + off.dni).toBeCloseTo(whole.dni, 9);
    for (let i = 0; i < whole.patches.count; i++) {
      expect(on.direct[i] + off.direct[i]).toBeCloseTo(whole.direct[i], 9);
      expect(on.diffuse[i] + off.diffuse[i]).toBeCloseTo(whole.diffuse[i], 9);
    }
    // Both halves non-trivial (Nov 15–30 and Mar 1–10 are leaf-on here).
    expect(on.hours).toBe(26 * 24);
    expect(off.hours).toBe((31 + 31 + 28) * 24);
    // No leaf-off month: the leaf-on half is the whole sky, the same numbers.
    const all = splitSkyByLeaf(weather, period, { density: 1 }, new Uint8Array(12));
    expect(Array.from(all.on.diffuse)).toEqual(Array.from(whole.diffuse));
    expect(Array.from(all.on.direct)).toEqual(Array.from(whole.direct));
    expect(all.off.hours).toBe(0);
  });

  it("far tree = plain integration; inside a crown = τ_leaf × leaf-on + τ_bare × leaf-off", async () => {
    const { pool, ground, pts, nrm } = await scene();
    const period = { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, startHour: 0, endHour: 23 };
    const sky = cumulativeSky(weather, period, { density: 1 });
    const { on, off } = splitSkyByLeaf(weather, period, { density: 1 }, winter);
    const dirs = radiationDirections(sky.patches, 0);
    const integ = (bits: Uint32Array, normals: Float32Array, twoSided: boolean, m: SkyMatrix) =>
      pool.call<Float32Array[]>("integrate", { bits: [bits], normals: [normals], twoSided: [twoSided], dirs, vals: directionValues(m), scale: 1 }).then((r) => r[0]);
    for (const c of [{ points: ground.centroids, normals: ground.normals, twoSided: false }, { points: pts, normals: nrm, twoSided: true }]) {
      const bits = await pool.runVisibility({ ...c, dirs });
      const rayOffset = pool.lastStats!.offset!;
      const plain = await integ(bits, c.normals, c.twoSided, sky);
      const pOn = await integ(bits, c.normals, c.twoSided, on), pOff = await integ(bits, c.normals, c.twoSided, off);
      const withTrees = (trees: Tree[]) => integrateWithTrees({ pool, trees, ...c, bits, dirs, valsOn: directionValues(on), valsOff: directionValues(off), cosine: true, rayOffset });
      const none = await withTrees([far]);
      for (let i = 0; i < plain.length; i++) expect(Math.abs(none[i] - plain[i]) / Math.max(1, plain[i])).toBeLessThan(1e-5);
      const dec = await withTrees([around({ tauLeaf: 0.2, tauBare: 0.7, deciduous: true })]);
      // Two-sided cells keep the brighter face, so the split is exact only per face; the brighter
      // face is the same with and without trees here (one crown scales both faces alike in each half).
      for (let i = 0; i < plain.length; i++) expect(dec[i]).toBeCloseTo(0.2 * pOn[i] + 0.7 * pOff[i], 1);
      expect(plain.some((v) => v > 500)).toBe(true);
    }
    pool.dispose();
  }, 120_000);
});
