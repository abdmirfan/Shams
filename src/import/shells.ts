/**
 * Closed-solid count for the import report (review IMP-13: an OBJ with one
 * wall missing a triangle imported with no word about it; open rooms only
 * showed up later, in "Make rooms").
 *
 * An object (the triangles of one source object id in a layer, or one piece
 * of a split layer) is closed when every edge between two of its corners is
 * used by an even number of its triangles: 2 for a watertight solid, 4 where
 * two solids of one object touch along an edge. Corners are the same point
 * when their 32-bit coordinates are equal (exporters repeat a shared
 * vertex exactly). Pure and allocation-light: one hash of points and one set
 * of edges per object, so memory follows the largest object. The native core
 * (noor-core import/shells.rs) does the same.
 */
import type { ImportReport, LayerData } from "./types";

/** Above this many triangles in the model the check is skipped (report.shells stays unset). */
export const SHELL_CHECK_LIMIT = 2_000_000;

/** Whether the triangles of `ranges` (index units) form closed shells. */
export function rangesClosed(position: Float32Array, index: Uint32Array, ranges: { start: number; count: number }[]): boolean {
  let corners = 0;
  for (const r of ranges) corners += r.count;
  if (corners < 3) return false;
  // Exact point hash: 32-bit coordinate bits (-0 read as +0).
  let size = 16;
  while (size < corners * 2) size <<= 1;
  const mask = size - 1;
  const head = new Int32Array(size).fill(-1);
  const next = new Int32Array(corners);
  const key = new Uint32Array(corners * 3);
  const f = new Float32Array(1), u = new Uint32Array(f.buffer);
  const bits = (x: number) => { f[0] = x + 0; return u[0]; };
  let points = 0;
  const pointOf = (v: number) => {
    const a = bits(position[3 * v]), b = bits(position[3 * v + 1]), c = bits(position[3 * v + 2]);
    const s = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mask;
    for (let i = head[s]; i >= 0; i = next[i]) if (key[3 * i] === a && key[3 * i + 1] === b && key[3 * i + 2] === c) return i;
    key[3 * points] = a; key[3 * points + 1] = b; key[3 * points + 2] = c;
    next[points] = head[s];
    head[s] = points;
    return points++;
  };
  // Edges used an odd number of times so far.
  const odd = new Set<number>();
  const edge = (p: number, q: number) => {
    if (p === q) return;
    const k = p < q ? p * corners + q : q * corners + p;
    if (odd.has(k)) odd.delete(k);
    else odd.add(k);
  };
  for (const r of ranges) {
    for (let c = r.start; c + 2 < r.start + r.count; c += 3) {
      const p0 = pointOf(index[c]), p1 = pointOf(index[c + 1]), p2 = pointOf(index[c + 2]);
      edge(p0, p1);
      edge(p1, p2);
      edge(p2, p0);
    }
  }
  return odd.size === 0;
}

/** Index ranges of each object of a layer: by source object id, or one per split piece. */
function objectsOf(l: LayerData): { start: number; count: number }[][] {
  if (l.parts) return Array.from(l.parts.start, (s, i) => [{ start: s, count: l.parts!.count[i] }]);
  const byId = new Map<string, { start: number; count: number }[]>();
  for (const o of l.objects) {
    const list = byId.get(o.id);
    if (list) list.push(o);
    else byId.set(o.id, [o]);
  }
  return [...byId.values()];
}

/** Closed and open objects of the model, open ones per layer; null when the model is over SHELL_CHECK_LIMIT. */
export function shellCounts(layers: LayerData[]): NonNullable<ImportReport["shells"]> | null {
  let tris = 0;
  for (const l of layers) tris += l.index.length / 3;
  if (tris > SHELL_CHECK_LIMIT) return null;
  const out = { closed: 0, open: 0, openByLayer: {} as Record<string, number> };
  for (const l of layers) {
    for (const ranges of objectsOf(l)) {
      if (rangesClosed(l.position, l.index, ranges)) out.closed++;
      else {
        out.open++;
        out.openByLayer[l.name] = (out.openByLayer[l.name] ?? 0) + 1;
      }
    }
  }
  return out;
}
