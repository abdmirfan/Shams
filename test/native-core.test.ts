/**
 * The native core (src-tauri/noor-core) against the TypeScript reference
 * (stage N1, docs/native-core.md). Both run on the same inputs; results
 * must be identical (BVH node bytes, sun hours, visibility bits, footprint
 * flags) unless a tolerance is stated.
 *
 * Needs the CLI built:  cd src-tauri && cargo build --release -p noor-core
 * (or NOOR_CORE_CLI=<path>). Skipped when it is missing.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { CENTER, MeshBVH, SAH } from "three-mesh-bvh";
import { decodeWire, encodeWire, type WireArray } from "../src/native/wire";
import { blockCity, hospital } from "./perf/generators";
import { parseObjText } from "../src/import/pipeline";
import { prepareLayers } from "../src/import/split";
import { buildModel } from "../src/import/importer";
import { collectMeshInputs, prepareAnalysis } from "../src/analysis/prepare";
import { insideFootprint } from "../src/analysis/context";
import { groundGrid } from "../src/analysis/grid";
import { sunVectors } from "../src/analysis/sunvectors";
import { computeSunHours, packOccluder } from "../src/analysis/sunhours";
import { computeVisibility, radiationDirections } from "../src/analysis/radiation";
import { skyPatches } from "../src/analysis/sky";
import { DEFAULT_SITE } from "../src/site";
import { CLI, HAVE_CLI, noteSkip } from "./core-cli";

const HAVE = HAVE_CLI;
noteSkip("native core vs TypeScript");
const SITE = { lat: DEFAULT_SITE.lat, lon: DEFAULT_SITE.lon, tz: DEFAULT_SITE.tz };
const dir = HAVE ? mkdtempSync(join(tmpdir(), "noor-core-")) : "";
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

let seq = 0;
/** Runs one ops.rs job in the CLI. */
function core(meta: Record<string, unknown>, arrays: Record<string, WireArray | null | undefined>) {
  const n = seq++;
  const inp = join(dir, `in${n}.ncb`), out = join(dir, `out${n}.ncb`);
  writeFileSync(inp, encodeWire(meta, arrays));
  execFileSync(CLI, ["run", inp, out], { stdio: ["ignore", "ignore", "pipe"] });
  const buf = readFileSync(out);
  return decodeWire(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
}

/** World-space blockers + grids of a model as the app builds them (prepare.ts). */
function prepared(text: string, name: string, cellSize: number) {
  const parsed = parseObjText(text, name);
  prepareLayers(parsed);
  const { root } = buildModel(parsed);
  return prepareAnalysis({ meshes: collectMeshInputs(root), cellSize, ground: true });
}

const EXAMPLES = ["01_baghdad_detached_villa", "02_baghdad_courtyard_row_house", "03_baghdad_contemporary_shanasheel"];
const exampleText = (n: string) => readFileSync(join(__dirname, "../examples", `${n}.obj`), "utf8");

function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

describe.skipIf(!HAVE)("native core vs TypeScript", () => {
  it("synthetic models are generated identically", () => {
    for (const [model, tris, seed, ts] of [["city", 60_000, 1, blockCity(60_000, 1)], ["hospital", 120_000, 2, hospital(120_000, 2)]] as const) {
      const r = core({ op: "gen", model, triangles: tris, seed }, {});
      expect(sameBytes(new Uint8Array(r.arrays.positions.buffer, r.arrays.positions.byteOffset, r.arrays.positions.byteLength), new Uint8Array(ts.position.buffer, ts.position.byteOffset, ts.position.byteLength))).toBe(true);
      expect(Array.from(r.arrays.index)).toEqual(Array.from(ts.index));
    }
  });

  it("Math.hypot port matches V8 bit for bit", () => {
    const xyz = new Float64Array(3 * 20000);
    let s = 12345;
    const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    for (let i = 0; i < xyz.length; i++) xyz[i] = (rnd() - 0.5) * 10 ** Math.floor(rnd() * 12 - 6);
    const r = core({ op: "hypot" }, { xyz });
    const h = r.arrays.hypot as Float64Array;
    let diff = 0;
    for (let i = 0; i < h.length; i++) if (h[i] !== Math.hypot(xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2])) diff++;
    expect(diff).toBe(0);
  });

  it("BVH nodes are byte-identical to three-mesh-bvh (SAH and CENTER, indexed and not, indirect)", () => {
    const soups = [blockCity(30_000, 3), hospital(60_000, 4)];
    for (const soup of soups) {
      for (const [strategy, name] of [[SAH, "sah"], [CENTER, "center"]] as const) {
        for (const leaf of [8, 10]) {
          // Non-indexed geometry (buildContext merges to triangle soup).
          const flat = new Float32Array(soup.index.length * 3);
          for (let i = 0; i < soup.index.length; i++) flat.set(soup.position.subarray(3 * soup.index[i], 3 * soup.index[i] + 3), 3 * i);
          const g = new THREE.BufferGeometry();
          g.setAttribute("position", new THREE.BufferAttribute(flat, 3));
          const ts = new MeshBVH(g, { strategy, targetLeafSize: leaf, verbose: false });
          const tsRoot = new Uint8Array(MeshBVH.serialize(ts).roots[0]);
          const r = core({ op: "bvh", strategy: name, leafSize: leaf }, { positions: flat });
          const nodes = r.arrays.nodes as Uint32Array;
          expect(sameBytes(new Uint8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), tsRoot)).toBe(true);
          const idx = g.getIndex()!.array;
          const order = r.arrays.order as Uint32Array;
          for (let s2 = 0; s2 < order.length; s2++) expect(idx[3 * s2] / 3).toBe(order[s2]);
          // Indexed + indirect (the layer picking BVH of split.ts).
          const gi = new THREE.BufferGeometry();
          gi.setAttribute("position", new THREE.BufferAttribute(soup.position, 3));
          gi.setIndex(new THREE.BufferAttribute(soup.index, 1));
          const ti = new MeshBVH(gi, { strategy, targetLeafSize: leaf, indirect: true, verbose: false });
          const si = MeshBVH.serialize(ti);
          const ri = core({ op: "bvh", strategy: name, leafSize: leaf }, { positions: soup.position, index: soup.index });
          const ni = ri.arrays.nodes as Uint32Array;
          expect(sameBytes(new Uint8Array(ni.buffer, ni.byteOffset, ni.byteLength), new Uint8Array(si.roots[0]))).toBe(true);
          expect(Array.from(ri.arrays.order)).toEqual(Array.from(si.indirectBuffer!));
        }
      }
    }
  }, 120_000);

  for (const name of EXAMPLES) {
    it(`example ${name}: BVH, sun hours, visibility and footprint identical`, () => {
      const prep = prepared(exampleText(name), `${name}.obj`, 0.5);
      const positions = prep.bvh!.geometry.getAttribute("position").array as Float32Array;
      const tsRoot = new Uint8Array(MeshBVH.serialize(prep.bvh!).roots[0]);
      const rb = core({ op: "bvh", strategy: positions.length / 9 > 1e6 ? "center" : "sah", leafSize: 8 }, { positions });
      const nodes = rb.arrays.nodes as Uint32Array;
      expect(sameBytes(new Uint8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), tsRoot)).toBe(true);

      const occ = packOccluder(prep.bvh);
      const periods = [
        { startMonth: 12, startDay: 21, endMonth: 12, endDay: 21, timestep: 4 },
        { startMonth: 6, startDay: 21, endMonth: 6, endDay: 21, timestep: 4 },
        { startMonth: 3, startDay: 1, endMonth: 3, endDay: 31, timestep: 1 },
      ];
      for (const grid of prep.grids) {
        const twoSided = grid.kind !== "ground";
        for (const p of periods) {
          const sun = sunVectors(SITE, p);
          const ts = computeSunHours(grid.centroids, grid.normals, sun, occ, { twoSided });
          const r = core({ op: "sunHours", twoSided }, {
            positions, points: grid.centroids, normals: grid.normals,
            sun: sun.vectors.subarray(0, 3 * sun.count), weights: sun.weights.subarray(0, sun.count),
          });
          const rs = r.arrays.hours as Float32Array;
          let diff = 0;
          for (let i = 0; i < ts.length; i++) if (ts[i] !== rs[i]) diff++;
          expect(diff).toBe(0);
        }
        const dirs = radiationDirections(skyPatches(1), 0);
        const tv = computeVisibility(grid.centroids, grid.normals, dirs, occ, { twoSided });
        const rv = core({ op: "visibility", twoSided }, { positions, points: grid.centroids, normals: grid.normals, dirs: dirs.vectors });
        expect(Array.from(rv.arrays.bits)).toEqual(Array.from(tv));
      }
      // Footprint test on a raw ground grid (before cells inside buildings are dropped).
      const box = new THREE.Box3().setFromBufferAttribute(prep.bvh!.geometry.getAttribute("position") as THREE.BufferAttribute);
      const ground = groundGrid(box, 0.5, { z: box.min.z });
      const tf = insideFootprint(prep.bvh!, ground.centroids);
      const rf = core({ op: "footprint" }, { positions, centroids: ground.centroids });
      expect(Array.from(rf.arrays.inside, (v) => v === 1)).toEqual(tf);
    }, 120_000);
  }

  it("non-finite cells and a shared maxAbs: same sun hours, visibility and ray offset (review S3, N1)", () => {
    // A 4 x 4 m roof 3 m up; three cells under it, the middle one NaN; the sun overhead.
    const roof = new THREE.PlaneGeometry(4, 4).translate(0, 0, 3).toNonIndexed();
    const positions = roof.getAttribute("position").array as Float32Array;
    const bvh = new MeshBVH(roof, { strategy: SAH, targetLeafSize: 8, verbose: false });
    const points = new Float32Array([-1, 0, 0, NaN, 0, 0, 1, 0, 0]);
    const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const sun = { count: 1, vectors: new Float32Array([0, 0, 1]), weights: new Float32Array([1]) };
    for (const maxAbs of [undefined, 3e5]) {
      const stats: { rays: number; offset?: number } = { rays: 0 };
      const ts = computeSunHours(points, normals, sun, packOccluder(bvh), { maxAbs, stats });
      expect(Array.from(ts)).toEqual([0, 1, 0]);
      const r = core({ op: "sunHours", ...(maxAbs ? { maxAbs } : {}) }, { positions, points, normals, sun: sun.vectors, weights: sun.weights });
      expect(Array.from(r.arrays.hours)).toEqual(Array.from(ts));
      expect(r.meta.offset).toBe(stats.offset);
      const dirs = { count: 1, vectors: sun.vectors };
      const vstats: { rays: number; offset?: number } = { rays: 0 };
      const tv = computeVisibility(points, normals, dirs, packOccluder(bvh), { maxAbs, stats: vstats });
      const rv = core({ op: "visibility", ...(maxAbs ? { maxAbs } : {}) }, { positions, points, normals, dirs: dirs.vectors });
      expect(Array.from(rv.arrays.bits)).toEqual(Array.from(tv));
      expect(rv.meta.offset).toBe(vstats.offset);
    }
    // The core refuses a context with a non-finite blocker (the pool then uses its workers).
    const bad = positions.slice();
    bad[0] = NaN;
    expect(() => core({ op: "sunHours" }, { positions: bad, points, normals, sun: sun.vectors, weights: sun.weights })).toThrow();
  });

  it("block city 60k: sun hours identical on a 20k-cell ground grid", () => {
    const soup = blockCity(60_000, 1);
    const flat = new Float32Array(soup.index.length * 3);
    for (let i = 0; i < soup.index.length; i++) flat.set(soup.position.subarray(3 * soup.index[i], 3 * soup.index[i] + 3), 3 * i);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(flat, 3));
    const bvh = new MeshBVH(g, { strategy: SAH, targetLeafSize: 8, verbose: false });
    const box = new THREE.Box3().setFromBufferAttribute(g.getAttribute("position") as THREE.BufferAttribute);
    const cell = Math.sqrt(((box.max.x - box.min.x) * (box.max.y - box.min.y)) / 20_000);
    const grid = groundGrid(box, cell, { z: box.min.z });
    const sun = sunVectors(SITE, { startMonth: 12, startDay: 21, endMonth: 12, endDay: 21, timestep: 4 });
    const ts = computeSunHours(grid.centroids, grid.normals, sun, packOccluder(bvh), { twoSided: false });
    const r = core({ op: "sunHours", twoSided: false }, { positions: flat, points: grid.centroids, normals: grid.normals, sun: sun.vectors.subarray(0, 3 * sun.count), weights: sun.weights.subarray(0, sun.count) });
    expect(Array.from(r.arrays.hours)).toEqual(Array.from(ts));
  }, 120_000);
});
