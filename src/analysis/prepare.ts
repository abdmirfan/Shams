/**
 * Analysis set-up that runs in a worker (pool.ts prepare/call), so a run
 * never blocks the UI thread (standing rule, docs/ladybug-parity.md
 * section 11). Measured on the 500k-triangle block city before the move:
 * blocker BVH + grids + ground footprint 1.6 s (sun hours) to 5.3 s
 * (radiation) on the main thread; the 5M-triangle BVH alone 2.8 s.
 *
 * - collectMeshInputs (main thread, cheap): each mesh's own position/index
 *   arrays plus its world matrix and flags. Arrays are structured-cloned to
 *   the worker (shared buffers are copied once per message).
 * - prepareAnalysis (worker): world-space geometries, the blocker BVH
 *   (context.ts), the surface and ground grids (grid.ts), ground cells inside
 *   footprints dropped.
 * - gridDrawArrays (worker): the result mesh arrays (gridGeometry + smooth
 *   vertex values), turned into a BufferGeometry on the main thread by
 *   drawGeometry.
 */
import * as THREE from "three";
import type { MeshBVH } from "three-mesh-bvh";
import { buildContext, insideFootprint } from "./context";
import { maxFiniteAbs } from "./sunhours";
import { filterGrid, gridGeometry, groundGrid, surfaceGrid, type AnalysisGrid } from "./grid";
import { gridVertexValues } from "./smooth";

export interface MeshInput {
  /** Position array of the mesh's geometry (its own coordinates). */
  position: Float32Array;
  index: Uint32Array | Uint16Array | null;
  /** World matrix, column-major (Matrix4.elements). */
  matrix: number[];
  /** Casts shade / blocks the sky. */
  blocker: boolean;
  /** Gets results (not a context layer). */
  analysis: boolean;
}

export interface PrepareInput {
  meshes: MeshInput[];
  /** Cell size (m). */
  cellSize: number;
  /** Add a ground grid (cells inside building footprints dropped). */
  ground: boolean;
  /**
   * Keep only surface cells whose unit normal has z >= this (0.9 = floors and other upward faces), as the
   * daylight panel's sensor grid does. The grid is dropped when no cell remains. Unset: all cells.
   */
  minNormalZ?: number;
  /**
   * World z of the model's ground (modelGroundZ: 0 for an imported model, whose ground the import
   * puts at z = 0; a basement or footings can lie below it). Set: the ground grid is looked for from
   * this height (groundLevel), and surface cells below the ground get no results (they are in the
   * earth, not in the sun). Unset: the ground is the lowest point, as before (review IMP-2).
   */
  groundZ?: number;
}

/**
 * World z of a model's ground for PrepareInput.groundZ: 0 for a model placed by the importer
 * (applyPlacement sets root.userData.groundZ), undefined for anything else.
 */
export function modelGroundZ(root: THREE.Object3D | null | undefined): number | undefined {
  const z = root?.userData?.groundZ;
  return typeof z === "number" && Number.isFinite(z) ? z : undefined;
}

/** Surface cells whose centre is more than this below the ground are left out (m). */
export const BELOW_GROUND_TOLERANCE = 0.05;

export type PrepareStage = "blockers" | "grid" | "ground";

export interface Prepared {
  grids: AnalysisGrid[];
  /** Blocker BVH (null when nothing blocks). */
  bvh: MeshBVH | null;
  /** Largest absolute coordinate of the blockers (for effectiveRayOffset). */
  maxAbs: number;
}

/**
 * Inputs for prepareAnalysis from a model root. Blockers: every mesh except
 * glass that lets sunlight through (userData.letsSunThrough, import/glass.ts);
 * analysis surfaces: every mesh whose role is not "context". `pick` leaves out meshes (daylight: only the
 * chosen floor layers).
 */
export function collectMeshInputs(root: THREE.Object3D, pick?: (mesh: THREE.Mesh) => boolean): MeshInput[] {
  root.updateMatrixWorld(true);
  const out: MeshInput[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    const pos = m.isMesh ? m.geometry?.getAttribute("position") : null;
    if (!pos || (pick && !pick(m))) return;
    const blocker = !m.userData.letsSunThrough;
    const analysis = m.userData.role !== "context";
    if (!blocker && !analysis) return;
    let position: Float32Array;
    if ((pos as THREE.BufferAttribute).isBufferAttribute && pos.array instanceof Float32Array && pos.itemSize === 3) position = pos.array;
    else {
      position = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) { position[3 * i] = pos.getX(i); position[3 * i + 1] = pos.getY(i); position[3 * i + 2] = pos.getZ(i); }
    }
    const idx = m.geometry.getIndex();
    const index = idx ? (idx.array instanceof Uint32Array || idx.array instanceof Uint16Array ? idx.array : Uint32Array.from(idx.array as ArrayLike<number>)) : null;
    out.push({ position, index, matrix: m.matrixWorld.elements.slice(), blocker, analysis });
  });
  return out;
}

function worldGeometry(m: MeshInput): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  // applyMatrix4 changes positions in place: work on a copy (the input array may be shared by several meshes).
  g.setAttribute("position", new THREE.BufferAttribute(m.position.slice(), 3));
  if (m.index) g.setIndex(new THREE.BufferAttribute(m.index, 1));
  g.applyMatrix4(new THREE.Matrix4().fromArray(m.matrix));
  return g;
}

/** Blocker BVH and grids (the main-thread code of SunHoursTool/RadiationTool.run before 2026-12-08, unchanged in effect). */
export function prepareAnalysis(input: PrepareInput, onStage?: (s: PrepareStage) => void): Prepared {
  const geoms = input.meshes.map(worldGeometry);
  const all = geoms.filter((_, i) => input.meshes[i].blocker);
  const analysis = geoms.filter((_, i) => input.meshes[i].analysis);
  let maxAbs = 0;
  const box = new THREE.Box3();
  for (const g of all) {
    g.computeBoundingBox();
    const b = g.boundingBox!;
    box.union(b);
    for (const v of [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z]) maxAbs = maxFiniteAbs(maxAbs, v); // NaN-safe (review S3)
  }
  // Only context layers can be the site's ground: a slab of the analysed building is part of it.
  const site = geoms.filter((_, i) => input.meshes[i].blocker && !input.meshes[i].analysis);
  const groundZ = !box.isEmpty() && (input.ground || input.groundZ != null) ? groundLevel(site, box, 0.5, 0.25, input.groundZ) : null;
  const grids: AnalysisGrid[] = [];
  const known = input.groundZ != null && groundZ != null;
  // The surface grid first: a model with too many separate faces is refused (grid.ts
  // TOO_MANY_FACES) before the blocker BVH of millions of triangles is built (review IMP-6).
  onStage?.("grid");
  let surface: AnalysisGrid | null = null;
  if (analysis.length) {
    surface = surfaceGrid(analysis, input.cellSize);
    if (input.minNormalZ != null) {
      const g = surface;
      surface = filterGrid(g, Array.from({ length: g.count }, (_, c) => g.normals[3 * c + 2] >= input.minNormalZ!));
    }
  }
  onStage?.("blockers");
  const bvh = all.length ? buildContext(all) : null;
  if (surface) {
    // Below the ground: cells that see (almost) no sky are in the earth or a basement and get no
    // results; a sunken courtyard, lightwell or ramp open to the sky keeps its results (review IMP-2).
    if (known && bvh) {
      const g = surface;
      const buried = buriedCells(bvh, g, groundZ!);
      surface = filterGrid(g, buried.map((x) => !x));
    }
    if (surface.count > 0 || input.minNormalZ == null) grids.push(surface);
  }
  if (input.ground && bvh && groundZ != null) {
    onStage?.("ground");
    // Ground cells inside building footprints are always unlit: drop them so
    // they neither draw nor pull the ground average down.
    const ground = groundGrid(box, input.cellSize, { z: groundZ });
    const inside = insideFootprint(bvh, ground.centroids);
    if (known) {
      // With the ground at the top of the ground-floor slab, the upward ray from a cell inside the
      // building starts in room air and crosses an even number of closed slabs and roofs: also test
      // from inside the floor slab, on the analysed building only (a site slab under open sky or a
      // tree must not count), and only where the building covers the cell (review IMP-2).
      const building = geoms.filter((_, i) => input.meshes[i].blocker && input.meshes[i].analysis);
      if (building.length) {
        const bb = buildContext(building);
        const covered = coveredFrom(bb, ground.centroids, 0.05);
        for (const d of SLAB_DEPTHS) {
          const under = insideFootprint(bb, ground.centroids, -d);
          for (let i = 0; i < inside.length; i++) if (!inside[i] && covered[i] && under[i]) inside[i] = true;
        }
      }
      // A ground cell over a void (a sunken courtyard, a ramp): the first surface under it lies
      // deeper than VOID_DEPTH; it is not ground. With nothing at all under it (no site surface) it stays.
      const down = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));
      for (let i = 0; i < inside.length; i++) {
        if (inside[i]) continue;
        down.origin.set(ground.centroids[3 * i], ground.centroids[3 * i + 1], ground.centroids[3 * i + 2] + 0.05);
        const hit = bvh.raycastFirst(down, THREE.DoubleSide);
        if (hit && hit.distance > VOID_DEPTH + 0.05) inside[i] = true;
      }
    }
    grids.push(filterGrid(ground, inside.map((x) => !x)));
  }
  return { grids, bvh, maxAbs };
}

/** Depths (m) under the ground at which a cell is tested for lying inside the ground-floor slab. */
const SLAB_DEPTHS = [0.05, 0.2, 0.4];
/** A ground cell whose first surface below is deeper than this (m) floats over a void. */
const VOID_DEPTH = 0.3;
/** Directions (unit, up-facing) a below-ground cell looks for sky: the zenith and four at 45 degrees. */
const SKY_PROBES = (() => {
  const s = Math.SQRT1_2;
  return [new THREE.Vector3(0, 0, 1), new THREE.Vector3(s, 0, s), new THREE.Vector3(-s, 0, s), new THREE.Vector3(0, s, s), new THREE.Vector3(0, -s, s)];
})();

/** True where a ray straight up from the point (lifted by `lift`) hits the model. */
function coveredFrom(bvh: MeshBVH, centroids: Float32Array, lift: number): boolean[] {
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, 1));
  const out = new Array<boolean>(centroids.length / 3);
  for (let i = 0; i < out.length; i++) {
    ray.origin.set(centroids[3 * i], centroids[3 * i + 1], centroids[3 * i + 2] + lift);
    out[i] = bvh.raycastFirst(ray, THREE.DoubleSide) != null;
  }
  return out;
}

const HORIZONTAL = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0)];

/**
 * True when, straight down from `down.origin` (a point at the ground level), the model has a surface
 * and the space between is walled in by the model on all four sides: the void of a sunken courtyard,
 * lightwell or ramp. Beside a basement's outer wall (a footing under, but the earth unmodelled
 * around) a horizontal ray escapes.
 */
function openVoid(bvh: MeshBVH, down: THREE.Ray): boolean {
  const hit = bvh.raycastFirst(down, THREE.DoubleSide);
  if (!hit) return false;
  const ray = new THREE.Ray(down.origin.clone().addScaledVector(down.direction, Math.min(hit.distance / 2, 0.5)), new THREE.Vector3());
  for (const d of HORIZONTAL) {
    ray.direction.copy(d);
    if (!bvh.raycastFirst(ray, THREE.DoubleSide)) return false;
  }
  return true;
}

/**
 * Cells below `ground - BELOW_GROUND_TOLERANCE` that see no sky along any of SKY_PROBES (in front of
 * the cell): in the earth or a covered basement. The earth is not modelled, so a probe sees sky only
 * if it misses the model and, where it rises through the ground level, the model has a surface under
 * that point (the floor of a sunken courtyard, lightwell or ramp): a probe from a basement's outer
 * wall rises through unmodelled earth (openVoid). Cells above, and buried cells open to the sky, are false.
 */
export function buriedCells(bvh: MeshBVH, g: AnalysisGrid, ground: number): boolean[] {
  const minZ = ground - BELOW_GROUND_TOLERANCE;
  const out = new Array<boolean>(g.count).fill(false);
  const ray = new THREE.Ray();
  const down = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));
  const n = new THREE.Vector3();
  for (let c = 0; c < g.count; c++) {
    if (g.centroids[3 * c + 2] >= minZ) continue;
    n.set(g.normals[3 * c], g.normals[3 * c + 1], g.normals[3 * c + 2]);
    let sky = false;
    for (const d of SKY_PROBES) {
      if (n.dot(d) < -1e-6) continue; // behind the face
      ray.origin.set(g.centroids[3 * c], g.centroids[3 * c + 1], g.centroids[3 * c + 2]).addScaledVector(n, 0.02);
      ray.direction.copy(d);
      if (bvh.raycastFirst(ray, THREE.DoubleSide)) continue;
      const t = (ground - ray.origin.z) / d.z;
      down.origin.copy(ray.origin).addScaledVector(d, t);
      if (openVoid(bvh, down)) { sky = true; break; }
    }
    out[c] = !sky;
  }
  return out;
}

/**
 * Height of the ground grid: the top of the model's own ground (`geoms`: the context layers; a site
 * slab or ground surface: level faces within `band` m of the model's lowest point covering at least
 * `cover` of its plan), else the lowest point. A slab of the analysed building is never taken: the
 * footprint test (insideFootprint, odd crossings upward) then starts below it, as before. With the grid at the lowest point, a model that brings a ground slab had
 * its ground cells under the slab: most were dropped as "inside a footprint", the rest (under
 * neighbouring blocks) read 0 h (fixed 2026-12-16). With `floor` (the model's known ground,
 * PrepareInput.groundZ) the search is around that height instead of the lowest point, so a basement
 * or footings below the ground no longer pull the grid down to their floor (review IMP-2); a site
 * surface up to GROUND_BELOW m under it is still taken (a house on a plinth above its terrain).
 */
export function groundLevel(geoms: THREE.BufferGeometry[], box: THREE.Box3, band = 0.5, cover = 0.25, floor?: number): number {
  // With a known ground (`floor`, PrepareInput.groundZ): level context faces from GROUND_BELOW m
  // under it (a house on a plinth above its terrain) to `band` above; none: the ground itself.
  const known = floor != null && Number.isFinite(floor);
  const z0 = known ? Math.min(Math.max(floor, box.min.z), box.max.z) : box.min.z;
  const lowest = known ? z0 - GROUND_BELOW : -Infinity;
  const plan = (box.max.x - box.min.x) * (box.max.y - box.min.y);
  if (!(plan > 0)) return z0;
  const byZ = new Map<number, number>(); // level (mm) -> area of level faces there
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const g of geoms) {
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    const idx = g.getIndex();
    const n = idx ? idx.count : pos.count;
    for (let t = 0; t + 2 < n; t += 3) {
      const i = idx ? idx.getX(t) : t, j = idx ? idx.getX(t + 1) : t + 1, k = idx ? idx.getX(t + 2) : t + 2;
      const za = pos.getZ(i), zb = pos.getZ(j), zc = pos.getZ(k);
      if (za > z0 + band || zb > z0 + band || zc > z0 + band || za < lowest) continue;
      if (Math.abs(za - zb) > 1e-3 || Math.abs(za - zc) > 1e-3) continue; // level faces only
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, j); c.fromBufferAttribute(pos, k);
      const area = b.sub(a).cross(c.sub(a)).length() / 2;
      if (!(area > 0)) continue;
      const key = Math.round(za * 1000);
      byZ.set(key, (byZ.get(key) ?? 0) + area);
    }
  }
  let best = -Infinity;
  for (const [key, area] of byZ) if (area >= cover * plan && key > best) best = key;
  if (best === -Infinity) return z0;
  return known ? best / 1000 : Math.max(z0, best / 1000);
}

/** How far below a known ground a site's own ground surface is still taken as the ground (m). */
export const GROUND_BELOW = 2;

/** Every distinct buffer of the grids (for a transfer list). */
export function gridBuffers(grids: AnalysisGrid[]): ArrayBuffer[] {
  const set = new Set<ArrayBuffer>();
  for (const g of grids) {
    for (const v of Object.values(g)) if (ArrayBuffer.isView(v)) set.add(v.buffer as ArrayBuffer);
  }
  return [...set];
}

/** Arrays of one result mesh. */
export interface DrawArrays {
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array | null;
  value: Float32Array;
  /** Bounding box (min xyz, max xyz), computed in the worker so the UI thread never walks the vertices. */
  bounds: [number, number, number, number, number, number];
}

/** The fields of a grid gridDrawArrays needs (sent to the worker for each redraw). */
export type DrawGrid = Pick<AnalysisGrid, "count" | "vertices" | "faces" | "triangleCell" | "normals" | "vertexNodes" | "vertexWeights" | "cellNodes" | "nodeCount" | "areas" | "kind">;

export function drawGrid(g: AnalysisGrid): DrawGrid {
  const { count, vertices, faces, triangleCell, normals, vertexNodes, vertexWeights, cellNodes, nodeCount, areas, kind } = g;
  return { count, vertices, faces, triangleCell, normals, vertexNodes, vertexWeights, cellNodes, nodeCount, areas, kind };
}

export function gridDrawArrays(grid: DrawGrid, values: Float32Array, smooth: boolean): DrawArrays {
  const g = gridGeometry(grid as AnalysisGrid, smooth);
  const idx = g.getIndex();
  g.computeBoundingBox();
  const b = g.boundingBox!;
  // Own arrays (smooth meshes use the grid's vertices and faces, which the worker keeps for redraws; these are transferred).
  const own = <T extends Float32Array | Uint32Array>(a: T): T => (a.buffer === grid.vertices.buffer || a.buffer === grid.faces.buffer ? (a.slice() as T) : a);
  return {
    position: own(g.getAttribute("position").array as Float32Array),
    normal: g.getAttribute("normal").array as Float32Array,
    index: idx ? own(idx.array as Uint32Array) : null,
    value: gridVertexValues(grid as AnalysisGrid, values, smooth),
    bounds: [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z],
  };
}

/** Main thread: a BufferGeometry from worker arrays (no copies). */
export function drawGeometry(d: DrawArrays): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(d.position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(d.normal, 3));
  if (d.index) g.setIndex(new THREE.BufferAttribute(d.index, 1));
  g.setAttribute("value", new THREE.BufferAttribute(d.value, 1));
  if (d.bounds) {
    g.boundingBox = new THREE.Box3(new THREE.Vector3(d.bounds[0], d.bounds[1], d.bounds[2]), new THREE.Vector3(d.bounds[3], d.bounds[4], d.bounds[5]));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
  }
  return g;
}
