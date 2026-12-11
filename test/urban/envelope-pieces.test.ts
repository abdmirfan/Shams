/**
 * Envelope setup in pieces (review S4) and the release of the workers' tables (review S6).
 * The setup's triangle arrays used to be structured-cloned whole to every worker (255 MB at the
 * budget's edge: ~250 ms on the UI thread per worker). They now go in pieces of at most 4 MB, one
 * piece to every worker per task, and the tables are freed after the run.
 */
import { describe, expect, it } from "vitest";
import { SunHoursPool, type WorkerLike } from "../../src/analysis/pool";
import { CALLS, createWorkerHandler } from "../../src/analysis/worker-core";
import type { FromWorker, ToWorker } from "../../src/analysis/protocol";
import { ENVELOPE_PIECE_BYTES, runEnvelope } from "../../src/urban/envelope";

/** Bytes of the distinct buffers of typed arrays in a value. */
function bytesOf(v: unknown, seen = new Set<ArrayBufferLike>(), depth = 0): number {
  if (ArrayBuffer.isView(v)) { if (seen.has(v.buffer)) return 0; seen.add(v.buffer); return v.buffer.byteLength; }
  let n = 0;
  if (v && typeof v === "object" && depth < 6) for (const x of Object.values(v)) n += bytesOf(x, seen, depth + 1);
  return n;
}

class CountingWorker implements WorkerLike {
  onmessage: ((ev: { data: FromWorker }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  terminated = false;
  static maxPost = 0;
  static maxTask = 0;
  static task = 0;
  static calls: string[] = [];
  private handle = createWorkerHandler((msg) => { const data = structuredClone(msg); setTimeout(() => { if (!this.terminated) this.onmessage?.({ data }); }, 0); });
  postMessage(msg: ToWorker): void {
    const m = msg as unknown as { type: string; fn?: string; args?: unknown };
    if (m.type === "call") {
      CountingWorker.calls.push(m.fn!);
      if (m.fn !== "envelopeChunk") {
        const b = bytesOf(m.args);
        CountingWorker.maxPost = Math.max(CountingWorker.maxPost, b);
        if (CountingWorker.task === 0) setTimeout(() => { CountingWorker.task = 0; }, 0);
        CountingWorker.task += b;
        CountingWorker.maxTask = Math.max(CountingWorker.maxTask, CountingWorker.task);
      }
    }
    const data = structuredClone(msg);
    setTimeout(() => { if (!this.terminated) this.handle(data); }, 0);
  }
  terminate(): void { this.terminated = true; }
  static reset() { this.maxPost = 0; this.maxTask = 0; this.task = 0; this.calls = []; }
}

const rad = Math.PI / 180;
const sun = (az: number, alt: number) => [Math.sin(az * rad) * Math.cos(alt * rad), Math.cos(az * rad) * Math.cos(alt * rad), Math.sin(alt * rad)];
const SUNS = Float32Array.from([...sun(150, 25), ...sun(180, 33), ...sun(210, 25)]);
const POLY = [-10, -10, 10, -10, 10, 10, -10, 10];

/** n triangles: a few walls near the site, the rest far away (pruned per sun, but still sent). */
function context(n: number, seed: number, south = false): Float32Array {
  let s = seed;
  const r = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const T = new Float32Array(9 * n);
  for (let k = 0; k < n; k++) {
    const near = k < 200;
    const cx = near ? -30 + 60 * r() : 2000 + 500 * r(), cy = near ? (south ? -42 : 12) + 30 * r() : 2000 + 500 * r(), h = 3 + 15 * r();
    T.set([cx, cy, 0, cx + 2, cy + r(), 0, cx + 1, cy, h], 9 * k);
  }
  return T;
}

describe("envelope setup in pieces (review S4)", () => {
  it("small pieces: same heights as one inline setup, distinct and shared arrays; tables released after the run", async () => {
    const pool = new SunHoursPool({ workers: 3, createWorker: () => new CountingWorker() });
    const R = context(3000, 1), O = context(2500, 2, true);
    const base = { pool, polygon: POLY, spacing: 1, baseZ: 0, suns: SUNS, maxHeight: 30 };
    const inline = await runEnvelope({ ...base, protectedTris: R, obstacleTris: O, pieceBytes: 1 << 30 });
    CountingWorker.reset();
    const pieces = await runEnvelope({ ...base, protectedTris: R, obstacleTris: O, pieceBytes: 40_000 });
    expect(CountingWorker.calls.filter((c) => c === "envelopePiece").length).toBeGreaterThan(3 * 4);
    expect(CountingWorker.maxPost).toBeLessThanOrEqual(40_000);
    expect(Array.from(pieces.rights)).toEqual(Array.from(inline.rights));
    expect(Array.from(pieces.collection)).toEqual(Array.from(inline.collection));
    expect(Array.from(pieces.rightsSun)).toEqual(Array.from(inline.rightsSun));
    expect(Math.max(...pieces.rights)).toBeGreaterThan(0);
    expect(Math.max(...pieces.collection)).toBeGreaterThan(0);
    // The same array for both sets goes once.
    CountingWorker.reset();
    const same = await runEnvelope({ ...base, protectedTris: R, obstacleTris: R, pieceBytes: 40_000 });
    const sameInline = await runEnvelope({ ...base, protectedTris: R, obstacleTris: R, pieceBytes: 1 << 30 });
    expect(Array.from(same.rights)).toEqual(Array.from(sameInline.rights));
    // Released: the worker has no tables for any run now.
    expect(() => CALLS.envelopeChunk({ key: 1, points: new Float64Array(2) })).toThrow(/not in this worker/);
    expect(CountingWorker.calls.at(-1)).toBe("envelopeRelease");
    pool.dispose();
  }, 60_000);

  it("default pieces: no message over 4 MB and no task over ~8 MB for a 10 MB context and 3 workers", async () => {
    const pool = new SunHoursPool({ workers: 3, createWorker: () => new CountingWorker() });
    const R = context(290_000, 3); // 10.4 MB
    CountingWorker.reset();
    const r = await runEnvelope({ pool, polygon: POLY, spacing: 2, baseZ: 0, suns: SUNS, maxHeight: 30, protectedTris: R, obstacleTris: new Float32Array(0) });
    expect(R.byteLength).toBeGreaterThan(10e6);
    expect(CountingWorker.maxPost).toBeLessThanOrEqual(ENVELOPE_PIECE_BYTES);
    expect(CountingWorker.maxTask).toBeLessThanOrEqual(8.5 * 2 ** 20);
    expect(Math.max(...r.rights)).toBeGreaterThan(0);
    pool.dispose();
  }, 120_000);

  it("a cancel during the pieces stops the run", async () => {
    const pool = new SunHoursPool({ workers: 2, createWorker: () => new CountingWorker() });
    const ctrl = new AbortController();
    const p = runEnvelope({ pool, polygon: POLY, spacing: 1, baseZ: 0, suns: SUNS, maxHeight: 30, protectedTris: context(5000, 4), obstacleTris: new Float32Array(0), pieceBytes: 40_000, signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 0);
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    pool.dispose();
  });
});

describe("envelope mesh at the 250 000-point cap (review S5)", () => {
  it("every loop yields: no slice near 100 ms; vertices, colours and skirts as before", async () => {
    const { envelopeMesh } = await import("../../src/ui/analyses/envelopecore");
    const { Slicer } = await import("../../src/ui/analyses/urbancommon");
    const { siteLattice } = await import("../../src/urban/envelope");
    const lat = siteLattice([0, 0, 500, 0, 500, 500, 0, 500], 1);
    expect(lat.count).toBe(250_000);
    const heights = new Float32Array(lat.count).map((_, i) => (i % 97) / 10);
    const sl = new Slicer();
    const t0 = performance.now();
    const m = await envelopeMesh(lat, heights, 2, 10, "original", sl);
    sl.finish();
    const total = performance.now() - t0;
    process.stderr.write(`envelopeMesh 250k: ${total.toFixed(0)} ms in all, longest slice ${sl.maxMs.toFixed(0)} ms\n`);
    expect(sl.maxMs).toBeLessThan(60);
    const boundary = 4 * 500 - 4;
    expect(m.positions.length).toBe(3 * (250_000 + boundary));
    expect(m.colors.length).toBe(m.positions.length);
    expect(m.indices.length).toBe(3 * (2 * 499 * 499 + 2 * 4 * 499));
    expect(m.positions[2]).toBeCloseTo(2 + heights[0], 5);
    expect(m.positions.buffer.byteLength).toBe(m.positions.length * 4);
  }, 60_000);
});
