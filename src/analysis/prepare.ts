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
}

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
  onStage?.("blockers");
  const geoms = input.meshes.map(worldGeometry);
  const all = geoms.filter((_, i) => input.meshes[i].blocker);
  const analysis = geoms.filter((_, i) => input.meshes[i].analysis);
  const bvh = all.length ? buildContext(all) : null;
  let maxAbs = 0;
  const box = new THREE.Box3();
  for (const g of all) {
    g.computeBoundingBox();
    const b = g.boundingBox!;
    box.union(b);
    for (const v of [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z]) maxAbs = maxFiniteAbs(maxAbs, v); // NaN-safe (review S3)
  }
  const grids: AnalysisGrid[] = [];
  onStage?.("grid");
  if (analysis.length) {
    let g = surfaceGrid(analysis, input.cellSize);
    if (input.minNormalZ != null) {
      const keep = new Array<boolean>(g.count);
      for (let c = 0; c < g.count; c++) keep[c] = g.normals[3 * c + 2] >= input.minNormalZ;
      g = filterGrid(g, keep);
    }
    if (g.count > 0 || input.minNormalZ == null) grids.push(g);
  }
  if (input.ground && bvh && !box.isEmpty()) {
    onStage?.("ground");
    // Ground cells inside building footprints are always unlit: drop them so
    // they neither draw nor pull the ground average down.
    // Only context layers can be the site's ground: a slab of the analysed building is part of it.
    const site = geoms.filter((_, i) => input.meshes[i].blocker && !input.meshes[i].analysis);
    const ground = groundGrid(box, input.cellSize, { z: groundLevel(site, box) });
    const inside = insideFootprint(bvh, ground.centroids);
    grids.push(filterGrid(ground, inside.map((x) => !x)));
  }
  return { grids, bvh, maxAbs };
}

/**
 * Height of the ground grid: the top of the model's own ground (`geoms`: the context layers; a site
 * slab or ground surface: level faces within `band` m of the model's lowest point covering at least
 * `cover` of its plan), else the lowest point. A slab of the analysed building is never taken: the
 * footprint test (insideFootprint, odd crossings upward) then starts below it, as before. With the grid at the lowest point, a model that brings a ground slab had
 * its ground cells under the slab: most were dropped as "inside a footprint", the rest (under
 * neighbouring blocks) read 0 h (fixed 2026-12-16).
 */
export function groundLevel(geoms: THREE.BufferGeometry[], box: THREE.Box3, band = 0.5, cover = 0.25): number {
  const z0 = box.min.z;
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
      if (za > z0 + band || zb > z0 + band || zc > z0 + band) continue;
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
  return best === -Infinity ? z0 : Math.max(z0, best / 1000);
}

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
