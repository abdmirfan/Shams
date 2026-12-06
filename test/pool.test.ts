import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { SunHoursPool, type WorkerLike } from "../src/analysis/pool";
import { createWorkerHandler } from "../src/analysis/worker-core";
import type { FromWorker, ToWorker } from "../src/analysis/protocol";
import { buildContext } from "../src/analysis/context";
import { groundGrid } from "../src/analysis/grid";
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
