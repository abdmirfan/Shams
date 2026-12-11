/**
 * Rooms from the imported model (stage E1): closed volumes become rooms
 * (thermal zones), glass becomes windows on their walls and roofs, and
 * shading objects become shades. Noor's own code. Honeybee is used only to
 * check the results, never shipped.
 *
 * Steps for each object marked "room":
 *  1. weld vertices (tolerance), split T-junctions;
 *  2. check that it is closed and orientable, and orient every shell outward;
 *  3. merge coplanar, edge-connected triangles into faces (angle tolerance);
 *  4. split faces where another room touches them: the touching part becomes
 *     an interior face with a "surface" boundary on both sides, the rest
 *     stays outdoors (or ground);
 *  5. cut faces with holes into hole-free pieces (EnergyPlus surfaces have no
 *     holes).
 * Then each glass object is projected onto the nearest parallel room face
 * within `windowGapM` and clipped to it.
 *
 * Face types follow the usual tilt limits (Honeybee's defaults, also the
 * common convention): the outward normal less than 60° from straight up is
 * a roof, more than 130° is a floor, anything else is a wall.
 *
 * 2D polygon work (clipping, union, difference) uses Clipper2 (clipper2-ts,
 * Boost Software Licence) at 0.1 mm precision.
 *
 * Plain data: no THREE, no DOM (runs in workers and tests).
 */

import {
  booleanOpDWithPolyTree, ClipType, FillRule, PolyTreeD, intersectD, differenceD, unionD, areaD, trimCollinearD,
  type PathD, type PathsD, type PolyPathD,
} from "clipper2-ts";
import type { EnergyAperture, EnergyFace, EnergyRoom, EnergyShade, FaceType, Polygon, Vec3 } from "./model";
import { areaVector, polygonArea } from "./model";

// ---------------------------------------------------------------- input / output

export type RoomSourceKind = "room" | "glass" | "shade" | "context" | "ignore";

export interface RoomSourceObject {
  /** Imported object id (src/import); kept in EnergyRoom.sourceObjectIds and in issues. */
  id: string;
  name: string;
  layer: string;
  /** Metres, world coordinates, Z up (after the import's units and placement). */
  positions: Float32Array;
  /** Triangles, 3 indices each, into `positions`. */
  index: Uint32Array;
  kind: RoomSourceKind;
  /** IFC class of the object when it came from IFC (IfcWindow, IfcCurtainWall, ...). */
  ifcClass?: string;
}

export interface RoomInput {
  objects: RoomSourceObject[];
  /** Degrees CCW from +Y to true north (Noor convention); kept for the caller's model. */
  northDeg: number;
}

export interface RoomOptions {
  /** Vertices closer than this are one vertex, m. Default 0.001. */
  weldM?: number;
  /** Faces this far from a plane, or rooms this far apart, still count as touching, m. Default 0.01. */
  maxGapM?: number;
  /** Triangles whose normals differ by less than this are one face, degrees. Default 1. */
  angleTolDeg?: number;
  /** Glass up to this far from a room face is put on it (glass modelled in the wall's thickness), m. Default 0.5. */
  windowGapM?: number;
  /** Floors at this height (within maxGapM) touch the ground. Default: the lowest room floor; null = no ground contact. */
  groundZ?: number | null;
  programId?: string;
  constructionSetId?: string;
  /** Glazing material id for every window (src/materials). Default "generic-window". */
  glazingId?: string;
}

export type RoomIssueCode =
  | "not-closed" | "non-manifold" | "mixed-normals" | "hollow" | "too-detailed" | "tiny"
  | "overlap" | "interior-glass" | "glass-off-room" | "window-shrunk" | "overlapping-glass" | "check-ground"
  | "not-a-room";

export interface RoomIssue {
  objectId: string;
  code: RoomIssueCode;
  en: string;
  ar: string;
}

export interface RoomResult {
  rooms: EnergyRoom[];
  shades: EnergyShade[];
  issues: RoomIssue[];
}

/**
 * A closed volume is a room only when a person fits in it: at least this tall (m) and with at least
 * this floor area (volume / height, m²). Smaller solids (fins, hoods, tanks, columns, slabs) are
 * shading objects; a model with no room role marked sends every solid as a room (laptop check: a
 * villa's fins, water tanks and porch column became rooms of the power-cut study).
 */
export const MIN_ROOM_HEIGHT_M = 1.8;
export const MIN_ROOM_FLOOR_M2 = 1.5;

/** More triangles than this in one room object is refused (a room is a simple volume). */
export const MAX_ROOM_TRIANGLES = 50_000;
/** Pieces smaller than this are dropped (clipping slivers), m². */
const MIN_AREA = 1e-4;
/** Clipper2 precision: decimal places of metres (0.1 mm). */
const PREC = 4;
/** Windows may cover at most this fraction of a face (EnergyPlus needs some wall left). */
const MAX_GLAZED = 0.99;

// ---------------------------------------------------------------- small vector helpers

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

interface Box { min: Vec3; max: Vec3 }
function boxOf(pts: Iterable<Vec3>): Box {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
  return { min, max };
}
const boxesTouch = (a: Box, b: Box, g: number) =>
  a.min[0] <= b.max[0] + g && b.min[0] <= a.max[0] + g && a.min[1] <= b.max[1] + g && b.min[1] <= a.max[1] + g && a.min[2] <= b.max[2] + g && b.min[2] <= a.max[2] + g;

/** A plane with a 2D frame: U × V = N, so counter-clockwise in (u, v) is counter-clockwise seen from the N side. */
interface Frame { n: Vec3; o: Vec3; u: Vec3; v: Vec3; d: number }
function frameOf(n: Vec3, o: Vec3): Frame {
  const ref: Vec3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = unit(cross(ref, n));
  const v = cross(n, u);
  return { n, o, u, v, d: dot(n, o) };
}
const to2 = (f: Frame, p: Vec3) => { const r = sub(p, f.o); return { x: dot(r, f.u), y: dot(r, f.v) }; };
const to3 = (f: Frame, q: { x: number; y: number }): Vec3 => add(f.o, add(scale(f.u, q.x), scale(f.v, q.y)));

// ---------------------------------------------------------------- issues (EN / AR)

const MSG: Record<RoomIssueCode, (a: string) => [string, string]> = {
  "not-closed": (n) => [`"${n}" is not a closed volume (it has open edges), so it can't be a room. Close it in your modelling program (Rhino: Cap or Join; SketchUp: make it a solid).`,
    `"${n}" ليس حجماً مغلقاً (فيه حواف مفتوحة)، لذا لا يمكن أن يكون غرفة. أغلقه في برنامج النمذجة (في Rhino: ‏Cap أو Join؛ في SketchUp: اجعله جسماً صلباً).`],
  "non-manifold": (n) => [`Some edges of "${n}" are shared by more than two faces, so it can't be a room. Separate the volumes.`,
    `بعض حواف "${n}" مشتركة بين أكثر من وجهين، لذا لا يمكن أن يكون غرفة. افصل الأحجام عن بعضها.`],
  "mixed-normals": (n) => [`The faces of "${n}" can't be turned to face one way (the surface twists through itself), so it can't be a room.`,
    `لا يمكن توجيه أوجه "${n}" في اتجاه واحد (السطح يلتفّ على نفسه)، لذا لا يمكن أن يكون غرفة.`],
  "hollow": (n) => [`"${n}" has one volume inside another (a hollow solid). Model each room as its own closed volume.`,
    `في "${n}" حجم داخل حجم آخر (جسم مجوّف). اجعل كل غرفة حجماً مغلقاً مستقلاً.`],
  "too-detailed": (n) => [`"${n}" has more than ${MAX_ROOM_TRIANGLES.toLocaleString("en")} triangles, too many for a room. Use a simple volume for the room.`,
    `في "${n}" أكثر من ${MAX_ROOM_TRIANGLES.toLocaleString("en")} مثلث، وهذا كثير على غرفة. استخدم حجماً بسيطاً للغرفة.`],
  "tiny": (n) => [`"${n}" is smaller than 0.1 m³, too small to be a room. Check the model's units.`,
    `"${n}" أصغر من ٠٫١ م³، وهذا صغير جداً على غرفة. تحقّق من وحدات النموذج.`],
  "overlap": (n) => [`Rooms overlap (${n}). Rooms should touch, not overlap; the results for these rooms are not reliable until this is fixed.`,
    `هناك غرف متداخلة (${n}). يجب أن تتلامس الغرف لا أن تتداخل؛ نتائج هذه الغرف غير موثوقة حتى يُصلَح ذلك.`],
  "interior-glass": (n) => [`Glass in "${n}" is on a wall or floor between two rooms; it was left out (windows between rooms are not modelled yet).`,
    `الزجاج في "${n}" على جدار أو أرضية بين غرفتين، فتُرك (النوافذ بين الغرف غير مدعومة بعد).`],
  "glass-off-room": (n) => [`"${n}" is not on any room's wall or roof (within the window distance), so it was left out.`,
    `"${n}" ليس على جدار أو سقف أي غرفة (ضمن مسافة النافذة)، لذا تُرك.`],
  "window-shrunk": (n) => [`The windows of "${n}" cover a whole wall or roof, so they were made slightly smaller (to 99 % of it): EnergyPlus needs some wall around a window.`,
    `نوافذ "${n}" تغطّي جداراً أو سقفاً كاملاً، فصُغّرت قليلاً (إلى ٩٩٪ منه): يحتاج EnergyPlus إلى جزء من الجدار حول النافذة.`],
  "check-ground": (n) => [`Some floors near the ground (for example in "${n}") were treated as open to outside air, because the ground is taken at the lowest floor. If the lowest rooms are a basement or the site slopes, set the ground level.`,
    `بعض الأرضيات القريبة من الأرض (مثلاً في "${n}") عوملت كأنها معرّضة للهواء الخارجي، لأن مستوى الأرض يؤخذ عند أوطأ أرضية. إذا كانت أوطأ الغرف سرداباً أو كان الموقع منحدراً، فحدّد مستوى الأرض.`],
  "not-a-room": (n) => [`"${n}" is lower than ${MIN_ROOM_HEIGHT_M} m or has less than ${MIN_ROOM_FLOOR_M2} m² of floor, too small for a person, so it is used as a shading object, not a room.`,
    `"${n}" أوطأ من ${MIN_ROOM_HEIGHT_M} م أو مساحة أرضيته أقل من ${MIN_ROOM_FLOOR_M2} م²، فهو أصغر من أن يشغله شخص، لذا استُخدم جسماً مُظلِّلاً لا غرفة.`],
  "overlapping-glass": (n) => [`Glass objects overlap on the same wall ("${n}"); the overlap was counted once.`,
    `أجسام زجاجية متداخلة على الجدار نفسه ("${n}")؛ حُسب التداخل مرة واحدة.`],
};
function issue(out: RoomIssue[], objectId: string, code: RoomIssueCode, arg: string) {
  const [en, ar] = MSG[code](arg);
  out.push({ objectId, code, en, ar });
}

// ---------------------------------------------------------------- mesh clean-up

interface Mesh { v: Vec3[]; t: [number, number, number][] }

/**
 * Map from integer 3-D grid cells to lists, keyed by nested number maps. String keys ("x,y,z") made
 * welding and T-junction search allocation-bound: fine alone, but 10-30x slower under a loaded machine's GC.
 */
class CellMap<T> {
  private m = new Map<number, Map<number, Map<number, T[]>>>();
  get(x: number, y: number, z: number): T[] | undefined { return this.m.get(x)?.get(y)?.get(z); }
  push(x: number, y: number, z: number, v: T): void {
    let my = this.m.get(x); if (!my) this.m.set(x, (my = new Map()));
    let mz = my.get(y); if (!mz) my.set(y, (mz = new Map()));
    const l = mz.get(z); if (l) l.push(v); else mz.set(z, [v]);
  }
}

/** Welds the vertices an object's triangles use (spatial hash, 27 neighbour cells) and drops degenerate triangles. */
export function weld(positions: Float32Array, index: Uint32Array, tol: number): Mesh {
  const v: Vec3[] = [];
  const grid = new CellMap<number>();
  const seen = new Map<number, number>();
  const cell = (x: number) => Math.floor(x / tol);
  const at = (i: number): number => {
    const got = seen.get(i);
    if (got !== undefined) return got;
    const p: Vec3 = [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
    const cx = cell(p[0]), cy = cell(p[1]), cz = cell(p[2]);
    let hit = -1;
    for (let dx = -1; dx <= 1 && hit < 0; dx++) for (let dy = -1; dy <= 1 && hit < 0; dy++) for (let dz = -1; dz <= 1 && hit < 0; dz++) {
      const l = grid.get(cx + dx, cy + dy, cz + dz);
      if (l) for (const j of l) if (len(sub(v[j], p)) <= tol) { hit = j; break; }
    }
    if (hit < 0) {
      hit = v.length;
      v.push(p);
      grid.push(cx, cy, cz, hit);
    }
    seen.set(i, hit);
    return hit;
  };
  const t: [number, number, number][] = [];
  if (positions.length / 3 >= EDGE_KEY_BASE) throw new RangeError("Too many vertices in one object.");
  for (let i = 0; i + 2 < index.length; i += 3) {
    const a = at(index[i]), b = at(index[i + 1]), c = at(index[i + 2]);
    if (a === b || b === c || a === c) continue;
    if (len(cross(sub(v[b], v[a]), sub(v[c], v[a]))) < tol * tol) continue;
    t.push([a, b, c]);
  }
  return { v, t };
}

/** Edge key: both vertex numbers (below 2^26, checked in weld) packed exactly into one number. */
const EDGE_KEY_BASE = 2 ** 26;
const ekey = (a: number, b: number) => (a < b ? a * EDGE_KEY_BASE + b : b * EDGE_KEY_BASE + a);

/**
 * Splits triangles at vertices that lie on their open edges (T-junctions),
 * which meshes of joined surfaces often have, so that a closed volume shows
 * as closed.
 */
export function splitTJunctions(m: Mesh, tol: number): void {
  for (let iter = 0; iter < 8; iter++) {
    const count = new Map<number, number>();
    for (const [a, b, c] of m.t) for (const k of [ekey(a, b), ekey(b, c), ekey(c, a)]) count.set(k, (count.get(k) ?? 0) + 1);
    // Candidates: only vertices on open edges can be T-junctions of open edges.
    const open: [number, number][] = [];
    for (const [k, n] of count) if (n === 1) open.push([Math.floor(k / EDGE_KEY_BASE), k % EDGE_KEY_BASE]);
    if (!open.length) return;
    const cand = [...new Set(open.flat())];
    // Uniform grid over the candidates, cell = median open-edge length (at least the tolerance).
    const lens = open.map(([a, b]) => len(sub(m.v[a], m.v[b]))).sort((x, y) => x - y);
    const cell = Math.max(tol, lens[lens.length >> 1]);
    const grid = new CellMap<number>();
    const ci = (x: number) => Math.floor(x / cell);
    for (const w of cand) { const p = m.v[w]; grid.push(ci(p[0]), ci(p[1]), ci(p[2]), w); }
    const near = (a: Vec3, b: Vec3): number[] => {
      const lo = [0, 1, 2].map((k) => ci(Math.min(a[k], b[k]) - tol)), hi = [0, 1, 2].map((k) => ci(Math.max(a[k], b[k]) + tol));
      if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) > 4096) return cand;
      const out: number[] = [];
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const l = grid.get(x, y, z); if (l) for (const w of l) out.push(w); }
      return out;
    };
    let changed = false;
    const out: [number, number, number][] = [];
    for (const tri of m.t) {
      let done = false;
      for (let e = 0; e < 3 && !done; e++) {
        const a = tri[e], b = tri[(e + 1) % 3], c = tri[(e + 2) % 3];
        if (count.get(ekey(a, b)) !== 1) continue;
        const ab = sub(m.v[b], m.v[a]);
        const l2 = dot(ab, ab);
        const on: { i: number; s: number }[] = [];
        for (const w of near(m.v[a], m.v[b])) {
          if (w === a || w === b) continue;
          const s = dot(sub(m.v[w], m.v[a]), ab) / l2;
          if (s <= 1e-9 || s >= 1 - 1e-9) continue;
          if (len(sub(m.v[w], add(m.v[a], scale(ab, s)))) <= tol) on.push({ i: w, s });
        }
        if (!on.length) continue;
        on.sort((p, q) => p.s - q.s);
        const chain = [a, ...on.map((o) => o.i), b];
        for (let k = 0; k + 1 < chain.length; k++) out.push([chain[k], chain[k + 1], c]);
        done = true;
        changed = true;
      }
      if (!done) out.push(tri);
    }
    m.t = out;
    if (!changed) return;
  }
}

interface Shell { tris: [number, number, number][] }
type ShellCheck = { shells: Shell[] } | { error: "not-closed" | "non-manifold" | "mixed-normals" };

/** Splits a mesh into closed shells, each oriented with normals pointing out. */
export function closedShells(m: Mesh): ShellCheck {
  const edges = new Map<number, number[]>();
  m.t.forEach((t, i) => { for (const k of [ekey(t[0], t[1]), ekey(t[1], t[2]), ekey(t[2], t[0])]) { const l = edges.get(k); if (l) l.push(i); else edges.set(k, [i]); } });
  for (const l of edges.values()) {
    if (l.length === 1) return { error: "not-closed" };
    if (l.length > 2) return { error: "non-manifold" };
  }
  const has = (t: [number, number, number], a: number, b: number) => (t[0] === a && t[1] === b) || (t[1] === a && t[2] === b) || (t[2] === a && t[0] === b);
  const sign = new Int8Array(m.t.length);
  const shells: Shell[] = [];
  for (let s = 0; s < m.t.length; s++) {
    if (sign[s]) continue;
    sign[s] = 1;
    const comp = [s];
    for (let q = 0; q < comp.length; q++) {
      const i = comp[q], t = m.t[i];
      for (let e = 0; e < 3; e++) {
        const a = t[e], b = t[(e + 1) % 3];
        const j = edges.get(ekey(a, b))!.find((x) => x !== i)!;
        // Same stored direction on both triangles means one of them must be flipped.
        const want = (has(m.t[j], a, b) ? -1 : 1) * sign[i];
        if (!sign[j]) { sign[j] = want; comp.push(j); } else if (sign[j] !== want) return { error: "mixed-normals" };
      }
    }
    const tris = comp.map((i): [number, number, number] => (sign[i] > 0 ? m.t[i] : [m.t[i][0], m.t[i][2], m.t[i][1]]));
    let vol = 0;
    for (const [a, b, c] of tris) vol += dot(m.v[a], cross(m.v[b], m.v[c])) / 6;
    shells.push({ tris: vol >= 0 ? tris : tris.map(([a, b, c]) => [a, c, b]) });
  }
  return { shells };
}

function shellVolume(m: Mesh, s: Shell): number {
  let vol = 0;
  for (const [a, b, c] of s.tris) vol += dot(m.v[a], cross(m.v[b], m.v[c])) / 6;
  return vol;
}

/** A point strictly inside a closed outward shell: the centroid of its largest triangle, moved inward by `depth`. */
function interiorPoint(m: Mesh, s: Shell, depth: number): Vec3 {
  let best = s.tris[0], area = -1;
  for (const t of s.tris) { const a = len(cross(sub(m.v[t[1]], m.v[t[0]]), sub(m.v[t[2]], m.v[t[0]]))); if (a > area) { area = a; best = t; } }
  const n = unit(cross(sub(m.v[best[1]], m.v[best[0]]), sub(m.v[best[2]], m.v[best[0]])));
  const c = scale(add(add(m.v[best[0]], m.v[best[1]]), m.v[best[2]]), 1 / 3);
  return sub(c, scale(n, depth));
}

/**
 * Sample points just inside a shell: on every triangle, its centroid and three points near its
 * corners, each moved `depth` inward along the triangle's normal (for the overlap check).
 */
function innerSamples(m: Mesh, s: Shell, depth: number): Vec3[] {
  const out: Vec3[] = [];
  const W = [[1 / 3, 1 / 3, 1 / 3], [0.8, 0.1, 0.1], [0.1, 0.8, 0.1], [0.1, 0.1, 0.8]];
  for (const [a, b, c] of s.tris) {
    const n = unit(cross(sub(m.v[b], m.v[a]), sub(m.v[c], m.v[a])));
    for (const [wa, wb, wc] of W) out.push(sub(add(add(scale(m.v[a], wa), scale(m.v[b], wb)), scale(m.v[c], wc)), scale(n, depth)));
  }
  return out;
}

/**
 * Does an edge of shell A pass through a face of shell B, with its ends more than `gap` on either side of
 * that face's plane? Rooms that cross (a plus shape) do this even when no sample point lands in the other.
 */
function edgesCross(ma: Mesh, A: Shell, mb: Mesh, B: Shell, box: Box, gap: number): boolean {
  const inBox = (p: Vec3) => p.every((x, k) => x >= box.min[k] - gap && x <= box.max[k] + gap);
  const tris = B.tris.map((t) => ({ t, b: boxOf(t.map((i) => mb.v[i])) }))
    .filter(({ b }) => [0, 1, 2].every((k) => b.max[k] >= box.min[k] - gap && b.min[k] <= box.max[k] + gap));
  if (!tris.length) return false;
  // Bin B's triangles in a grid (cell about twice their mean size) and test each edge only against its cells.
  let total = 0;
  for (const { b } of tris) total += Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
  const cell = Math.max(1e-3, (2 * total) / tris.length);
  const near = boxGrid(tris.map(({ t, b }) => ({ box: b, item: t })), cell);
  const seen = new Set<number>();
  for (const t of A.tris) for (let e = 0; e < 3; e++) {
    const a = t[e], b = t[(e + 1) % 3], k = ekey(a, b);
    if (seen.has(k)) continue;
    seen.add(k);
    const p = ma.v[a], q = ma.v[b];
    if (!inBox(p) && !inBox(q) && !boxesTouch(boxOf([p, q]), box, gap)) continue;
    const eb = boxOf([p, q]);
    const cells = [0, 1, 2].reduce((n, k) => n * (Math.floor((eb.max[k] + gap) / cell) - Math.floor((eb.min[k] - gap) / cell) + 1), 1);
    for (const [i, j, l] of cells > 4096 ? tris.map((x) => x.t) : near(eb, gap)) {
      const v0 = mb.v[i], v1 = mb.v[j], v2 = mb.v[l];
      const n = unit(cross(sub(v1, v0), sub(v2, v0)));
      const dp = dot(sub(p, v0), n), dq = dot(sub(q, v0), n);
      if (!((dp > gap && dq < -gap) || (dp < -gap && dq > gap))) continue;
      const x = add(p, scale(sub(q, p), dp / (dp - dq)));
      // Inside the triangle: on the inner side of all three edges.
      const s1 = dot(cross(sub(v1, v0), sub(x, v0)), n), s2 = dot(cross(sub(v2, v1), sub(x, v1)), n), s3 = dot(cross(sub(v0, v2), sub(x, v2)), n);
      if (s1 > 0 && s2 > 0 && s3 > 0) return true;
    }
  }
  return false;
}

const RAY: Vec3 = unit([0.5773, 0.5774, 0.5775]);

/**
 * Triangles of a shell binned by their shadow on the plane across the test ray, so a parity test only
 * looks at the triangles the ray can hit (rooms with thousands of triangles stay fast).
 */
interface RayIndex { u: Vec3; v: Vec3; cell: number; grid: Map<string, number[]> }
const rayIndexes = new WeakMap<Shell, RayIndex>();
function rayIndex(m: Mesh, s: Shell): RayIndex {
  let ix = rayIndexes.get(s);
  if (ix) return ix;
  const u = unit(cross(RAY, Math.abs(RAY[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), v = cross(RAY, u);
  const boxes = s.tris.map((t) => {
    const a = t.map((i) => dot(m.v[i], u)), b = t.map((i) => dot(m.v[i], v));
    return [Math.min(...a), Math.max(...a), Math.min(...b), Math.max(...b)];
  });
  let total = 0;
  for (const [a0, a1, b0, b1] of boxes) total += Math.max(a1 - a0, b1 - b0);
  const cell = Math.max(1e-3, (2 * total) / Math.max(1, boxes.length));
  const grid = new Map<string, number[]>();
  boxes.forEach(([a0, a1, b0, b1], t) => {
    for (let x = Math.floor(a0 / cell); x <= Math.floor(a1 / cell); x++) for (let y = Math.floor(b0 / cell); y <= Math.floor(b1 / cell); y++) {
      const k = `${x},${y}`, l = grid.get(k);
      if (l) l.push(t); else grid.set(k, [t]);
    }
  });
  ix = { u, v, cell, grid };
  rayIndexes.set(s, ix);
  return ix;
}

/** Is point p inside the closed shell (ray parity along a slightly tilted direction)? */
function insideShell(m: Mesh, s: Shell, p: Vec3): boolean {
  const ix = rayIndex(m, s);
  const cand = ix.grid.get(`${Math.floor(dot(p, ix.u) / ix.cell)},${Math.floor(dot(p, ix.v) / ix.cell)}`) ?? [];
  let hits = 0;
  for (const ti of cand) {
    const [a, b, c] = s.tris[ti];
    const e1 = sub(m.v[b], m.v[a]), e2 = sub(m.v[c], m.v[a]);
    const h = cross(RAY, e2), det = dot(e1, h);
    if (Math.abs(det) < 1e-12) continue;
    const sv = sub(p, m.v[a]), uu = dot(sv, h) / det;
    if (uu < 0 || uu > 1) continue;
    const q = cross(sv, e1), w = dot(RAY, q) / det;
    if (w < 0 || uu + w > 1) continue;
    if (dot(e2, q) / det > 0) hits++;
  }
  return hits % 2 === 1;
}

// ---------------------------------------------------------------- planar regions

/** A planar region of an object: its plane and its outline (Clipper paths in the frame, outer + holes). */
interface Region { f: Frame; paths: PathsD; box: Box; pts: Vec3[] }

/**
 * Groups edge-connected triangles whose normals are within the angle
 * tolerance of the first one and whose corners are within `planeTol` of its
 * plane, and unions each group in 2D. `twoSided` (glass, shades) also takes
 * triangles that face the other way.
 */
function regions(m: Mesh, tris: [number, number, number][], cosTol: number, planeTol: number, twoSided: boolean): Region[] {
  const edges = new Map<number, number[]>();
  tris.forEach((t, i) => { for (const k of [ekey(t[0], t[1]), ekey(t[1], t[2]), ekey(t[2], t[0])]) { const l = edges.get(k); if (l) l.push(i); else edges.set(k, [i]); } });
  const area = tris.map(([a, b, c]) => cross(sub(m.v[b], m.v[a]), sub(m.v[c], m.v[a])));
  const nrm = area.map(unit);
  const taken = new Uint8Array(tris.length);
  const out: Region[] = [];
  for (let s = 0; s < tris.length; s++) {
    if (taken[s]) continue;
    taken[s] = 1;
    const n0 = nrm[s], d0 = dot(n0, m.v[tris[s][0]]);
    const group = [s];
    const flip = new Map<number, boolean>([[s, false]]);
    for (let q = 0; q < group.length; q++) {
      const t = tris[group[q]];
      for (const k of [ekey(t[0], t[1]), ekey(t[1], t[2]), ekey(t[2], t[0])]) {
        for (const j of edges.get(k)!) {
          if (taken[j]) continue;
          const c = dot(nrm[j], n0);
          if (c < cosTol && !(twoSided && -c >= cosTol)) continue;
          if (tris[j].some((i) => Math.abs(dot(n0, m.v[i]) - d0) > planeTol)) continue;
          taken[j] = 1;
          group.push(j);
          flip.set(j, c < 0);
        }
      }
    }
    // Plane: area-weighted normal and centroid of the group.
    let nv: Vec3 = [0, 0, 0], cen: Vec3 = [0, 0, 0], at = 0;
    for (const i of group) {
      const a = flip.get(i) ? scale(area[i], -1) : area[i];
      nv = add(nv, a);
      const w = len(area[i]);
      const [p, q, r] = tris[i].map((x) => m.v[x]);
      cen = add(cen, scale(add(add(p, q), r), w / 3));
      at += w;
    }
    if (at <= 0) continue;
    const f = frameOf(unit(nv), scale(cen, 1 / at));
    const tri2: PathsD = group.map((i) => {
      const pts = tris[i].map((x) => to2(f, m.v[x]));
      return flip.get(i) ? [pts[0], pts[2], pts[1]] : pts;
    });
    const paths = unionD(tri2, FillRule.NonZero, PREC);
    if (!paths.length) continue;
    const pts = [...new Set(group.flatMap((i) => tris[i]))].map((x) => m.v[x]);
    out.push({ f, paths, box: boxOf(pts), pts });
  }
  return out;
}

// ---------------------------------------------------------------- hole-free pieces

const pathsArea = (p: PathsD) => p.reduce((s, q) => s + areaD(q), 0);

/** Outer paths with their holes, from Clipper output (any nesting). */
function nest(paths: PathsD): { outer: PathD; holes: PathD[] }[] {
  const tree = new PolyTreeD();
  booleanOpDWithPolyTree(ClipType.Union, paths, null, tree, FillRule.NonZero, PREC);
  const out: { outer: PathD; holes: PathD[] }[] = [];
  const walk = (node: PolyPathD) => {
    for (let i = 0; i < node.count; i++) {
      const o = node.child(i);
      const holes: PathD[] = [];
      for (let j = 0; j < o.count; j++) {
        const h = o.child(j);
        holes.push(h.poly!);
        walk(h); // islands inside holes
      }
      out.push({ outer: o.poly!, holes });
    }
  };
  walk(tree);
  return out;
}

/**
 * Simple polygons without holes covering `paths` exactly: each hole is cut
 * open by a line across its middle (EnergyPlus surfaces cannot have holes).
 */
export function holeFree(paths: PathsD): PathD[] {
  const out: PathD[] = [];
  const todo = nest(paths);
  while (todo.length) {
    const { outer, holes } = todo.pop()!;
    if (!holes.length) {
      let p = trimCollinearD(outer, PREC);
      if (areaD(p) < 0) p = [...p].reverse();
      if (p.length >= 3 && areaD(p) >= MIN_AREA) out.push(p);
      continue;
    }
    const h = holes[0];
    let lo = Infinity, hi = -Infinity, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const q of h) { lo = Math.min(lo, q.y); hi = Math.max(hi, q.y); }
    for (const q of outer) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    const c = (lo + hi) / 2;
    const rect = (a: number, b: number): PathD => [{ x: x0 - 1, y: a }, { x: x1 + 1, y: a }, { x: x1 + 1, y: b }, { x: x0 - 1, y: b }];
    for (const r of [rect(y0 - 1, c), rect(c, y1 + 1)]) todo.push(...nest(intersectD([outer, ...holes], [r], FillRule.NonZero, PREC)));
  }
  return out;
}

// ---------------------------------------------------------------- convex pieces

type P2 = { x: number; y: number };
const cross2 = (o: P2, a: P2, b: P2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Counter-clockwise polygon with no reflex corner (collinear corners allowed). */
export function isConvex(p: PathD): boolean {
  for (let i = 0; i < p.length; i++) if (cross2(p[i], p[(i + 1) % p.length], p[(i + 2) % p.length]) < -1e-9) return false;
  return true;
}

/** Ear-clipping triangulation of a simple counter-clockwise polygon, as index triples. */
function triangulate(p: PathD): [number, number, number][] {
  const idx = p.map((_, i) => i);
  const out: [number, number, number][] = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 10_000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = p[i0], b = p[i1], c = p[i2];
      if (cross2(a, b, c) <= 1e-12) continue; // reflex or flat corner: not an ear
      let inside = false;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        const q = p[j];
        if (cross2(a, b, q) >= -1e-12 && cross2(b, c, q) >= -1e-12 && cross2(c, a, q) >= -1e-12) { inside = true; break; }
      }
      if (inside) continue;
      out.push([i0, i1, i2]);
      idx.splice(k, 1);
      cut = true;
      break;
    }
    if (!cut) break; // numerically degenerate: give up on the rest
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

/**
 * Splits a simple polygon into convex pieces (triangulation, then
 * Hertel-Mehlhorn: merge neighbours while the union stays convex).
 * EnergyPlus's shading calculation needs convex sunlit surfaces.
 */
export function convexPieces(p: PathD): PathD[] {
  if (isConvex(p)) return [p];
  // Corners that are reflex by less than the rounding are straight: a tessellated curve stays one piece.
  const st = straighten(p);
  if (st.length >= 3 && isConvex(st)) return [st];
  const whole = areaD(p);
  // Pieces may drop corners within 0.1 mm of a straight line (hertelMehlhorn): allow that much along the outline.
  let per = 0;
  for (let i = 0; i < p.length; i++) per += Math.hypot(p[(i + 1) % p.length].x - p[i].x, p[(i + 1) % p.length].y - p[i].y);
  const adds = (pieces: PathD[]) => Math.abs(pieces.reduce((t, q) => t + areaD(q), 0) - whole) <= 1e-9 + 1e-7 * Math.abs(whole) + 1e-4 * per;
  // A ring that touches itself at a vertex (Clipper can output these) is two simple rings when both turn the same way.
  for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
    if (Math.abs(p[i].x - p[j].x) < 1e-9 && Math.abs(p[i].y - p[j].y) < 1e-9) {
      const a = p.slice(i, j), b = [...p.slice(j), ...p.slice(0, i)];
      if (a.length >= 3 && b.length >= 3 && areaD(a) > 0 && areaD(b) > 0) {
        const pieces = [a, b].flatMap(convexPieces);
        if (adds(pieces)) return pieces;
      }
      return slabs(p);
    }
  }
  const pieces = hertelMehlhorn(p);
  // Never lose area: if the decomposition does not add up, cut into slabs instead.
  return adds(pieces) ? pieces : slabs(p);
}

/**
 * Convex pieces by horizontal slabs between successive corner heights: no corner lies inside a
 * slab, so each piece is a trapezoid. More pieces than Hertel-Mehlhorn, but exact for any outline.
 */
function slabs(p: PathD): PathD[] {
  const ys = [...new Set(p.map((q) => q.y))].sort((a, b) => a - b);
  let x0 = Infinity, x1 = -Infinity;
  for (const q of p) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); }
  const out: PathD[] = [];
  for (let k = 0; k + 1 < ys.length; k++) {
    const rect: PathD = [{ x: x0 - 1, y: ys[k] }, { x: x1 + 1, y: ys[k] }, { x: x1 + 1, y: ys[k + 1] }, { x: x0 - 1, y: ys[k + 1] }];
    for (let q of intersectD([p], [rect], FillRule.NonZero, PREC)) {
      q = trimCollinearD(q, PREC);
      if (areaD(q) < 0) q = [...q].reverse();
      if (q.length >= 3 && areaD(q) > 1e-12) out.push(q);
    }
  }
  return out;
}

function hertelMehlhorn(p: PathD): PathD[] {
  // Triangles, then merge across shared edges while the union stays convex. Directed edges map to
  // their part, so each merge is found in constant time (no rescans of all pairs).
  const parts = new Map<number, number[]>();
  const owner = new Map<string, number>();
  const ek = (u: number, v: number) => `${u},${v}`;
  triangulate(p).forEach((t, n) => { parts.set(n, [...t]); for (let k = 0; k < 3; k++) owner.set(ek(t[k], t[(k + 1) % 3]), n); });
  for (const a of [...parts.keys()]) {
    let A = parts.get(a);
    if (!A) continue;
    for (let i = 0; i < A.length; i++) {
      const u = A[i], v = A[(i + 1) % A.length];
      const b = owner.get(ek(v, u));
      if (b === undefined || b === a) continue;
      const B = parts.get(b)!;
      const j = B.findIndex((x, k) => x === v && B[(k + 1) % B.length] === u);
      // Union: A from v round to u, then B from u round to v (without repeating u, v).
      const ring: number[] = [];
      for (let k = 0; k < A.length; k++) ring.push(A[(i + 1 + k) % A.length]);
      for (let k = 2; k < B.length; k++) ring.push(B[(j + k) % B.length]);
      if (!isConvex(ring.map((x) => p[x]))) continue;
      owner.delete(ek(u, v)); owner.delete(ek(v, u));
      for (let k = 0; k < B.length; k++) { const e = ek(B[k], B[(k + 1) % B.length]); if (owner.get(e) === b) owner.set(e, a); }
      parts.delete(b);
      parts.set(a, ring);
      A = ring;
      i = -1; // scan the grown part again
    }
  }
  // Drop corners that lie on the line of their neighbours within Clipper's rounding (0.1 mm): EnergyPlus
  // reads such a corner as a fold ("non-planar", "upside down") and a piece left with < 3 corners is a sliver.
  const out: PathD[] = [];
  for (const r of parts.values()) { const q = straighten(r.map((x) => p[x])); if (q.length >= 3) out.push(q); }
  return out;
}

/** Drops corners within 0.1 mm (Clipper's rounding) of the line through their neighbours. */
function straighten(p: PathD): PathD {
  const onLine = (a: P2, b: P2, c: P2) => { const l = Math.hypot(c.x - a.x, c.y - a.y); return l < 1e-12 || Math.abs(cross2(a, b, c)) / l < 1e-4; };
  let q = p;
  for (let k = 0; k < q.length && q.length >= 3;) {
    if (onLine(q[(k + q.length - 1) % q.length], q[k], q[(k + 1) % q.length])) { q = q.filter((_, n) => n !== k); k = Math.max(0, k - 1); } else k++;
  }
  return q;
}

// ---------------------------------------------------------------- rooms

interface RoomFace { region: Region; room: number }

interface Piece { poly: Vec3[]; type: FaceType; boundary: { kind: "outdoors" | "ground" } | { kind: "surface"; room: number; partner: number } }

const faceType = (n: Vec3): FaceType => {
  const tilt = (Math.acos(Math.max(-1, Math.min(1, n[2]))) * 180) / Math.PI;
  return tilt < 60 ? "roof" : tilt > 130 ? "floor" : "wall";
};
/** The other side of a shared face: a ceiling seen from above is the floor of the room over it. */
const otherSide = (t: FaceType): FaceType => (t === "roof" ? "floor" : t === "floor" ? "roof" : t);

const safeId = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60) || "x";

/** Maps paths from frame a to frame b (through 3D; the offset between parallel planes is dropped). */
const mapPaths = (p: PathsD, a: Frame, b: Frame): PathsD => p.map((q) => q.map((pt) => to2(b, to3(a, pt))));

/** Moves points onto target points closer than `tol` (in-plane snapping of touching faces). */
function snapPaths(p: PathsD, targets: PathsD, tol: number): PathsD {
  const t = targets.flat();
  return p.map((q) => q.map((pt) => {
    let best = pt, d = tol;
    for (const c of t) { const e = Math.hypot(c.x - pt.x, c.y - pt.y); if (e <= d) { d = e; best = c; } }
    return best;
  }));
}

/** Narrower than `w` on average (2 × area / perimeter): a clipping sliver, not a surface. */
function isSliver(p: PathD, w: number): boolean {
  let per = 0;
  for (let i = 0; i < p.length; i++) per += Math.hypot(p[(i + 1) % p.length].x - p[i].x, p[(i + 1) % p.length].y - p[i].y);
  return per > 0 && (2 * Math.abs(areaD(p))) / per < w;
}

/**
 * Splits a convex polygon into EnergyPlus window shapes: rectangles stay whole, anything else
 * becomes triangles (EnergyPlus takes 3 or 4 corners, and replaces a 4-cornered window that is
 * not a rectangle by an "equivalent" rectangle, which moves it; triangles are kept as drawn).
 */
function windowPieces(p: PathD): PathD[] {
  if (p.length === 3) return [p];
  if (p.length === 4) {
    const square = p.every((q, i) => {
      const a = p[(i + 3) % 4], b = p[(i + 1) % 4];
      const u = { x: a.x - q.x, y: a.y - q.y }, v = { x: b.x - q.x, y: b.y - q.y };
      return Math.abs(u.x * v.x + u.y * v.y) <= 1e-6 * Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
    });
    if (square) return [p];
  }
  // A fan from the centre gives triangles of even size (a fan from one corner gives slivers on round panes).
  const c = centroid2(p);
  return p.map((q, i) => [c, q, p[(i + 1) % p.length]]).filter((t) => areaD(t) > 1e-9);
}

/** Unique ids, compared without case (EnergyPlus names are case-insensitive; idf.ts checkModel). */
function idRegistry() {
  const used = new Set<string>();
  return (base: string) => {
    let id = base, k = 2;
    while (used.has(id.toLowerCase())) id = `${base}-${k++}`;
    used.add(id.toLowerCase());
    return id;
  };
}

/** Uniform grid of boxes for neighbour queries (glass on faces, room pairs). */
function boxGrid<T>(items: { box: Box; item: T }[], cell: number) {
  const grid = new CellMap<T>();
  const c = (x: number) => Math.floor(x / cell);
  for (const { box, item } of items) {
    for (let x = c(box.min[0]); x <= c(box.max[0]); x++) for (let y = c(box.min[1]); y <= c(box.max[1]); y++) for (let z = c(box.min[2]); z <= c(box.max[2]); z++) {
      grid.push(x, y, z, item);
    }
  }
  return (box: Box, pad: number): T[] => {
    const out = new Set<T>();
    for (let x = c(box.min[0] - pad); x <= c(box.max[0] + pad); x++) for (let y = c(box.min[1] - pad); y <= c(box.max[1] + pad); y++) for (let z = c(box.min[2] - pad); z <= c(box.max[2] + pad); z++) {
      const l = grid.get(x, y, z);
      if (l) for (const t of l) out.add(t);
    }
    return [...out];
  };
}

/**
 * Makes rooms from the input objects (see the top of this file). Expects
 * coordinates near the origin, as the import leaves them (it recentres
 * models): plane and volume sums lose precision far away (about 100 km).
 */
export function makeRooms(input: RoomInput, opts: RoomOptions = {}): RoomResult {
  const weldM = opts.weldM ?? 0.001;
  const gap = opts.maxGapM ?? 0.01;
  const cosTol = Math.cos(((opts.angleTolDeg ?? 1) * Math.PI) / 180);
  const windowGap = opts.windowGapM ?? 0.5;
  const issues: RoomIssue[] = [];
  const claim = idRegistry();

  // 1-3: closed shells -> rooms -> planar regions.
  interface RawRoom { id: string; name: string; source: string; faces: RoomFace[]; m: Mesh; shell: Shell; box: Box }
  const rawRooms: RawRoom[] = [];
  const allFaces: RoomFace[] = [];
  /** Room objects whose every volume is too small for a person: shading objects instead. */
  const asShade = new Set<RoomSourceObject>();
  for (const o of input.objects) {
    if (o.kind !== "room") continue;
    const label = o.name || o.id;
    if (o.index.length / 3 > MAX_ROOM_TRIANGLES) { issue(issues, o.id, "too-detailed", label); continue; }
    const m = weld(o.positions, o.index, weldM);
    splitTJunctions(m, weldM);
    const sc = closedShells(m);
    if ("error" in sc) { issue(issues, o.id, sc.error, label); continue; }
    const shells = sc.shells;
    // Hollow: a point strictly inside one shell lies inside another (shells that only touch are two rooms).
    if (shells.length > 1 && shells.some((a) => shells.some((b) => a !== b && insideShell(m, a, interiorPoint(m, b, Math.max(weldM, 1e-3)))))) { issue(issues, o.id, "hollow", label); continue; }
    const boxes = shells.map((s) => boxOf(s.tris.flat().map((i) => m.v[i])));
    const vols = shells.map((s) => shellVolume(m, s));
    const personSized = (k: number) => {
      const h = boxes[k].max[2] - boxes[k].min[2];
      return h >= MIN_ROOM_HEIGHT_M && vols[k] / h >= MIN_ROOM_FLOOR_M2;
    };
    if (vols.every((v) => v >= 0.1) && !shells.some((_, k) => personSized(k))) { issue(issues, o.id, "not-a-room", label); asShade.add(o); continue; }
    shells.forEach((s, k) => {
      if (vols[k] < 0.1) { issue(issues, o.id, "tiny", label); return; }
      if (!personSized(k)) { issue(issues, o.id, "not-a-room", label); return; }
      const room = rawRooms.length;
      const r: RawRoom = {
        id: claim("r-" + safeId(o.id) + (shells.length > 1 ? `-${k + 1}` : "")), name: shells.length > 1 ? `${label} (${k + 1})` : label, source: o.id,
        faces: [], m, shell: s, box: boxes[k],
      };
      for (const g of regions(m, s.tris, cosTol, gap, false)) { const f = { region: g, room }; r.faces.push(f); allFaces.push(f); }
      rawRooms.push(r);
    });
  }

  // Overlapping rooms: sample points just inside one room that lie inside another.
  const overlapped = new Set<string>();
  const reportOverlap = (a: RawRoom, b: RawRoom) => {
    const [p, q] = [a, b].sort((x, y) => (x.id < y.id ? -1 : 1));
    const key = `${p.id}|${q.id}`;
    if (!overlapped.has(key)) { overlapped.add(key); issue(issues, p.source, "overlap", `${p.name}, ${q.name}`); }
  };
  {
    const roomsNear = boxGrid(rawRooms.map((r, i) => ({ box: r.box, item: i })), 10);
    for (let i = 0; i < rawRooms.length; i++) {
      const A = rawRooms[i];
      for (const j of roomsNear(A.box, 0)) {
        if (j <= i) continue;
        const B = rawRooms[j];
        // Boxes must overlap by more than the gap on every axis (touching rooms do not).
        if (![0, 1, 2].every((k) => Math.min(A.box.max[k], B.box.max[k]) - Math.max(A.box.min[k], B.box.min[k]) > 2 * gap)) continue;
        const inside = (P: RawRoom, Q: RawRoom) => innerSamples(P.m, P.shell, 2 * gap).some((pt) =>
          pt.every((x, k) => x > Q.box.min[k] && x < Q.box.max[k]) && insideShell(Q.m, Q.shell, pt));
        const common: Box = { min: [0, 1, 2].map((k) => Math.max(A.box.min[k], B.box.min[k])) as Vec3, max: [0, 1, 2].map((k) => Math.min(A.box.max[k], B.box.max[k])) as Vec3 };
        if (inside(B, A) || inside(A, B) || edgesCross(A.m, A.shell, B.m, B.shell, common, gap) || edgesCross(B.m, B.shell, A.m, A.shell, common, gap)) reportOverlap(A, B);
      }
    }
  }

  // 4: faces that touch faces of other rooms (sweep on x, then plane tests).
  const order = allFaces.map((_, i) => i).sort((a, b) => allFaces[a].region.box.min[0] - allFaces[b].region.box.min[0]);
  const partners = allFaces.map(() => [] as number[]);
  const shared = new Map<string, Vec3[][]>(); // "i,j" (i < j) -> pieces in 3D, oriented as face i
  const planeDist = (A: Region, B: Region) => Math.abs(dot(A.f.n, B.f.o) - A.f.d);
  for (let x = 0; x < order.length; x++) {
    const i = order[x], A = allFaces[i];
    for (let y = x + 1; y < order.length; y++) {
      const j = order[y], B = allFaces[j];
      if (B.region.box.min[0] > A.region.box.max[0] + gap) break;
      if (A.room === B.room || !boxesTouch(A.region.box, B.region.box, gap)) continue;
      const c = dot(A.region.f.n, B.region.f.n);
      if (Math.abs(c) < cosTol || planeDist(A.region, B.region) > gap || planeDist(B.region, A.region) > gap) continue;
      const [lo, hi] = i < j ? [i, j] : [j, i];
      const L = allFaces[lo].region, H = allFaces[hi].region;
      // In the lower face's frame, with the other face's corners snapped onto its corners within the gap.
      const common = intersectD(L.paths, snapPaths(mapPaths(H.paths, H.f, L.f), L.paths, gap), FillRule.NonZero, PREC);
      if (Math.abs(pathsArea(common)) < MIN_AREA) continue;
      if (c > 0) { reportOverlap(rawRooms[A.room], rawRooms[B.room]); continue; } // same-facing: the rooms overlap
      const pieces3 = holeFree(common).filter((p) => !isSliver(p, gap)).map((p) => p.map((q) => to3(L.f, q)));
      if (!pieces3.length) continue;
      shared.set(`${lo},${hi}`, pieces3);
      partners[i].push(j);
      partners[j].push(i);
    }
  }

  // Ground: floors at the lowest room floor (or the given height).
  let groundZ = opts.groundZ;
  if (groundZ === undefined) {
    groundZ = Infinity;
    for (const A of allFaces) if (faceType(A.region.f.n) === "floor") groundZ = Math.min(groundZ, A.region.box.min[2]);
  }
  // Floors at or below the ground level (a basement's floor when the ground is set above it) touch the ground.
  const onGround = (A: RoomFace) => groundZ != null && Number.isFinite(groundZ) && faceType(A.region.f.n) === "floor"
    && A.region.box.max[2] <= groundZ + gap;

  // Pieces of every face: the parts touching other rooms, then the rest (outdoors or ground).
  const pieces: Piece[][] = allFaces.map(() => []);
  allFaces.forEach((A, i) => {
    const F = A.region.f;
    const own = faceType(F.n);
    for (const j of partners[i]) {
      const [lo, hi] = i < j ? [i, j] : [j, i];
      // Both sides take their type from the lower face, so a ceiling always meets a floor.
      const loType = faceType(allFaces[lo].region.f.n);
      for (const p of shared.get(`${lo},${hi}`)!) pieces[i].push({ poly: i === lo ? p : [...p].reverse(), type: i === lo ? loType : otherSide(loType), boundary: { kind: "surface", room: allFaces[j].room, partner: j } });
    }
    const others = partners[i].flatMap((j) => snapPaths(mapPaths(allFaces[j].region.paths, allFaces[j].region.f, F), A.region.paths, gap));
    const rest = others.length ? differenceD(A.region.paths, others, FillRule.NonZero, PREC) : A.region.paths;
    // Outdoor pieces cast and receive sun: convex only (EnergyPlus shading). Ground floors stay whole.
    const ground = onGround(A);
    for (const p of holeFree(rest)) {
      if (isSliver(p, gap)) continue;
      for (const c of ground ? [p] : convexPieces(p)) pieces[i].push({ poly: c.map((q) => to3(F, q)), type: own, boundary: { kind: ground ? "ground" : "outdoors" } });
    }
  });

  // Snap: one vertex for points that came out of different clip calls at the same place.
  const SNAP = 5e-4;
  const snap = new Map<string, Vec3[]>();
  const snapped = (p: Vec3): Vec3 => {
    const k = (x: number) => Math.round(x / SNAP);
    const cx = k(p[0]), cy = k(p[1]), cz = k(p[2]);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const q of snap.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) if (len(sub(q, p)) <= SNAP) return q;
    }
    const key = `${cx},${cy},${cz}`;
    const l = snap.get(key);
    if (l) l.push(p); else snap.set(key, [p]);
    return p;
  };
  // The model's own corners win over clipped copies of them (Clipper rounds to 0.1 mm in each face's frame).
  for (const A of allFaces) for (const p of A.region.pts) snapped(p);

  // EnergyRoom objects.
  const rooms: EnergyRoom[] = rawRooms.map((r) => ({
    id: r.id, name: r.name, faces: [], programId: opts.programId ?? "default", constructionSetId: opts.constructionSetId ?? "default",
    conditioned: true, regularlyOccupied: true, multiplier: 1, sourceObjectIds: [r.source],
  }));
  const faceCount = rooms.map(() => 0);
  const byPiece = new Map<string, EnergyFace>();
  allFaces.forEach((A, i) => {
    pieces[i].forEach((p, k) => {
      const poly = p.poly.map(snapped).filter((q, n, a) => q !== a[(n + 1) % a.length]);
      if (poly.length < 3) return;
      const id = claim(`${rooms[A.room].id}-f${++faceCount[A.room]}`);
      const face: EnergyFace = { id, name: id, type: p.type, polygon: poly, boundary: p.boundary.kind === "ground" ? { kind: "ground" } : { kind: "outdoors", sun: true, wind: true }, constructionId: null, apertures: [], doors: [] };
      rooms[A.room].faces.push(face);
      byPiece.set(`${i},${k}`, face);
    });
  });
  // Link surface boundaries: the k-th shared piece of (i, j) on i matches the k-th of (j, i) on j.
  allFaces.forEach((_, i) => {
    const seenWith = new Map<number, number>();
    pieces[i].forEach((p, k) => {
      if (p.boundary.kind !== "surface") return;
      const j = p.boundary.partner;
      const nth = seenWith.get(j) ?? 0;
      seenWith.set(j, nth + 1);
      let count = 0, kk = -1;
      pieces[j].forEach((q, idx) => { if (kk < 0 && q.boundary.kind === "surface" && q.boundary.partner === i && count++ === nth) kk = idx; });
      const other = byPiece.get(`${j},${kk}`), mine = byPiece.get(`${i},${k}`);
      if (other && mine) mine.boundary = { kind: "surface", roomId: rooms[allFaces[j].room].id, faceId: other.id };
    });
  });

  // Floors near the ground that face outdoors: maybe a basement set the ground level too low.
  // A level floor open to outside air at the height where lower rooms end (a basement's top, a split level) is
  // most likely on the ground: say so, since the ground is taken at the lowest floor.
  // Only rooms that stand on nothing (no floor on the ground or on another room) count: an upper floor that
  // overhangs (a cantilever, stepped massing) stands partly on the room below and is left alone.
  if (groundZ != null && Number.isFinite(groundZ)) {
    const level = (f: EnergyFace) => { const z = f.polygon.map((q) => q[2]); return Math.max(...z) - Math.min(...z) <= gap ? z[0] : null; };
    const tops = rooms.flatMap((r) => r.faces.filter((f) => f.type === "roof" && f.boundary.kind === "outdoors").map(level)).filter((z): z is number => z != null);
    const low = rooms.find((r) => {
      const floors = r.faces.filter((f) => f.type === "floor");
      if (!floors.length || floors.some((f) => f.boundary.kind !== "outdoors")) return false;
      return floors.some((f) => { const z = level(f); return z != null && z > groundZ! + gap && tops.some((t) => Math.abs(t - z) <= gap); });
    });
    if (low) issue(issues, rawRooms[rooms.indexOf(low)].source, "check-ground", low.name);
  }

  // Windows.
  placeGlass(input.objects.filter((o) => o.kind === "glass"), rooms, { weldM, gap, cosTol, windowGap, glazingId: opts.glazingId ?? "generic-window", claim }, issues);

  // Shades: convex pieces, like outdoor faces (they cast shadows).
  const shades: EnergyShade[] = [];
  for (const o of input.objects) {
    if (o.kind !== "shade" && o.kind !== "context" && !asShade.has(o)) continue;
    const m = weld(o.positions, o.index, weldM);
    let n = 0;
    for (const g of regions(m, m.t, cosTol, gap, true)) {
      for (const p of holeFree(g.paths)) {
        if (isSliver(p, gap)) continue;
        for (const c of convexPieces(p)) {
          const id = claim(`s-${safeId(o.id)}-${++n}`);
          shades.push({ id, name: `${o.name || o.id} ${n}`, polygon: c.map((q) => to3(g.f, q)), kind: o.kind === "context" ? "context" : "attached" });
        }
      }
    }
  }

  return { rooms, shades, issues };
}

// ---------------------------------------------------------------- glass -> apertures

/**
 * A glass region that is not parallel to the object's largest one and narrower than this (2 × area /
 * perimeter, in m) is an edge of a pane with thickness (a glass box's sides), not glass of its own.
 */
const EDGE_W = 0.3;

function placeGlass(objects: RoomSourceObject[], rooms: EnergyRoom[], o: { weldM: number; gap: number; cosTol: number; windowGap: number; glazingId: string; claim: (s: string) => string }, issues: RoomIssue[]) {
  interface Host { face: EnergyFace; room: EnergyRoom; f: Frame; paths: PathsD; box: Box; taken: PathsD; parts: { paths: PathsD; obj: RoomSourceObject }[] }
  const hosts: Host[] = [];
  for (const room of rooms) for (const face of room.faces) {
    // Windows go in walls and roofs: never in floors or faces on the ground (EnergyPlus refuses windows in a foundation).
    if (face.type === "floor" || face.boundary.kind === "ground") continue;
    const n = unitNormalOf(face.polygon);
    const f = frameOf(n, face.polygon[0]);
    hosts.push({ face, room, f, paths: [face.polygon.map((p) => to2(f, p))], box: boxOf(face.polygon), taken: [], parts: [] });
  }
  const near = boxGrid(hosts.map((h) => ({ box: h.box, item: h })), 4);
  for (const obj of objects) {
    const label = obj.name || obj.id;
    const m = weld(obj.positions, obj.index, o.weldM);
    let placed = false, interior = false;
    const regs = regions(m, m.t, o.cosTol, o.gap, true);
    const areas = regs.map((g) => Math.abs(pathsArea(g.paths)));
    const main = regs[areas.indexOf(Math.max(...areas))];
    regs.forEach((g) => {
      if (Math.abs(dot(g.f.n, main.f.n)) < o.cosTol && holeFree(g.paths).every((p) => isSliver(p, EDGE_W))) return;
      // Candidate faces: parallel, within the window distance, overlapping in the plane.
      const cands: { h: Host; dist: number }[] = [];
      for (const h of near(g.box, o.windowGap)) {
        if (!boxesTouch(g.box, h.box, o.windowGap)) continue;
        const c = dot(g.f.n, h.f.n);
        if (Math.abs(c) < o.cosTol) continue;
        const dist = Math.abs(dot(h.f.n, g.f.o) - h.f.d);
        if (dist > o.windowGap) continue;
        cands.push({ h, dist });
      }
      // Nearest faces first, each taking the glass it covers: glass in a wall's thickness goes onto that wall,
      // not onto one behind it, and glass past a wall's end still reaches the set-back wall next to it.
      cands.sort((a, b) => a.dist - b.dist);
      let left: PathsD = g.paths;
      for (const c of cands) {
        if (Math.abs(pathsArea(left)) < MIN_AREA) break;
        const part = intersectD(c.h.paths, mapPaths(left, g.f, c.h.f), FillRule.NonZero, PREC);
        if (Math.abs(pathsArea(part)) < MIN_AREA) continue;
        left = differenceD(left, mapPaths(part, c.h.f, g.f), FillRule.NonZero, PREC);
        placed = true;
        if (c.h.face.boundary.kind === "surface") { interior = true; continue; }
        c.h.parts.push({ paths: part, obj });
      }
    });
    if (interior) issue(issues, obj.id, "interior-glass", label);
    if (!placed) issue(issues, obj.id, "glass-off-room", label);
  }
  for (const h of hosts) {
    if (!h.parts.length) continue;
    // One object's parts on one face are unioned (both sides of a glass pane land on the same wall).
    const byObj = new Map<RoomSourceObject, PathsD>();
    for (const p of h.parts) byObj.set(p.obj, [...(byObj.get(p.obj) ?? []), ...p.paths]);
    let k = 0;
    const faceArea = polygonArea(h.face.polygon);
    const wins: { poly: PathD; obj: RoomSourceObject }[] = [];
    for (const [obj, paths] of byObj) {
      let mine = unionD(paths, FillRule.NonZero, PREC);
      if (h.taken.length) {
        const rest = differenceD(mine, h.taken, FillRule.NonZero, PREC);
        if (Math.abs(pathsArea(rest)) < Math.abs(pathsArea(mine)) - MIN_AREA) issue(issues, obj.id, "overlapping-glass", h.room.name);
        mine = rest;
      }
      h.taken = unionD([...h.taken, ...mine], FillRule.NonZero, PREC);
      for (const p of holeFree(mine)) if (!isSliver(p, o.gap)) wins.push({ poly: p, obj });
    }
    const glazed = wins.reduce((s, w) => s + areaD(w.poly), 0);
    let shrink = 1;
    if (glazed > MAX_GLAZED * faceArea) {
      shrink = Math.sqrt((MAX_GLAZED * faceArea) / glazed);
      for (const obj of new Set(wins.map((w) => w.obj))) issue(issues, obj.id, "window-shrunk", h.room.name);
    }
    for (const w of wins) {
      let poly = w.poly;
      if (shrink < 1) {
        const c = centroid2(poly);
        poly = poly.map((q) => ({ x: c.x + (q.x - c.x) * shrink, y: c.y + (q.y - c.y) * shrink }));
      }
      // EnergyPlus windows: rectangles or triangles.
      for (const piece of convexPieces(poly).flatMap(windowPieces)) {
        const id = o.claim(`${h.face.id}-w${++k}`);
        const skylight = h.face.type === "roof";
        const ap: EnergyAperture = {
          id, name: `${w.obj.name || w.obj.id} ${k}`, polygon: piece.map((q) => to3(h.f, q)), glazingId: o.glazingId,
          operable: !skylight && !/curtainwall/i.test(w.obj.ifcClass ?? ""), openFraction: 0.5,
        };
        h.face.apertures.push(ap);
      }
    }
  }
}

function unitNormalOf(p: Polygon): Vec3 { return unit(areaVector(p)); }

function centroid2(p: PathD): { x: number; y: number } {
  let a = 0, x = 0, y = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i], r = p[(i + 1) % p.length];
    const c = q.x * r.y - r.x * q.y;
    a += c; x += (q.x + r.x) * c; y += (q.y + r.y) * c;
  }
  return Math.abs(a) < 1e-12 ? p[0] : { x: x / (3 * a), y: y / (3 * a) };
}
