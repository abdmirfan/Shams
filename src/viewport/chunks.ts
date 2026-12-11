/**
 * Display chunks for large meshes (2 GB work, step 6).
 *
 * WebGL uploads each vertex attribute and each index as ONE GPU buffer. On
 * Windows (ANGLE on Direct3D 11) a single buffer may not exceed
 * max(128 MB, min(25 % of video memory, 2 GB)), and one upload of a few
 * hundred MB blocks the page for a long time. So a mesh above about 2 million
 * triangles or vertices is not uploaded itself: it is drawn as a series of
 * smaller meshes ("chunks") of at most chunkLimits.tris triangles and
 * chunkLimits.verts vertices each (at most 24 MB per buffer), built a few per
 * frame.
 *
 * What stays the same (nothing changes in what you see, in any analysis or in
 * any export):
 * - The source mesh keeps its full geometry on the CPU: picking, analyses,
 *   saving and exports read it as before. Only its own GPU upload is skipped
 *   (intersectsFrustum() returns false, so three.js never uploads or draws it).
 * - Each chunk draws the same triangles, in the same order, with the same
 *   vertex values (copied, not recomputed), the same material, shadows and
 *   render order (read through from the source on every frame).
 * - Chunks sort like the source (they report its bounding sphere), so
 *   transparent layers blend in the same order as before. A chunk outside
 *   the view is skipped (culled by its own bounds): it would draw nothing.
 * - Chunks live in a container whose traverse() and traverseVisible() visit
 *   nothing, so code that walks the model (analyses, exports, role changes,
 *   display modes) never sees them. three.js still draws them: the renderer
 *   walks `children` directly.
 *
 * Memory: a copied chunk's arrays are dropped once they are on the GPU, so
 * the extra memory is about one frame's chunks; the vertex map used while
 * building is 4 bytes per source vertex and is freed when the mesh is done.
 * Non-indexed geometry (edges, most result meshes) is chunked as views into
 * the source arrays: no copy at all.
 */
import * as THREE from "three";

/**
 * Most triangles (or line segments) and most vertices in one chunk (1 Mi
 * vertices = 12 MB of positions + 12 MB of normals). A mesh is chunked above
 * twice these (below that, one upload is quick). Tests use smaller values.
 */
export const chunkLimits = { tris: 1 << 20, verts: 1 << 20 };
/** Time spent building chunks per frame before the frame is drawn (ms). */
const FRAME_BUDGET_MS = 12;
/** New GPU bytes per frame: bounds the upload the next draw does. */
const FRAME_BYTES = 96 * 1024 * 1024;

type Drawable = THREE.Mesh | THREE.LineSegments;
type Arr = THREE.TypedArray;

/** Holds a source's chunks. Invisible to traverse()/traverseVisible() on purpose (see the header). */
export class ChunkSet extends THREE.Object3D {
  readonly isChunkSet = true;
  constructor() {
    super();
    this.name = "display chunks";
    this.matrixAutoUpdate = false; // identity: chunks are in the source's own space
  }
  override traverse(): void {}
  override traverseVisible(): void {}
}

/** Is this object one of the display copies (never part of the model's data)? */
export function isDisplayChunk(o: THREE.Object3D): boolean {
  return !!(o as unknown as { isChunkSet?: boolean }).isChunkSet || !!o.parent && !!(o.parent as unknown as { isChunkSet?: boolean }).isChunkSet;
}

function primitiveSize(o: Drawable) {
  return (o as THREE.Mesh).isMesh ? 3 : 2;
}

/** Plain attributes only (no interleaved buffers, no morphs, default draw range). */
function chunkable(o: THREE.Object3D): o is Drawable {
  const d = o as Drawable;
  const mesh = (d as THREE.Mesh).isMesh && !(d as THREE.InstancedMesh).isInstancedMesh && !(d as THREE.SkinnedMesh).isSkinnedMesh && !(d as unknown as { isBatchedMesh?: boolean }).isBatchedMesh;
  const lines = (d as THREE.LineSegments).isLineSegments;
  if (!mesh && !lines) return false;
  const g = d.geometry as THREE.BufferGeometry | undefined;
  if (!g?.isBufferGeometry || Object.keys(g.morphAttributes).length) return false;
  if (g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return false;
  const pos = g.getAttribute("position");
  if (!pos) return false;
  for (const a of Object.values(g.attributes)) if (!(a as THREE.BufferAttribute).isBufferAttribute || (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return false;
  return true;
}

/** Does this geometry get drawn as chunks? */
export function needsChunks(g: THREE.BufferGeometry, per = 3): boolean {
  const pos = g.getAttribute("position");
  if (!pos) return false;
  const idx = g.getIndex();
  const prims = (idx ? idx.count : pos.count) / per;
  return prims > 2 * chunkLimits.tris || pos.count > 2 * chunkLimits.verts;
}

interface Job {
  source: Drawable;
  geometry: THREE.BufferGeometry;
  set: ChunkSet;
  /** Next primitive (triangle or segment) to put in a chunk. */
  next: number;
  total: number;
  /** Vertex map (source vertex -> chunk vertex, -1 = not yet in this chunk); indexed geometry only. */
  map: Int32Array | null;
  /** Versions of the source attributes and index when chunked: a change rebuilds. */
  versions: string;
  bytes: number;
  done: boolean;
  onDispose: () => void;
  saved: { frustumCulled: boolean };
}

function versionsOf(g: THREE.BufferGeometry) {
  const idx = g.getIndex();
  return Object.entries(g.attributes).map(([k, a]) => `${k}:${(a as THREE.BufferAttribute).version}:${a.count}`).join("|") + `|i:${idx ? `${idx.version}:${idx.count}` : "-"}`;
}

const NEVER = () => false;
const NO_RAYCAST = () => {};
const _sphere = new THREE.Sphere();

function dropArray(this: THREE.BufferAttribute) {
  // On the GPU now; the source still holds the data (a lost GPU context rebuilds the chunks from it).
  (this as unknown as { array: Arr | null }).array = null;
}

/** Would three.js draw this material in two passes (back faces, then front faces)? */
function twoPass(m: THREE.Material | THREE.Material[]): boolean {
  const all = Array.isArray(m) ? m : [m];
  return all.length > 0 && all.every((x) => x.transparent && x.side === THREE.DoubleSide && !x.forceSinglePass);
}

function ownMaterial(source: Drawable, m: THREE.Material) {
  const sm = source.material as THREE.Material | THREE.Material[];
  return Array.isArray(sm) ? sm.includes(m) : sm === m;
}

/**
 * A chunk mesh that draws with its source's material, shadows and order, and
 * is never picked. `pass`: three.js draws a transparent double-sided mesh as
 * all its back faces, then all its front faces. For a chunked mesh that would
 * become back/front per chunk, so each chunk has a "back" object (drawn only
 * for such materials, back faces only, no shadow) and a "front" object; the
 * chunker orders all backs before all fronts once the mesh is complete.
 */
function makeChunk(source: Drawable, g: THREE.BufferGeometry, pass: "back" | "front"): Drawable {
  const c: Drawable = (source as THREE.Mesh).isMesh ? new THREE.Mesh(g) : new THREE.LineSegments(g);
  for (const key of ["material", "receiveShadow", "renderOrder"] as const) {
    Object.defineProperty(c, key, { get: () => source[key], set: () => {}, configurable: true });
  }
  Object.defineProperty(c, "castShadow", { get: () => pass === "front" && source.castShadow, set: () => {}, configurable: true });
  c.name = `${source.name} (chunk)`;
  c.userData.pass = pass;
  c.matrixAutoUpdate = false;
  c.raycast = NO_RAYCAST;
  // Sort position = the source's (transparent layers blend in the same order as before).
  (c as unknown as { boundingSphere: THREE.Sphere }).boundingSphere = source.geometry.boundingSphere!;
  // Culling by the chunk's own bounds: a chunk outside the view would draw nothing anyway.
  const bounds = g.boundingSphere!;
  c.intersectsFrustum = (f: THREE.Frustum) => f.intersectsSphere(_sphere.copy(bounds).applyMatrix4(c.matrixWorld));
  if ((source as THREE.Mesh).isMesh) {
    if (pass === "back") Object.defineProperty(c, "visible", { get: () => twoPass(source.material as THREE.Material), set: () => {}, configurable: true });
    const side = pass === "back" ? THREE.BackSide : THREE.FrontSide;
    let changed: THREE.Material | null = null;
    // Same steps as three.js's own two-pass draw (WebGLRenderer renderObject), one side per object.
    // Only for the source's own material: an override material (depth pass, AO normals) is drawn as is.
    c.onBeforeRender = (_r, _s, _c, _g, m) => {
      if (ownMaterial(source, m) && twoPass(m)) {
        m.side = side;
        m.needsUpdate = true;
        changed = m;
      }
    };
    c.onAfterRender = () => {
      if (changed) changed.side = THREE.DoubleSide;
      changed = null;
    };
  }
  return c;
}

/** Bounds of the vertices `ids` (or a contiguous range) of a position array. */
function boundsOf(pos: Arr, itemSize: number, from: number, to: number, ids?: Uint32Array) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = from; i < to; i++) {
    const k = (ids ? ids[i] : i) * itemSize;
    const x = pos[k], y = pos[k + 1], z = pos[k + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const box = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  return { box, sphere: box.isEmpty() ? new THREE.Sphere() : box.getBoundingSphere(new THREE.Sphere()) };
}

/** Groups of the source that fall in its index range [lo, hi), moved to start at 0. */
function groupsIn(g: THREE.BufferGeometry, out: THREE.BufferGeometry, lo: number, hi: number) {
  for (const gr of g.groups) {
    const a = Math.max(gr.start, lo), b = Math.min(gr.start + gr.count, hi);
    if (b > a) out.addGroup(a - lo, b - a, gr.materialIndex);
  }
}

/**
 * Builds the next chunk of an indexed source: up to chunkLimits.tris primitives
 * and chunkLimits.verts vertices, vertex values copied in first-use order.
 */
function nextIndexed(job: Job, per: number): { geometry: THREE.BufferGeometry; bytes: number } {
  const g = job.geometry;
  const src = g.getIndex()!.array as Arr;
  const map = job.map!;
  const from = job.next;
  const end = Math.min(job.total, from + chunkLimits.tris);
  const ids = new Uint32Array(Math.min(chunkLimits.verts, (end - from) * per));
  const index = new Uint32Array((end - from) * per);
  let nv = 0, at = 0, p = from;
  for (; p < end; p++) {
    const b = p * per;
    // Vertices this primitive adds; stop before the chunk would exceed the vertex limit.
    let fresh = 0;
    for (let j = 0; j < per; j++) {
      const v = src[b + j];
      if (map[v] < 0) {
        let dup = false;
        for (let i = 0; i < j; i++) if (src[b + i] === v) dup = true;
        if (!dup) fresh++;
      }
    }
    if (nv + fresh > chunkLimits.verts) break;
    for (let j = 0; j < per; j++) {
      const v = src[b + j];
      let l = map[v];
      if (l < 0) {
        l = map[v] = nv;
        ids[nv++] = v;
      }
      index[at++] = l;
    }
  }
  for (let i = 0; i < nv; i++) map[ids[i]] = -1; // ready for the next chunk
  job.next = p;
  const out = new THREE.BufferGeometry();
  let bytes = at * 4;
  for (const [name, a] of Object.entries(g.attributes) as [string, THREE.BufferAttribute][]) {
    const s = a.itemSize;
    const arr = a.array;
    const Ctor = arr.constructor as new (n: number) => Arr;
    const copy = new Ctor(nv * s);
    if (s === 3) {
      for (let i = 0; i < nv; i++) {
        const k = ids[i] * 3, o = i * 3;
        copy[o] = arr[k]; copy[o + 1] = arr[k + 1]; copy[o + 2] = arr[k + 2];
      }
    } else {
      for (let i = 0; i < nv; i++) for (let c = 0; c < s; c++) copy[i * s + c] = arr[ids[i] * s + c];
    }
    const attr = new THREE.BufferAttribute(copy, s, a.normalized);
    attr.onUpload(dropArray);
    out.setAttribute(name, attr);
    bytes += copy.byteLength;
  }
  const idx = new THREE.BufferAttribute(index.length === at ? index : index.subarray(0, at), 1);
  idx.onUpload(dropArray);
  out.setIndex(idx);
  groupsIn(g, out, from * per, p * per);
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const { box, sphere } = boundsOf(pos.array, pos.itemSize, 0, nv, ids);
  out.boundingBox = box;
  out.boundingSphere = sphere;
  return { geometry: out, bytes };
}

/** Next chunk of a non-indexed source: views into the source arrays (no copy). */
function nextRange(job: Job, per: number): { geometry: THREE.BufferGeometry; bytes: number } {
  const g = job.geometry;
  const from = job.next;
  const end = Math.min(job.total, from + Math.min(chunkLimits.tris, Math.floor(chunkLimits.verts / per)));
  job.next = end;
  const v0 = from * per, v1 = end * per;
  const out = new THREE.BufferGeometry();
  let bytes = 0;
  for (const [name, a] of Object.entries(g.attributes) as [string, THREE.BufferAttribute][]) {
    const view = a.array.subarray(v0 * a.itemSize, v1 * a.itemSize) as Arr;
    out.setAttribute(name, new THREE.BufferAttribute(view, a.itemSize, a.normalized));
    bytes += view.byteLength;
  }
  groupsIn(g, out, v0, v1);
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const { box, sphere } = boundsOf(pos.array, pos.itemSize, v0, v1);
  out.boundingBox = box;
  out.boundingSphere = sphere;
  return { geometry: out, bytes };
}

export interface ChunkProgress {
  /** Primitives drawn so far / in all chunked meshes still being built. */
  done: number;
  total: number;
}

/**
 * Keeps large meshes drawn as chunks. `prepare(scene)` runs before each frame
 * (Viewport loop): it finds new large meshes, builds a frame's worth of
 * chunks, frees the chunks of meshes that left the scene or changed, and
 * reports whether more frames are needed.
 */
export class DisplayChunker {
  private jobs = new Map<Drawable, Job>();
  private waiters: (() => void)[] = [];
  /** Called while chunks are being built (null when all are done). */
  onProgress: ((p: ChunkProgress | null) => void) | null = null;
  private lastProgress = "";
  /** Bumped whenever chunks are added or removed (the shadow map is redrawn then). */
  version = 0;

  /** GPU bytes of all chunks built (geometry only). */
  get bytes(): number {
    let n = 0;
    for (const j of this.jobs.values()) n += j.bytes;
    return n;
  }

  /** Every chunk built? (exports wait for this) */
  get ready(): boolean {
    for (const j of this.jobs.values()) if (!j.done) return false;
    return true;
  }

  /** Resolves when every large mesh in the scene is fully chunked. */
  whenReady(): Promise<void> {
    if (this.ready) return Promise.resolve();
    return new Promise((r) => this.waiters.push(r));
  }

  /**
   * Before a frame. Returns true when chunks are still being built (the caller
   * draws another frame soon).
   */
  prepare(scene: THREE.Object3D): boolean {
    const seen = new Set<Drawable>();
    const found: Drawable[] = [];
    scene.traverseVisible((o) => {
      if (!chunkable(o)) return;
      const job = this.jobs.get(o);
      if (job) {
        seen.add(o);
        if (job.geometry !== o.geometry || job.versions !== versionsOf(o.geometry)) {
          this.drop(job); // geometry swapped or edited: rebuild from the new data
          found.push(o);
        }
        return;
      }
      if (needsChunks(o.geometry, primitiveSize(o))) found.push(o);
    });
    // Meshes no longer drawn (removed, or hidden): free their chunks.
    for (const job of [...this.jobs.values()]) if (!seen.has(job.source) && !found.includes(job.source)) this.drop(job);
    for (const o of found) this.start(o);

    const t0 = performance.now();
    let budget = FRAME_BYTES;
    let more = false;
    for (const job of this.jobs.values()) {
      while (!job.done && budget > 0 && (performance.now() - t0 < FRAME_BUDGET_MS || budget === FRAME_BYTES)) {
        budget -= this.step(job);
      }
      if (!job.done) more = true;
    }
    this.report(more);
    if (!more && this.waiters.length) {
      const w = this.waiters;
      this.waiters = [];
      // After this frame is drawn (the last chunks are uploaded by it).
      requestAnimationFrame(() => w.forEach((f) => f()));
    }
    return more;
  }

  /** GPU context lost and restored: chunk buffers are gone; build them again from the sources. */
  reset() {
    for (const job of [...this.jobs.values()]) this.drop(job);
  }

  dispose() {
    this.reset();
    this.waiters.forEach((f) => f());
    this.waiters = [];
  }

  private start(o: Drawable) {
    const g = o.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!g.boundingBox) g.computeBoundingBox();
    const per = primitiveSize(o);
    const idx = g.getIndex();
    const set = new ChunkSet();
    o.add(set);
    const job: Job = {
      source: o,
      geometry: g,
      set,
      next: 0,
      total: Math.floor((idx ? idx.count : g.getAttribute("position").count) / per),
      map: idx ? new Int32Array(g.getAttribute("position").count).fill(-1) : null,
      versions: versionsOf(g),
      bytes: 0,
      done: false,
      onDispose: () => this.drop(job),
      saved: { frustumCulled: o.frustumCulled },
    };
    // The source itself is never uploaded or drawn (main view, shadows, AO, exports).
    o.frustumCulled = true;
    o.intersectsFrustum = NEVER;
    g.addEventListener("dispose", job.onDispose);
    this.jobs.set(o, job);
  }

  /** Builds one chunk; returns its bytes. */
  private step(job: Job): number {
    const per = primitiveSize(job.source);
    const c = job.map ? nextIndexed(job, per) : nextRange(job, per);
    for (const pass of ["back", "front"] as const) {
      if (pass === "back" && !(job.source as THREE.Mesh).isMesh) continue;
      const chunk = makeChunk(job.source, c.geometry, pass);
      job.set.add(chunk);
      chunk.updateMatrixWorld(true);
    }
    this.version++;
    job.bytes += c.bytes;
    if (job.next >= job.total) {
      job.done = true;
      job.map = null; // 4 bytes per vertex, no longer needed
      this.order(job);
    }
    return Math.max(c.bytes, 1);
  }

  /**
   * Complete mesh: new chunk objects in draw order, all "back" objects first
   * (three.js sorts equal-depth transparent objects by creation id), so a
   * transparent double-sided layer blends exactly as one mesh would. The
   * geometries (already on the GPU) are kept.
   */
  private order(job: Job) {
    const geos = job.set.children.filter((c) => c.userData.pass === "front").map((c) => (c as Drawable).geometry);
    job.set.clear();
    for (const pass of ["back", "front"] as const) {
      if (pass === "back" && !(job.source as THREE.Mesh).isMesh) continue;
      for (const g of geos) job.set.add(makeChunk(job.source, g, pass));
    }
    job.set.updateMatrixWorld(true);
  }

  private drop(job: Job) {
    if (this.jobs.get(job.source) !== job) return;
    this.jobs.delete(job.source);
    this.version++;
    job.geometry.removeEventListener("dispose", job.onDispose);
    for (const g of new Set(job.set.children.map((c) => (c as Drawable).geometry))) g.dispose();
    job.set.removeFromParent();
    job.set.clear();
    const o = job.source;
    // Back to a plain mesh (drawn itself if it ever comes back below the size limit).
    delete (o as unknown as Record<string, unknown>).intersectsFrustum;
    o.frustumCulled = job.saved.frustumCulled;
    job.map = null;
  }

  private report(more: boolean) {
    if (!this.onProgress) return;
    if (!more) {
      if (this.lastProgress) this.onProgress(null);
      this.lastProgress = "";
      return;
    }
    let done = 0, total = 0;
    for (const j of this.jobs.values()) {
      if (j.done) continue;
      done += j.next;
      total += j.total;
    }
    const key = `${Math.floor((100 * done) / Math.max(total, 1))}`;
    if (key === this.lastProgress) return;
    this.lastProgress = key;
    this.onProgress({ done, total });
  }
}

/**
 * A positions-only copy of the triangles `index` (indices into `g`), for
 * overlays (hover and selection tints) on a mesh drawn as chunks: borrowing
 * the source's position attribute would upload all of it for one object.
 */
export function compactPositions(g: THREE.BufferGeometry, index: Uint32Array): THREE.BufferGeometry {
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const src = pos.array, s = pos.itemSize;
  const local = new Uint32Array(index.length);
  const ids: number[] = [];
  // Small objects: a hash map; large ones: a dense map (4 bytes per source vertex, freed at once).
  if (index.length * 8 < pos.count) {
    const map = new Map<number, number>();
    for (let i = 0; i < index.length; i++) {
      const v = index[i];
      let l = map.get(v);
      if (l === undefined) { l = ids.length; map.set(v, l); ids.push(v); }
      local[i] = l;
    }
  } else {
    const map = new Int32Array(pos.count).fill(-1);
    for (let i = 0; i < index.length; i++) {
      const v = index[i];
      let l = map[v];
      if (l < 0) { l = map[v] = ids.length; ids.push(v); }
      local[i] = l;
    }
  }
  const out = new Float32Array(ids.length * 3);
  for (let i = 0; i < ids.length; i++) {
    const k = ids[i] * s;
    out[3 * i] = src[k]; out[3 * i + 1] = src[k + 1]; out[3 * i + 2] = src[k + 2];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(out, 3));
  geo.setIndex(new THREE.BufferAttribute(local, 1));
  geo.boundingBox = g.boundingBox?.clone() ?? null;
  geo.boundingSphere = g.boundingSphere?.clone() ?? null;
  return geo;
}
