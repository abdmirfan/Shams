import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { SunHoursPool, type WorkerLike } from "../src/analysis/pool";
import { createWorkerHandler } from "../src/analysis/worker-core";
import type { FromWorker, ToWorker } from "../src/analysis/protocol";
import { buildContext, collectWorldGeometries, insideFootprint } from "../src/analysis/context";
import { filterGrid, gridGeometry, groundGrid, surfaceGrid } from "../src/analysis/grid";
import { gridVertexValues } from "../src/analysis/smooth";
import { collectMeshInputs } from "../src/analysis/prepare";
import { sunVectors } from "../src/analysis/sunvectors";
import { computeSunHours } from "../src/analysis/sunhours";

/**
 * An in-process stand-in for a Web Worker: messages are structured-cloned
 * and delivered asynchronously, like the real thing, and the handler is the
 * same code the real worker runs (worker-core.ts).
 */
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

function scene() {
  const tower = new THREE.BoxGeometry(10, 10, 20).translate(0, 0, 10);
  const bvh = buildContext([tower]);
  const grid = groundGrid([tower], 1, { margin: 15 });
  const sun = sunVectors({ lat: 33.3152, lon: 44.3661, tz: 3 }, { startMonth: 12, startDay: 1, endMonth: 12, endDay: 31, timestep: 1 });
  return { bvh, grid, sun };
}

describe("worker pool", () => {
  it("splits cells across workers and matches the single-thread result", async () => {
    const { bvh, grid, sun } = scene();
    const workers: FakeWorker[] = [];
    const pool = new SunHoursPool({ workers: 3, createWorker: () => { const w = new FakeWorker(); workers.push(w); return w; } });
    pool.setContext(bvh);
    const progress: number[] = [];
    const hours = await pool.run({ points: grid.centroids, normals: grid.normals, sun, twoSided: false },
      { onProgress: (f) => progress.push(f), chunkSize: 100 });
    const ref = computeSunHours(grid.centroids, grid.normals, sun, bvh, { twoSided: false });
    expect(workers.length).toBe(3);
    expect(hours).toBeInstanceOf(Float32Array);
    expect(Array.from(hours)).toEqual(Array.from(ref));
    expect(progress[progress.length - 1]).toBe(1);
    for (let i = 1; i < progress.length; i++) expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1]);
    expect(pool.lastStats!.rays).toBeGreaterThan(0);

    // A second run reuses the workers and their context.
    const again = await pool.run({ points: grid.centroids, normals: grid.normals, sun, twoSided: false });
    expect(Array.from(again)).toEqual(Array.from(ref));
    expect(workers.length).toBe(3);
    pool.dispose();
  });

  it("cancels with an AbortSignal and recovers for the next run", async () => {
    const { bvh, grid, sun } = scene();
    let created = 0;
    const pool = new SunHoursPool({ workers: 2, createWorker: () => { created++; return new FakeWorker(); } });
    pool.setContext(bvh);
    const ac = new AbortController();
    const p = pool.run({ points: grid.centroids, normals: grid.normals, sun, twoSided: false },
      { signal: ac.signal, chunkSize: 50, onProgress: (f) => { if (f > 0.2) ac.abort(); } });
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(created).toBe(2);

    const hours = await pool.run({ points: grid.centroids, normals: grid.normals, sun, twoSided: false });
    expect(created).toBe(4); // fresh workers, context re-sent
    const ref = computeSunHours(grid.centroids, grid.normals, sun, bvh, { twoSided: false });
    expect(Array.from(hours)).toEqual(Array.from(ref));
    pool.dispose();
  });

  it("works with no context (nothing casts shade) and an empty grid", async () => {
    const { grid, sun } = scene();
    const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
    pool.setContext(null);
    const hours = await pool.run({ points: grid.centroids, normals: grid.normals, sun, twoSided: false });
    expect(new Set(hours).size).toBe(1);
    const empty = await pool.run({ points: new Float32Array(0), normals: new Float32Array(0), sun });
    expect(empty.length).toBe(0);
    pool.dispose();
  });
});

describe("analysis set-up in a worker (prepare.ts)", () => {
  // Two buildings: one analysis block, one context block, plus a glass pane that lets the sun through.
  function model() {
    const root = new THREE.Group();
    const a = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 12).translate(0, 0, 6));
    const c = new THREE.Mesh(new THREE.BoxGeometry(8, 8, 20).translate(0, 0, 10));
    c.position.set(18, 3, 0);
    c.userData.role = "context";
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(Math.PI / 2));
    glass.position.set(0, -9, 2);
    glass.userData.letsSunThrough = true;
    root.add(a, c, glass);
    return root;
  }

  it("builds the same grids and gives the same sun hours as the main-thread path", async () => {
    const root = model();
    const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
    const stages: string[] = [];
    const prep = await pool.prepare({ meshes: collectMeshInputs(root), cellSize: 1, ground: true }, { onStage: (s) => stages.push(s) });
    expect(stages).toEqual(["blockers", "grid", "ground"]);

    // Reference: the code the panels ran on the main thread before.
    const all = collectWorldGeometries(root, (m) => !m.userData.letsSunThrough);
    const analysis = collectWorldGeometries(root, (m) => m.userData.role !== "context");
    const bvh = buildContext(all);
    const surface = surfaceGrid(analysis, 1);
    const box = new THREE.Box3();
    all.forEach((g) => { g.computeBoundingBox(); box.union(g.boundingBox!); });
    const ground0 = groundGrid(box, 1, { z: box.min.z });
    const ground = filterGrid(ground0, insideFootprint(bvh, ground0.centroids).map((x) => !x));
    expect(prep.grids.map((g) => g.count)).toEqual([surface.count, ground.count]);
    expect(Array.from(prep.grids[0].centroids)).toEqual(Array.from(surface.centroids));
    expect(Array.from(prep.grids[1].centroids)).toEqual(Array.from(ground.centroids));
    expect(prep.maxAbs).toBeCloseTo(22, 5);

    // Both workers now hold the prepared BVH: a run matches the single-thread result.
    const { sun } = scene();
    const hours = await pool.run({ points: prep.grids[1].centroids, normals: prep.grids[1].normals, sun, twoSided: false }, { chunkSize: 50 });
    const ref = computeSunHours(ground.centroids, ground.normals, sun, bvh, { twoSided: false });
    expect(Array.from(hours)).toEqual(Array.from(ref));

    // Drawing arrays come from the worker too and equal gridGeometry + gridVertexValues.
    const posted: ToWorker[] = [];
    const orig = FakeWorker.prototype.postMessage;
    FakeWorker.prototype.postMessage = function (this: FakeWorker, msg: ToWorker) { posted.push(msg); orig.call(this, msg); };
    const drawn = [prep.grids[1]];
    const [d] = await pool.draw(drawn, [hours], true);
    const g = gridGeometry(ground, true);
    expect(Array.from(d.position)).toEqual(Array.from(g.getAttribute("position").array));
    expect(Array.from(d.value)).toEqual(Array.from(gridVertexValues(ground, ref, true)));
    // A redraw of the same result sends only the values (the worker kept the grids).
    const [flat] = await pool.draw(drawn, [hours], false);
    expect(Array.from(flat.value)).toEqual(Array.from(gridVertexValues(ground, ref, false)));
    FakeWorker.prototype.postMessage = orig;
    const draws = posted.filter((m) => m.type === "call") as { args: { grids?: unknown } }[];
    expect(draws.map((m) => !!m.args.grids)).toEqual([true, false]);
    pool.dispose();
  });

  it("large mesh arrays go to the worker in pieces and give the same grids and hours", async () => {
    const root = model();
    const { sun } = scene();
    const inline = new SunHoursPool({ workers: 1, createWorker: () => new FakeWorker() });
    const posted: ToWorker[] = [];
    const pieces = new SunHoursPool({ workers: 2, partBytes: 256, createWorker: () => { const w = new FakeWorker(); const p = w.postMessage.bind(w); w.postMessage = (m: ToWorker) => { posted.push(m); p(m); }; return w; } });
    const a = await inline.prepare({ meshes: collectMeshInputs(root), cellSize: 1, ground: true });
    const b = await pieces.prepare({ meshes: collectMeshInputs(root), cellSize: 1, ground: true });
    expect(posted.filter((m) => m.type === "part").length).toBeGreaterThan(3);
    expect(b.grids.map((g) => Array.from(g.centroids))).toEqual(a.grids.map((g) => Array.from(g.centroids)));
    const job = { points: a.grids[1].centroids, normals: a.grids[1].normals, sun, twoSided: false };
    expect(Array.from(await pieces.run(job))).toEqual(Array.from(await inline.run(job)));
    inline.dispose();
    pieces.dispose();
  });

  it("a worker made after a cancel still gets the prepared context", async () => {
    const root = model();
    let made = 0;
    const pool = new SunHoursPool({ workers: 2, createWorker: () => { made++; return new FakeWorker(); } });
    const prep = await pool.prepare({ meshes: collectMeshInputs(root), cellSize: 1, ground: true });
    const { sun } = scene();
    const job = { points: prep.grids[1].centroids, normals: prep.grids[1].normals, sun, twoSided: false };
    const first = await pool.run(job);
    const ctrl = new AbortController();
    const p = pool.run(job, { signal: ctrl.signal, chunkSize: 10, onProgress: () => ctrl.abort() });
    await expect(p).rejects.toThrow();
    const again = await pool.run(job);
    expect(made).toBe(4);
    expect(Array.from(again)).toEqual(Array.from(first));
    pool.dispose();
  });
});
