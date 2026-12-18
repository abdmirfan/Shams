/**
 * Meshes for Rhino Breps and extrusions saved without render meshes ("Save
 * Small", files written by scripts; review IMP-14). rhino3dm cannot mesh a
 * Brep, but a planar face is a polygon: its trim loops give the outline and
 * the holes, in 3D from the Brep's vertices (straight edges) or points along
 * the edge curve (curved edges), and an ear-clipping triangulation (three.js
 * ShapeUtils) fills it. Triangles face the way the face does (the surface
 * normal, turned when the face is reversed).
 *
 * Only Breps whose every face is planar are meshed here; a curved face still
 * needs the render mesh Rhino saves, and the object is reported as without one.
 * Coordinates are doubles (the caller subtracts a far origin before 32-bit).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ShapeUtils, Vector2 } from "three";

/** Points per curved edge. */
export const CURVED_EDGE_SEGMENTS = 24;
/** A face is planar when its loop points are within this share of the loop's size of one plane. */
const PLANAR_TOLERANCE = 1e-4;

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

/** An embind enum member's number (members are objects with `value`). */
const enumValue = (e: any): number => Number(e?.value ?? e);

/** Free-able rhino3dm wrappers (rhino.ts Owned). */
interface Owner { own<T>(x: T): T }

/** The 3D points of one trim loop, in loop order, without repeating the first. */
function loopPoints(brep: any, loop: any, own: Owner): V3[] | null {
  const trims = own.own(loop.trims);
  const edges = own.own(brep.edges());
  const vertices = own.own(brep.vertices());
  const at = (vi: number): V3 => {
    const p = own.own(vertices.get(vi)).location as number[];
    return [p[0], p[1], p[2]];
  };
  const pts: V3[] = [];
  for (let i = 0; i < trims.count; i++) {
    const t = own.own(trims.get(i));
    if (!(t.edgeIndex >= 0)) continue; // singular or seam trim: no 3D edge
    if (!(t.startVertexIndex >= 0)) return null;
    pts.push(at(t.startVertexIndex));
    const e = own.own(edges.get(t.edgeIndex));
    if (e.isLinear()) continue;
    const [d0, d1] = e.domain as number[];
    for (let k = 1; k < CURVED_EDGE_SEGMENTS; k++) {
      const f = k / CURVED_EDGE_SEGMENTS;
      const p = e.pointAt(t.isReversed ? d1 - f * (d1 - d0) : d0 + f * (d1 - d0)) as number[];
      pts.push([p[0], p[1], p[2]]);
    }
  }
  // Drop repeated points (a closed single-edge loop starts and ends at one vertex).
  const out: V3[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || p[0] !== q[0] || p[1] !== q[1] || p[2] !== q[2]) out.push(p);
  }
  while (out.length > 1 && out[0].every((v, k) => v === out[out.length - 1][k])) out.pop();
  return out.length >= 3 ? out : null;
}

/** Triangles of one planar face (doubles, 9 per triangle), or null when it is not planar or has no outline. */
export function planarFaceTriangles(rhino: any, brep: any, face: any, own: Owner): number[] | null {
  const surface = own.own(face.underlyingSurface());
  if (!surface || !surface.isPlanar()) return null;
  const loops = own.own(face.loops);
  let outer: V3[] | null = null;
  const holes: V3[][] = [];
  for (let i = 0; i < loops.count; i++) {
    const loop = own.own(loops.get(i));
    const pts = loopPoints(brep, loop, own);
    if (!pts) continue;
    const type = enumValue(loop.loopType);
    if (type === enumValue(rhino.BrepLoopType.Outer) && !outer) outer = pts;
    else if (type === enumValue(rhino.BrepLoopType.Inner)) holes.push(pts);
  }
  if (!outer) return null;
  // Face normal: the surface's, turned when the face is reversed; Newell's normal of the outline if that fails.
  const du = surface.domain(0) as number[], dv = surface.domain(1) as number[];
  let n = unit(surface.normalAt((du[0] + du[1]) / 2, (dv[0] + dv[1]) / 2) as V3);
  if (!(Math.hypot(...n) > 0.5)) {
    const s: V3 = [0, 0, 0];
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length];
      s[0] += (a[1] - b[1]) * (a[2] + b[2]); s[1] += (a[2] - b[2]) * (a[0] + b[0]); s[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    n = unit(s);
    if (!(Math.hypot(...n) > 0.5)) return null;
  }
  if (face.orientationIsReversed) n = [-n[0], -n[1], -n[2]];
  // Plane check and 2D frame.
  const o = outer[0];
  let size = 0;
  for (const p of outer) size = Math.max(size, Math.hypot(...sub(p, o)));
  const all = [outer, ...holes];
  for (const loop of all) for (const p of loop) if (Math.abs(dot(sub(p, o), n)) > PLANAR_TOLERANCE * Math.max(size, 1e-9)) return null;
  const ux = unit(Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]));
  const vy = cross(n, ux);
  const to2 = (p: V3) => { const d = sub(p, o); return new Vector2(dot(d, ux), dot(d, vy)); };
  const tris = ShapeUtils.triangulateShape(outer.map(to2), holes.map((h) => h.map(to2)));
  const flat = all.flat();
  const out: number[] = [];
  for (const [a, b, c] of tris) {
    const A = flat[a], B = flat[b], C = flat[c];
    const fn = cross(sub(B, A), sub(C, A));
    const order = dot(fn, n) >= 0 ? [A, B, C] : [A, C, B];
    for (const p of order) out.push(p[0], p[1], p[2]);
  }
  return out.length ? out : null;
}

/**
 * A mesh for a Brep without render meshes when every face is planar: doubles, 9 per triangle;
 * null when a face is curved (or has no outline), so the caller reports it as without a mesh.
 */
export function meshPlanarBrep(rhino: any, brep: any, own: Owner): Float64Array | null {
  const faces = own.own(brep.faces());
  const out: number[] = [];
  for (let f = 0; f < faces.count; f++) {
    const tris = planarFaceTriangles(rhino, brep, own.own(faces.get(f)), own);
    if (!tris) return null;
    for (const v of tris) out.push(v);
  }
  return out.length ? Float64Array.from(out) : null;
}
