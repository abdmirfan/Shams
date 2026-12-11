/**
 * Materials on the imported model: which library material every triangle
 * uses and how it was chosen, user overrides (per object by clicking, per
 * layer from the layer list), project save/restore, and the accessors the
 * daylight / energy / urban stages will read (reflectance, VT, emissivity...
 * per triangle or per object).
 *
 * Resolution per triangle, first that applies:
 *   clicked object material > layer material > automatic mapping of the
 *   triangle's source material (IFC material, material name, layer name,
 *   transparency: mapping.ts) > colour (upward faces only) > generic
 *   default by role and orientation (data.ts, Honeybee-like reflectances).
 * A triangle that is glass (glass.ts detection or a clicked glass mark) but
 * resolves to an opaque material by the automatic rules gets the generic
 * window instead; a material set by the user always wins.
 *
 * The daylight study writes these triangles to Radiance (daylight/model.ts) and the ground temperature
 * study reads the ground materials (urban/groundprofiles.ts); nothing goes to EnergyPlus yet.
 */
import * as THREE from "three";
import { layerStructure, layerWorldMatrix, sourceLayers } from "../import/objectroles";
import { resolveRole } from "../import/roles";
import type { ImportReport, SourceMaterial } from "../import/types";
import { getMaterial, LIBRARY_VERSION, projectMaterials, prop, setProjectMaterials } from "./library";
import { genericDefault, ifcClassOfLayer, mapSource, matchColour, surfaceKind, type MapMethod, type MapResult } from "./mapping";
import type { PropertyKey } from "./types";
import type { ProjectMaterials } from "./project";
export { cleanProjectMaterials, type ProjectMaterials } from "./project";

export type AssignMethod = MapMethod | "clicked" | "layerSet";
export const METHODS: AssignMethod[] = ["ifc", "name", "layer", "transparency", "colour", "default", "clicked", "layerSet"];

export interface Assigned { id: string; method: AssignMethod; matched?: string }

/** Per-layer resolution: palette of ids and, per triangle, an index into it and the method code. */
interface LayerMaterials {
  palette: string[];
  matched: (string | undefined)[];
  tri: Uint16Array;
  method: Uint8Array;
  /** Object owning each triangle, -1 for none. */
  owner: Int32Array;
  /** Area in use per material of this layer (materialsInUse), filled on first ask. */
  use?: Map<string, MaterialUse>;
}

const reportOf = (root: THREE.Object3D) => root.userData.report as ImportReport | undefined;
const GROUND_TOLERANCE = 0.3; // m above the lowest point of the model that still counts as ground

function cacheOf(root: THREE.Object3D): Map<string, LayerMaterials> {
  let c = root.userData.materialCache as Map<string, LayerMaterials> | undefined;
  if (!c) {
    root.userData.materialCache = c = new Map();
    // Roles and glass marks change the defaults: drop the cache with them.
    root.addEventListener("rolechange" as never, () => invalidate(root));
  }
  return c;
}
function invalidate(root: THREE.Object3D, layer?: string) {
  const c = root.userData.materialCache as Map<string, LayerMaterials> | undefined;
  if (!c) return;
  if (layer) c.delete(layer);
  else c.clear();
  delete root.userData.materialGroundZ;
}

/** Lowest world Z of the model (ground level for the default "ground" class). */
function groundZ(root: THREE.Object3D): number {
  if (typeof root.userData.materialGroundZ === "number") return root.userData.materialGroundZ;
  const m = layerWorldMatrix(root);
  let z = Infinity;
  const v = new THREE.Vector3();
  for (const layer of sourceLayers(root)) {
    const s = layerStructure(root, layer);
    if (!s) continue;
    const g = s.mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox!;
    for (let c = 0; c < 8; c++) {
      v.set(c & 1 ? b.max.x : b.min.x, c & 2 ? b.max.y : b.min.y, c & 4 ? b.max.z : b.min.z).applyMatrix4(m);
      z = Math.min(z, v.z);
    }
  }
  root.userData.materialGroundZ = z;
  return z;
}

/** Automatic mapping of each source material of a layer (steps 1-4), cached on the mesh. */
function autoMaterials(root: THREE.Object3D, layer: string, mesh: THREE.Mesh): (MapResult | null)[] {
  const cached = mesh.userData.materialAuto as (MapResult | null)[] | undefined;
  if (cached) return cached;
  const report = reportOf(root);
  const isIfc = report?.format === "ifc";
  const mats = (mesh.userData.sourceMaterials ?? (mesh.userData.sourceMaterial ? [mesh.userData.sourceMaterial] : [])) as SourceMaterial[];
  const out = mats.map((m) => mapSource({
    ifcMaterials: m?.ifcMaterials, ifcClass: isIfc ? ifcClassOfLayer(layer) : undefined,
    materialName: m?.name, layer, layerIsIfc: isIfc, glass: !!m?.glass,
  }));
  mesh.userData.materialAuto = out;
  return out;
}

function resolveLayer(root: THREE.Object3D, layer: string): LayerMaterials | null {
  const cache = cacheOf(root);
  const hit = cache.get(layer);
  if (hit) return hit;
  const s = layerStructure(root, layer);
  const report = reportOf(root);
  if (!s || !report) return null;
  const geo = s.mesh.geometry;
  const index = geo.getIndex()!.array as ArrayLike<number>;
  const pos = geo.getAttribute("position").array as ArrayLike<number>;
  const nTri = index.length / 3;
  const owner = new Int32Array(nTri).fill(-1);
  s.fillOwner(owner);
  const matOfTri = new Uint16Array(nTri);
  for (const g of geo.groups) matOfTri.fill(g.materialIndex ?? 0, g.start / 3, (g.start + g.count) / 3);
  const mats = (s.mesh.userData.sourceMaterials ?? (s.mesh.userData.sourceMaterial ? [s.mesh.userData.sourceMaterial] : [])) as SourceMaterial[];
  const auto = autoMaterials(root, layer, s.mesh);
  const layerRole = report.layerRoles[layer] ?? "analysis";
  const roleOv = report.objectRoles?.[layer];
  const glassMarks = report.objectGlass?.[layer];
  const objMats = report.objectMaterials?.[layer];
  const layerMat = report.layerMaterials?.[layer];

  const palette: string[] = [], matched: (string | undefined)[] = [];
  const key = new Map<string, number>();
  const slot = (id: string, m?: string) => {
    const k = `${id}\u0000${m ?? ""}`;
    let i = key.get(k);
    if (i === undefined) { i = palette.length; key.set(k, i); palette.push(id); matched.push(m); }
    return i;
  };
  const tri = new Uint16Array(nTri), method = new Uint8Array(nTri);
  const mw = layerWorldMatrix(root);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  const zGround = groundZ(root) + GROUND_TOLERANCE;
  const code = (m: AssignMethod) => METHODS.indexOf(m);
  for (let t = 0; t < nTri; t++) {
    const o = owner[t];
    const clicked = o >= 0 ? objMats?.[o] : undefined;
    if (clicked && getMaterial(clicked)) { tri[t] = slot(clicked); method[t] = code("clicked"); continue; }
    if (layerMat && getMaterial(layerMat)) { tri[t] = slot(layerMat); method[t] = code("layerSet"); continue; }
    const mi = matOfTri[t];
    const glass = o >= 0 && glassMarks?.[o] !== undefined ? glassMarks[o] : !!mats[mi]?.glass;
    let r = auto[mi] ?? null;
    if (r && glass && getMaterial(r.id)?.category !== "glazing" && r.id !== "generic-window") r = { id: "generic-window", method: "transparency" };
    if (!r && glass) r = { id: "generic-window", method: "transparency" };
    if (r) { tri[t] = slot(r.id, r.matched); method[t] = code(r.method); continue; }
    // Orientation (world normal of the triangle) for the colour rule and the defaults.
    a.fromArray(pos as number[], index[3 * t] * 3).applyMatrix4(mw);
    b.fromArray(pos as number[], index[3 * t + 1] * 3).applyMatrix4(mw);
    c.fromArray(pos as number[], index[3 * t + 2] * 3).applyMatrix4(mw);
    n.subVectors(b, a).cross(c.clone().sub(a)).normalize(); // stored winding: (b - a) × (c - a)
    const atGround = Math.max(a.z, b.z, c.z) <= zGround;
    const kind = surfaceKind(n.z, atGround);
    if (kind === "ground") { // colour only says something at ground level (a green tree top is not grass)
      const byColour = matchColour(mats[mi]?.color);
      if (byColour) { tri[t] = slot(byColour); method[t] = code("colour"); continue; }
    }
    const context = (o >= 0 ? resolveRole(layerRole, roleOv, o) : layerRole) === "context";
    tri[t] = slot(genericDefault(kind, context, glass));
    method[t] = code("default");
  }
  const out = { palette, matched, tri, method, owner };
  cache.set(layer, out);
  return out;
}

/** Material of one triangle of a layer's source mesh. */
export function triangleMaterial(root: THREE.Object3D, layer: string, triangle: number): Assigned | null {
  const r = resolveLayer(root, layer);
  if (!r || triangle < 0 || triangle >= r.tri.length) return null;
  const i = r.tri[triangle];
  return { id: r.palette[i], method: METHODS[r.method[triangle]], ...(r.matched[i] ? { matched: r.matched[i] } : {}) };
}

export interface ObjectMaterial extends Assigned {
  /** More than one material on the object (a window with its frame): the main one (most triangles) is given. */
  mixed: boolean;
}

/** Main material of an object (most triangles) and how it was chosen. */
export function objectMaterial(root: THREE.Object3D, layer: string, index: number): ObjectMaterial | null {
  const r = resolveLayer(root, layer);
  const s = layerStructure(root, layer);
  const ranges = s?.ranges(index);
  if (!r || !s || !ranges) return null;
  const count = new Map<number, number>();
  const methodOf = new Map<number, number>();
  for (const range of ranges) {
    for (let t = range.start / 3; t < (range.start + range.count) / 3; t++) {
      count.set(r.tri[t], (count.get(r.tri[t]) ?? 0) + 1);
      if (!methodOf.has(r.tri[t])) methodOf.set(r.tri[t], r.method[t]);
    }
  }
  let best = -1, bestN = -1;
  for (const [k, n] of count) if (n > bestN) { best = k; bestN = n; }
  if (best < 0) return null;
  const ids = new Set([...count.keys()].map((k) => r.palette[k]));
  const out: ObjectMaterial = { id: r.palette[best], method: METHODS[methodOf.get(best)!], mixed: ids.size > 1 };
  if (r.matched[best]) out.matched = r.matched[best];
  return out;
}

// ---------------------------------------------------------------- user changes

export type MaterialChange = [objectIndex: number, id: string | null];

/** Sets (or with null clears) clicked materials of objects. Returns the previous values for undo. */
export function setObjectMaterials(root: THREE.Object3D, layer: string, changes: MaterialChange[]): MaterialChange[] {
  const report = reportOf(root);
  const s = layerStructure(root, layer);
  if (!report || !s) return [];
  const all = (report.objectMaterials ??= {});
  const map = (all[layer] ??= {});
  const prev: MaterialChange[] = [];
  for (const [i, id] of changes) {
    if (!Number.isInteger(i) || i < 0 || i >= s.count) continue;
    prev.push([i, map[i] ?? null]);
    if (id === null || !getMaterial(id)) delete map[i];
    else map[i] = id;
  }
  if (!Object.keys(map).length) delete all[layer];
  if (!Object.keys(all).length) delete report.objectMaterials;
  invalidate(root, layer);
  root.dispatchEvent({ type: "materialchange", layer } as never);
  return prev;
}

/** Material of a whole layer (null: back to automatic). Returns the previous value for undo. */
export function setLayerMaterial(root: THREE.Object3D, layer: string, id: string | null): string | null {
  const report = reportOf(root);
  if (!report) return null;
  const prev = report.layerMaterials?.[layer] ?? null;
  const all = (report.layerMaterials ??= {});
  if (id && getMaterial(id)) all[layer] = id;
  else delete all[layer];
  if (!Object.keys(all).length) delete report.layerMaterials;
  invalidate(root, layer);
  root.dispatchEvent({ type: "materialchange", layer } as never);
  return prev;
}

/** Clicked object materials back to automatic (one layer or all). Returns what was cleared, for undo. */
export function clearObjectMaterials(root: THREE.Object3D, layer?: string): { layer: string; changes: MaterialChange[] }[] {
  const report = reportOf(root);
  const undo: { layer: string; changes: MaterialChange[] }[] = [];
  if (!report?.objectMaterials) return undo;
  for (const l of layer ? [layer] : Object.keys(report.objectMaterials)) {
    const map = report.objectMaterials[l];
    if (!map) continue;
    undo.push({ layer: l, changes: Object.entries(map).map(([i, v]) => [Number(i), v] as MaterialChange) });
    delete report.objectMaterials[l];
    invalidate(root, l);
  }
  if (!Object.keys(report.objectMaterials).length) delete report.objectMaterials;
  if (undo.length) root.dispatchEvent({ type: "materialchange" } as never);
  return undo;
}

// ---------------------------------------------------------------- project file

export function projectMaterialsState(root: THREE.Object3D | null): ProjectMaterials {
  const report = root ? reportOf(root) : undefined;
  const out: ProjectMaterials = { library: LIBRARY_VERSION };
  if (report?.layerMaterials && Object.keys(report.layerMaterials).length) out.layers = { ...report.layerMaterials };
  if (report?.objectMaterials && Object.keys(report.objectMaterials).length) {
    out.objects = JSON.parse(JSON.stringify(report.objectMaterials));
    out.objectCounts = {};
    for (const l of Object.keys(report.objectMaterials)) out.objectCounts[l] = layerStructure(root!, l)?.count ?? 0;
  }
  const custom = projectMaterials();
  if (custom.length) out.custom = custom;
  return out;
}

/**
 * Applies a project's materials to the model. Custom materials are loaded
 * first so their ids resolve. Layers whose object count changed since saving
 * are dropped (returned) like object roles. Unknown material ids are dropped
 * (returned in `unknown`).
 */
export function applyProjectMaterials(root: THREE.Object3D | null, saved: ProjectMaterials | undefined): { dropped: string[]; unknown: string[] } {
  setProjectMaterials(saved?.custom ?? []);
  const res = { dropped: [] as string[], unknown: [] as string[] };
  const report = root ? reportOf(root) : undefined;
  if (!root || !report) return res;
  const layers = new Set(sourceLayers(root));
  const known = (id: string) => { if (getMaterial(id)) return true; res.unknown.push(id); return false; };
  const lm: Record<string, string> = {};
  for (const [l, id] of Object.entries(saved?.layers ?? {})) if (layers.has(l) && known(id)) lm[l] = id;
  report.layerMaterials = Object.keys(lm).length ? lm : undefined;
  const om: Record<string, Record<string, string>> = {};
  for (const [l, map] of Object.entries(saved?.objects ?? {})) {
    const s = layerStructure(root, l);
    if (!s) continue;
    const n = s.count;
    if (saved?.objectCounts?.[l] != null && saved.objectCounts[l] !== n) { res.dropped.push(l); continue; }
    const m: Record<string, string> = {};
    for (const [k, id] of Object.entries(map)) if (Number(k) < n && known(id)) m[k] = id;
    if (Object.keys(m).length) om[l] = m;
  }
  report.objectMaterials = Object.keys(om).length ? om : undefined;
  invalidate(root);
  root.dispatchEvent({ type: "materialchange" } as never);
  return res;
}

// ---------------------------------------------------------------- accessors for the analysis stages

export interface MaterialTriangles {
  /** World-space triangle corners (metres, Z up), 9 floats per triangle, layers in import order. */
  positions: Float32Array;
  /** Index into `palette` per triangle. */
  material: Uint16Array;
  palette: string[];
  /** Method code per triangle (index into METHODS). */
  method: Uint8Array;
  /** 0 analysis, 1 context. */
  role: Uint8Array;
  count: number;
}

interface LayerPart { pos: Float32Array; mat: Uint16Array; method: Uint8Array; role: Uint8Array }

/** One layer's triangles in world space with palette ids mapped into the shared `palette`; null for a layer with no structure. */
function layerPart(
  root: THREE.Object3D, layer: string, m: THREE.Matrix4, palette: string[], pIndex: Map<string, number>, v: THREE.Vector3,
  keep?: (corners: Float32Array) => boolean,
): LayerPart | null {
  const report = reportOf(root);
  const s = layerStructure(root, layer);
  const r = resolveLayer(root, layer);
  if (!s || !r) return null;
  const idx = s.mesh.geometry.getIndex()!.array as ArrayLike<number>;
  const pos = s.mesh.geometry.getAttribute("position").array as ArrayLike<number>;
  const corners = (t: number, out: Float32Array, at: number) => {
    for (let c = 0; c < 3; c++) {
      v.fromArray(pos as number[], idx[3 * t + c] * 3).applyMatrix4(m);
      out[at + 3 * c] = v.x; out[at + 3 * c + 1] = v.y; out[at + 3 * c + 2] = v.z;
    }
  };
  // With a filter: one pass marks the kept triangles, so only they are copied (no layer-sized arrays but one byte each).
  let kept: Uint8Array | null = null;
  let n = r.tri.length;
  if (keep) {
    kept = new Uint8Array(n);
    const tmp = new Float32Array(9);
    let k = 0;
    for (let t = 0; t < n; t++) { corners(t, tmp, 0); if (keep(tmp)) { kept[t] = 1; k++; } }
    n = k;
  }
  const out = new Float32Array(n * 9), mat = new Uint16Array(n), role = new Uint8Array(n);
  const method = kept ? new Uint8Array(n) : r.method.slice();
  const map = r.palette.map((id) => { let i = pIndex.get(id); if (i === undefined) { i = palette.length; pIndex.set(id, i); palette.push(id); } return i; });
  const layerRole = report?.layerRoles[layer] ?? "analysis";
  const ov = report?.objectRoles?.[layer];
  for (let t = 0, j = 0; t < r.tri.length; t++) {
    if (kept && !kept[t]) continue;
    corners(t, out, 9 * j);
    mat[j] = map[r.tri[t]];
    if (kept) method[j] = r.method[t];
    const o = r.owner[t];
    role[j] = (o >= 0 ? resolveRole(layerRole, ov, o) : layerRole) === "context" ? 1 : 0;
    j++;
  }
  return { pos: out, mat, method, role };
}

function joinParts(parts: LayerPart[], palette: string[]): MaterialTriangles {
  const count = parts.reduce((k, p) => k + p.role.length, 0);
  const res: MaterialTriangles = { positions: new Float32Array(count * 9), material: new Uint16Array(count), palette, method: new Uint8Array(count), role: new Uint8Array(count), count };
  let at = 0;
  for (const p of parts) {
    res.positions.set(p.pos, at * 9); res.material.set(p.mat, at); res.method.set(p.method, at); res.role.set(p.role, at);
    at += p.role.length;
  }
  return res;
}

/** Every triangle of the model with its material, in world space (for the Radiance / energy writers). */
export function materialTriangles(root: THREE.Object3D): MaterialTriangles {
  const m = layerWorldMatrix(root);
  const parts: LayerPart[] = [];
  const palette: string[] = [];
  const pIndex = new Map<string, number>();
  const v = new THREE.Vector3();
  for (const layer of sourceLayers(root)) {
    const p = layerPart(root, layer, m, palette, pIndex, v);
    if (p) parts.push(p);
  }
  return joinParts(parts, palette);
}

/**
 * The same result as materialTriangles, made one layer at a time with `between()` awaited after each
 * layer (the UI yields to the event loop there, so a big model does not freeze the window for the
 * whole model at once; one very large layer is still one slice).
 */
export async function materialTrianglesSliced(root: THREE.Object3D, between: () => Promise<void>): Promise<MaterialTriangles> {
  const m = layerWorldMatrix(root);
  const parts: LayerPart[] = [];
  const palette: string[] = [];
  const pIndex = new Map<string, number>();
  const v = new THREE.Vector3();
  for (const layer of sourceLayers(root)) {
    const p = layerPart(root, layer, m, palette, pIndex, v);
    if (p) parts.push(p);
    await between();
  }
  return joinParts(parts, palette);
}

/**
 * As materialTrianglesSliced, keeping only the triangles `keep` accepts (it gets the 9 world
 * corner coordinates; the array is reused, do not keep it). The rest are not copied.
 */
export async function materialTrianglesWhere(root: THREE.Object3D, between: () => Promise<void>, keep: (corners: Float32Array) => boolean): Promise<MaterialTriangles> {
  const m = layerWorldMatrix(root);
  const parts: LayerPart[] = [];
  const palette: string[] = [];
  const pIndex = new Map<string, number>();
  const v = new THREE.Vector3();
  for (const layer of sourceLayers(root)) {
    const p = layerPart(root, layer, m, palette, pIndex, v, keep);
    if (p) parts.push(p);
    await between();
  }
  return joinParts(parts, palette);
}

/** The generic default that stands in for a property a material does not have (unsourced). */
export function fallbackMaterial(id: string): string {
  const m = getMaterial(id);
  if (!m) return "generic-wall";
  if (m.category === "glazing") return "generic-window";
  if (m.category === "ground") return "generic-ground";
  return "generic-wall";
}

/**
 * Value of a property for a material, falling back to the stated generic
 * default when the material has no sourced value. `fromDefault` tells the
 * caller (and the export stamp) that the default was used.
 */
export function effectiveValue(id: string, key: PropertyKey): { value: number; fromDefault: boolean } | null {
  const own = prop(id, key);
  if (own !== undefined) return { value: own, fromDefault: false };
  const fb = prop(fallbackMaterial(id), key);
  return fb === undefined ? null : { value: fb, fromDefault: true };
}

/** One property per triangle of materialTriangles(root) (NaN where neither the material nor its default has it). */
export function propertyPerTriangle(tris: MaterialTriangles, key: PropertyKey): Float32Array {
  const perMat = tris.palette.map((id) => effectiveValue(id, key)?.value ?? NaN);
  const out = new Float32Array(tris.count);
  for (let t = 0; t < tris.count; t++) out[t] = perMat[tris.material[t]];
  return out;
}

/** Convenience accessors per object. */
export function objectProperty(root: THREE.Object3D, layer: string, index: number, key: PropertyKey): { value: number; fromDefault: boolean } | null {
  const m = objectMaterial(root, layer, index);
  return m ? effectiveValue(m.id, key) : null;
}
export const objectReflectance = (root: THREE.Object3D, layer: string, index: number) => objectProperty(root, layer, index, "visRefl");
export const objectVT = (root: THREE.Object3D, layer: string, index: number) => objectProperty(root, layer, index, "vt");
export const objectEmissivity = (root: THREE.Object3D, layer: string, index: number) => objectProperty(root, layer, index, "emissivity");

export interface MaterialUse {
  id: string;
  /** Surface area (m²) and triangle count using it. */
  area: number;
  triangles: number;
  /** Area by how it was chosen. */
  byMethod: Partial<Record<AssignMethod, number>>;
}

/** Materials in use, by area (for the panel and the export stamp). Cached per layer until it changes. */
export function materialsInUse(root: THREE.Object3D): MaterialUse[] {
  const m = layerWorldMatrix(root);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const use = new Map<string, MaterialUse>();
  for (const layer of sourceLayers(root)) {
    const s = layerStructure(root, layer);
    const r = resolveLayer(root, layer);
    if (!s || !r) continue;
    if (!r.use) {
      r.use = new Map();
      const idx = s.mesh.geometry.getIndex()!.array as ArrayLike<number>;
      const pos = s.mesh.geometry.getAttribute("position").array as ArrayLike<number>;
      for (let t = 0; t < r.tri.length; t++) {
        a.fromArray(pos as number[], idx[3 * t] * 3).applyMatrix4(m);
        b.fromArray(pos as number[], idx[3 * t + 1] * 3).applyMatrix4(m);
        c.fromArray(pos as number[], idx[3 * t + 2] * 3).applyMatrix4(m);
        const area = c.sub(a).cross(b.sub(a)).length() / 2;
        const id = r.palette[r.tri[t]];
        let u = r.use.get(id);
        if (!u) r.use.set(id, (u = { id, area: 0, triangles: 0, byMethod: {} }));
        u.area += area; u.triangles++;
        const meth = METHODS[r.method[t]];
        u.byMethod[meth] = (u.byMethod[meth] ?? 0) + area;
      }
    }
    for (const lu of r.use.values()) {
      let u = use.get(lu.id);
      if (!u) use.set(lu.id, (u = { id: lu.id, area: 0, triangles: 0, byMethod: {} }));
      u.area += lu.area; u.triangles += lu.triangles;
      for (const [k, v] of Object.entries(lu.byMethod) as [AssignMethod, number][]) u.byMethod[k] = (u.byMethod[k] ?? 0) + v;
    }
  }
  return [...use.values()].sort((x, y) => y.area - x.area);
}

/** One line per material for CSV comments: "id (name): 123.4 m² [name 80 %, default 20 %]". */
export function materialsStamp(root: THREE.Object3D | null): string[] {
  const lines = [`Material library: Noor ${LIBRARY_VERSION}`];
  if (!root) return lines;
  for (const u of materialsInUse(root)) {
    const mat = getMaterial(u.id);
    const how = Object.entries(u.byMethod).sort((x, y) => (y[1] ?? 0) - (x[1] ?? 0))
      .map(([k, v]) => `${k} ${Math.round((100 * (v ?? 0)) / (u.area || 1))} %`).join(", ");
    const vals = (["visRefl", "solAbs", "emissivity", "vt", "shgc", "uValue", "conductivity"] as PropertyKey[])
      .map((k) => { const e = effectiveValue(u.id, k); return e ? `${k}=${+e.value.toFixed(3)}${e.fromDefault ? "(default)" : ""}` : null; })
      .filter(Boolean).join(" ");
    lines.push(`Material ${u.id}${mat?.custom ? " (custom)" : ""} "${mat?.names.en ?? u.id}": ${u.area.toFixed(1)} m2 [${how}] ${vals}`);
  }
  return lines;
}
