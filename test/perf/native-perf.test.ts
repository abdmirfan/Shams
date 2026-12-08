/**
 * TypeScript vs native core timings on the test/perf models (stage N1,
 * docs/native-core.md). Skipped unless NOOR_PERF=1 and the CLI is built:
 *   cd src-tauri && cargo build --release -p noor-core
 *   NOOR_PERF=1 npx vitest run test/perf/native-perf.test.ts --testTimeout=0
 * Rust times are the core's own (meta.seconds: no file I/O). Results must
 * be identical, which is checked too.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { CENTER, MeshBVH, SAH } from "three-mesh-bvh";
import { decodeWire, encodeWire, type WireArray } from "../../src/native/wire";
import { blockCity, hospital, soupToObj, type Soup } from "./generators";
import { parseModel } from "../../src/import/parse";
import { prepareLayers } from "../../src/import/split";
import { groundGrid } from "../../src/analysis/grid";
import { sunVectors } from "../../src/analysis/sunvectors";
import { computeSunHours, packOccluder } from "../../src/analysis/sunhours";

const CLI = process.env.NOOR_CORE_CLI ?? join(__dirname, "../../src-tauri/target/release/noor-core-cli");
const ON = process.env.NOOR_PERF === "1" && existsSync(CLI);
const SITE = { lat: 33.3152, lon: 44.3661, tz: 3 };
const dir = ON ? mkdtempSync(join(tmpdir(), "noor-perf-")) : "";
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

function core(threads: number, meta: Record<string, unknown>, arrays: Record<string, WireArray>) {
  writeFileSync(join(dir, "in.ncb"), encodeWire(meta, arrays));
  execFileSync(CLI, ["run", join(dir, "in.ncb"), join(dir, "out.ncb")], { env: { ...process.env, NOOR_CORE_THREADS: String(threads) } });
  const b = readFileSync(join(dir, "out.ncb"));
  return decodeWire(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
}
const flat = (s: Soup) => {
  const f = new Float32Array(s.index.length * 3);
  for (let i = 0; i < s.index.length; i++) f.set(s.position.subarray(3 * s.index[i], 3 * s.index[i] + 3), 3 * i);
  return f;
};
const row = (r: Record<string, unknown>) => process.stdout.write(JSON.stringify(r) + "\n");
const time = <T>(f: () => T): [T, number] => { const t0 = performance.now(); const r = f(); return [r, (performance.now() - t0) / 1000]; };
const ALL = Math.max(1, (globalThis.navigator?.hardwareConcurrency ?? 4) - 1);

describe.skipIf(!ON)("native core performance", () => {
  it("block city 500k: context BVH and sun hours, TS vs Rust", () => {
    const pos = flat(blockCity(500_000));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos.slice(), 3));
    const [bvh, tsBuild] = time(() => new MeshBVH(g, { strategy: SAH, targetLeafSize: 8, verbose: false }));
    for (const t of [1, ALL]) {
      const r = core(t, { op: "bvh", strategy: "sah", leafSize: 8 }, { positions: pos });
      row({ model: "city500k", stage: "context BVH (SAH)", tsS: +tsBuild.toFixed(3), rustS: +r.meta.seconds.toFixed(3), threads: t });
    }
    const occ = packOccluder(bvh);
    const box = new THREE.Box3().setFromBufferAttribute(g.getAttribute("position") as THREE.BufferAttribute);
    const grid = groundGrid(box, Math.sqrt(((box.max.x - box.min.x) * (box.max.y - box.min.y)) / 100_000), { z: box.min.z });
    const periods = [
      ["21 Dec 15 min", { startMonth: 12, startDay: 21, endMonth: 12, endDay: 21, timestep: 4 }, grid.count],
      ["21 Jun 15 min", { startMonth: 6, startDay: 21, endMonth: 6, endDay: 21, timestep: 4 }, grid.count],
      ["year hourly", { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, timestep: 1 }, 10_000],
    ] as const;
    for (const [label, period, cells] of periods) {
      const sun = sunVectors(SITE, period);
      const pts = grid.centroids.subarray(0, 3 * cells), nrm = grid.normals.subarray(0, 3 * cells);
      const [ts, tsS] = time(() => computeSunHours(pts, nrm, sun, occ, { twoSided: false }));
      for (const t of [1, ALL]) {
        const r = core(t, { op: "sunHours", twoSided: false, strategy: "sah" }, { positions: pos, points: pts, normals: nrm, sun: sun.vectors.subarray(0, 3 * sun.count), weights: sun.weights.subarray(0, sun.count) });
        expect(Array.from(r.arrays.hours)).toEqual(Array.from(ts));
        row({ model: "city500k", stage: `sun hours ${label}`, cells, sunVectors: sun.count, rays: r.meta.rays, tsS: +tsS.toFixed(3), rustS: +r.meta.seconds.toFixed(3), threads: t, rustMraysPerS: +(r.meta.rays / r.meta.seconds / 1e6).toFixed(2), tsMraysPerS: +(r.meta.rays / tsS / 1e6).toFixed(2) });
      }
    }
  });

  it("import: city 500k OBJ and hospital 5M binary STL, TS vs Rust (time, memory)", async () => {
    const env = { rhino: () => Promise.reject(new Error("-")), ifc: () => Promise.reject(new Error("-")) };
    const stl = (pos: Float32Array) => {
      const n = pos.length / 9, b = new Uint8Array(84 + 50 * n), dv = new DataView(b.buffer);
      dv.setUint32(80, n, true);
      for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) dv.setFloat32(84 + 50 * t + 12 + 4 * k, pos[9 * t + k], true);
      return b;
    };
    const cases: [string, string, () => Uint8Array][] = [
      ["city500k", "city.obj", () => new TextEncoder().encode(soupToObj(blockCity(500_000)))],
      ["hospital5M", "hospital.stl", () => stl(flat(hospital(5_000_000)))],
    ];
    for (const [model, name, make] of cases) {
      const bytes = make();
      const m0 = process.memoryUsage();
      const t0 = performance.now();
      const parsed = await parseModel({ name, bytes }, env);
      const t1 = performance.now();
      prepareLayers(parsed);
      const t2 = performance.now();
      const m1 = process.memoryUsage();
      const tsTris = parsed.report.triangles;
      writeFileSync(join(dir, "imp.ncb"), encodeWire({ op: "import", name }, { file: bytes }));
      for (const t of [1, ALL]) {
        const p = spawnSync(CLI, ["run", join(dir, "imp.ncb"), join(dir, "imp-out.ncb")], { env: { ...process.env, NOOR_CORE_THREADS: String(t) } });
        expect(p.status).toBe(0);
        const rss = +(/peakRssMB (\d+)/.exec(String(p.stderr))?.[1] ?? 0);
        const b = readFileSync(join(dir, "imp-out.ncb"));
        const r = decodeWire(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
        expect((r.meta.report as { triangles: number }).triangles).toBe(tsTris);
        row({ model, stage: "import (parse+merge+edges+split+BVH)", fileMB: +(bytes.length / 1048576).toFixed(1), tsParseS: +((t1 - t0) / 1000).toFixed(2), tsSplitBvhS: +((t2 - t1) / 1000).toFixed(2), tsS: +((t2 - t0) / 1000).toFixed(2), tsHeapGrowthMB: Math.round((m1.heapUsed + m1.arrayBuffers - m0.heapUsed - m0.arrayBuffers) / 1048576), rustS: +(r.meta.seconds as number).toFixed(2), rustPeakRssMB: rss, threads: t, rustStages: Object.fromEntries((r.meta.timings as [string, number][]).map(([k, v]) => [k, +v.toFixed(2)])) });
      }
    }
  });

  it("hospital 5M: context BVH (CENTER), TS vs Rust", () => {
    const pos = flat(hospital(5_000_000));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos.slice(), 3));
    const [, tsBuild] = time(() => new MeshBVH(g, { strategy: CENTER, targetLeafSize: 8, verbose: false }));
    for (const t of [1, ALL]) {
      const r = core(t, { op: "bvh", strategy: "center", leafSize: 8 }, { positions: pos });
      row({ model: "hospital5M", stage: "context BVH (CENTER)", tsS: +tsBuild.toFixed(3), rustS: +r.meta.seconds.toFixed(3), threads: t });
    }
    const r = core(ALL, { op: "bvh", strategy: "sah", leafSize: 8 }, { positions: pos });
    row({ model: "hospital5M", stage: "context BVH (SAH, Rust only)", rustS: +r.meta.seconds.toFixed(3), threads: ALL });
  });
});
