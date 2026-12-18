/**
 * Heavy per-layer preparation that runs in the import worker, after parsing,
 * so the UI never freezes on a large model:
 *
 *  1. Layers with no object structure (one object: STL, a whole site on one
 *     OBJ group) are split into connected pieces (roles.ts
 *     connectedComponents: closed shells, party walls, open surfaces glued).
 *     Triangles are reordered so every piece is one contiguous index range;
 *     source material groups follow them.
 *  2. A picking BVH (three-mesh-bvh, indirect, so the index order is kept)
 *     is built per layer and sent back serialised; the main thread only
 *     wraps it (no rebuild).
 *
 * All typed arrays, no per-triangle objects. Progress is reported per layer
 * and inside the union-find passes (chunked every 2^18 triangles); cancel is
 * the import's AbortSignal, which terminates the worker.
 * Without a worker (fallback) the same function runs on the main thread.
 */
import { BufferAttribute, BufferGeometry } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { connectedComponents, orderByComponent } from "./roles";
import type { LayerBVH, LayerData, LayerParts, ParsedModel, ProgressFn } from "./types";
import { ImportError } from "./types";
import { dropsTriangles } from "./bvhcheck";
import { shellCounts } from "./shells";

export interface Reordered {
  index: Uint32Array;
  groups: { start: number; count: number; materialIndex: number }[];
  /** The pieces (pieces.ts), or null when there is one piece only (only windings were turned). */
  parts: LayerParts | null;
  /** Triangles whose winding was turned round (closed shells saved inside out). */
  flipped: number;
}

/**
 * Splits one-object geometry into connected pieces. Returns null when it is
 * one piece only (nothing changes). `groups` are the source material groups
 * (index units). Pure: no THREE scene objects.
 */
export function splitIntoPieces(
  position: Float32Array, index: Uint32Array, groups: { start: number; count: number; materialIndex: number }[],
  onProgress?: (f: number) => void,
): Reordered | null {
  const nTri = Math.floor(index.length / 3);
  if (nTri < 2) return null;
  const comp = connectedComponents(position, index, true, onProgress);
  const flips = comp.flip;
  let flipped = 0;
  if (comp.count <= 1 && !comp.flipCount) return null;
  const { order, starts, counts } = orderByComponent(comp.ofTriangle, comp.count);
  const out = new Uint32Array(nTri * 3);
  for (let k = 0; k < order.length; k++) {
    const t = order[k], o = t * 3;
    if (flips && flips[t]) {
      out[3 * k] = index[o]; out[3 * k + 1] = index[o + 2]; out[3 * k + 2] = index[o + 1];
      flipped++;
    } else {
      out[3 * k] = index[o]; out[3 * k + 1] = index[o + 1]; out[3 * k + 2] = index[o + 2];
    }
  }
  let newGroups = groups;
  if (groups.length > 1) {
    const mat = new Int32Array(nTri);
    for (const g of groups) mat.fill(g.materialIndex ?? 0, g.start / 3, (g.start + g.count) / 3);
    newGroups = [];
    let runStart = 0;
    for (let k = 1; k <= nTri; k++) {
      if (k === nTri || mat[order[k]] !== mat[order[runStart]]) {
        newGroups.push({ start: runStart * 3, count: (k - runStart) * 3, materialIndex: mat[order[runStart]] });
        runStart = k;
      }
    }
  }
  // Typed arrays, not an object per piece (review S8: 416k objects were cloned to the UI thread).
  const parts = comp.count > 1 ? { start: starts, count: counts } : null;
  return { index: out, groups: newGroups, parts, flipped };
}

export function buildLayerBVH(position: Float32Array, index: Uint32Array): LayerBVH {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(position, 3));
  g.setIndex(new BufferAttribute(index, 1));
  const bvh = new MeshBVH(g, { indirect: true });
  const s = MeshBVH.serialize(bvh, { cloneBuffers: false });
  // A leaf over 65,535 triangles would drop the rest from picking: refuse, as the core does.
  if (dropsTriangles(s.roots, index.length / 3)) throw new ImportError("stackedFaces");
  return { roots: s.roots, indirectBuffer: s.indirectBuffer as Uint32Array | Uint16Array | null };
}

export interface PrepareOptions {
  /** Build picking BVHs (default true). */
  bvh?: boolean;
}

/**
 * Splits one-object layers and builds picking BVHs, in place. Progress phases
 * "split" and "bvh" (fraction over all triangles). Returns the totals for the log.
 */
export function prepareLayers(parsed: ParsedModel, onProgress?: ProgressFn, opts: PrepareOptions = {}): { split: number; flipped: number; ms: number } {
  const t0 = Date.now();
  const total = parsed.layers.reduce((n, l) => n + l.index.length / 3, 0) || 1;
  let done = 0, split = 0, flipped = 0;
  for (const l of parsed.layers) splitOne(l);
  function splitOne(l: LayerData) {
    const n = l.index.length / 3;
    if (l.objects.length <= 1 && n > 1) {
      const r = splitIntoPieces(l.position, l.index, l.groups, (f) => onProgress?.("split", (done + f * n) / total));
      if (r) {
        l.index = r.index;
        l.groups = r.groups;
        if (r.parts) {
          l.parts = r.parts;
          l.objects = [];
          split++;
        }
        flipped += r.flipped;
      }
    }
    l.pieces = true; // the main thread must not split it again
    done += n;
    onProgress?.("split", done / total);
  }
  // Closed solids and open objects for the report (review IMP-13), on the final pieces.
  const shells = shellCounts(parsed.layers);
  if (shells) parsed.report.shells = shells;
  if (opts.bvh !== false) {
    done = 0;
    for (const l of parsed.layers) {
      l.bvh = buildLayerBVH(l.position, l.index);
      done += l.index.length / 3;
      onProgress?.("bvh", done / total);
    }
  }
  if (flipped) parsed.report.normalsFixed = (parsed.report.normalsFixed ?? 0) + flipped;
  return { split, flipped, ms: Date.now() - t0 };
}

/** Buffers of a layer that can be moved (transferred) to the main thread. */
export function layerTransferables(l: LayerData): ArrayBuffer[] {
  const out: ArrayBuffer[] = [l.position.buffer as ArrayBuffer, l.normal.buffer as ArrayBuffer, l.index.buffer as ArrayBuffer];
  if (l.edges) out.push(l.edges.buffer as ArrayBuffer);
  if (l.parts) out.push(l.parts.start.buffer as ArrayBuffer, l.parts.count.buffer as ArrayBuffer);
  if (l.bvh) {
    out.push(...l.bvh.roots);
    if (l.bvh.indirectBuffer) out.push(l.bvh.indirectBuffer.buffer as ArrayBuffer);
  }
  return out;
}
