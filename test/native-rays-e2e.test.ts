/** Native rays end to end: NativeRays -> callCore -> mocked Tauri IPC that mirrors core.rs (context ids, blobs, "superseded", "context out of date") -> the real noor-core CLI. Catches the core_set_context answer bug of the N1 review, which no other test sends through src/native (re-review N-k). */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, expect, it, vi } from "vitest";
import * as THREE from "three";
import { MeshBVH, SAH, CENTER } from "three-mesh-bvh";
import { decodeWire, encodeWire } from "../src/native/wire";
import { blockCity } from "./perf/generators";
import { groundGrid } from "../src/analysis/grid";
import { sunVectors } from "../src/analysis/sunvectors";
import { computeSunHours, packOccluder } from "../src/analysis/sunhours";
import { DEFAULT_SITE } from "../src/site";
import { CLI, HAVE_CLI, noteSkip } from "./core-cli";

const dir = mkdtempSync(join(tmpdir(), "rr-e2e-"));
let n = 0;
const cli = (buf: Uint8Array) => { const i = join(dir, `i${n}`), o = join(dir, `o${n++}`); writeFileSync(i, buf); execFileSync(CLI, ["run", i, o]); const b = readFileSync(o); return new Uint8Array(b.buffer, b.byteOffset, b.byteLength); };
// core.rs state, mirrored
const st = { seq: 0, latest: 0, installed: null as null | { id: number; pos: Float32Array } };
const blobs = new Map<string, Uint8Array>();
const log: string[] = [];
let delaySet = 0;
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args?: any, opts?: { headers?: Record<string, string> }) => {
    log.push(cmd);
    await new Promise((r) => setTimeout(r, 0));
    const h = opts?.headers ?? {};
    const body = () => { if (h["noor-blob"]) { const b = blobs.get(h["noor-blob"])!; blobs.delete(h["noor-blob"]); return b; } return args as Uint8Array; };
    const respond = (out: Uint8Array) => { if (out.length <= 8 << 20) return out.slice().buffer; const id = "r" + n++; blobs.set(id, out); return encodeWire({ blobId: id, length: out.length }, {}).slice().buffer; };
    switch (cmd) {
      case "core_info": return { version: "t", threads: 2, wire: "NCB1" };
      case "core_blob_write": { let b = blobs.get(h["noor-blob"]); if (!b) blobs.set(h["noor-blob"], (b = new Uint8Array(+h["noor-total"]))); b.set(args, +h["noor-offset"]); return null; }
      case "core_blob_read": return blobs.get(args.blobId)!.slice(args.offset, args.offset + args.length).buffer;
      case "core_blob_free": blobs.delete(args.blobId); return null;
      case "core_cancel": return null;
      case "core_clear_context": if (st.installed && (args.contextId === undefined || st.installed.id === args.contextId)) st.installed = null; return null;
      case "core_set_context": {
        const d = decodeWire(body()); const id = ++st.seq; st.installed = null; st.latest = id;
        if (delaySet) await new Promise((r) => setTimeout(r, delaySet));
        if (st.latest !== id) throw "superseded by a newer context";
        st.installed = { id, pos: (d.arrays.positions as Float32Array).slice() };
        return encodeWire({ contextId: id, triangles: d.arrays.positions.length / 9, maxAbs: 0, seconds: 0 }, {}).slice().buffer;
      }
      case "core_sun_hours": {
        const d = decodeWire(body()); const want = d.meta.contextId;
        if (!st.installed || st.installed.id !== want) throw "context out of date";
        const out = cli(encodeWire({ ...d.meta, op: "sunHours" }, { ...d.arrays, positions: st.installed.pos }));
        return respond(out);
      }
      default: throw new Error("unexpected " + cmd);
    }
  },
}));
beforeAll(() => { (globalThis as any).window = { __TAURI_INTERNALS__: {} }; noteSkip("native-rays-e2e"); });

function soupOf(tris: number, seed: number) {
  const soup = blockCity(tris, seed);
  const flat = new Float32Array(soup.index.length * 3);
  for (let i = 0; i < soup.index.length; i++) flat.set(soup.position.subarray(3 * soup.index[i], 3 * soup.index[i] + 3), 3 * i);
  return flat;
}
it.skipIf(!HAVE_CLI)("native rays run end to end through src/native and match TS; another pool's context is never used", async () => {
  const { NativeRays } = await import("../src/native/analysis");
  const flat = soupOf(260_000, 1); // 9.4 MB: upload in pieces
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(flat, 3));
  const bvh = new MeshBVH(g, { strategy: CENTER, targetLeafSize: 8, verbose: false });
  const box = new THREE.Box3().setFromBufferAttribute(g.getAttribute("position") as THREE.BufferAttribute);
  const grid = groundGrid(box, Math.sqrt(((box.max.x - box.min.x) * (box.max.y - box.min.y)) / 2_500_000), { z: box.min.z });
  const sun = sunVectors(DEFAULT_SITE, { startMonth: 12, startDay: 21, endMonth: 12, endDay: 21, timestep: 1 });
  const a = new NativeRays();
  a.setContext(1, flat);
  const r = await a.sunHours(1, { points: grid.centroids, normals: grid.normals, sun, twoSided: false }, {});
  expect(r).not.toBeNull();
  const ts = computeSunHours(grid.centroids, grid.normals, sun, packOccluder(bvh), { twoSided: false });
  expect(r!.hours.length).toBe(ts.length);
  expect(Array.from(r!.hours).every((v, i) => v === ts[i])).toBe(true);
  expect(log).toContain("core_set_context");
  // S2: a second pool installs its own context; pool A must not cast against it.
  const b = new NativeRays();
  b.setContext(1, soupOf(3000, 9));
  const rb = await b.sunHours(1, { points: grid.centroids.subarray(0, 300), normals: grid.normals.subarray(0, 300), sun, twoSided: false }, {});
  expect(rb).not.toBeNull();
  const ra = await a.sunHours(1, { points: grid.centroids.subarray(0, 300), normals: grid.normals.subarray(0, 300), sun, twoSided: false }, {});
  expect(ra).toBeNull(); // falls back to the workers
  // Out-of-order builds: the older one finishing later is dropped.
  delaySet = 30;
  const c = new NativeRays(), d2 = new NativeRays();
  c.setContext(5, soupOf(3000, 3)); await new Promise((r) => setTimeout(r, 5)); d2.setContext(5, soupOf(3000, 4));
  const rc = await c.sunHours(5, { points: grid.centroids.subarray(0, 30), normals: grid.normals.subarray(0, 30), sun }, {});
  const rd = await d2.sunHours(5, { points: grid.centroids.subarray(0, 30), normals: grid.normals.subarray(0, 30), sun }, {});
  expect(rc).toBeNull(); expect(rd).not.toBeNull();
  expect(blobs.size).toBe(0);
}, 300_000);
