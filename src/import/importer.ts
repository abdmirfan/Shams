/**
 * Model import, main-thread side.
 *
 * Formats: OBJ (+MTL), Rhino 3DM, glTF/GLB, FBX, STL, Collada DAE, 3DS, PLY
 * and IFC. Parsing, merging, degenerate-face removal and edge building run
 * in a Web Worker (worker.ts); here the transferred arrays become one mesh
 * and one edges object per layer, placed in metres, Z-up (x = east,
 * y = north, z = up), centred in plan with the base on z = 0.
 *
 * Every layer mesh carries:
 *   userData.layer           layer name (OBJ groups and IFC storey/class count as layers)
 *   userData.role            "analysis" | "context" (see setLayerRole)
 *   userData.sourceMaterial  colour/opacity of the layer's main source material
 *   userData.sourceMaterials all source materials; geometry.groups index into them
 *   userData.objects         ranges of the index buffer per source object ({id, name, start, count});
 *                            use objectAtFace() to find the object under a picked triangle
 *   userData.parts           instead, for a layer split into connected pieces: typed arrays (pieces.ts);
 *                            userData.objects is then made from them on first read
 * Edges objects carry userData.isEdges = true plus the same layer and role.
 */
import * as THREE from "three";
import { checkCompanions, checkSize, formatOf, parseObjText } from "./pipeline";
import type { FromImportWorker, ToImportWorker } from "./worker";
import type { ImportReport, LayerData, ModelSource, ObjectRange, ParsedModel, ParseOptions, ProgressFn, Role } from "./types";
import { ImportError, UNIT_SCALE } from "./types";
import { canFallBackToMainThread } from "./fallback";
import { layerRoleChanged, refreshGlass, registerLayer } from "./objectroles";
import { nativeCacheFiles, nativeImport, nativeImportPath } from "../native/import";
import { diskSize, readDiskFile, type DiskFile } from "../native/modelcache";
import { partAt, partRange, setPartsOn } from "./pieces";

export type { ImportReport, ObjectRange, ParsedModel, ParseOptions, Role, SourceMaterial, Units } from "./types";
export { ImportError, MAX_FILE_BYTES, UNIT_SCALE, defaultRole } from "./types";
export { ACCEPT } from "./pipeline";
export {
  applyProjectRoles, clearObjectRoles, disposeSources, objectCount, objectInfo, overrideCounts, pickObject, prepareAssignable, setObjectRoles,
  type ObjectInfo, type RoleChange,
} from "./objectroles";
export { resolveRole, type ObjectRoles } from "./roles";

export interface ImportedModel {
  root: THREE.Group;
  report: ImportReport;
  /**
   * In-memory copy of the imported file and its companions (the bytes that were hashed), for
   * saving. Never the user's File: a disk-backed File fails to read once the file changes.
   */
  source?: ModelSource;
}
export type { ModelSource };

export const MODEL_MATERIAL = new THREE.MeshLambertMaterial({
  color: 0xdcdcd8,
  side: THREE.DoubleSide, // imported models often have flipped faces
  flatShading: true, // crisp faces like Rhino shaded mode, whatever the file's normals
  dithering: true, // no banding in soft shading
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
});
const EDGE_MATERIAL = new THREE.LineBasicMaterial({ color: 0x2b2f36, transparent: true, opacity: 0.75 });

export interface ImportOptions {
  /** Other files dropped or picked together, e.g. the .mtl of an .obj. */
  companions?: File[];
  onProgress?: ProgressFn;
  signal?: AbortSignal;
  /** What to read (e.g. IFC furniture and services); saved in the report. */
  parse?: ParseOptions;
  /** After a needsMemoryOk error, the user chose "Open anyway" (native core only). */
  openAnyway?: boolean;
}

// ------------------------------------------------------------------ worker

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
/** Jobs on the current worker; each can be told the worker is going away. */
const activeJobs = new Map<number, (reason: "restart" | "failed", err?: unknown) => void>();

/**
 * The import worker, or null to parse on the main thread. After a worker
 * failure on a small file (workerBroken) small files stay on the main thread,
 * but `force` (a big file) still gets a fresh worker: the main thread would
 * only freeze on it.
 */
function getWorker(force = false): Worker | null {
  if (typeof Worker === "undefined" || (workerBroken && !force)) return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "shams-import" });
    } catch {
      workerBroken = true;
      return null;
    }
  }
  return worker;
}

/**
 * Ends the worker (a fresh one also drops the cached wasm modules). Other
 * imports still running on it are not cancelled: they are told to restart
 * on the new worker, so cancelling one import never leaves a queued one waiting.
 */
function killWorker(exceptId?: number) {
  worker?.terminate();
  worker = null;
  for (const [id, notify] of [...activeJobs]) {
    if (id !== exceptId) notify("restart");
  }
}

/** A job whose worker was ended by someone else's cancel; importFile starts it again. */
class WorkerRestart extends Error {}

type Parsed = { parsed: ParsedModel; source?: ModelSource };

function runInWorker(w: Worker, file: File, opts: ImportOptions): Promise<Parsed> {
  const id = nextId++;
  return new Promise<Parsed>((resolve, reject) => {
    const cleanup = () => {
      activeJobs.delete(id);
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onError);
      opts.signal?.removeEventListener("abort", onAbort);
    };
    const onMessage = (ev: MessageEvent<FromImportWorker>) => {
      const msg = ev.data;
      if (msg.id !== id) return;
      if (msg.type === "progress") opts.onProgress?.(msg.phase, msg.fraction);
      else {
        cleanup();
        if (msg.type === "done") resolve({ parsed: msg.parsed, source: msg.source });
        else reject(msg.code ? new ImportError(msg.code as ImportError["code"], msg.params ?? {}, msg.message) : new Error(msg.message));
      }
    };
    const onError = (ev: ErrorEvent) => {
      cleanup();
      if (worker === w) killWorker(id);
      reject(Object.assign(new Error(ev.message || "Import worker failed"), { workerFailed: true }));
    };
    const onAbort = () => {
      cleanup();
      if (worker === w) killWorker(id);
      reject(new ImportError("aborted"));
    };
    activeJobs.set(id, (reason, err) => {
      cleanup();
      reject(reason === "restart" ? new WorkerRestart() : err);
    });
    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError);
    opts.signal?.addEventListener("abort", onAbort);
    const msg: ToImportWorker = { id, file, companions: opts.companions ?? [], options: opts.parse ?? {} };
    w.postMessage(msg);
  });
}

/** Main-thread fallback when workers are unavailable. */
async function runHere(file: File, opts: ImportOptions): Promise<Parsed> {
  const [{ parseModel }, { browserEnv }] = await Promise.all([import("./parse"), import("./env-browser")]);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const source: ModelSource = { model: new Blob([bytes as Uint8Array<ArrayBuffer>]), companions: [] }; // small files only
  const companions: Record<string, string> = {};
  const companionBytes: Record<string, Uint8Array> = {};
  for (const c of opts.companions ?? []) {
    companionBytes[c.name] = new Uint8Array(await c.arrayBuffer());
    source.companions.push({ name: c.name, data: new Blob([companionBytes[c.name] as Uint8Array<ArrayBuffer>]) });
    companions[c.name] = new TextDecoder().decode(companionBytes[c.name]);
  }
  if (opts.signal?.aborted) throw new ImportError("aborted");
  const parsed = await parseModel({ name: file.name, bytes, companions, companionBytes }, browserEnv, opts.onProgress, opts.parse ?? {});
  const { prepareLayers } = await import("./split");
  prepareLayers(parsed, opts.onProgress);
  return { parsed, source };
}

/** Reads any supported model file. Throws ImportError (with a code the UI translates) on known problems. */
export async function importFile(file: File, opts: ImportOptions = {}): Promise<ImportedModel> {
  formatOf(file.name); // unsupported, .skp, .dwg: fail fast
  checkSize(file.size);
  checkCompanions((opts.companions ?? []).map((c) => c.size));
  if (opts.signal?.aborted) throw new ImportError("aborted");
  // Desktop app: OBJ and STL in the native core (same result, off the WebView heap); null means use the worker.
  let parsed: Parsed | null = await nativeImport(file, opts);
  const small = canFallBackToMainThread(file.name, file.size);
  for (let attempt = 0; attempt < 3 && !parsed; attempt++) {
    const w = getWorker(!small);
    if (!w) {
      // Workers exist but cannot be started: a big file is refused rather than run on the UI thread.
      if (!small && typeof Worker !== "undefined") throw new ImportError("workerFailedLarge", { mb: Math.round(file.size / 1024 ** 2) });
      parsed = await runHere(file, opts);
      break;
    }
    try {
      parsed = await runInWorker(w, file, opts);
    } catch (e) {
      if (e instanceof WorkerRestart) {
        if (opts.signal?.aborted) throw new ImportError("aborted");
        continue; // another import was cancelled and took the worker down with it
      }
      if (!(e as { workerFailed?: boolean }).workerFailed) throw e;
      // Out of memory in the worker: the main thread would only freeze on a big model.
      if (!small) throw new ImportError("workerFailedLarge", { mb: Math.round(file.size / 1024 ** 2) });
      workerBroken = true;
      console.warn("Import worker failed; parsing this small file on the main thread.", e);
      parsed = await runHere(file, opts);
    }
  }
  if (!parsed) throw new ImportError("badFile");
  if (opts.signal?.aborted) throw new ImportError("aborted");
  const model = buildModel(parsed.parsed);
  model.source = parsed.source;
  return model;
}

/**
 * Reads a model the user picked or dropped in the desktop app, by path. OBJ and STL go to the
 * native core, which copies the file into the model cache and reads the copy (no copy of the
 * model in the page, up to 4 GB); other formats, and files the core hands back, are read into a
 * File in pieces and take the worker path as before (up to MAX_FILE_BYTES).
 */
export async function importDisk(model: DiskFile, companions: DiskFile[], opts: Omit<ImportOptions, "companions"> = {}): Promise<ImportedModel> {
  formatOf(model.name); // unsupported, .skp, .blend, .dwg: fail fast
  if (opts.signal?.aborted) throw new ImportError("aborted");
  // Before anything is copied or read (the core checks again: import/mod.rs check_companions).
  checkCompanions(await Promise.all(companions.map(diskSize)));
  const native = await nativeImportPath(model, companions, opts);
  if (native) {
    if (opts.signal?.aborted) throw new ImportError("aborted");
    const m = buildModel(native.parsed);
    m.source = native.source;
    return m;
  }
  checkSize(await diskSize(model)); // refused before reading gigabytes into the page
  try {
    // Formats the page parses: the core copies the files into the model cache first, the page
    // reads that copy, and the model keeps the cache references as its source, so saving and
    // autosave take the model from the cache instead of the page (review S7).
    const cached = await nativeCacheFiles([model, ...companions], opts);
    const at = (f: DiskFile, i: number): DiskFile => (cached ? { cached: cached[i], name: f.name } : f);
    const file = await readDiskFile(at(model, 0), opts.signal);
    const comps = await Promise.all(companions.map((c, i) => readDiskFile(at(c, i + 1), opts.signal)));
    const m = await importFile(file, { ...opts, companions: comps });
    if (cached) m.source = { model: cached[0], companions: companions.map((c, i) => ({ name: c.name, data: cached[i + 1] })) };
    return m;
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw new ImportError("aborted");
    throw e;
  }
}

/** OBJ text straight to a model, synchronously (tests and tools). */
export function importObj(text: string, fileName: string, mtl?: string): ImportedModel {
  return buildModel(parseObjText(text, fileName, mtl ? { [fileName.replace(/\.obj$/i, ".mtl")]: mtl } : undefined));
}

// ------------------------------------------------------------------ scene

/** Turns parsed layers into meshes and edges under root > holder > raw, and places them. */
export function buildModel(parsed: ParsedModel): ImportedModel {
  const { report } = parsed;
  const raw = new THREE.Group();
  raw.name = "raw";
  const layers: [THREE.Mesh, THREE.LineSegments | null][] = [];
  for (const l of parsed.layers) {
    const { mesh, edges } = layerObjects(l, report.layerRoles[l.name] ?? "analysis");
    raw.add(mesh);
    if (edges) raw.add(edges);
    layers.push([mesh, edges]);
  }
  const root = new THREE.Group();
  root.name = "model";
  const holder = new THREE.Group(); // carries scale, axis rotation and shift
  holder.add(raw);
  root.add(holder);
  root.userData.raw = raw;
  root.userData.holder = holder;
  root.userData.report = report; // setLayerRole writes role changes into report.layerRoles
  for (const [mesh, edges] of layers) registerLayer(root, mesh, edges); // click-to-assign swaps layer meshes for parts (objectroles.ts)
  refreshGlass(root); // glass found at import gets its own parts (drawn as glass)
  applyPlacement(root, report);
  return { root, report };
}

/**
 * Bounding box and sphere of a layer. With a picking BVH from the import worker
 * the box is its root bounds (no pass over the vertices on the UI thread: ~50 ms
 * at 500k triangles) and the sphere encloses that box (a little larger than
 * three's own, which only culling and ray tests use).
 */
function setBounds(g: THREE.BufferGeometry, l: LayerData) {
  const roots = l.bvh?.roots;
  if (!roots?.length || l.index.length === 0) {
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return;
  }
  const box = new THREE.Box3();
  for (const r of roots) {
    const b = new Float32Array(r, 0, 6); // three-mesh-bvh node: min xyz, max xyz
    box.expandByPoint(new THREE.Vector3(b[0], b[1], b[2])).expandByPoint(new THREE.Vector3(b[3], b[4], b[5]));
  }
  g.boundingBox = box;
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
}

function layerObjects(l: LayerData, role: Role) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(l.position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(l.normal, 3));
  g.setIndex(new THREE.BufferAttribute(l.index, 1));
  if (l.materials.length > 1) for (const gr of l.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
  setBounds(g, l);
  const mesh = new THREE.Mesh(g, MODEL_MATERIAL);
  mesh.name = l.name;
  // Main material = the one covering the most triangles.
  const cover = new Array(l.materials.length).fill(0);
  for (const gr of l.groups) cover[gr.materialIndex] += gr.count;
  const main = cover.indexOf(Math.max(...cover));
  Object.assign(mesh.userData, {
    layer: l.name,
    role,
    sourceMaterial: l.materials[main] ?? null,
    sourceMaterials: l.materials,
    ...(l.parts ? {} : { objects: l.objects }),
    triangles: l.index.length / 3,
    ...(l.pieces ? { pieces: true } : {}),
    ...(l.bvh ? { bvh: l.bvh } : {}),
  });
  if (l.parts) setPartsOn(mesh.userData, l.parts);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  let edges: THREE.LineSegments | null = null;
  if (l.edges && l.edges.length) {
    const eg = new THREE.BufferGeometry();
    eg.setAttribute("position", new THREE.BufferAttribute(l.edges, 3));
    // Edges lie on the layer's triangles: same bounds (three would otherwise walk every edge point at the first frame).
    eg.boundingBox = g.boundingBox!.clone();
    eg.boundingSphere = g.boundingSphere!.clone();
    edges = new THREE.LineSegments(eg, EDGE_MATERIAL);
    edges.name = `${l.name} edges`;
    Object.assign(edges.userData, { isEdges: true, layer: l.name, role });
  }
  return { mesh, edges };
}

/** (Re)apply units and up axis to an imported model, e.g. after the student corrects them. */
export function applyPlacement(root: THREE.Group, report: ImportReport) {
  const holder = root.userData.holder as THREE.Group;
  const s = UNIT_SCALE[report.units];
  holder.position.set(0, 0, 0);
  holder.scale.setScalar(s);
  // Y-up files: file +Y becomes up (+Z), file -Z becomes north (+Y).
  holder.rotation.set(report.upAxis === "y" ? Math.PI / 2 : 0, 0, 0);
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder);
  if (box.isEmpty()) {
    report.size = [0, 0, 0];
    return box;
  }
  const c = box.getCenter(new THREE.Vector3());
  // Centre on the origin in plan; put the ground on z = 0 (groundHeight: the base, unless the file
  // or the user names the ground; then parts below it, such as a basement, stay below z = 0).
  const ground = groundHeight(report, box);
  const shift = new THREE.Vector3(-c.x, -c.y, -ground);
  holder.position.copy(shift);
  holder.updateMatrixWorld(true);
  root.userData.groundZ = 0; // world z of the ground (analysis/prepare.ts modelGroundZ)
  report.shift = [shift.x, shift.y, shift.z];
  report.belowGround = Math.max(0, ground - box.min.z);
  const size = box.getSize(new THREE.Vector3());
  report.size = [size.x, size.y, size.z];
  return box.translate(shift);
}

/** World z (scaled and turned, before the shift) of a height along the file's up axis, in file units, absolute. */
function fileUpToWorld(report: ImportReport, at: number): number {
  const k = report.upAxis === "y" ? 1 : 2;
  return (at - (report.sourceOrigin?.[k] ?? 0)) * UNIT_SCALE[report.units];
}

/**
 * Height of the ground in the scaled, turned model (`box` its bounds before the shift): the user's
 * ground level, else the file's ground reference (IFC ground floor storey), else the lowest point.
 * A reference outside the model's height is not used (the lowest point instead).
 */
export function groundHeight(report: ImportReport, box: THREE.Box3): number {
  for (const at of [report.groundUser, report.groundAuto?.at]) {
    if (at == null || !Number.isFinite(at)) continue;
    const z = fileUpToWorld(report, at);
    if (z >= box.min.z - 1e-6 && z <= box.max.z + 1e-6) return z;
  }
  return box.min.z;
}

/** Ground level of a model as shown in the Model panel: metres, in the file's own heights (absolute). */
export function groundLevelMetres(report: ImportReport): number {
  const k = report.upAxis === "y" ? 1 : 2;
  // shift = −ground (world, before the shift); back to file heights in metres.
  return -report.shift[2] + (report.sourceOrigin?.[k] ?? 0) * UNIT_SCALE[report.units];
}

/** Sets (metres, file heights) or clears (null) the user's ground level; call applyPlacement after. */
export function setGroundLevel(report: ImportReport, metres: number | null) {
  if (metres == null || !Number.isFinite(metres)) delete report.groundUser;
  else report.groundUser = metres / UNIT_SCALE[report.units];
}

// ------------------------------------------------------------------ roles and picking

/** Layer meshes (not edges) under a model root. */
export function layerMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o.userData.layer !== undefined && !o.userData.isEdges) out.push(o as THREE.Mesh);
  });
  return out;
}

/** Meshes that get results (grids are built on these). */
export function analysisMeshes(root: THREE.Object3D): THREE.Mesh[] {
  return layerMeshes(root).filter((m) => m.userData.role !== "context");
}

/** Meshes that only cast shadows (neighbours, ground, trees). */
export function contextMeshes(root: THREE.Object3D): THREE.Mesh[] {
  return layerMeshes(root).filter((m) => m.userData.role === "context");
}

/**
 * Sets a layer's role on its mesh and edges and in the report's layerRoles
 * (objects of the layer that were set by clicking go back to the layer's role),
 * then fires "rolechange" on the root. Materials are left to the display modes.
 */
export function setLayerRole(root: THREE.Object3D, layer: string, role: Role) {
  root.traverse((o) => {
    if (o.userData.layer === layer && ((o as THREE.Mesh).isMesh || o.userData.isEdges)) o.userData.role = role;
  });
  const report = root.userData.report as ImportReport | undefined;
  if (report) (report.layerRoles ??= {})[layer] = role;
  layerRoleChanged(root, layer); // a layer's role replaces its objects' clicked roles
  root.dispatchEvent({ type: "rolechange", layer, role } as never);
}

/** Source object under triangle `faceIndex` of a layer mesh (e.g. from a raycast hit). */
export function objectAtFace(mesh: THREE.Mesh, faceIndex: number): ObjectRange | null {
  const parts = mesh.userData.parts as LayerData["parts"];
  if (parts) {
    const k = partAt(parts, faceIndex * 3);
    return k < 0 ? null : partRange(parts, k);
  }
  const list = mesh.userData.objects as ObjectRange[] | undefined;
  if (!list) return null;
  const i = faceIndex * 3;
  let lo = 0, hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = list[mid];
    if (i < r.start) hi = mid - 1;
    else if (i >= r.start + r.count) lo = mid + 1;
    else return r;
  }
  return null;
}
