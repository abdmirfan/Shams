/**
 * Native OBJ/STL import (src-tauri/noor-core/src/import) against the
 * TypeScript importer (parse.ts parseModel + split.ts prepareLayers): the
 * report, every layer array (positions, normals, index, edges, picking BVH
 * bytes and order), groups, materials and objects must be identical.
 *
 * Needs the CLI built:  cd src-tauri && cargo build --release -p noor-core
 * (or NOOR_CORE_CLI=<path>). Skipped when it is missing.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { decodeWire, encodeWire, type WireArray } from "../src/native/wire";
import { blockCity, hospital, soupToObj } from "./perf/generators";
import { parseModel, type ParseEnv } from "../src/import/parse";
import { prepareLayers } from "../src/import/split";
import { ImportError, type LayerData, type ParsedModel } from "../src/import/types";
import { parsedFromWire } from "../src/native/import";
import { partsToRanges } from "../src/import/pieces";
import { CLI, HAVE_CLI, noteSkip } from "./core-cli";

const HAVE = HAVE_CLI;
noteSkip("native import");
const dir = HAVE ? mkdtempSync(join(tmpdir(), "noor-import-")) : "";
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

const env: ParseEnv = { rhino: () => Promise.reject(new Error("no rhino")), ifc: () => Promise.reject(new Error("no ifc")) };
const enc = new TextEncoder();

let seq = 0;
/** Native import through the CLI: the decoded container, or the error JSON. */
function nativeImport(name: string, bytes: Uint8Array, companions: Record<string, Uint8Array> | [string, Uint8Array][] = {}, extra: Record<string, unknown> = {}) {
  const n = seq++;
  const inp = join(dir, `in${n}.ncb`), out = join(dir, `out${n}.ncb`);
  // A list may repeat a name (two files of the same name), as the app's File list can.
  const list = Array.isArray(companions) ? companions : Object.entries(companions);
  const names = list.map(([c]) => c);
  const arrays: Record<string, WireArray> = { file: bytes };
  list.forEach(([, b], i) => (arrays[`companion${i}`] = b));
  writeFileSync(inp, encodeWire({ op: "import", name, companions: names, ...extra }, arrays));
  try {
    execFileSync(CLI, ["run", inp, out], { stdio: ["ignore", "ignore", "pipe"] });
  } catch (e) {
    const msg = String((e as { stderr?: Buffer }).stderr ?? e).replace(/^noor-core-cli: /, "").trim();
    return { error: JSON.parse(msg) as { code: string; params: Record<string, unknown>; message: string } };
  }
  const buf = readFileSync(out);
  return { result: decodeWire(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)) };
}

async function tsImport(name: string, bytes: Uint8Array, companions: Record<string, Uint8Array> = {}) {
  const text = Object.fromEntries(Object.entries(companions).map(([n, b]) => [n, new TextDecoder().decode(b)]));
  try {
    const parsed = await parseModel({ name, bytes, companions: text, companionBytes: companions }, env);
    prepareLayers(parsed);
    return { parsed };
  } catch (e) {
    if (e instanceof ImportError) return { error: { code: e.code, params: e.params } };
    throw e;
  }
}

const bytesOf = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
function firstDiff(a: ArrayBufferView, b: ArrayBufferView): string | null {
  // Floats: bit-identical, except that any NaN equals any NaN. Rust writes the canonical
  // quiet NaN; V8 on Windows (x64 MSVC) writes another bit pattern for the same value.
  if (a instanceof Float32Array && b instanceof Float32Array) {
    if (a.length !== b.length) return `length ${a.length} vs ${b.length}`;
    const x = new Uint32Array(a.buffer, a.byteOffset, a.length), y = new Uint32Array(b.buffer, b.byteOffset, b.length);
    for (let i = 0; i < a.length; i++) if (x[i] !== y[i] && !(Number.isNaN(a[i]) && Number.isNaN(b[i]))) return `float ${i}: ${a[i]} vs ${b[i]}`;
    return null;
  }
  const x = bytesOf(a), y = bytesOf(b);
  if (x.length !== y.length) return `length ${x.length} vs ${y.length}`;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return `byte ${i}`;
  return null;
}
/** Material numbers that are NaN in TS travel as the string "NaN". */
const matOut = (m: Record<string, unknown>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === "number" && !Number.isFinite(v) ? String(v) : v]));

/** Compares a TS ParsedModel with the native result; returns a list of differences. */
function compare(ts: ParsedModel, nat: ReturnType<typeof decodeWire>): string[] {
  const diffs: string[] = [];
  const meta = nat.meta as { report: Record<string, unknown>; layers: Record<string, unknown>[] };
  const tsReport = JSON.parse(JSON.stringify(ts.report));
  try { expect(meta.report).toEqual(tsReport); } catch (e) { diffs.push(`report: ${(e as Error).message.slice(0, 2000)}`); }
  if (meta.layers.length !== ts.layers.length) return [...diffs, `layer count ${meta.layers.length} vs ${ts.layers.length}`];
  ts.layers.forEach((l: LayerData, i) => {
    const m = meta.layers[i], a = (k: string) => nat.arrays[`l${i}.${k}`];
    const chk = (what: string, x: ArrayBufferView | null | undefined, y: ArrayBufferView | null | undefined) => {
      if (!x || !y) { if (!!x !== !!y) diffs.push(`${l.name} ${what}: present ${!!x} vs ${!!y}`); return; }
      const d = firstDiff(x, y);
      if (d) diffs.push(`${l.name} ${what}: ${d}`);
    };
    if (m.name !== l.name) diffs.push(`layer ${i} name ${m.name} vs ${l.name}`);
    chk("position", a("position"), l.position);
    chk("normal", a("normal"), l.normal);
    chk("index", a("index"), l.index);
    chk("edges", a("edges"), l.edges);
    chk("bvh", a("bvh"), l.bvh ? new Uint8Array(l.bvh.roots[0]) : null);
    if (l.bvh?.roots.length !== 1) diffs.push(`${l.name}: ${l.bvh?.roots.length} BVH roots`);
    const order = a("order") as Uint32Array | undefined, ind = l.bvh?.indirectBuffer;
    if (!order || !ind || order.length !== ind.length || order.some((v, k) => v !== ind[k])) diffs.push(`${l.name} bvh order differs`);
    try { expect(m.groups).toEqual(l.groups); } catch { diffs.push(`${l.name} groups`); }
    try { expect(m.materials).toEqual(l.materials.map((x) => matOut(x as unknown as Record<string, unknown>))); } catch (e) { diffs.push(`${l.name} materials ${(e as Error).message.slice(0, 500)}`); }
    const objects = m.parts
      ? Array.from(a("partStart") as Uint32Array, (s, k) => ({ id: `part${k}`, name: "", start: s, count: (a("partCount") as Uint32Array)[k] }))
      : m.objects;
    try { expect(objects).toEqual(l.parts ? partsToRanges(l.parts) : l.objects); } catch { diffs.push(`${l.name} objects`); }
    if (m.pieces !== l.pieces) diffs.push(`${l.name} pieces`);
  });
  return diffs;
}

async function both(name: string, bytes: Uint8Array, companions: Record<string, Uint8Array> = {}) {
  const ts = await tsImport(name, bytes, companions);
  const nat = nativeImport(name, bytes, companions);
  return { ts, nat };
}

async function expectSame(name: string, bytes: Uint8Array, companions: Record<string, Uint8Array> = {}) {
  const { ts, nat } = await both(name, bytes, companions);
  if (ts.error || nat.error) {
    expect(nat.error?.code).toBe(ts.error?.code);
    expect(nat.error?.params).toEqual(ts.error?.params);
    return null;
  }
  expect(compare(ts.parsed!, nat.result!)).toEqual([]);
  return ts.parsed!;
}

const file = (p: string) => new Uint8Array(readFileSync(join(__dirname, p)));
const EXAMPLES = ["01_baghdad_detached_villa", "02_baghdad_courtyard_row_house", "03_baghdad_contemporary_shanasheel"];

/** Binary STL of a triangle soup (facet normal from the winding, like an exporter). */
function binaryStl(pos: Float32Array): Uint8Array {
  const n = pos.length / 9;
  const b = new Uint8Array(84 + 50 * n), dv = new DataView(b.buffer);
  dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const o = 84 + 50 * t, p = (k: number) => pos[9 * t + k];
    const ux = p(3) - p(0), uy = p(4) - p(1), uz = p(5) - p(2), vx = p(6) - p(0), vy = p(7) - p(1), vz = p(8) - p(2);
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
    for (let k = 0; k < 9; k++) dv.setFloat32(o + 12 + 4 * k, p(k), true);
  }
  return b;
}

describe.skipIf(!HAVE)("native import vs TypeScript", () => {
  it("example houses (OBJ + MTL, and OBJ alone)", async () => {
    for (const n of EXAMPLES) {
      await expectSame(`${n}.obj`, file(`../examples/${n}.obj`), { [`${n}.mtl`]: file(`../examples/${n}.mtl`) });
      await expectSame(`${n}.obj`, file(`../examples/${n}.obj`));
    }
  }, 120_000);

  it("test fixtures (OBJ mm Y-up, ASCII STL)", async () => {
    await expectSame("house_mm_yup.obj", file("models/house_mm_yup.obj"), { "house_mm_yup.mtl": file("models/house_mm_yup.mtl") });
    await expectSame("house_mm_yup.obj", file("models/house_mm_yup.obj"));
    await expectSame("courtyard_house_mm_yup.obj", file("models/courtyard_house_mm_yup.obj"));
    await expectSame("block_m_zup.stl", file("models/block_m_zup.stl"));
  }, 120_000);

  it("generated city as OBJ and hospital as binary STL", async () => {
    const city = await expectSame("city.obj", enc.encode(soupToObj(blockCity(60_000, 3))));
    expect(city!.layers[0].parts!.start.length).toBeGreaterThan(10);
    const h = hospital(120_000, 4);
    const soup = new Float32Array(h.index.length * 3);
    for (let i = 0; i < h.index.length; i++) for (let k = 0; k < 3; k++) soup[3 * i + k] = h.position[3 * h.index[i] + k];
    await expectSame("hospital.stl", binaryStl(soup));
  }, 300_000);

  it("OBJ loader rules: materials, inheritance, lines, points, negative indices, vn, far coordinates", async () => {
    const objs: Record<string, string> = {
      materials: "mtllib m.mtl\no A\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nusemtl Red\nf 1 2 3\nusemtl Glass\nf 1 3 4\nusemtl Red\nf -4 -2 -1\no B\nv 0 0 1\nv 1 0 1\nv 1 1 1\nf 5 6 7\nusemtl\nf 5 7 6\n",
      inherit: "v 0 0 0\nv 1 0 0\nv 1 1 0\nf 1 2 3\ng first\nusemtl Wood\nf 1 3 2\ng second\nf 2 3 1\ng third\nusemtl Red\nusemtl Glass\nf 1 2 3\n",
      linesPoints: "v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 0 5\no wire\nl 1 2 3\no dots\np 1 2\no mesh\nf 1/1/1 2/2/1 3/3/1\nvn 0 0 1\nf 1//1 3//1 4//1\nf 2 4 3 1\no mixed\nf 1 2 4\nl 1 2\n",
      far: "v 500000.25 4000000.5 12.125\nv 500010.25 4000000.5 12.125\nv 500010.25 4000010.5 12.125\nv 500000.25 4000010.5 15\nv 500000.25 4000000.5 30 0.5 0.5 0.5\nf 1 2 3\nf 1 3 4\nf 1 2 5\nf 2 3 5\n",
      crlf: "# windows\r\no Wall \\\r\n part\r\nv 0 0 0\r\nv 3 0 0\r\nv 3 0 3\r\nv 0 0 3\r\nf 1 2 3 4\r\nmtllib none.mtl\r\n",
      broken: "v 0 0 0\nv 1 0 0\nv 1 1\nv x 1 1\nf 1 2 3\nf 1 2 9\nf 0 1 2\nf 1 2 4\nvn 0 0 1\nf 1/1/1 2/2 3\n",
      degenerate: "v 0 0 0\nv 1 0 0\nv 2 0 0\nv 0 1 0\nf 1 2 3\nf 1 1 4\nf 1 2 4\n",
      onlyPoints: "v 0 0 0\nv 1 0 0\nv 1 1 0\n",
      onlyLines: "v 0 0 0\nv 1 0 0\nl 1 2\n",
      parts: "o site\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\nf 1 3 2\nf 1 4 3\nf 5 6 7\nf 5 7 8\nf 1 2 6\nf 1 6 5\nf 2 3 7\nf 2 7 6\nf 3 4 8\nf 3 8 7\nf 4 1 5\nf 4 5 8\nv 5 5 0\nv 6 5 0\nv 6 6 0\nf 9 10 11\n",
    };
    const mtl = enc.encode("newmtl Red\nKd 1 0 0\nnewmtl Glass\nKd 0.6 0.8 0.9\nd 0.3\nnewmtl Wood\nKd 0.5 0.3 0.1\nTr 0.05\nPr 0.7\nPm 0\n");
    for (const [k, t] of Object.entries(objs)) {
      await expectSame(`${k}.obj`, enc.encode(t), { "m.mtl": mtl });
      await expectSame(`${k}.obj`, enc.encode(t));
    }
  }, 120_000);

  it("ASCII STL rules: solids, names, far coordinates, stray vertices", async () => {
    const stls: Record<string, string> = {
      two: "solid a\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 1 0 0\n   vertex 1 1 0\n  endloop\n endfacet\nendsolid a\nsolid\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 1\n   vertex 1 0 1\n   vertex 1 1 1\n  endloop\n endfacet\nendsolid\n",
      far: "solid site\nfacet normal 0 0 1\nouter loop\nvertex 440000.5 3700000.25 30\nvertex 440010.5 3700000.25 30\nvertex 440010.5 3700010.25 31\nendloop\nendfacet\nendsolid site\n",
      stray: "solid x facet\nvertex 0 0 2\nvertex 1 0 2\nvertex 0 1 2\nendsolid x\nvertex 0 0 0\nvertex 1 0 0\nvertex 1 1 0\nvertex 5 5 5\nvertex 1e1\nvertex\nvertex 1 2 3 4\n_vertex 9 9 9\nsolidity\n",
      crlf: "solid w\r\nfacet normal 0 0 1\r\nouter loop\r\nvertex 0 0 0\r\nvertex 2 0 0\r\nvertex 2 2 0\r\nendloop\r\nendfacet\r\nendsolid w\r\n",
    };
    for (const [k, t] of Object.entries(stls)) await expectSame(`${k}.stl`, enc.encode(t));
  });

  it("hostile and broken input: NaN/Infinity, repeated vertices, many faces on one edge (review B1, S1, S3)", async () => {
    const objs: Record<string, string> = {
      nan: "v nan 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\nv 0 0 1\nf 1 2 3\nf 2 4 3\nf 2 4 5\n",
      inf: "v 1e309 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\nv -1e309 5 5\nf 1 2 3\nf 2 4 3\nf 5 2 4\nf 2 3 4\n",
      farNan: "v 500000.25 4000000.5 12\nv 500010.25 4000000.5 12\nv 500010.25 4000010.5 12\nv nan 4000000 1e309\nf 1 2 3\nf 1 2 4\n",
      allNan: "v nan nan nan\nv nan 1 0\nv 0 nan 1\nf 1 2 3\n",
      nanAxis: "v 0 nan 0\nv 1 nan 0\nv 0 nan 1\nv 20000 0 0\nf 1 2 3\nf 1 2 4\n",
      // Repeated vertices: zero-area triangles that are counted, not stored; a corner used only by them still sets the bounds.
      repeat: "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 100 -50 70\nf 1 2 1 2 1 2\nf 1 2 3\nf 4 4 1\nf 1 2 1 3 2 4\n",
      repeatMaterials: "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 9 9 9\nv -7 3 2\nusemtl A\nf 4 4 1 2 4 4\nusemtl B\nf 1 2 3\nf 5 1 5\nusemtl A\nf 5 5 4\ng onlyDegenerate\nf 1 1 2\nf 2 3 3\ng after\nusemtl B\nf 1 3 2\nf 4 4 4\n",
      repeatNormals: "v 0 0 0\nv 1 0 0\nv 0 1 0\nvn 0 0 1\nf 1//1 1//1 2//1\nf 1//1 2//1 3//1\nf 3//1 3//1 3//1\n",
      repeatNan: "v nan 0 0\nv 1 0 0\nv 0 1 0\nf 1 1 2\nf 2 3 2\nf 1 2 3\nf 2 3 1\n",
      repeatFar: "v 3e38 0 0\nv -3e38 0 0\nv 0 1 0\nf 1 1 2\nf 1 2 3\n",
      fanOfIdentical: "v 0 0 0\nv 1 0 0\nv 0 1 0\n" + "f 1 2 3\n".repeat(3000),
    };
    const got: Record<string, ParsedModel | null> = {};
    for (const [k, t] of Object.entries(objs)) got[k] = await expectSame(`${k}.obj`, enc.encode(t));
    expect(got.inf!.report.nonFiniteRemoved).toBe(2);
    expect(got.inf!.report.sourceOrigin.every(Number.isFinite)).toBe(true);
    expect(got.farNan!.report.sourceOrigin[0]).toBe(500005.25);
    expect(got.repeat!.report.degenerateRemoved).toBe(7);
    expect(got.repeat!.report.size).toEqual([0, 0, 0]); // filled in by the app; the box is in sourceOrigin
    expect(got.repeat!.report.sourceOrigin).toEqual([50, -24.5, 35]);
    expect(got.allNan).toBeNull();
    // Faces around one edge (pages of a book): below, at and above RADIAL_LIMIT, closed boxes sharing it, and STL NaN/Infinity.
    const pages = (n: number, closed: boolean) => {
      const tris: number[] = [];
      for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * i) / n, x = Math.cos(a), y = Math.sin(a);
        tris.push(0, 0, 0, 0, 0, 1, x, y, 0.5);
        if (closed) tris.push(0, 0, 0, x, y, 0.5, 0, 0, 1);
      }
      return new Float32Array(tris);
    };
    for (const n of [8, 63, 64, 65, 200]) {
      await expectSame(`pages${n}.stl`, binaryStl(pages(n, false)));
      await expectSame(`pagesClosed${n}.stl`, binaryStl(pages(n, true)));
    }
    const bad = pages(10, false);
    bad[4] = NaN; bad[9 * 3 + 2] = Infinity; bad[9 * 5 + 7] = -Infinity;
    await expectSame("nan.stl", binaryStl(bad));
    await expectSame("nan-ascii.stl", enc.encode("solid s\nfacet normal 0 0 1\nvertex nan 0 0\nvertex 1 0 0\nvertex 0 1 0\nvertex 1e400 0 0\nvertex 1 1 0\nvertex 0 1 0\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendsolid s\n"));
  }, 120_000);

  it("memory budget: refused before parsing with tooBigMemory, never a crash (review B1)", () => {
    const n = 2000;
    const big = binaryStl(new Float32Array(9 * n).map((_, i) => (i * 7919) % 101));
    const r = nativeImport("big.stl", big, {}, { memoryBudget: 100_000 });
    expect(r.error?.code).toBe("tooBigMemory");
    expect(r.error?.params).toEqual({ mtris: "0.1", gb: expect.any(String) });
    // Re-review R-B1: files whose cost is not in their triangles are counted too.
    // A group per face (about 1 KB of core memory each, whatever the triangle count):
    const groups = enc.encode("v 0 0 0\nv 1 0 0\nv 0 1 0\n" + "g a\nf 1 2 3\n".repeat(20_000));
    expect(nativeImport("groups.obj", groups, {}, { memoryBudget: 20 << 20 }).error?.code).toBe("tooBigMemory");
    expect(nativeImport("groups.obj", groups, {}, { memoryBudget: 200 << 20 }).result).toBeTruthy();
    // A .mtl with many materials is counted with the OBJ (only the .mtl it names is decoded):
    const mtl = enc.encode("newmtl m\nKd 1 1 1\n".repeat(60_000));
    const tri = enc.encode("mtllib a.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl m\nf 1 2 3\n");
    expect(nativeImport("a.obj", tri, { "a.mtl": mtl }, { memoryBudget: 20 << 20 }).error?.code).toBe("tooBigMemory");
    // Invalid UTF-8 grows threefold when decoded (U+FFFD): counted, never a crash.
    const junk = new Uint8Array(4 << 20).fill(0xff);
    expect(nativeImport("junk.obj", junk, {}, { memoryBudget: 16 << 20 }).error?.code).toBe("tooBigMemory");
    // The message says how much memory the model needs, never less than the budget it ran out of.
    const gb = Number(nativeImport("groups.obj", groups, {}, { memoryBudget: 20 << 20 }).error?.params.gb);
    expect(gb).toBeGreaterThan(0);
    // A hostile n-gon of repeated vertices: counted without being stored.
    const degen = nativeImport("degen.obj", enc.encode("v 0 0 0\nv 1 0 0\nv 0 1 0\nf " + "1 2 ".repeat(200_000) + "\n"));
    expect(degen.error?.code).toBe("noGeometry");
    // Unknown parse options hand the file back (review N6); the IFC option is known.
    expect(nativeImport("a.obj", enc.encode("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"), {}, { options: { someFutureOption: true } }).error?.code).toBe("fallback");
    expect(nativeImport("a.obj", enc.encode("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"), {}, { options: { ifcIncludeServices: true } }).result).toBeTruthy();
  });

  it("more than 65,535 faces in one place: refused on both paths, never dropped (16-bit leaf count)", async () => {
    const stack = (n: number) => enc.encode("v 0 0 0\nv 1 0 0\nv 0 1 0\n" + "f 1 2 3\n".repeat(n));
    const ok = await expectSame("stack65535.obj", stack(0xffff));
    expect(ok?.report.triangles).toBe(0xffff);
    const { ts, nat } = await both("stack65536.obj", stack(0x10000));
    expect(ts.error?.code).toBe("stackedFaces");
    expect(nat.error?.code).toBe("stackedFaces");
  }, 120_000);

  it("unit guess samples triangles in part order, not layer by layer (Windows review item 4)", async () => {
    // Parts of two layers alternate; 140k triangles, so every second one is sampled. In part
    // order only layer A's 150-unit edges are sampled (mm); layer by layer, half are B's 15 (cm).
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const lines: string[] = [];
    let v = 0;
    for (let i = 0; i < 70_000; i++) {
      for (const [g, e] of [["A", 150], ["B", 15]] as const) {
        const x = (rnd() * 1e5).toFixed(3), y = (rnd() * 1e5).toFixed(3), z = (rnd() * 5e4).toFixed(3);
        lines.push(`g ${g}\nv ${x} ${y} ${z}\nv ${+x + e} ${y} ${z}\nv ${x} ${+y + e} ${z}\nf ${v + 1} ${v + 2} ${v + 3}\n`);
        v += 3;
      }
    }
    const parsed = await expectSame("order.obj", enc.encode(lines.join("")));
    expect(parsed?.report.units).toBe("mm");
  }, 120_000);

  it("companions with the same name: as the TS Record (first place, last bytes; integer names first)", async () => {
    const obj = enc.encode("mtllib house.mtl\nusemtl red\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
    const mtl = (r: number) => enc.encode(`newmtl red\nKd ${r} 0 0\n`);
    const list: [string, Uint8Array][] = [["house.mtl", mtl(0.1)], ["other.txt", enc.encode("x")], ["7", enc.encode("seven")], ["house.mtl", mtl(0.9)]];
    const record: Record<string, Uint8Array> = {};
    for (const [n, b] of list) record[n] = b;
    const ts = await tsImport("house.obj", obj, record);
    const nat = nativeImport("house.obj", obj, list);
    expect(nat.error).toBeUndefined();
    expect(compare(ts.parsed!, nat.result!)).toEqual([]);
    expect((nat.result!.meta as { report: { companionFiles: string[] } }).report.companionFiles).toEqual(["7", "house.mtl", "other.txt"]);
    // No mtllib: the first .mtl in key order is used.
    const bare = enc.encode("usemtl red\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
    const list2: [string, Uint8Array][] = [["b.mtl", mtl(0.2)], ["5", enc.encode("x")], ["a.mtl", mtl(0.3)], ["b.mtl", mtl(0.4)]];
    const record2: Record<string, Uint8Array> = {};
    for (const [n, b] of list2) record2[n] = b;
    expect(compare((await tsImport("bare.obj", bare, record2)).parsed!, nativeImport("bare.obj", bare, list2).result!)).toEqual([]);
  });

  it("parsedFromWire gives the ParsedModel the worker sends", async () => {
    for (const [name, bytes, comp] of [
      ["house_mm_yup.obj", file("models/house_mm_yup.obj"), { "house_mm_yup.mtl": file("models/house_mm_yup.mtl") }],
      ["city.obj", enc.encode(soupToObj(blockCity(80_000, 5))), {}],
    ] as const) {
      const { ts, nat } = await both(name, bytes, comp);
      const p = parsedFromWire(nat.result!);
      expect(p).toEqual(ts.parsed);
      for (const l of p.layers) expect(l.position.buffer.byteLength).toBe(l.position.byteLength); // own buffers
    }
  }, 120_000);

  it("errors: empty, no geometry, other formats fall back", async () => {
    const empty = nativeImport("x.obj", enc.encode("  \n\t"));
    expect(empty.error?.code).toBe("empty");
    await expectSame("nothing.obj", enc.encode("# only a comment\nv 0 0 0\n"));
    expect(nativeImport("x.ply", enc.encode("ply")).error?.code).toBe("fallback");
    // Text that does not start with "solid": the TS loader reads it as binary and fails; native hands it back.
    expect(nativeImport("x.stl", enc.encode("vertex 0 0 0\nvertex 1 0 0\nvertex 1 1 0\n" + " ".repeat(100))).error?.code).toBe("fallback");
  });
});
