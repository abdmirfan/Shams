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
import { runSliced, runToEnd } from "../sliced";
import { MeshBVH } from "three-mesh-bvh";
import type { ImportReport, LayerBVH, LayerParts, ObjectRange, Role, SourceMaterial } from "./types";
import { partId, setPartsOn } from "./pieces";
import { DEFAULT_GLASS_TRANSMITTANCE } from "./glass";
import { cleanObjectRoles, resolveRole, Welder, weldScale } from "./roles";
import { splitIntoPieces } from "./split";
import { compactPositions, needsChunks } from "../viewport/chunks";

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
  starts?: Uint32Array;
  ends?: Uint32Array;
  owner?: Uint32Array;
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
  let parts = src.mesh.userData.parts as LayerParts | undefined;
  let ranges = parts ? [] : ((src.mesh.userData.objects ?? []) as ObjectRange[]).slice();
  // Normally done in the import worker (split.ts, userData.pieces); this is the fallback (tests, no worker).
  if (!parts && ranges.length <= 1 && nTri > 1 && nTri <= COMPONENT_TRIANGLE_LIMIT && !src.mesh.userData.pieces) {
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
      if (r.parts) {
        parts = r.parts;
        setPartsOn(src.mesh.userData, parts);
      }
    }
    src.mesh.userData.pieces = true;
    console.info(`[Noor] ${src.layer}: ${parts ? parts.start.length : 1} connected piece(s) in ${(performance.now() - t0).toFixed(0)} ms (${nTri.toLocaleString()} triangles)`);
  } else if (src.mesh.userData.pieces && ranges.length > 1 && ranges[0].id === "part0") src.fromComponents = true;
  if (parts) return structureOfParts(src, parts);
  // Ranges with the same id (one object in several materials) are one object.
  // Typed arrays and no sort when the ranges come in order (always after split.ts):
  // 416,667 pieces took 320 ms on the UI thread with an object per range and a sort.
  const n = ranges.length;
  const byId = new Map<string, number>();
  const objs: LogicalObject[] = [];
  const start = new Uint32Array(n), end = new Uint32Array(n), owner = new Uint32Array(n);
  let sorted = true;
  // Connected pieces (split.ts: part0, part1, ...) have unique ids: no lookup needed.
  const unique = !!src.fromComponents;
  for (let k = 0; k < n; k++) {
    const r = ranges[k];
    let i = unique ? k : byId.get(r.id);
    if (i === undefined || unique) {
      if (!unique) { i = objs.length; byId.set(r.id, i); }
      objs.push({ id: r.id, name: r.name, ranges: [] });
    }
    objs[i!].ranges.push({ start: r.start, count: r.count });
    start[k] = r.start;
    end[k] = r.start + r.count;
    owner[k] = i!;
    if (k > 0 && r.start < start[k - 1]) sorted = false;
  }
  if (!sorted) {
    const order = Array.from({ length: n }, (_, k) => k).sort((a, b) => start[a] - start[b]);
    const s0 = start.slice(), e0 = end.slice(), o0 = owner.slice();
    order.forEach((from, k) => { start[k] = s0[from]; end[k] = e0[from]; owner[k] = o0[from]; });
  }
  src.starts = start;
  src.ends = end;
  src.owner = owner;
  return (src.objs = objs);
}

/** A connected piece as a LogicalObject: no list of its own, read from the typed arrays when asked. */
class PartObject implements LogicalObject {
  constructor(private readonly p: LayerParts, private readonly k: number) {}
  get id() { return partId(this.k); }
  get name() { return ""; }
  get ranges() { return [{ start: this.p.start[this.k], count: this.p.count[this.k] }]; }
}

/**
 * Structure of a layer split into connected pieces (review S8): the typed arrays are used as
 * they are (in index order, one range per piece, owner = piece), and the object list holds
 * one small object per piece instead of an object, a list and a range each.
 */
function structureOfParts(src: LayerSource, p: LayerParts): LogicalObject[] {
  const n = p.start.length;
  const end = new Uint32Array(n), owner = new Uint32Array(n);
  const objs: LogicalObject[] = new Array(n);
  for (let k = 0; k < n; k++) {
    end[k] = p.start[k] + p.count[k];
    owner[k] = k;
    objs[k] = new PartObject(p, k);
  }
  src.fromComponents = true;
  src.starts = p.start;
  src.ends = end;
  src.owner = owner;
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
  /** Glass: all, part (a window with its frame) or none of the object. */
  glass: GlassState;
}

export function objectCount(root: THREE.Object3D, layer: string): number {
  const s = sourcesOf(root).get(layer);
  return s ? structure(s).length : 0;
}

/**
 * Source ids of a layer's objects in index order (the live link keeps clicked roles, glass marks
 * and materials across updates by id, src/link/carry.ts), or null for a layer split into
 * connected pieces, whose ids ("part<k>") say nothing about the source.
 */
export function objectIds(root: THREE.Object3D, layer: string): string[] | null {
  const s = sourcesOf(root).get(layer);
  if (!s) return null;
  const objs = structure(s);
  return s.fromComponents ? null : objs.map((o) => o.id);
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
  return { layer, index, name: objs[index].name, role, overridden: role !== layerRole, glass: glassState(root, layer, index).state };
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
  const glass = triangleGlass(root, s);
  if (!hasOv && !glass && !s.parts.length) {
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

  if (!hasOv && !glass) {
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
  const nTri = srcIndex.length / 3;
  const matOf = new Int32Array(nTri);
  for (const gr of geo.groups) matOf.fill(gr.materialIndex ?? 0, gr.start / 3, (gr.start + gr.count) / 3);
  const roleOf = objs.map((_, i) => resolveRole(layerRole, ov, i));
  const sourceMaterials = (s.mesh.userData.sourceMaterials ?? []) as SourceMaterial[];
  const transmits = !!report.glassTransmits;

  // Parts: analysis / context, each split into solid and glass triangles (one draw call each).
  for (const role of ["analysis", "context"] as Role[]) {
    const ranges: { start: number; count: number; obj: number }[] = [];
    objs.forEach((o, i) => {
      if (roleOf[i] === role) for (const r of o.ranges) ranges.push({ ...r, obj: i });
    });
    if (!ranges.length) continue;
    ranges.sort((a, b) => a.start - b.start);
    for (const isGlass of [false, true]) {
      let total = 0;
      for (const r of ranges) {
        if (!glass) { if (!isGlass) total += r.count; continue; }
        for (let t = r.start / 3; t < (r.start + r.count) / 3; t++) if ((glass[t] === 1) === isGlass) total += 3;
      }
      if (!total) continue;
      const idx = new Uint32Array(total);
      const partObjects: ObjectRange[] = [];
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", geo.getAttribute("position"));
      g.setAttribute("normal", geo.getAttribute("normal"));
      let at = 0;
      let firstMat = -1;
      for (const r of ranges) {
        for (let t = r.start / 3; t < (r.start + r.count) / 3; t++) {
          if (glass && (glass[t] === 1) !== isGlass) continue;
          idx[at] = srcIndex[3 * t]; idx[at + 1] = srcIndex[3 * t + 1]; idx[at + 2] = srcIndex[3 * t + 2];
          const last = partObjects[partObjects.length - 1];
          if (last && last.index === r.obj && last.start + last.count === at) last.count += 3;
          else partObjects.push({ id: objs[r.obj].id, name: objs[r.obj].name, start: at, count: 3, index: r.obj });
          addGroup(g, at, 3, matOf[t]);
          if (firstMat < 0) firstMat = matOf[t];
          at += 3;
        }
      }
      if (geo.groups.length === 0) g.clearGroups();
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.boundingBox = geo.boundingBox;
      g.boundingSphere = geo.boundingSphere;
      const mesh = new THREE.Mesh(g, s.mesh.material);
      mesh.name = layer;
      Object.assign(mesh.userData, s.mesh.userData, { role, objects: partObjects, triangles: total / 3, isPart: true });
      if (isGlass) {
        mesh.userData.glass = true;
        mesh.userData.sourceMaterial = sourceMaterials[firstMat] ?? mesh.userData.sourceMaterial;
        mesh.userData.letsSunThrough = transmits;
      } else {
        delete mesh.userData.glass;
        delete mesh.userData.letsSunThrough;
      }
      mesh.castShadow = !(isGlass && transmits);
      mesh.receiveShadow = true;
      raw.add(mesh);
      s.parts.push(mesh);
    }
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
  // A layer drawn as display chunks never uploads its own positions: copy this object's instead.
  if (needsChunks(s.mesh.geometry)) return compactPositions(s.mesh.geometry, idx);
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

// ------------------------------------------------------------------ region selection (box, lasso)

/**
 * Screen-space mask of a closed polygon (even-odd scanline fill, one byte per
 * pixel): point-in-polygon becomes a lookup, so a lasso of hundreds of points
 * costs the same per triangle as a box.
 */
export class RegionMask {
  readonly mask: Uint8Array;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  constructor(readonly width: number, readonly height: number, readonly poly: number[]) {
    this.mask = new Uint8Array(Math.max(1, width * height));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < poly.length; i += 2) {
      x0 = Math.min(x0, poly[i]); x1 = Math.max(x1, poly[i]);
      y0 = Math.min(y0, poly[i + 1]); y1 = Math.max(y1, poly[i + 1]);
    }
    this.x0 = x0; this.y0 = y0; this.x1 = x1; this.y1 = y1;
    const n = poly.length / 2;
    const xs: number[] = [];
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(height - 1, Math.ceil(y1)); y++) {
      const cy = y + 0.5;
      xs.length = 0;
      for (let i = 0; i < n; i++) {
        const ax = poly[2 * i], ay = poly[2 * i + 1];
        const j = (i + 1) % n, bx = poly[2 * j], by = poly[2 * j + 1];
        if ((ay <= cy) !== (by <= cy)) xs.push(ax + ((cy - ay) / (by - ay)) * (bx - ax));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(width - 1, Math.floor(xs[k + 1] - 0.5));
        if (b >= a) this.mask.fill(1, y * width + a, y * width + b + 1);
      }
    }
  }
  inside(x: number, y: number): boolean {
    const ix = Math.floor(x), iy = Math.floor(y);
    return ix >= 0 && iy >= 0 && ix < this.width && iy < this.height && this.mask[iy * this.width + ix] === 1;
  }
  /** Does the segment pass over the region (walked pixel by pixel)? */
  segment(ax: number, ay: number, bx: number, by: number): boolean {
    // Clip to the region's box first; most segments miss it.
    if (Math.max(ax, bx) < this.x0 || Math.min(ax, bx) > this.x1 || Math.max(ay, by) < this.y0 || Math.min(ay, by) > this.y1) return false;
    const steps = Math.min(4096, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))));
    for (let s = 0; s <= steps; s++) {
      const f = steps ? s / steps : 0;
      if (this.inside(ax + (bx - ax) * f, ay + (by - ay) * f)) return true;
    }
    return false;
  }
}

export type RegionMode = "window" | "crossing";
export interface ObjectRef { layer: string; index: number }

/**
 * Objects inside a screen region, by their geometry (not their centre).
 * "window": every vertex of the object projects inside the region (and in
 * front of the camera). "crossing": any triangle of the object overlaps it.
 * `poly` is in CSS pixels of the canvas (x, y pairs); `camera` must have its
 * matrices up to date. The layer BVHs prune everything outside the region.
 */
export function objectsInRegion(root: THREE.Object3D, camera: THREE.Camera, width: number, height: number, poly: number[], mode: RegionMode): ObjectRef[] {
  const region = new RegionMask(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), poly);
  const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(layerWorldMatrix(root));
  const e = m.elements;
  // Projects local point i (xyz) into sx, sy (px); returns false when behind the near plane.
  let sx = 0, sy = 0;
  const project = (x: number, y: number, z: number): boolean => {
    const w = e[3] * x + e[7] * y + e[11] * z + e[15];
    const cz = e[2] * x + e[6] * y + e[10] * z + e[14];
    if (w <= 1e-9 || cz < -w) return false;
    sx = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / w + 1) * 0.5 * width;
    sy = (1 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / w) * 0.5 * height;
    return true;
  };
  const out: ObjectRef[] = [];
  const px = new Float64Array(6);
  for (const s of sourcesOf(root).values()) {
    const objs = structure(s);
    const bvh = pickTree(s);
    const pos = s.mesh.geometry.getAttribute("position").array as Float32Array;
    const idx = s.mesh.geometry.getIndex()!.array as Uint32Array;
    const hit = new Uint8Array(objs.length);
    bvh.shapecast({
      intersectsBounds: (box: THREE.Box3) => {
        let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
        for (let c = 0; c < 8; c++) {
          if (!project(c & 1 ? box.max.x : box.min.x, c & 2 ? box.max.y : box.min.y, c & 4 ? box.max.z : box.min.z)) return true; // crosses the camera plane: look inside
          bx0 = Math.min(bx0, sx); bx1 = Math.max(bx1, sx); by0 = Math.min(by0, sy); by1 = Math.max(by1, sy);
        }
        return !(bx1 < region.x0 || bx0 > region.x1 || by1 < region.y0 || by0 > region.y1);
      },
      intersectsRange: (offset: number, count: number) => {
        for (let i = offset; i < offset + count; i++) {
          const t = bvh.resolveTriangleIndex(i);
          const o = ownerOfTriangle(s, t);
          if (o < 0 || hit[o]) continue;
          let front = 0, anyIn = false;
          for (let k = 0; k < 3; k++) {
            const v = idx[3 * t + k] * 3;
            if (!project(pos[v], pos[v + 1], pos[v + 2])) continue;
            px[2 * front] = sx; px[2 * front + 1] = sy;
            front++;
            if (region.inside(sx, sy)) anyIn = true;
          }
          if (anyIn) { hit[o] = 1; continue; }
          if (front === 3) {
            // No corner inside: the region may still lie inside the triangle, or an edge may cross it.
            if (pointInTri(poly[0], poly[1], px) || region.segment(px[0], px[1], px[2], px[3]) || region.segment(px[2], px[3], px[4], px[5]) || region.segment(px[4], px[5], px[0], px[1])) hit[o] = 1;
          }
        }
        return false;
      },
    } as never);
    for (let o = 0; o < objs.length; o++) {
      if (!hit[o]) continue;
      if (mode === "window" && !objectInside(objs[o], idx, pos, project, () => region.inside(sx, sy))) continue;
      out.push({ layer: s.layer, index: o });
    }
  }
  return out;
}

function objectInside(
  o: LogicalObject, idx: Uint32Array, pos: Float32Array, project: (x: number, y: number, z: number) => boolean, inside: () => boolean,
): boolean {
  for (const r of o.ranges) {
    for (let k = r.start; k < r.start + r.count; k++) {
      const v = idx[k] * 3;
      if (!project(pos[v], pos[v + 1], pos[v + 2]) || !inside()) return false;
    }
  }
  return true;
}

function pointInTri(x: number, y: number, p: Float64Array): boolean {
  const d1 = (x - p[2]) * (p[1] - p[3]) - (p[0] - p[2]) * (y - p[3]);
  const d2 = (x - p[4]) * (p[3] - p[5]) - (p[2] - p[4]) * (y - p[5]);
  const d3 = (x - p[0]) * (p[5] - p[1]) - (p[4] - p[0]) * (y - p[1]);
  const neg = d1 < 0 || d2 < 0 || d3 < 0, pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

// ------------------------------------------------------------------ groups ("one building")

/** A group: objects (possibly on several layers) that act as one building. */
export type ObjectGroup = [layer: string, index: number][];

const groupsOf = (root: THREE.Object3D): ObjectGroup[] => (reportOf(root)?.objectGroups ?? []) as ObjectGroup[];
const refKey = (layer: string, index: number) => `${index}\u0000${layer}`;

/** The members of the group `ref` belongs to (just `ref` when it is in none). */
export function groupMembers(root: THREE.Object3D, ref: ObjectRef): ObjectRef[] {
  for (const g of groupsOf(root)) if (g.some(([l, i]) => l === ref.layer && i === ref.index)) return g.map(([layer, index]) => ({ layer, index }));
  return [ref];
}

/** Every ref widened to its whole group, without duplicates. */
export function expandToGroups(root: THREE.Object3D, refs: ObjectRef[]): ObjectRef[] {
  const seen = new Set<string>();
  const out: ObjectRef[] = [];
  for (const r of refs) {
    for (const m of groupMembers(root, r)) {
      const k = refKey(m.layer, m.index);
      if (!seen.has(k)) { seen.add(k); out.push(m); }
    }
  }
  return out;
}

/** Copy of the current groups (for undo). */
export function snapshotGroups(root: THREE.Object3D): ObjectGroup[] {
  return groupsOf(root).map((g) => g.map(([l, i]) => [l, i] as [string, number]));
}

/** Puts groups back as they were (undo); fires "rolechange". */
export function restoreGroups(root: THREE.Object3D, groups: ObjectGroup[]) {
  const report = reportOf(root);
  if (!report) return;
  report.objectGroups = groups.length ? groups.map((g) => g.slice()) : undefined;
  root.dispatchEvent({ type: "rolechange" } as never);
}

/**
 * Makes the objects (and the groups they are already in) one group, and gives
 * them all the role of the first one. Returns the groups and role changes
 * before, for undo; null when there is nothing to group (fewer than 2 objects).
 */
export function groupObjects(root: THREE.Object3D, refs: ObjectRef[]): { groups: ObjectGroup[]; roles: { layer: string; changes: RoleChange[] }[] } | null {
  const report = reportOf(root);
  const srcs = sourcesOf(root);
  const valid = refs.filter((r) => { const s = srcs.get(r.layer); return s && r.index >= 0 && r.index < structure(s).length; });
  const members = expandToGroups(root, valid);
  if (!report || members.length < 2) return null;
  const before = snapshotGroups(root);
  const keys = new Set(members.map((m) => refKey(m.layer, m.index)));
  const rest = groupsOf(root).filter((g) => !g.some(([l, i]) => keys.has(refKey(l, i))));
  report.objectGroups = [...rest, members.map((m) => [m.layer, m.index] as [string, number])];
  // One building, one role: the first object's.
  const role = objectInfo(root, members[0].layer, members[0].index)?.role ?? "analysis";
  const roles: { layer: string; changes: RoleChange[] }[] = [];
  const byLayer = new Map<string, RoleChange[]>();
  for (const m of members) {
    if (objectInfo(root, m.layer, m.index)?.role === role) continue;
    if (!byLayer.has(m.layer)) byLayer.set(m.layer, []);
    byLayer.get(m.layer)!.push([m.index, role]);
  }
  for (const [layer, changes] of byLayer) roles.push({ layer, changes: setObjectRoles(root, layer, changes) });
  if (!byLayer.size) root.dispatchEvent({ type: "rolechange" } as never);
  return { groups: before, roles };
}

/** Takes the groups of these objects apart ("Split back"). Returns the groups before, or null if none was touched. */
export function ungroupObjects(root: THREE.Object3D, refs: ObjectRef[]): ObjectGroup[] | null {
  const report = reportOf(root);
  if (!report?.objectGroups?.length) return null;
  const keys = new Set(refs.map((r) => refKey(r.layer, r.index)));
  const before = snapshotGroups(root);
  const keep = report.objectGroups.filter((g) => !g.some(([l, i]) => keys.has(refKey(l, i))));
  if (keep.length === report.objectGroups.length) return null;
  report.objectGroups = keep.length ? keep : undefined;
  root.dispatchEvent({ type: "rolechange" } as never);
  return before;
}

/** Number of objects of `refs` that are in a group. */
export function groupedCount(root: THREE.Object3D, refs: ObjectRef[]): number {
  const keys = new Set<string>();
  for (const g of groupsOf(root)) for (const [l, i] of g) keys.add(refKey(l, i));
  return refs.filter((r) => keys.has(refKey(r.layer, r.index))).length;
}

/**
 * Groups read from a project file: members that do not fit this model (layer
 * missing, index out of range, or the layer's object count differs from the
 * count at saving) are dropped, and groups left with fewer than 2 members.
 */
export function cleanGroups(root: THREE.Object3D, input: unknown, objectCounts?: Record<string, number>): ObjectGroup[] {
  const out: ObjectGroup[] = [];
  if (!Array.isArray(input)) return out;
  const srcs = sourcesOf(root);
  for (const g of input) {
    if (!Array.isArray(g)) continue;
    const members: ObjectGroup = [];
    for (const m of g) {
      if (!Array.isArray(m) || typeof m[0] !== "string" || !Number.isInteger(m[1])) continue;
      const s = srcs.get(m[0]);
      if (!s) continue;
      const n = structure(s).length;
      if (m[1] < 0 || m[1] >= n || (objectCounts?.[m[0]] != null && objectCounts[m[0]] !== n)) continue;
      members.push([m[0], m[1]]);
    }
    if (members.length >= 2) out.push(members);
  }
  return out;
}

/**
 * Suggestion (never applied by itself): objects that look like the floors of
 * one building, stacked on each other: footprints (plan bounding boxes) that
 * overlap by at least 60 % of the smaller one, and one object's top within a
 * small gap of the other's bottom (5 cm or 0.2 % of the model's size). Chains
 * are joined (a 10-storey stack is one suggestion). Objects already grouped
 * are left out; IFC models are skipped (their objects are building elements
 * by design). Returns clusters of 2 or more.
 */
export function suggestStackedGroups(root: THREE.Object3D): ObjectRef[][] {
  return runToEnd(stackedGroupsJob(root));
}

/** suggestStackedGroups in slices that leave the UI responsive (about 1 s of work on a 5M-triangle model). */
export function suggestStackedGroupsSliced(root: THREE.Object3D, signal?: AbortSignal): Promise<ObjectRef[][]> {
  return runSliced(stackedGroupsJob(root), { signal });
}

function* stackedGroupsJob(root: THREE.Object3D): Generator<void, ObjectRef[][]> {
  const report = reportOf(root);
  if (!report || report.format === "ifc") return [];
  const m = layerWorldMatrix(root);
  const grouped = new Set<string>();
  for (const g of groupsOf(root)) for (const [l, i] of g) grouped.add(refKey(l, i));
  const refs: ObjectRef[] = [];
  const bb: number[] = []; // x0 y0 z0 x1 y1 z1 per object, world
  const v = new THREE.Vector3();
  for (const s of sourcesOf(root).values()) {
    const objs = structure(s);
    const pos = s.mesh.geometry.getAttribute("position").array as Float32Array;
    const idx = s.mesh.geometry.getIndex()!.array as Uint32Array;
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if ((i & 511) === 511) yield;
      if (grouped.has(refKey(s.layer, i))) continue;
      // Box in layer coordinates, then its 8 corners to world (the layer matrix is scale, rotation, shift).
      let lx0 = Infinity, ly0 = Infinity, lz0 = Infinity, lx1 = -Infinity, ly1 = -Infinity, lz1 = -Infinity;
      for (const r of o.ranges) {
        for (let k = r.start; k < r.start + r.count; k++) {
          const p = idx[k] * 3;
          const px = pos[p], py = pos[p + 1], pz = pos[p + 2];
          if (px < lx0) lx0 = px; if (px > lx1) lx1 = px;
          if (py < ly0) ly0 = py; if (py > ly1) ly1 = py;
          if (pz < lz0) lz0 = pz; if (pz > lz1) lz1 = pz;
        }
      }
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      if (lx0 <= lx1) for (let c = 0; c < 8; c++) {
        v.set(c & 1 ? lx1 : lx0, c & 2 ? ly1 : ly0, c & 4 ? lz1 : lz0).applyMatrix4(m);
        if (v.x < x0) x0 = v.x; if (v.x > x1) x1 = v.x;
        if (v.y < y0) y0 = v.y; if (v.y > y1) y1 = v.y;
        if (v.z < z0) z0 = v.z; if (v.z > z1) z1 = v.z;
      }
      if (!(x0 <= x1)) continue;
      refs.push({ layer: s.layer, index: i });
      bb.push(x0, y0, z0, x1, y1, z1);
    }
  }
  const n = refs.length;
  if (n < 2) return [];
  const size = Math.max(...report.size, 1);
  const tol = Math.max(0.05, size * 0.002);
  // Bucket bottoms by height and by plan position, so each top only meets the bottoms near it
  // (height buckets alone were quadratic on a flat city: every house has its bottom at z = 0,
  // 7.5 s for 41,667 houses).
  let cell = 0;
  for (let i = 0; i < n; i++) cell += Math.max(bb[6 * i + 3] - bb[6 * i], bb[6 * i + 4] - bb[6 * i + 1]);
  let mx = Infinity, my = Infinity, ex = 0;
  for (let i = 0; i < n; i++) { mx = Math.min(mx, bb[6 * i]); my = Math.min(my, bb[6 * i + 1]); }
  for (let i = 0; i < n; i++) ex = Math.max(ex, bb[6 * i + 3] - mx, bb[6 * i + 4] - my);
  cell = Math.max(tol, (cell / n) * 2, ex / 60000); // cells counted from the lower-left corner: 0..60000
  const MAX_SPAN = 64; // an object over more cells than this per axis goes in one coarse list
  const buckets = new Map<number, number[]>();
  // Numeric key: height bucket, cell x, cell y (each well within 2^20 for any real model).
  const keyOf = (k: number, cx: number, cy: number) => ((k + 2 ** 20) * 2 ** 16 + cx) * 2 ** 16 + cy; // < 2^53
  const wide: number[] = [];
  const cellOfX = (x: number) => Math.floor((x - mx) / cell), cellOfY = (y: number) => Math.floor((y - my) / cell);
  for (let i = 0; i < n; i++) {
    if ((i & 2047) === 2047) yield;
    const k = Math.round(bb[6 * i + 2] / tol);
    const cx0 = cellOfX(bb[6 * i]), cx1 = cellOfX(bb[6 * i + 3]), cy0 = cellOfY(bb[6 * i + 1]), cy1 = cellOfY(bb[6 * i + 4]);
    if (cx1 - cx0 > MAX_SPAN || cy1 - cy0 > MAX_SPAN) { wide.push(i); continue; }
    for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
      const key = keyOf(k, cx, cy);
      let list = buckets.get(key);
      if (!list) buckets.set(key, (list = []));
      list.push(i);
    }
  }
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const seen = new Int32Array(n).fill(-1);
  const meet = (i: number, j: number, top: number) => {
    if (j === i || seen[j] === i) return;
    seen[j] = i;
    if (Math.abs(bb[6 * j + 2] - top) > tol) return;
    const ox = Math.min(bb[6 * i + 3], bb[6 * j + 3]) - Math.max(bb[6 * i], bb[6 * j]);
    const oy = Math.min(bb[6 * i + 4], bb[6 * j + 4]) - Math.max(bb[6 * i + 1], bb[6 * j + 1]);
    if (ox <= 0 || oy <= 0) return;
    const ai = (bb[6 * i + 3] - bb[6 * i]) * (bb[6 * i + 4] - bb[6 * i + 1]);
    const aj = (bb[6 * j + 3] - bb[6 * j]) * (bb[6 * j + 4] - bb[6 * j + 1]);
    if (ox * oy < 0.6 * Math.min(ai, aj)) return;
    const ri = find(i), rj = find(j);
    if (ri !== rj) parent[rj] = ri;
  };
  for (let i = 0; i < n; i++) {
    if ((i & 1023) === 1023) yield;
    const top = bb[6 * i + 5];
    const k = Math.round(top / tol);
    for (const j of wide) meet(i, j, top);
    if (cellOfX(bb[6 * i + 3]) - cellOfX(bb[6 * i]) > MAX_SPAN || cellOfY(bb[6 * i + 4]) - cellOfY(bb[6 * i + 1]) > MAX_SPAN) {
      for (let j = 0; j < n; j++) meet(i, j, top); // a very large top (a podium): few of these
      continue;
    }
    const cx0 = cellOfX(bb[6 * i]), cx1 = cellOfX(bb[6 * i + 3]), cy0 = cellOfY(bb[6 * i + 1]), cy1 = cellOfY(bb[6 * i + 4]);
    for (let d = -1; d <= 1; d++) {
      for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
        for (const j of buckets.get(keyOf(k + d, cx, cy)) ?? []) meet(i, j, top);
      }
    }
  }
  const clusters = new Map<number, ObjectRef[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!clusters.has(r)) clusters.set(r, []);
    clusters.get(r)!.push(refs[i]);
  }
  return [...clusters.values()].filter((c) => c.length >= 2);
}

/** Layers whose object indices a project stores (roles, groups, glass marks), with their object counts. */
export function objectCountsForProject(root: THREE.Object3D): Record<string, number> | undefined {
  const report = reportOf(root);
  if (!report) return undefined;
  const layers = new Set<string>(Object.keys(report.objectRoles ?? {}));
  for (const g of report.objectGroups ?? []) for (const [l] of g) layers.add(l);
  for (const l of Object.keys(report.objectGlass ?? {})) layers.add(l);
  if (!layers.size) return undefined;
  return Object.fromEntries([...layers].map((l) => [l, objectCount(root, l)]));
}

/** Groups and the hint state read from a project (after applyProjectRoles). Returns how many groups were dropped. */
export function applyProjectGroups(root: THREE.Object3D, groups: unknown, objectCounts?: Record<string, number>, hintDismissed?: boolean): number {
  const report = reportOf(root);
  if (!report) return 0;
  const clean = cleanGroups(root, groups, objectCounts);
  report.objectGroups = clean.length ? clean : undefined;
  report.groupHintDismissed = hintDismissed || undefined;
  root.dispatchEvent({ type: "rolechange" } as never);
  return (Array.isArray(groups) ? groups.length : 0) - clean.length;
}

// ------------------------------------------------------------------ glass (glass.ts)

/** Glass flag of every triangle of a layer (auto from its source materials, then the clicked marks), or null when none is glass. */
function triangleGlass(root: THREE.Object3D, s: LayerSource): Uint8Array | null {
  const mats = (s.mesh.userData.sourceMaterials ?? []) as SourceMaterial[];
  const marks = reportOf(root)?.objectGlass?.[s.layer];
  const anyAuto = mats.some((m) => m?.glass);
  const hasMarks = !!marks && Object.keys(marks).length > 0;
  if (!anyAuto && !(hasMarks && Object.values(marks!).some((v) => v))) return null;
  const geo = s.mesh.geometry;
  const nTri = geo.getIndex()!.count / 3;
  const out = new Uint8Array(nTri);
  if (geo.groups.length) {
    for (const g of geo.groups) if (mats[g.materialIndex ?? 0]?.glass) out.fill(1, g.start / 3, (g.start + g.count) / 3);
  } else if (mats[0]?.glass) out.fill(1);
  if (hasMarks) {
    const objs = structure(s);
    for (const [k, v] of Object.entries(marks!)) {
      const o = objs[Number(k)];
      if (o) for (const r of o.ranges) out.fill(v ? 1 : 0, r.start / 3, (r.start + r.count) / 3);
    }
  }
  return out.includes(1) ? out : null;
}

export type GlassState = "all" | "some" | "none";

/** Per-triangle glass flags of a layer (1 = glass: material detection and clicked marks), or null when it has none. For room making (src/energy/room-input.ts). */
export function layerTriangleGlass(root: THREE.Object3D, layer: string): Uint8Array | null {
  const s = sourcesOf(root).get(layer);
  return s ? triangleGlass(root, s) : null;
}

/** Automatic (material-based) glass state of an object, ignoring clicked marks. */
function autoGlassState(s: LayerSource, index: number): GlassState {
  const mats = (s.mesh.userData.sourceMaterials ?? []) as SourceMaterial[];
  if (!mats.some((m) => m?.glass)) return "none";
  const geo = s.mesh.geometry;
  const o = structure(s)[index];
  if (!o) return "none";
  if (!geo.groups.length) return mats[0]?.glass ? "all" : "none";
  let yes = 0, no = 0;
  for (const r of o.ranges) {
    for (const g of geo.groups) {
      const a = Math.max(g.start, r.start), b = Math.min(g.start + g.count, r.start + r.count);
      if (b > a) { if (mats[g.materialIndex ?? 0]?.glass) yes += b - a; else no += b - a; }
    }
  }
  return yes && no ? "some" : yes ? "all" : "none";
}

/** Glass state of an object: its clicked mark if it has one, else the automatic one. */
export function glassState(root: THREE.Object3D, layer: string, index: number): { state: GlassState; marked: boolean } {
  const s = sourcesOf(root).get(layer);
  if (!s) return { state: "none", marked: false };
  const mark = reportOf(root)?.objectGlass?.[layer]?.[index];
  if (mark !== undefined) return { state: mark ? "all" : "none", marked: true };
  return { state: autoGlassState(s, index), marked: false };
}

export type GlassChange = [objectIndex: number, glass: boolean | null];

/**
 * Marks (true) or unmarks (false) objects as glass, or with null goes back to
 * the automatic detection. A mark equal to the automatic state is not stored.
 * Returns the previous marks for undo.
 */
export function setObjectGlass(root: THREE.Object3D, layer: string, changes: GlassChange[]): GlassChange[] {
  const s = sourcesOf(root).get(layer);
  const report = reportOf(root);
  if (!s || !report) return [];
  const count = structure(s).length;
  const all = (report.objectGlass ??= {});
  const map = (all[layer] ??= {});
  const prev: GlassChange[] = [];
  for (const [i, v] of changes) {
    if (!Number.isInteger(i) || i < 0 || i >= count) continue;
    prev.push([i, map[i] ?? null]);
    const auto = autoGlassState(s, i);
    if (v === null || (v && auto === "all") || (!v && auto === "none")) delete map[i];
    else map[i] = v;
  }
  if (!Object.keys(map).length) delete all[layer];
  if (!Object.keys(all).length) delete report.objectGlass;
  rebuildLayer(root, layer);
  root.dispatchEvent({ type: "rolechange", layer } as never);
  return prev;
}

/** Clicked glass marks back to the automatic detection (one layer or all). Returns what was cleared, for undo. */
export function clearObjectGlass(root: THREE.Object3D, layer?: string): { layer: string; changes: GlassChange[] }[] {
  const report = reportOf(root);
  const undo: { layer: string; changes: GlassChange[] }[] = [];
  if (!report?.objectGlass) return undo;
  for (const l of layer ? [layer] : Object.keys(report.objectGlass)) {
    const map = report.objectGlass[l];
    if (!map) continue;
    undo.push({ layer: l, changes: Object.entries(map).map(([i, v]) => [Number(i), v] as GlassChange) });
    delete report.objectGlass[l];
    rebuildLayer(root, l);
  }
  if (!Object.keys(report.objectGlass).length) delete report.objectGlass;
  if (undo.length) root.dispatchEvent({ type: "rolechange", layer } as never);
  return undo;
}

/** Glass marks read from a project file (same checks as object roles). Returns the layers dropped. */
export function applyProjectGlass(root: THREE.Object3D, marks: unknown, objectCounts?: Record<string, number>, transmits?: boolean): string[] {
  const report = reportOf(root);
  const dropped: string[] = [];
  if (!report) return dropped;
  const next: Record<string, Record<string, boolean>> = {};
  const srcs = sourcesOf(root);
  if (marks && typeof marks === "object") {
    for (const [layer, map] of Object.entries(marks as Record<string, unknown>)) {
      const s = srcs.get(layer);
      if (!s || !map || typeof map !== "object") continue;
      const n = structure(s).length;
      if (objectCounts?.[layer] != null && objectCounts[layer] !== n) { dropped.push(layer); continue; }
      const clean: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(map as Record<string, unknown>)) {
        const i = Number(k);
        if (Number.isInteger(i) && i >= 0 && i < n && typeof v === "boolean") clean[i] = v;
      }
      if (Object.keys(clean).length) next[layer] = clean;
    }
  }
  report.objectGlass = Object.keys(next).length ? next : undefined;
  report.glassTransmits = transmits || undefined;
  for (const s of srcs.values()) rebuildLayer(root, s.layer);
  root.dispatchEvent({ type: "rolechange" } as never);
  return dropped;
}

/**
 * "Glass lets sunlight through" (default off, as in Ladybug: glass is
 * opaque to shadows and sun hours). On: glass meshes cast no shadow and are
 * left out of the sun-hours blockers (userData.letsSunThrough).
 */
export function setGlassTransmits(root: THREE.Object3D, on: boolean) {
  const report = reportOf(root);
  if (!report) return;
  report.glassTransmits = on || undefined;
  for (const s of sourcesOf(root).values()) rebuildLayer(root, s.layer);
  root.dispatchEvent({ type: "rolechange" } as never);
}

/** Builds glass parts for layers whose materials were detected as glass (called once after import). */
export function refreshGlass(root: THREE.Object3D) {
  for (const s of sourcesOf(root).values()) {
    const mats = (s.mesh.userData.sourceMaterials ?? []) as SourceMaterial[];
    if (mats.some((m) => m?.glass)) rebuildLayer(root, s.layer);
  }
}

/**
 * Number of objects that are glass (all or part), how many of them were marked by clicking, and
 * the glass objects per layer (so the user can check what was found, review IMP-10).
 */
export function glassSummary(root: THREE.Object3D): { objects: number; marked: number; unmarked: number; byLayer: Record<string, number> } {
  const out = { objects: 0, marked: 0, unmarked: 0, byLayer: {} as Record<string, number> };
  const report = reportOf(root);
  for (const s of sourcesOf(root).values()) {
    const marks = report?.objectGlass?.[s.layer] ?? {};
    const anyAuto = ((s.mesh.userData.sourceMaterials ?? []) as SourceMaterial[]).some((m) => m?.glass);
    if (!anyAuto && !Object.keys(marks).length) continue;
    const n = structure(s).length;
    for (let i = 0; i < n; i++) {
      const mark = marks[i];
      if (mark === true) out.marked++;
      else if (mark === false) out.unmarked++;
      const st = mark !== undefined ? (mark ? "all" : "none") : anyAuto ? autoGlassState(s, i) : "none";
      if (st !== "none") {
        out.objects++;
        out.byLayer[s.layer] = (out.byLayer[s.layer] ?? 0) + 1;
      }
    }
  }
  return out;
}

export interface GlassTriangles {
  /** World-space triangle corners (metres, Z up), 9 floats per triangle. */
  positions: Float32Array;
  /** Role of each triangle's object: 0 analysis, 1 context. */
  role: Uint8Array;
  count: number;
  /** Visible transmittance to use (Honeybee generic_exterior_window_vis_0.64: VT 0.64). */
  transmittance: number;
}

/**
 * Every glass triangle of the model in world space, for the Radiance
 * daylight/radiation work: glass is written there as a `glass` material with
 * this transmittance (instead of opaque).
 */
export function glassTriangles(root: THREE.Object3D, transmittance = DEFAULT_GLASS_TRANSMITTANCE): GlassTriangles {
  const m = layerWorldMatrix(root);
  const report = reportOf(root);
  const chunks: { pos: Float32Array; role: Uint8Array }[] = [];
  let count = 0;
  const v = new THREE.Vector3();
  for (const s of sourcesOf(root).values()) {
    const glass = triangleGlass(root, s);
    if (!glass) continue;
    const objs = structure(s);
    const layerRole = report?.layerRoles[s.layer] ?? "analysis";
    const ov = report?.objectRoles?.[s.layer];
    const pos = s.mesh.geometry.getAttribute("position").array as Float32Array;
    const idx = s.mesh.geometry.getIndex()!.array as Uint32Array;
    let n = 0;
    for (let t = 0; t < glass.length; t++) n += glass[t];
    const out = new Float32Array(n * 9), roles = new Uint8Array(n);
    let k = 0;
    for (let t = 0; t < glass.length; t++) {
      if (!glass[t]) continue;
      for (let c = 0; c < 3; c++) {
        const p = idx[3 * t + c] * 3;
        v.set(pos[p], pos[p + 1], pos[p + 2]).applyMatrix4(m);
        out[9 * k + 3 * c] = v.x; out[9 * k + 3 * c + 1] = v.y; out[9 * k + 3 * c + 2] = v.z;
      }
      const o = ownerOfTriangle(s, t);
      roles[k] = (o >= 0 ? resolveRole(layerRole, ov, o) : layerRole) === "context" ? 1 : 0;
      k++;
    }
    void objs;
    chunks.push({ pos: out, role: roles });
    count += n;
  }
  const positions = new Float32Array(count * 9), role = new Uint8Array(count);
  let at = 0;
  for (const c of chunks) {
    positions.set(c.pos, at * 9);
    role.set(c.role, at);
    at += c.role.length;
  }
  return { positions, role, count, transmittance };
}

// ------------------------------------------------------------------ for the material system (src/materials/scene.ts)

/** Layers that have a source mesh, in import order. */
export function sourceLayers(root: THREE.Object3D): string[] {
  return [...sourcesOf(root).keys()];
}

/**
 * A layer's object structure for the materials code: the source mesh, the number of objects,
 * the index ranges of one object (index-buffer units, as the click tools number them), and a
 * per-triangle owner fill. Made from the typed arrays, never as one list per object (review S8).
 */
export interface LayerObjects {
  mesh: THREE.Mesh;
  count: number;
  ranges(index: number): { start: number; count: number }[] | null;
  /** owner[t] = object of triangle t (left as it is where no object covers it). */
  fillOwner(owner: Int32Array): void;
}

export function layerStructure(root: THREE.Object3D, layer: string): LayerObjects | null {
  const s = sourcesOf(root).get(layer);
  if (!s) return null;
  const objs = structure(s);
  const starts = s.starts!, ends = s.ends!, own = s.owner!;
  return {
    mesh: s.mesh,
    count: objs.length,
    ranges: (i) => (Number.isInteger(i) && i >= 0 && i < objs.length ? objs[i].ranges : null),
    fillOwner: (owner) => { for (let k = 0; k < starts.length; k++) owner.fill(own[k], starts[k] / 3, ends[k] / 3); },
  };
}
