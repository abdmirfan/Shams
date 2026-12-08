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

describe("pool memory and transfer limits (review S2, S3, S10, S12)", () => {
  /** Many small layers: every array is under the piece size, together far over it. */
  function layers(n: number, trisEach: number) {
    const meshes = [];
    for (let l = 0; l < n; l++) {
      const position = new Float32Array(trisEach * 9);
      for (let t = 0; t < trisEach; t++) {
        const x = (l % 10) * 3 + (t % 7) * 0.3, y = Math.floor(l / 10) * 3 + Math.floor(t / 7) * 0.3;
        position.set([x, y, 0, x + 0.2, y, 0, x, y + 0.2, 1], t * 9);
      }
      meshes.push({ position, index: null, matrix: new THREE.Matrix4().elements, blocker: true, analysis: l % 2 === 0 });
    }
    return meshes;
  }
  const inlineBytes = (m: any) => m.input.meshes.reduce((n: number, x: any) => n + x.position.byteLength + (x.index?.byteLength ?? 0), 0);

  it("a model in 100 layers never puts more than the inline budget into one message", async () => {
    const posted: any[] = [];
    const mk = () => { const w = new FakeWorker(); const p = w.postMessage.bind(w); w.postMessage = (m: ToWorker) => { posted.push(m); p(m); }; return w; };
    const partBytes = 64 * 1024;
    const pool = new SunHoursPool({ workers: 2, partBytes, createWorker: mk });
    const meshes = layers(100, 100); // 100 arrays of 3.6 kB: each far under the piece size
    const prep = await pool.prepare({ meshes, cellSize: 1, ground: false });
    const msg = posted.find((m) => m.type === "prepare");
    expect(inlineBytes(msg)).toBeLessThanOrEqual(partBytes);
    expect(msg.refs.length).toBeGreaterThan(50);
    for (const m of posted) if (m.type === "part") expect(m.data.byteLength).toBeLessThanOrEqual(partBytes);
    // same grids as one big inline message
    const ref = await new SunHoursPool({ workers: 1, partBytes: 1 << 30, createWorker: () => new FakeWorker() }).prepare({ meshes: layers(100, 100), cellSize: 1, ground: false });
    expect(prep.grids.map((g) => Array.from(g.centroids))).toEqual(ref.grids.map((g) => Array.from(g.centroids)));
    pool.dispose();
  });

  it("5M triangles in 100 layers: the inline part of the prepare message stays at 4 MB", async () => {
    // Real sizes, without running the prepare: only the message is checked.
    const posted: any[] = [];
    const w = { onmessage: null, onerror: null, terminate() {}, postMessage(m: any) { posted.push(m); } } as unknown as WorkerLike;
    const pool = new SunHoursPool({ workers: 1, createWorker: () => w });
    const meshes = [];
    for (let l = 0; l < 100; l++) meshes.push({ position: new Float32Array(50_000 * 9 / 2), index: new Uint32Array(50_000 * 3), matrix: new THREE.Matrix4().elements, blocker: true, analysis: true });
    void pool.prepare({ meshes, cellSize: 1, ground: false });
    for (let i = 0; i < 200 && !posted.some((m) => m.type === "prepare"); i++) await new Promise((r) => setTimeout(r, 0));
    const msg = posted.find((m) => m.type === "prepare");
    expect(msg).toBeTruthy();
    expect(inlineBytes(msg)).toBeLessThanOrEqual(4 << 20);
    const total = meshes.reduce((n, m) => n + m.position.byteLength + m.index.byteLength, 0);
    expect(posted.filter((m) => m.type === "part").reduce((n, m) => n + m.data.byteLength, 0)).toBeGreaterThanOrEqual(total - (4 << 20));
    pool.dispose();
  });

  it("cancel during the piece upload ends the worker; the next prepare gives correct grids", async () => {
    const made: FakeWorker[] = [];
    const partBytes = 4096;
    const ac = new AbortController();
    let parts = 0;
    const mk = () => {
      const w = new FakeWorker(); made.push(w);
      const p = w.postMessage.bind(w);
      w.postMessage = (m: ToWorker) => { if (m.type === "part" && ++parts === 1) ac.abort(); p(m); };
      return w;
    };
    const pool = new SunHoursPool({ workers: 2, partBytes, createWorker: mk });
    // big enough that sending it takes several yields
    const slow = performance.now;
    let fake = 0;
    performance.now = () => (fake += 10); // every piece looks like 10 ms: the upload yields after each
    try {
      await expect(pool.prepare({ meshes: layers(40, 200), cellSize: 1, ground: false }, { signal: ac.signal })).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      performance.now = slow;
    }
    expect(made[0].terminated).toBe(true);
    const prep = await pool.prepare({ meshes: layers(40, 200), cellSize: 1, ground: false });
    const ref = await new SunHoursPool({ workers: 1, partBytes: 1 << 30, createWorker: () => new FakeWorker() }).prepare({ meshes: layers(40, 200), cellSize: 1, ground: false });
    expect(prep.grids.map((g) => Array.from(g.centroids))).toEqual(ref.grids.map((g) => Array.from(g.centroids)));
    pool.dispose();
  });

  it("the first draw of a prepared result sends only the values, not the grids", async () => {
    const posted: ToWorker[] = [];
    const mk = () => { const w = new FakeWorker(); const p = w.postMessage.bind(w); w.postMessage = (m: ToWorker) => { posted.push(m); p(m); }; return w; };
    const pool = new SunHoursPool({ workers: 2, createWorker: mk });
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(10, 10, 12).translate(0, 0, 6)));
    const prep = await pool.prepare({ meshes: collectMeshInputs(root), cellSize: 1, ground: true });
    const { sun } = scene();
    const values = [];
    for (const g of prep.grids) values.push(await pool.run({ points: g.centroids, normals: g.normals, sun, twoSided: g.kind !== "ground" }));
    const drawn = await pool.draw(prep.grids, values, true);
    const draws = posted.filter((m) => m.type === "call") as { args: { grids?: unknown } }[];
    expect(draws.map((m) => !!m.args.grids)).toEqual([false]);
    for (let i = 0; i < prep.grids.length; i++) {
      expect(Array.from(drawn[i].value)).toEqual(Array.from(gridVertexValues(prep.grids[i], values[i], true)));
      expect(Array.from(drawn[i].position)).toEqual(Array.from(gridGeometry(prep.grids[i], true).getAttribute("position").array));
    }
    pool.dispose();
  });

  it("caps the workers by context size and frees them on release()", async () => {
    const { workerLimit } = await import("../src/analysis/pool");
    expect(workerLimit(15, 5_000_000)).toBe(4); // 5M triangles x 90 B = 450 MB per worker, 2 GB in all
    expect(workerLimit(15, 500_000)).toBe(15);
    expect(workerLimit(15, 50_000_000)).toBe(1);
    const made: FakeWorker[] = [];
    const meshes = layers(10, 100); // 1000 blocker triangles
    const pool = new SunHoursPool({ workers: 6, contextBudget: 2 * 1000 * 90, createWorker: () => { const w = new FakeWorker(); made.push(w); return w; } });
    const prep = await pool.prepare({ meshes, cellSize: 1, ground: false });
    expect(pool.workerCount).toBe(2);
    const { sun } = scene();
    const g = prep.grids[0];
    const hours = await pool.run({ points: g.centroids, normals: g.normals, sun });
    const one = new SunHoursPool({ workers: 1, createWorker: () => new FakeWorker() });
    await one.prepare({ meshes: layers(10, 100), cellSize: 1, ground: false });
    expect(Array.from(hours)).toEqual(Array.from(await one.run({ points: g.centroids, normals: g.normals, sun })));
    await pool.release();
    expect(pool.workerCount).toBe(0);
    expect(made.every((w) => w.terminated)).toBe(true);
    one.dispose();
  });

  it("keeps no copy of the context on the UI thread; a worker made after a cancel gets it from a new prepare", async () => {
    const posted: ToWorker[] = [];
    const mk = () => { const w = new FakeWorker(); const p = w.postMessage.bind(w); w.postMessage = (m: ToWorker) => { posted.push(m); p(m); }; return w; };
    const pool = new SunHoursPool({ workers: 2, createWorker: mk });
    const meshes = layers(10, 50);
    const prep = await pool.prepare({ meshes, cellSize: 1, ground: false });
    expect((pool as unknown as Record<string, unknown>).contextCopy).toBeUndefined();
    const { sun } = scene();
    const g = prep.grids[0];
    const first = await pool.run({ points: g.centroids, normals: g.normals, sun });
    const ac = new AbortController();
    await expect(pool.run({ points: g.centroids, normals: g.normals, sun }, { signal: ac.signal, chunkSize: 5, onProgress: () => ac.abort() })).rejects.toThrow();
    const n = posted.filter((m) => m.type === "prepare").length;
    const again = await pool.run({ points: g.centroids, normals: g.normals, sun });
    expect(posted.filter((m) => m.type === "prepare").length).toBe(n + 1);
    expect(Array.from(again)).toEqual(Array.from(first));
    pool.dispose();
  });
});
