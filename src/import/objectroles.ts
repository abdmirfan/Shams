/**
 * Click-to-assign roles, scene side: per-object analysis/context roles on top
 * of the layer roles.
 *
 * A layer is imported as ONE merged mesh (the "source"). When some of its
 * objects get a different role than the layer, the source is taken out of the
 * scene and replaced by up to two "part" meshes that share its vertex data:
 * one with the analysis objects' triangles, one with the context objects'.
 * Every part carries userData.layer / role like a normal layer mesh, so sun
 * hours, display modes and exports keep working unchanged (they only look at
 * userData.role). Edge lines are split the same way. With no overrides the
 * source goes back into the scene untouched. The source is kept for picking
 * (a BVH over its triangles, built once) and for the project file.
 *
 * "Object" = what the import knows (userData.objects, ranges per source
 * object; ranges with the same id are one object). A layer with one object
 * only (STL, single-layer exports) is split once into connected pieces: its
 * triangles are reordered so each piece is a contiguous range.
 */
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import type { ImportReport, LayerBVH, ObjectRange, Role } from "./types";
import { cleanObjectRoles, resolveRole, Welder, weldScale } from "./roles";
import { splitIntoPieces } from "./split";

/**
 * No limit: splitting runs in the import worker (split.ts). The main-thread
 * fallback here only runs without a worker (and in tests).
 */
export const COMPONENT_TRIANGLE_LIMIT = Infinity;

interface LogicalObject {
  id: string;
  name: string;
  ranges: { start: number; count: number }[];
}

interface LayerSource {
  layer: string;
  mesh: THREE.Mesh;
  edges: THREE.LineSegments | null;
  /** Objects in the scene instead of `mesh` / `edges` while the layer has overrides. */
  parts: THREE.Object3D[];
  objs?: LogicalObject[];
  /** Index ranges sorted by start, with the object each belongs to. */
  starts?: number[];
  ends?: number[];
  owner?: number[];
  fromComponents?: boolean;
  bvh?: MeshBVH;
  centres?: Float32Array;
  edgeOwner?: Int32Array;
  bvhData?: LayerBVH;
}

const sourcesOf = (root: THREE.Object3D): Map<string, LayerSource> => {
  let m = root.userData.layerSources as Map<string, LayerSource> | undefined;
  if (!m) root.userData.layerSources = m = new Map();
  return m;
};
const reportOf = (root: THREE.Object3D) => root.userData.report as ImportReport | undefined;

/** Called by buildModel for every layer. */
export function registerLayer(root: THREE.Object3D, mesh: THREE.Mesh, edges: THREE.LineSegments | null) {
  const layer = String(mesh.userData.layer);
  const bvhData = mesh.userData.bvh as LayerBVH | undefined; // built in the import worker
  delete mesh.userData.bvh; // never copied into parts or clones
  sourcesOf(root).set(layer, { layer, mesh, edges, parts: [], bvhData });
}

/** Free the GPU buffers of source meshes that are not in the scene right now. */
export function disposeSources(root: THREE.Object3D) {
  for (const s of sourcesOf(root).values()) {
    s.mesh.geometry.dispose();
    s.edges?.geometry.dispose();
    s.bvh = undefined;
  }
  sourcesOf(root).clear();
}

/**
 * Frees a geometry that borrows its vertex attributes from a layer mesh (a
 * part, the hover tint): only its own index buffer. A plain dispose() would
 * also delete the GPU copies of the shared positions and normals, which the
 * layer then uploads again (tens of MB on a large model, on every click).
 */
export function disposeBorrowed(g: THREE.BufferGeometry) {
  for (const name of Object.keys(g.attributes)) g.deleteAttribute(name);
  g.dispose();
}

// ------------------------------------------------------------------ structure

/** Builds (once) the object list of a layer; splits a one-object layer into connected pieces. */
function structure(src: LayerSource): LogicalObject[] {
  if (src.objs) return src.objs;
  const geo = src.mesh.geometry;
  const index = geo.getIndex()!.array as Uint32Array;
  const nTri = index.length / 3;
  let ranges = ((src.mesh.userData.objects ?? []) as ObjectRange[]).slice();
  // Normally done in the import worker (split.ts, userData.pieces); this is the fallback (tests, no worker).
  if (ranges.length <= 1 && nTri > 1 && nTri <= COMPONENT_TRIANGLE_LIMIT && !src.mesh.userData.pieces) {
    const t0 = performance.now();
    const pos = geo.getAttribute("position").array as Float32Array;
    const r = splitIntoPieces(pos, index, geo.groups.map((g) => ({ start: g.start, count: g.count, materialIndex: g.materialIndex ?? 0 })));
    if (r) {
      if (geo.groups.length > 1) {
        geo.clearGroups();
        for (const g of r.groups) geo.addGroup(g.start, g.count, g.materialIndex);
      }
      // In place: a new index attribute would leave the old one's GPU buffer behind.
      const attr = geo.getIndex()!;
      (attr.array as Uint32Array).set(r.index);
      attr.needsUpdate = true;
      if (r.ranges.length > 1) {
        ranges = r.ranges;
        src.mesh.userData.objects = ranges;
        src.fromComponents = true;
      }
    }
    src.mesh.userData.pieces = true;
    console.info(`[Noor] ${src.layer}: ${ranges.length} connected piece(s) in ${(performance.now() - t0).toFixed(0)} ms (${nTri.toLocaleString()} triangles)`);
  } else if (src.mesh.userData.pieces && ranges.length > 1 && ranges[0].id === "part0") src.fromComponents = true;
  // Ranges with the same id (one object in several materials) are one object.
  const byId = new Map<string, number>();
  const objs: LogicalObject[] = [];
  const entries: { start: number; end: number; owner: number }[] = [];
  for (const r of ranges) {
    let i = byId.get(r.id);
    if (i === undefined) {
      i = objs.length;
      byId.set(r.id, i);
      objs.push({ id: r.id, name: r.name, ranges: [] });
    }
    objs[i].ranges.push({ start: r.start, count: r.count });
    entries.push({ start: r.start, end: r.start + r.count, owner: i });
  }
  entries.sort((a, b) => a.start - b.start);
  src.starts = entries.map((e) => e.start);
  src.ends = entries.map((e) => e.end);
  src.owner = entries.map((e) => e.owner);
  return (src.objs = objs);
}

/** Object that owns triangle `tri` of the source mesh, or -1. */
function ownerOfTriangle(src: LayerSource, tri: number): number {
  const starts = src.starts!, ends = src.ends!;
  const i = tri * 3;
  let lo = 0, hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (i < starts[mid]) hi = mid - 1;
    else if (i >= ends[mid]) lo = mid + 1;
    else return src.owner![mid];
  }
  return -1;
}

/**
 * Makes sure every layer has its object list (splitting one-object layers once).
 * Returns the time it took, for the log.
 */
export function prepareAssignable(root: THREE.Object3D): { ms: number; split: number } {
  const t0 = performance.now();
  let split = 0;
  for (const s of sourcesOf(root).values()) {
    structure(s);
    pickTree(s); // built now, not on the first hover (about a second for a million triangles)
    if (s.fromComponents) split++;
  }
  return { ms: performance.now() - t0, split };
}

export interface ObjectInfo {
  layer: string;
  index: number;
  name: string;
  role: Role;
  /** True when the role comes from a click (differs from the layer's). */
  overridden: boolean;
}

export function objectCount(root: THREE.Object3D, layer: string): number {
  const s = sourcesOf(root).get(layer);
  return s ? structure(s).length : 0;
}

export function objectInfo(root: THREE.Object3D, layer: string, index: number): ObjectInfo | null {
  const s = sourcesOf(root).get(layer);
  const report = reportOf(root);
  if (!s || !report) return null;
  const objs = structure(s);
  if (index < 0 || index >= objs.length) return null;
  const layerRole = report.layerRoles[layer] ?? "analysis";
  const ov = report.objectRoles?.[layer];
  const role = resolveRole(layerRole, ov, index);
  return { layer, index, name: objs[index].name, role, overridden: role !== layerRole };
}

/** Number of objects on a layer whose role was set by clicking, by role. */
export function overrideCounts(root: THREE.Object3D, layer: string): { analysis: number; context: number } {
  const n = { analysis: 0, context: 0 };
  for (const r of Object.values(reportOf(root)?.objectRoles?.[layer] ?? {})) n[r]++;
  return n;
}

// ------------------------------------------------------------------ changing roles

export type RoleChange = [objectIndex: number, role: Role | null];

/**
 * Sets (or with null removes) per-object roles on one layer in one go.
 * Returns the previous overrides so the change can be undone.
 */
export function setObjectRoles(root: THREE.Object3D, layer: string, changes: RoleChange[]): RoleChange[] {
  const s = sourcesOf(root).get(layer);
  const report = reportOf(root);
  if (!s || !report) return [];
  const count = structure(s).length;
  const layerRole = report.layerRoles[layer] ?? "analysis";
  const all = (report.objectRoles ??= {});
  const map = (all[layer] ??= {});
  const prev: RoleChange[] = [];
  for (const [i, role] of changes) {
    if (!Number.isInteger(i) || i < 0 || i >= count) continue;
    prev.push([i, map[i] ?? null]);
    if (role === null || role === layerRole) delete map[i];
    else map[i] = role;
  }
  if (!Object.keys(map).length) delete all[layer];
  rebuildLayer(root, layer);
  root.dispatchEvent({ type: "rolechange", layer } as never);
  return prev;
}

/** Back to the layer's role for every object on the layer (or on all layers). Returns what was cleared, for undo. */
export function clearObjectRoles(root: THREE.Object3D, layer?: string): { layer: string; changes: RoleChange[] }[] {
  const report = reportOf(root);
  const undo: { layer: string; changes: RoleChange[] }[] = [];
  if (!report?.objectRoles) return undo;
  for (const l of layer ? [layer] : Object.keys(report.objectRoles)) {
    const map = report.objectRoles[l];
    if (!map) continue;
    undo.push({ layer: l, changes: Object.entries(map).map(([i, r]) => [Number(i), r] as RoleChange) });
    delete report.objectRoles[l];
    rebuildLayer(root, l);
  }
  if (undo.length) root.dispatchEvent({ type: "rolechange", layer } as never);
  return undo;
}

/** A layer's role replaced its objects' individual roles (called by setLayerRole). */
export function layerRoleChanged(root: THREE.Object3D, layer: string) {
  const report = reportOf(root);
  if (report?.objectRoles) delete report.objectRoles[layer];
  rebuildLayer(root, layer);
}

/**
 * Applies roles read from a project file: layer roles, then per-object roles
 * (entries that do not fit this model are dropped, and so is a whole layer
 * whose object count differs from `objectCounts`, the count at saving).
 * Fires one "rolechange". Returns the layers that were dropped.
 */
export function applyProjectRoles(
  root: THREE.Object3D, layerRoles: Record<string, Role> | undefined, objectRoles: unknown, objectCounts?: Record<string, number>,
): string[] {
  const dropped: string[] = [];
  const report = reportOf(root);
  if (!report) return dropped;
  if (layerRoles) report.layerRoles = { ...report.layerRoles, ...layerRoles };
  const wanted = cleanObjectRoles(objectRoles);
  const next: Record<string, Record<string, Role>> = {};
  const srcs = sourcesOf(root);
  for (const [layer, map] of Object.entries(wanted)) {
    const s = srcs.get(layer);
    if (!s) continue;
    const count = structure(s).length;
    if (objectCounts?.[layer] != null && objectCounts[layer] !== count) {
      dropped.push(layer);
      continue;
    }
    const clean = cleanObjectRoles({ [layer]: map }, { [layer]: count })[layer];
    if (clean) next[layer] = clean;
  }
  report.objectRoles = next;
  for (const s of srcs.values()) {
    const lr = report.layerRoles[s.layer] ?? "analysis";
    // Overrides equal to the layer role carry no information.
    const map = next[s.layer];
    if (map) {
      for (const [i, r] of Object.entries(map)) if (r === lr) delete map[i];
      if (!Object.keys(map).length) delete next[s.layer];
    }
    rebuildLayer(root, s.layer);
  }
  root.dispatchEvent({ type: "rolechange" } as never);
  if (dropped.length) console.warn(`[Noor] object roles not applied (the layer's objects differ from when it was saved): ${dropped.join(", ")}`);
  return dropped;
}

// ------------------------------------------------------------------ rebuilding the scene objects

function rebuildLayer(root: THREE.Object3D, layer: string) {
  const s = sourcesOf(root).get(layer);
  const report = reportOf(root);
  const raw = root.userData.raw as THREE.Object3D | undefined;
  if (!s || !report || !raw) return;
  const layerRole = report.layerRoles[layer] ?? "analysis";
  const ov = report.objectRoles?.[layer];
  const hasOv = !!ov && Object.keys(ov).length > 0;
  if (!hasOv && !s.parts.length) {
    // Never split: only the role changes, the scene objects stay where they are.
    s.mesh.userData.role = layerRole;
    if (s.edges) s.edges.userData.role = layerRole;
    return;
  }
  for (const p of s.parts) {
    raw.remove(p);
    const g = (p as THREE.Mesh).geometry;
    if (p.userData.isEdges) g.dispose(); // edge parts own their arrays
    else disposeBorrowed(g);
  }
  s.parts = [];
  raw.remove(s.mesh);
  if (s.edges) raw.remove(s.edges);

  if (!hasOv) {
    s.mesh.userData.role = layerRole;
    raw.add(s.mesh);
    if (s.edges) {
      s.edges.userData.role = layerRole;
      raw.add(s.edges);
    }
    return;
  }

  const objs = structure(s);
  const geo = s.mesh.geometry;
  const srcIndex = geo.getIndex()!.array as Uint32Array;
  const groups = geo.groups.slice().sort((a, b) => a.start - b.start);
  const roleOf = objs.map((_, i) => resolveRole(layerRole, ov, i));

  for (const role of ["analysis", "context"] as Role[]) {
    const ranges: { start: number; count: number; obj: number }[] = [];
    let total = 0;
    objs.forEach((o, i) => {
      if (roleOf[i] !== role) return;
      for (const r of o.ranges) {
        ranges.push({ ...r, obj: i });
        total += r.count;
      }
    });
    if (!ranges.length) continue;
    ranges.sort((a, b) => a.start - b.start);
    const idx = new Uint32Array(total);
    const partObjects: ObjectRange[] = [];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", geo.getAttribute("position"));
    g.setAttribute("normal", geo.getAttribute("normal"));
    let at = 0;
    for (const r of ranges) {
      idx.set(srcIndex.subarray(r.start, r.start + r.count), at);
      partObjects.push({ id: objs[r.obj].id, name: objs[r.obj].name, start: at, count: r.count, index: r.obj });
      // Material groups of this range, moved to its new place.
      for (const gr of groups) {
        const a = Math.max(gr.start, r.start), b = Math.min(gr.start + gr.count, r.start + r.count);
        if (b > a) addGroup(g, at + (a - r.start), b - a, gr.materialIndex ?? 0);
      }
      at += r.count;
    }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingBox = geo.boundingBox;
    g.boundingSphere = geo.boundingSphere;
    const mesh = new THREE.Mesh(g, s.mesh.material);
    mesh.name = layer;
    Object.assign(mesh.userData, s.mesh.userData, { role, objects: partObjects, triangles: total / 3, isPart: true });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    raw.add(mesh);
    s.parts.push(mesh);
  }

  if (s.edges) {
    const pos = s.edges.geometry.getAttribute("position").array as Float32Array;
    const owner = edgeOwners(s, pos);
    const segs = pos.length / 6;
    const segRole = new Uint8Array(segs); // 0 analysis, 1 context
    const n = [0, 0];
    for (let k = 0; k < segs; k++) {
      const o = owner[k];
      segRole[k] = (o >= 0 ? roleOf[o] : layerRole) === "context" ? 1 : 0;
      n[segRole[k]]++;
    }
    (["analysis", "context"] as Role[]).forEach((role, r) => {
      if (!n[r]) return;
      const arr = new Float32Array(n[r] * 6);
      let at = 0;
      for (let k = 0; k < segs; k++) if (segRole[k] === r) arr.set(pos.subarray(k * 6, k * 6 + 6), (at++) * 6);
      const eg = new THREE.BufferGeometry();
      eg.setAttribute("position", new THREE.BufferAttribute(arr, 3));
      const ls = new THREE.LineSegments(eg, s.edges!.material);
      ls.name = s.edges!.name;
      Object.assign(ls.userData, s.edges!.userData, { role, isEdges: true });
      raw.add(ls);
      s.parts.push(ls);
    });
  }
}

function addGroup(g: THREE.BufferGeometry, start: number, count: number, materialIndex: number) {
  const last = g.groups[g.groups.length - 1];
  if (last && last.materialIndex === materialIndex && last.start + last.count === start) last.count += count;
  else g.addGroup(start, count, materialIndex);
}

/** Object each edge segment belongs to (matched by its first end point on the mesh), -1 if none. Cached. */
function edgeOwners(s: LayerSource, edgePos: Float32Array): Int32Array {
  if (s.edgeOwner && s.edgeOwner.length === edgePos.length / 6) return s.edgeOwner;
  const geo = s.mesh.geometry;
  const pos = geo.getAttribute("position").array as Float32Array;
  const index = geo.getIndex()!.array as Uint32Array;
  const welder = new Welder(Math.max(index.length, 1), weldScale(pos));
  // First object at each welded vertex, and whether other objects share the vertex.
  const vertexOwner = new Int32Array(Math.max(index.length, 1)).fill(-1);
  const shared = new Uint8Array(vertexOwner.length);
  const nTri = index.length / 3;
  for (let t = 0; t < nTri; t++) {
    const o = ownerOfTriangle(s, t);
    for (let c = 0; c < 3; c++) {
      const v = index[3 * t + c] * 3;
      const id = welder.weld(pos[v], pos[v + 1], pos[v + 2]);
      if (vertexOwner[id] < 0) vertexOwner[id] = o;
      else if (vertexOwner[id] !== o) shared[id] = 1;
    }
  }
  // An end point that only one object uses decides; where both ends are shared
  // (an edge along a party wall) the first object at the first end is taken.
  const out = new Int32Array(edgePos.length / 6).fill(-1);
  for (let k = 0; k < out.length; k++) {
    let fallback = -1;
    for (let e = 0; e < 2; e++) {
      const p = k * 6 + e * 3;
      const id = welder.find(edgePos[p], edgePos[p + 1], edgePos[p + 2]);
      if (id < 0 || vertexOwner[id] < 0) continue;
      if (!shared[id]) {
        out[k] = vertexOwner[id];
        break;
      }
      if (fallback < 0) fallback = vertexOwner[id];
    }
    if (out[k] < 0) out[k] = fallback;
  }
  return (s.edgeOwner = out);
}

// ------------------------------------------------------------------ picking

export interface ObjectHit {
  layer: string;
  index: number;
  distance: number;
}

/** BVH over the layer's triangles, after they were put in object order (structure() first). */
function pickTree(s: LayerSource): MeshBVH {
  structure(s);
  if (!s.bvh) {
    const data = s.bvhData;
    // Built in the import worker (split.ts): only wrapped here, no rebuild on the main thread.
    s.bvh = data
      ? MeshBVH.deserialize({ version: 1, roots: data.roots, index: s.mesh.geometry.getIndex()!.array as Uint32Array, indirectBuffer: data.indirectBuffer } as never, s.mesh.geometry, { setIndex: false })
      : new MeshBVH(s.mesh.geometry, { indirect: true });
    s.bvhData = undefined;
  }
  return s.bvh;
}

/** First object hit by a world-space ray (both faces count), over all layers of the model. */
export function pickObject(root: THREE.Object3D, ray: THREE.Ray): ObjectHit | null {
  const raw = root.userData.raw as THREE.Object3D | undefined;
  if (!raw) return null;
  raw.updateWorldMatrix(true, false);
  const inv = raw.matrixWorld.clone().invert();
  const local = ray.clone().applyMatrix4(inv);
  let best: ObjectHit | null = null;
  const p = new THREE.Vector3();
  for (const s of sourcesOf(root).values()) {
    const hit = pickTree(s).raycastFirst(local, THREE.DoubleSide);
    if (!hit || hit.faceIndex == null) continue;
    const d = p.copy(hit.point).applyMatrix4(raw.matrixWorld).distanceTo(ray.origin);
    if (best && d >= best.distance) continue;
    const o = ownerOfTriangle(s, hit.faceIndex);
    if (o >= 0) best = { layer: s.layer, index: o, distance: d };
  }
  return best;
}

/** Geometry of one object (shares the layer's vertices), in the layer's local space. Caller disposes it. */
export function objectGeometry(root: THREE.Object3D, layer: string, index: number): THREE.BufferGeometry | null {
  const s = sourcesOf(root).get(layer);
  if (!s) return null;
  const o = structure(s)[index];
  if (!o) return null;
  const src = s.mesh.geometry.getIndex()!.array as Uint32Array;
  const total = o.ranges.reduce((n, r) => n + r.count, 0);
  const idx = new Uint32Array(total);
  let at = 0;
  for (const r of o.ranges) {
    idx.set(src.subarray(r.start, r.start + r.count), at);
    at += r.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", s.mesh.geometry.getAttribute("position"));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

/** Matrix that takes a layer's local space to the world (all layers share it). */
export function layerWorldMatrix(root: THREE.Object3D): THREE.Matrix4 {
  const raw = root.userData.raw as THREE.Object3D | undefined;
  if (!raw) return new THREE.Matrix4();
  raw.updateWorldMatrix(true, false);
  return raw.matrixWorld;
}

/** World-space centre of the bounding box of every object, for box selection. */
export function objectCentres(root: THREE.Object3D): { layer: string; index: number; centre: THREE.Vector3 }[] {
  const m = layerWorldMatrix(root);
  const out: { layer: string; index: number; centre: THREE.Vector3 }[] = [];
  for (const s of sourcesOf(root).values()) {
    const objs = structure(s);
    if (!s.centres || s.centres.length !== objs.length * 3) {
      const pos = s.mesh.geometry.getAttribute("position").array as Float32Array;
      const idx = s.mesh.geometry.getIndex()!.array as Uint32Array;
      const c = new Float32Array(objs.length * 3);
      objs.forEach((o, i) => {
        let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        for (const r of o.ranges) {
          for (let k = r.start; k < r.start + r.count; k++) {
            const v = idx[k] * 3;
            const x = pos[v], y = pos[v + 1], z = pos[v + 2];
            if (x < x0) x0 = x; if (x > x1) x1 = x;
            if (y < y0) y0 = y; if (y > y1) y1 = y;
            if (z < z0) z0 = z; if (z > z1) z1 = z;
          }
        }
        c[3 * i] = (x0 + x1) / 2; c[3 * i + 1] = (y0 + y1) / 2; c[3 * i + 2] = (z0 + z1) / 2;
      });
      s.centres = c;
    }
    for (let i = 0; i < objs.length; i++) {
      out.push({ layer: s.layer, index: i, centre: new THREE.Vector3(s.centres[3 * i], s.centres[3 * i + 1], s.centres[3 * i + 2]).applyMatrix4(m) });
    }
  }
  return out;
}
