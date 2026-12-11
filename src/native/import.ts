/**
 * Model import through the native core (noor-core import/, milestone 4):
 * OBJ (+MTL) and STL, with results identical to the import worker's
 * (test/native-import.test.ts). Returns null when the core is not there,
 * the format is not handled natively or the core hands the file back
 * ("fallback"); importer.ts then uses the worker as before.
 */
import type { LayerBVH, LayerData, LayerParts, ModelSource, ObjectRange, ParsedModel, ParseOptions, ProgressFn, ProgressPhase, SourceMaterial } from "../import/types";
import { ImportError, type ImportErrorCode } from "../import/types";
import { callCore, CoreError, nativeCore, own } from "./core";
import type { CachedFile, DiskFile } from "./modelcache";
import type { Decoded } from "./wire";

const NATIVE_FORMATS = /\.(obj|stl)$/i;
const PHASES = new Set<ProgressPhase>(["read", "parse", "mesh", "edges", "split", "bvh"]);
const ERROR_CODES = new Set<ImportErrorCode>(["unsupported", "skp", "blend", "dwg", "tooBig", "empty", "noGeometry", "noMesh", "badFile", "gltfExternal", "aborted", "workerFailedLarge", "tooBigMemory", "stackedFaces", "diskFull", "companionsTooBig", "needsMemoryOk"]);

export interface NativeImportOptions {
  companions?: File[];
  onProgress?: ProgressFn;
  signal?: AbortSignal;
  parse?: ParseOptions;
  /**
   * The user chose "Open anyway" after a needsMemoryOk error: the core may use up to its hard
   * cap (it works the figure out itself; the page only says yes).
   */
  openAnyway?: boolean;
}

/** Numbers that are not finite travel as strings ("NaN", "Infinity"). */
const num = (v: unknown) => (typeof v === "string" ? Number(v) : v);

function material(m: Record<string, unknown>): SourceMaterial {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(m)) out[k] = k === "name" ? v : num(v);
  return out as unknown as SourceMaterial;
}

/** The core's NCB1 result as the ParsedModel the worker would send (each array in its own buffer). */
export function parsedFromWire(d: Decoded): ParsedModel {
  const meta = d.meta as { report: ParsedModel["report"]; layers: Record<string, unknown>[] };
  const layers: LayerData[] = meta.layers.map((m, i) => {
    const a = (k: string) => d.arrays[`l${i}.${k}`];
    const index = own(a("index") as Uint32Array);
    let objects: ObjectRange[] = [];
    let parts: LayerParts | undefined;
    // Connected pieces stay typed arrays (pieces.ts, review S8).
    if (typeof m.parts === "number") parts = { start: own(a("partStart") as Uint32Array), count: own(a("partCount") as Uint32Array) };
    else objects = m.objects as ObjectRange[];
    let bvh: LayerBVH | undefined;
    const nodes = a("bvh"), order = a("order") as Uint32Array | undefined;
    if (nodes && order) {
      // three-mesh-bvh uses 16-bit indirect buffers up to 65,536 triangles.
      const indirectBuffer = order.length > 65536 ? own(order) : Uint16Array.from(order);
      bvh = { roots: [own(nodes as Uint32Array).buffer as ArrayBuffer], indirectBuffer };
    }
    const edges = a("edges");
    return {
      name: m.name as string,
      position: own(a("position") as Float32Array),
      normal: own(a("normal") as Float32Array),
      index,
      groups: m.groups as LayerData["groups"],
      materials: (m.materials as Record<string, unknown>[]).map(material),
      objects,
      ...(parts ? { parts } : {}),
      edges: edges ? own(edges as Float32Array) : null,
      ...(m.pieces ? { pieces: true } : {}),
      ...(bvh ? { bvh } : {}),
    };
  });
  return { report: meta.report, layers };
}

/** Native import, or null to use the import worker. Throws ImportError for the errors the worker would report. */
export async function nativeImport(file: File, opts: NativeImportOptions = {}): Promise<{ parsed: ParsedModel; source: ModelSource } | null> {
  if (!NATIVE_FORMATS.test(file.name) || !(await nativeCore())) return null;
  opts.onProgress?.("read");
  const comps = opts.companions ?? [];
  // The files go to the core in pieces (core.ts callCore, review B2): never read whole on
  // this thread. The pieces that are sent are also kept, as Blobs, for saving (types.ts
  // ModelSource): exactly the bytes the core reads and hashes, even if the file on disk
  // changes later.
  const arrays: Record<string, Blob> = { file };
  for (let i = 0; i < comps.length; i++) arrays[`companion${i}`] = comps[i];
  const kept: Record<string, Blob[]> = {};
  const onPiece = (name: string, bytes: Uint8Array) => { (kept[name] ??= []).push(new Blob([bytes as Uint8Array<ArrayBuffer>])); };
  const keptBlob = (name: string) => new Blob(kept[name] ?? []);
  if (opts.signal?.aborted) throw new ImportError("aborted");
  const t0 = performance.now();
  try {
    const d = await callCore("core_import", { name: file.name, companions: comps.map((c) => c.name), options: opts.parse ?? {}, ...(opts.openAnyway ? { openAnyway: true } : {}) }, arrays, {
      signal: opts.signal,
      onPiece,
      onProgress: (stage, f) => { if (PHASES.has(stage as ProgressPhase)) opts.onProgress?.(stage as ProgressPhase, f ?? undefined); },
    });
    const parsed = parsedFromWire(d);
    const source: ModelSource = {
      model: keptBlob("file"),
      companions: comps.map((c, i) => ({ name: c.name, data: keptBlob(`companion${i}`) })),
    };
    console.info(`[Noor] native import: ${parsed.report.triangles} triangles in ${Math.round(performance.now() - t0)} ms (core ${Math.round(((d.meta.seconds as number) ?? 0) * 1000)} ms)`);
    return { parsed, source };
  } catch (e) {
    return importFailure(e, opts.signal);
  }
}

/** A core error as the ImportError the worker would throw, or null to use the worker. */
function importFailure(e: unknown, signal?: AbortSignal): null {
  const err = e instanceof CoreError ? e : null;
  if (err?.code === "cancelled" || signal?.aborted) throw new ImportError("aborted");
  if (err?.code && ERROR_CODES.has(err.code as ImportErrorCode)) throw new ImportError(err.code as ImportErrorCode, err.params, err.message);
  if (err?.code !== "fallback") console.warn("[Noor] native import failed; using the import worker.", e);
  return null;
}

/** A disk file as the core's file commands name it (core.rs granted_file). */
const ref = (f: DiskFile) => ("cached" in f ? { cached: f.cached.cached, name: f.name } : { path: f.path });
const kept = (c: { sha256: string; size: number; file: string }): CachedFile => ({ cached: c.file, size: c.size, sha256: c.sha256 });

/**
 * Copies model files into the model cache without importing them (formats the
 * page parses: IFC, 3DM, glTF, ...), so a project saves them from the cache
 * like an OBJ and the page never holds them for a save (review S7). Returns
 * the cache references in the same order. Null when the core is not there or
 * the copy failed (e.g. no room on the cache's drive): the caller then keeps
 * the bytes it reads, as before. Cancel throws ImportError("aborted").
 */
export async function nativeCacheFiles(files: DiskFile[], opts: { signal?: AbortSignal; onProgress?: ProgressFn } = {}): Promise<CachedFile[] | null> {
  if (!(await nativeCore())) return null;
  if (opts.signal?.aborted) throw new ImportError("aborted");
  try {
    const d = await callCore("core_cache_files", { files: files.map(ref) }, {}, {
      signal: opts.signal,
      onProgress: (stage, f) => { if (stage === "read") opts.onProgress?.("read", f ?? undefined); },
    });
    return (d.meta.files as { sha256: string; size: number; file: string }[]).map(kept);
  } catch (e) {
    if ((e instanceof CoreError && (e.code === "cancelled" || e.code === "aborted")) || opts.signal?.aborted) throw new ImportError("aborted");
    // Over the companion limits: refused, not read into the page instead.
    if (e instanceof CoreError && e.code === "companionsTooBig") throw new ImportError("companionsTooBig", e.params, e.message);
    console.warn("[Noor] could not copy the model into the model cache; it is kept in memory for saving.", e);
    return null;
  }
}

interface CacheMeta {
  model: { sha256: string; size: number; file: string };
  companions: { name: string; sha256: string; size: number; file: string }[];
}

/**
 * Native import of a file on disk (desktop app): the core copies it and its
 * companions into the model cache and reads the copy, so the model never
 * crosses into the page; the source kept for saving is a reference to the
 * cache copy. Null when the core is not there, the format is not native or
 * the core hands the file back ("fallback"): the caller then reads the file
 * and uses the worker.
 */
export async function nativeImportPath(model: DiskFile, companions: DiskFile[], opts: Omit<NativeImportOptions, "companions"> = {}): Promise<{ parsed: ParsedModel; source: ModelSource } | null> {
  if (!NATIVE_FORMATS.test(model.name) || !(await nativeCore())) return null;
  opts.onProgress?.("read");
  if (opts.signal?.aborted) throw new ImportError("aborted");
  const t0 = performance.now();
  try {
    const d = await callCore("core_import_path", { model: ref(model), companions: companions.map(ref), options: opts.parse ?? {}, ...(opts.openAnyway ? { openAnyway: true } : {}) }, {}, {
      signal: opts.signal,
      onProgress: (stage, f) => { if (PHASES.has(stage as ProgressPhase)) opts.onProgress?.(stage as ProgressPhase, f ?? undefined); },
    });
    const parsed = parsedFromWire(d);
    const cache = d.meta.cache as CacheMeta;
    const source: ModelSource = { model: kept(cache.model), companions: cache.companions.map((c) => ({ name: c.name, data: kept(c) })) };
    console.info(`[Noor] native import from disk: ${parsed.report.triangles} triangles in ${Math.round(performance.now() - t0)} ms (core ${Math.round(((d.meta.seconds as number) ?? 0) * 1000)} ms)`);
    return { parsed, source };
  } catch (e) {
    if (e instanceof CoreError && e.code === "needsMemoryOk" && !opts.signal?.aborted) {
      // The core made the cache copies before it asked: the retry reads those (core.rs granted_file).
      const { cache, ...params } = e.params as Record<string, unknown>;
      const err = new ImportError("needsMemoryOk", params as Record<string, string | number>, e.message);
      const c = cache as CacheMeta | undefined;
      if (c?.model?.file) err.retry = { model: { cached: kept(c.model), name: model.name }, companions: c.companions.map((x) => ({ cached: kept(x), name: x.name })) };
      throw err;
    }
    return importFailure(e, opts.signal);
  }
}
