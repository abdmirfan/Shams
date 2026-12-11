/**
 * TS importer and native-vs-TS comparison shared by the oracle tests
 * (native-import.test.ts, real-model.test.ts).
 */
import { expect } from "vitest";
import type { decodeWire } from "../src/native/wire";
import { parseModel, type ParseEnv } from "../src/import/parse";
import { prepareLayers } from "../src/import/split";
import { ImportError, type LayerData, type ParsedModel } from "../src/import/types";
import { partsToRanges } from "../src/import/pieces";

export const env: ParseEnv = { rhino: () => Promise.reject(new Error("no rhino")), ifc: () => Promise.reject(new Error("no ifc")) };

export async function tsImport(name: string, bytes: Uint8Array, companions: Record<string, Uint8Array> = {}) {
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
export function firstDiff(a: ArrayBufferView, b: ArrayBufferView): string | null {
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
export function compare(ts: ParsedModel, nat: ReturnType<typeof decodeWire>): string[] {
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

