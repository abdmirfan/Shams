/**
 * Triangle meshes of the massing blocks: each block is a closed box of 12 triangles,
 * counter-clockwise seen from outside (outward normals by the right-hand rule, as the
 * .noorlink format and three.js expect). Also the faces as quads with their normals and
 * areas, volumes and envelope areas, and the .noorlink snapshot that makes the massing a
 * normal Noor model. Pure: no DOM, no THREE.
 */
import { writeLinkSnapshot, type LinkRecord } from "../../link/format";
import { corners, heightOf, type Block, type MassingModel } from "./model";
import type { Face } from "./ops";

export type FaceKind = Face | "bottom";

export interface BlockFace {
  kind: FaceKind;
  /** 4 corners, xyz interleaved, counter-clockwise seen from outside. */
  quad: number[];
  /** Outward unit normal (model axes). */
  normal: [number, number, number];
  area: number;
}

/**
 * Quads as corner indices into corners(): bottom ring 0-3 and top ring 4-7, both
 * counter-clockwise from above. A side face from bottom i to bottom j (j = i+1) runs
 * i, j, j+4, i+4: counter-clockwise seen from outside because the rings are.
 */
export const QUADS: { kind: FaceKind; q: [number, number, number, number] }[] = [
  { kind: "-y", q: [0, 1, 5, 4] },
  { kind: "+x", q: [1, 2, 6, 5] },
  { kind: "+y", q: [2, 3, 7, 6] },
  { kind: "-x", q: [3, 0, 4, 7] },
  { kind: "top", q: [4, 5, 6, 7] },
  { kind: "bottom", q: [0, 3, 2, 1] },
];

const sub = (a: number[], i: number, j: number): [number, number, number] => [a[3 * j] - a[3 * i], a[3 * j + 1] - a[3 * i + 1], a[3 * j + 2] - a[3 * i + 2]];
const cross = (u: number[], v: number[]): [number, number, number] => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];

export function blockFaces(b: Block): BlockFace[] {
  const c = corners(b);
  return QUADS.map(({ kind, q }) => {
    const quad = q.flatMap((k) => [c[3 * k], c[3 * k + 1], c[3 * k + 2]]);
    // Rectangle: normal from two edges at the first corner, area = |e1| |e2|.
    const n = cross(sub(c, q[0], q[1]), sub(c, q[0], q[3]));
    const len = Math.hypot(n[0], n[1], n[2]);
    return { kind, quad, normal: [n[0] / len, n[1] / len, n[2] / len], area: len };
  });
}

/**
 * One block as an indexed mesh. `flat` (default): 24 vertices, 4 per face, so every face
 * keeps its own normal when shaded. `flat: false`: the 8 shared corners (a closed
 * manifold by index, for checks).
 */
export function blockMesh(b: Block, flat = true): { positions: Float32Array; indices: Uint32Array } {
  const c = corners(b);
  if (!flat) {
    const indices = new Uint32Array(QUADS.flatMap(({ q: [a, e, f, g] }) => [a, e, f, a, f, g]));
    return { positions: Float32Array.from(c), indices };
  }
  const positions = new Float32Array(24 * 3);
  const indices = new Uint32Array(36);
  QUADS.forEach(({ q }, f) => {
    q.forEach((k, j) => positions.set([c[3 * k], c[3 * k + 1], c[3 * k + 2]], 3 * (4 * f + j)));
    const o = 4 * f;
    indices.set([o, o + 1, o + 2, o, o + 2, o + 3], 6 * f);
  });
  return { positions, indices };
}

/** Signed volume of a closed triangle mesh (divergence theorem); positive when the triangles face outward. */
export function meshVolume(positions: ArrayLike<number>, indices: ArrayLike<number>): number {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = 3 * indices[t], b = 3 * indices[t + 1], c = 3 * indices[t + 2];
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

/** Total triangle area of a mesh. */
export function meshArea(positions: ArrayLike<number>, indices: ArrayLike<number>): number {
  let s = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const p = [0, 1, 2].map((k) => 3 * indices[t + k]);
    const u = [0, 1, 2].map((k) => positions[p[1] + k] - positions[p[0] + k]);
    const w = [0, 1, 2].map((k) => positions[p[2] + k] - positions[p[0] + k]);
    const n = cross(u, w);
    s += Math.hypot(n[0], n[1], n[2]) / 2;
  }
  return s;
}

/**
 * Edges used by exactly two triangles in opposite directions, after welding vertices at the
 * same position (1 mm): true for a closed, consistently oriented (manifold) surface.
 */
export function isClosed(positions: ArrayLike<number>, indices: ArrayLike<number>): boolean {
  const key = (i: number) => `${Math.round(positions[3 * i] * 1000)},${Math.round(positions[3 * i + 1] * 1000)},${Math.round(positions[3 * i + 2] * 1000)}`;
  const weld = new Map<string, number>();
  const id = (i: number) => {
    const k = key(i);
    let v = weld.get(k);
    if (v === undefined) weld.set(k, (v = weld.size));
    return v;
  };
  const edges = new Map<string, number>();
  for (let t = 0; t < indices.length; t += 3) {
    const v = [id(indices[t]), id(indices[t + 1]), id(indices[t + 2])];
    for (let k = 0; k < 3; k++) {
      const a = v[k], b = v[(k + 1) % 3];
      edges.set(`${a}>${b}`, (edges.get(`${a}>${b}`) ?? 0) + 1);
    }
  }
  for (const [e, n] of edges) {
    if (n !== 1) return false;
    const [a, b] = e.split(">");
    if (edges.get(`${b}>${a}`) !== 1) return false;
  }
  return edges.size > 0;
}

// ------------------------------------------------------------------ snapshot

/** File name of the massing model in the project (and how the panel knows its own model). */
export const MASSING_FILE = "Massing.noorlink";
export const MASSING_SOURCE = "noor-massing";

/**
 * Two layers: "Massing" (analysis) and "Massing context" (context), one object per block (id
 * "massing-<id>"), so the Model panel lists each block and a role set there by clicking follows
 * the block through updates (src/link/carry.ts carries object settings by id).
 */
export const LAYERS = { analysis: "Massing", context: "Massing context" } as const;
export const layerName = (b: Pick<Block, "role">) => LAYERS[b.role];
export const objectId = (b: Pick<Block, "id">) => `massing-${b.id}`;

/** Massing colours (sRGB 0-255): analysis blocks warm white, context blocks grey. */
const MATERIALS = [
  { i: 0, name: "Massing", color: [236, 230, 218] as [number, number, number], opacity: 1, glass: false },
  { i: 1, name: "Massing context", color: [176, 178, 182] as [number, number, number], opacity: 1, glass: false },
];

/**
 * The massing as a .noorlink snapshot (src/link/format.ts): metres, Z up, one layer and one
 * object per block with its role in the header, so Noor imports it like any model (sun hours,
 * radiation and every panel see it) and saves it in the project as the model file.
 * An empty layer has no records (the importer lists only layers with geometry).
 * Each object's origin is its block centre at the base; positions are relative to it.
 */
export function massingSnapshot(m: MassingModel, document = "Massing"): Uint8Array {
  const layers = [{ i: 0, name: LAYERS.analysis, role: "analysis" as const }, { i: 1, name: LAYERS.context, role: "context" as const }];
  const records: LinkRecord[] = m.blocks.map((b) => {
    const { indices } = blockMesh(b);
    // Relative to the block's own origin, from the float64 corners (no float32 round trip).
    const origin: [number, number, number] = [b.x, b.y, b.base];
    const ctx = b.role === "context" ? 1 : 0;
    return { id: objectId(b), name: b.name, layer: ctx, origin, positions: relPositions(b, origin), indices, groups: [[ctx, 12]] };
  });
  return writeLinkSnapshot({ source: MASSING_SOURCE, app: "Noor", document, units: "m", trueNorth: null, layers, materials: MATERIALS }, records);
}

function relPositions(b: Block, o: [number, number, number]): Float32Array {
  const c = corners(b);
  const out = new Float32Array(24 * 3);
  QUADS.forEach(({ q }, f) => q.forEach((k, j) => out.set([c[3 * k] - o[0], c[3 * k + 1] - o[1], c[3 * k + 2] - o[2]], 3 * (4 * f + j))));
  return out;
}

// ------------------------------------------------------------------ quantities

export interface BlockStats {
  footprint: number;
  /** Gross floor area: footprint x floors (every floor the full footprint). */
  gfa: number;
  volume: number;
  /** Walls + roof (the ground floor slab is not counted as envelope exposed to air). */
  envelope: number;
  height: number;
}

export function blockStats(b: Block): BlockStats {
  const fp = b.w * b.d;
  const h = heightOf(b);
  return { footprint: fp, gfa: fp * b.floors, volume: fp * h, envelope: 2 * (b.w + b.d) * h + fp, height: h };
}
