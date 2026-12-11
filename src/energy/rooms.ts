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
  | "overlap" | "interior-glass" | "glass-off-room" | "window-shrunk" | "overlapping-glass";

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
  "overlapping-glass": (n) => [`Glass objects overlap on the same wall ("${n}"); the overlap was counted once.`,
    `أجسام زجاجية متداخلة على الجدار نفسه ("${n}")؛ حُسب التداخل مرة واحدة.`],
};
function issue(out: RoomIssue[], objectId: string, code: RoomIssueCode, arg: string) {
  const [en, ar] = MSG[code](arg);
  out.push({ objectId, code, en, ar });
}

// ---------------------------------------------------------------- mesh clean-up

interface Mesh { v: Vec3[]; t: [number, number, number][] }

/** Welds the vertices an object's triangles use (spatial hash, 27 neighbour cells) and drops degenerate triangles. */
export function weld(positions: Float32Array, index: Uint32Array, tol: number): Mesh {
  const v: Vec3[] = [];
  const grid = new Map<string, number[]>();
  const seen = new Map<number, number>();
  const cell = (x: number) => Math.floor(x / tol);
  const at = (i: number): number => {
    const got = seen.get(i);
    if (got !== undefined) return got;
    const p: Vec3 = [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
    const cx = cell(p[0]), cy = cell(p[1]), cz = cell(p[2]);
    let hit = -1;
    for (let dx = -1; dx <= 1 && hit < 0; dx++) for (let dy = -1; dy <= 1 && hit < 0; dy++) for (let dz = -1; dz <= 1 && hit < 0; dz++) {
      for (const j of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) if (len(sub(v[j], p)) <= tol) { hit = j; break; }
    }
    if (hit < 0) {
      hit = v.length;
      v.push(p);
      const k = `${cx},${cy},${cz}`;
      const list = grid.get(k);
      if (list) list.push(hit); else grid.set(k, [hit]);
    }
    seen.set(i, hit);
    return hit;
  };
  const t: [number, number, number][] = [];
  for (let i = 0; i + 2 < index.length; i += 3) {
    const a = at(index[i]), b = at(index[i + 1]), c = at(index[i + 2]);
    if (a === b || b === c || a === c) continue;
    if (len(cross(sub(v[b], v[a]), sub(v[c], v[a]))) < tol * tol) continue;
    t.push([a, b, c]);
  }
  return { v, t };
}

const ekey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);

/**
 * Splits triangles at vertices that lie on their open edges (T-junctions),
 * which meshes of joined surfaces often have, so that a closed volume shows
 * as closed.
 */
export function splitTJunctions(m: Mesh, tol: number): void {
  for (let iter = 0; iter < 8; iter++) {
    const count = new Map<string, number>();
    for (const [a, b, c] of m.t) for (const k of [ekey(a, b), ekey(b, c), ekey(c, a)]) count.set(k, (count.get(k) ?? 0) + 1);
    const used = new Set<number>();
    for (const tri of m.t) for (const i of tri) used.add(i);
    const usedList = [...used];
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
        for (const w of usedList) {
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
  const edges = new Map<string, number[]>();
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

/** Is point p inside the closed shell (ray parity along a slightly tilted direction)? */
function insideShell(m: Mesh, s: Shell, p: Vec3): boolean {
  const dir: Vec3 = unit([0.5773, 0.5774, 0.5775]);
  let hits = 0;
  for (const [a, b, c] of s.tris) {
    const e1 = sub(m.v[b], m.v[a]), e2 = sub(m.v[c], m.v[a]);
    const h = cross(dir, e2), det = dot(e1, h);
    if (Math.abs(det) < 1e-12) continue;
    const sv = sub(p, m.v[a]), u = dot(sv, h) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(sv, e1), w = dot(dir, q) / det;
    if (w < 0 || u + w > 1) continue;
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
  const edges = new Map<string, number[]>();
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
  let parts: number[][] = triangulate(p).map((t) => [...t]);
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let a = 0; a < parts.length; a++) for (let b = a + 1; b < parts.length; b++) {
      const A = parts[a], B = parts[b];
      // Shared edge: A has (u, v), B has (v, u).
      for (let i = 0; i < A.length; i++) {
        const u = A[i], v = A[(i + 1) % A.length];
        const j = B.findIndex((x, k) => x === v && B[(k + 1) % B.length] === u);
        if (j < 0) continue;
        // Union: A from v round to u, then B from u round to v (without repeating u, v).
        const ring: number[] = [];
        for (let k = 0; k < A.length; k++) ring.push(A[(i + 1 + k) % A.length]);
        for (let k = 2; k < B.length; k++) ring.push(B[(j + k) % B.length]);
        if (!isConvex(ring.map((x) => p[x]))) continue;
        parts[a] = ring;
        parts.splice(b, 1);
        merged = true;
        break outer;
      }
    }
  }
  parts = parts.map((r) => r.filter((x, k) => Math.abs(cross2(p[r[(k + r.length - 1) % r.length]], p[x], p[r[(k + 1) % r.length]])) > 1e-12));
  return parts.filter((r) => r.length >= 3).map((r) => r.map((x) => p[x]));
}

// ---------------------------------------------------------------- rooms

interface RoomFace { region: Region; room: number }

interface Piece { poly: Vec3[]; boundary: { kind: "outdoors" | "ground" } | { kind: "surface"; room: number; partner: number } }

const faceType = (n: Vec3): FaceType => {
  const tilt = (Math.acos(Math.max(-1, Math.min(1, n[2]))) * 180) / Math.PI;
  return tilt < 60 ? "roof" : tilt > 130 ? "floor" : "wall";
};

const safeId = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60) || "room";

/** Maps paths from frame a to frame b (through 3D; the offset between parallel planes is dropped). */
const mapPaths = (p: PathsD, a: Frame, b: Frame): PathsD => p.map((q) => q.map((pt) => to2(b, to3(a, pt))));

export function makeRooms(input: RoomInput, opts: RoomOptions = {}): RoomResult {
  const weldM = opts.weldM ?? 0.001;
  const gap = opts.maxGapM ?? 0.01;
  const cosTol = Math.cos(((opts.angleTolDeg ?? 1) * Math.PI) / 180);
  const windowGap = opts.windowGapM ?? 0.5;
  const issues: RoomIssue[] = [];

  // 1-3: closed shells -> rooms -> planar regions.
  interface RawRoom { id: string; name: string; source: string; faces: RoomFace[] }
  const rawRooms: RawRoom[] = [];
  const ids = new Set<string>();
  const uniqueId = (base: string) => { let id = base, k = 2; while (ids.has(id)) id = `${base}-${k++}`; ids.add(id); return id; };
  const allFaces: RoomFace[] = [];
  for (const o of input.objects) {
    if (o.kind !== "room") continue;
    const label = o.name || o.id;
    if (o.index.length / 3 > MAX_ROOM_TRIANGLES) { issue(issues, o.id, "too-detailed", label); continue; }
    const m = weld(o.positions, o.index, weldM);
    splitTJunctions(m, weldM);
    const sc = closedShells(m);
    if ("error" in sc) { issue(issues, o.id, sc.error, label); continue; }
    const shells = sc.shells;
    if (shells.length > 1 && shells.some((a) => shells.some((b) => a !== b && insideShell(m, a, m.v[b.tris[0][0]])))) { issue(issues, o.id, "hollow", label); continue; }
    shells.forEach((s, k) => {
      if (shellVolume(m, s) < 0.1) { issue(issues, o.id, "tiny", label); return; }
      const room = rawRooms.length;
      const r: RawRoom = { id: uniqueId("r-" + safeId(o.id) + (shells.length > 1 ? `-${k + 1}` : "")), name: shells.length > 1 ? `${label} (${k + 1})` : label, source: o.id, faces: [] };
      for (const g of regions(m, s.tris, cosTol, gap, false)) { const f = { region: g, room }; r.faces.push(f); allFaces.push(f); }
      rawRooms.push(r);
    });
  }

  // 4: faces that touch faces of other rooms (sweep on x, then plane tests).
  const order = allFaces.map((_, i) => i).sort((a, b) => allFaces[a].region.box.min[0] - allFaces[b].region.box.min[0]);
  const partners = allFaces.map(() => [] as number[]);
  const shared = new Map<string, Vec3[][]>(); // "i,j" (i < j) -> pieces in 3D, oriented as face i
  const overlapped = new Set<string>();
  for (let x = 0; x < order.length; x++) {
    const i = order[x], A = allFaces[i];
    for (let y = x + 1; y < order.length; y++) {
      const j = order[y], B = allFaces[j];
      if (B.region.box.min[0] > A.region.box.max[0] + gap) break;
      if (A.room === B.room || !boxesTouch(A.region.box, B.region.box, gap)) continue;
      const c = dot(A.region.f.n, B.region.f.n);
      const opposite = c <= -cosTol && Math.abs(A.region.f.d + B.region.f.d) <= gap;
      const same = c >= cosTol && Math.abs(A.region.f.d - B.region.f.d) <= gap;
      if (!opposite && !same) continue;
      const common = intersectD(A.region.paths, mapPaths(B.region.paths, B.region.f, A.region.f), FillRule.NonZero, PREC);
      if (Math.abs(pathsArea(common)) < MIN_AREA) continue;
      if (same) {
        const [a, b] = [rawRooms[A.room], rawRooms[B.room]].sort((p, q) => (p.id < q.id ? -1 : 1));
        const key = `${a.id}|${b.id}`;
        if (!overlapped.has(key)) { overlapped.add(key); issue(issues, a.source, "overlap", `${a.name}, ${b.name}`); }
        continue;
      }
      const [lo, hi] = i < j ? [i, j] : [j, i];
      const F = allFaces[lo].region.f;
      const inLo = lo === i ? common : mapPaths(common, A.region.f, F);
      shared.set(`${lo},${hi}`, holeFree(inLo).map((p) => p.map((q) => to3(F, q))));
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
  const onGround = (A: RoomFace) => groundZ != null && Number.isFinite(groundZ) && faceType(A.region.f.n) === "floor"
    && Math.abs(A.region.box.min[2] - groundZ) <= gap && Math.abs(A.region.box.max[2] - groundZ) <= gap;

  // Pieces of every face: the parts touching other rooms, then the rest (outdoors or ground).
  const pieces: Piece[][] = allFaces.map(() => []);
  allFaces.forEach((A, i) => {
    const F = A.region.f;
    for (const j of partners[i]) {
      const [lo, hi] = i < j ? [i, j] : [j, i];
      for (const p of shared.get(`${lo},${hi}`)!) pieces[i].push({ poly: i === lo ? p : [...p].reverse(), boundary: { kind: "surface", room: allFaces[j].room, partner: j } });
    }
    const others = partners[i].flatMap((j) => mapPaths(allFaces[j].region.paths, allFaces[j].region.f, F));
    const rest = others.length ? differenceD(A.region.paths, others, FillRule.NonZero, PREC) : A.region.paths;
    // Outdoor pieces cast and receive sun: convex only (EnergyPlus shading). Ground floors stay whole.
    const ground = onGround(A);
    for (const p of holeFree(rest)) for (const c of ground ? [p] : convexPieces(p)) pieces[i].push({ poly: c.map((q) => to3(F, q)), boundary: { kind: ground ? "ground" : "outdoors" } });
  });

  // Snap: one vertex for points that came out of different clip calls at the same place.
  const snap = new Map<string, Vec3>();
  const snapped = (p: Vec3): Vec3 => {
    const k = (x: number) => Math.round(x / 5e-4);
    const cx = k(p[0]), cy = k(p[1]), cz = k(p[2]);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const q = snap.get(`${cx + dx},${cy + dy},${cz + dz}`);
      if (q && len(sub(q, p)) <= 5e-4) return q;
    }
    snap.set(`${cx},${cy},${cz}`, p);
    return p;
  };

  // The model's own corners win over clipped copies of them (Clipper rounds to 0.1 mm in each face's frame).
  for (const A of allFaces) for (const p of A.region.pts) snapped(p);

  // EnergyRoom objects; face ids by (face, piece).
  const faceId = (i: number, k: number) => `${rawRooms[allFaces[i].room].id}-f${i}${pieces[i].length > 1 ? `-${k + 1}` : ""}`;
  const rooms: EnergyRoom[] = rawRooms.map((r) => ({
    id: r.id, name: r.name, faces: [], programId: opts.programId ?? "default", constructionSetId: opts.constructionSetId ?? "default",
    conditioned: true, regularlyOccupied: true, multiplier: 1, sourceObjectIds: [r.source],
  }));
  const byPiece = new Map<string, EnergyFace>();
  allFaces.forEach((A, i) => {
    pieces[i].forEach((p, k) => {
      const poly = p.poly.map(snapped).filter((q, n, a) => q !== a[(n + 1) % a.length]);
      if (poly.length < 3) return;
      const n = A.region.f.n;
      const id = faceId(i, k);
      const face: EnergyFace = { id, name: id, type: faceType(n), polygon: poly, boundary: p.boundary.kind === "ground" ? { kind: "ground" } : { kind: "outdoors", sun: true, wind: true }, constructionId: null, apertures: [], doors: [] };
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

  // Windows.
  placeGlass(input.objects.filter((o) => o.kind === "glass"), rooms, { weldM, gap, cosTol, windowGap, glazingId: opts.glazingId ?? "generic-window" }, issues);

  // Shades.
  const shades: EnergyShade[] = [];
  for (const o of input.objects) {
    if (o.kind !== "shade" && o.kind !== "context") continue;
    const m = weld(o.positions, o.index, weldM);
    let n = 0;
    for (const g of regions(m, m.t, cosTol, gap, true)) {
      for (const p of holeFree(g.paths)) {
        const id = `s-${safeId(o.id)}-${++n}`;
        shades.push({ id, name: `${o.name || o.id} ${n}`, polygon: p.map((q) => to3(g.f, q)), kind: o.kind === "shade" ? "attached" : "context" });
      }
    }
  }

  return { rooms, shades, issues };
}

// ---------------------------------------------------------------- glass -> apertures

function placeGlass(objects: RoomSourceObject[], rooms: EnergyRoom[], o: { weldM: number; gap: number; cosTol: number; windowGap: number; glazingId: string }, issues: RoomIssue[]) {
  interface Host { face: EnergyFace; room: EnergyRoom; f: Frame; paths: PathsD; box: Box; taken: PathsD; parts: { paths: PathsD; obj: RoomSourceObject }[] }
  const hosts: Host[] = [];
  for (const room of rooms) for (const face of room.faces) {
    const n = unitNormalOf(face.polygon);
    const f = frameOf(n, face.polygon[0]);
    hosts.push({ face, room, f, paths: [face.polygon.map((p) => to2(f, p))], box: boxOf(face.polygon), taken: [], parts: [] });
  }
  for (const obj of objects) {
    const label = obj.name || obj.id;
    const m = weld(obj.positions, obj.index, o.weldM);
    let placed = false, interior = false;
    for (const g of regions(m, m.t, o.cosTol, o.gap, true)) {
      // Candidate faces: parallel, within the window distance, overlapping in the plane.
      const cands: { h: Host; dist: number; part: PathsD }[] = [];
      for (const h of hosts) {
        if (!boxesTouch(g.box, h.box, o.windowGap)) continue;
        const c = dot(g.f.n, h.f.n);
        if (Math.abs(c) < o.cosTol) continue;
        const dist = Math.abs(g.f.d - Math.sign(c) * h.f.d);
        if (dist > o.windowGap) continue;
        const part = intersectD(h.paths, mapPaths(g.paths, g.f, h.f), FillRule.NonZero, PREC);
        if (Math.abs(pathsArea(part)) < MIN_AREA) continue;
        cands.push({ h, dist, part });
      }
      if (!cands.length) continue;
      // Only the nearest plane: glass in a wall's thickness projects onto that wall, not onto one behind it.
      const best = Math.min(...cands.map((c) => c.dist));
      for (const c of cands) {
        if (c.dist > best + o.gap) continue;
        placed = true;
        if (c.h.face.boundary.kind === "surface") { interior = true; continue; }
        c.h.parts.push({ paths: c.part, obj });
      }
    }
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
      for (const p of holeFree(mine)) wins.push({ poly: p, obj });
    }
    const glazed = wins.reduce((s, w) => s + areaD(w.poly), 0);
    let shrink = 1;
    if (glazed > MAX_GLAZED * faceArea) { shrink = Math.sqrt((MAX_GLAZED * faceArea) / glazed); issue(issues, wins[0].obj.id, "window-shrunk", h.room.name); }
    for (const w of wins) {
      let poly = w.poly;
      if (shrink < 1) {
        const c = centroid2(poly);
        poly = poly.map((q) => ({ x: c.x + (q.x - c.x) * shrink, y: c.y + (q.y - c.y) * shrink }));
      }
      const id = `${h.face.id}-w${++k}`;
      const skylight = h.face.type === "roof";
      const ap: EnergyAperture = {
        id, name: `${w.obj.name || w.obj.id} ${k}`, polygon: poly.map((q) => to3(h.f, q)), glazingId: o.glazingId,
        operable: !skylight && !/curtainwall/i.test(w.obj.ifcClass ?? ""), openFraction: 0.5,
      };
      h.face.apertures.push(ap);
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
