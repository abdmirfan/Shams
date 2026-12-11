/**
 * .noor project files written and read by the native core in the desktop app
 * (src-tauri/src/projectio.rs, noor-core projectfile.rs; 2 GB work, step 5).
 *
 * The page sends only the small entries (project.json, thumbnail) and names
 * the model and its companions by their model-cache files; the core deflates
 * them from the cache straight into the project file, written atomically.
 * Opening unpacks the model and companions into the cache (hashed on the
 * way) and returns references to them, which the importer reads by path.
 * Neither direction holds the model in the page.
 *
 * Used when the core is there and the kept model is in the cache (or there is
 * none); a model held as a Blob (browser, formats imported in the page) still
 * goes through the zip worker (format.ts writeShamsAsync).
 */
import { callCore, CoreError, nativeCore } from "../native/core";
import { isCached, type CachedFile, type ModelBytes } from "../native/modelcache";
import type { AtomicKind } from "./atomic";

export interface NativeEntry {
  path: string;
  /** 0 stores; 1-9 deflate at that level. */
  level: number;
  data: Uint8Array | CachedFile;
}

/** A project to write later, once storage knows where (ProjectStorage.save / writeAutosave). */
export interface NativeProjectWrite {
  native: true;
  write(kind: AtomicKind, path: string): Promise<void>;
}

export const isNativeWrite = (b: unknown): b is NativeProjectWrite => !!b && typeof b === "object" && (b as NativeProjectWrite).native === true;

/** Error codes the core answers with (projectio.rs). */
export type NativeProjectCode = "notZip" | "refused" | "diskFull" | "notAllowed" | "workingCopy" | "io" | "cancelled" | "aborted";

/** True when projects can be written and read by the core (desktop app with the core on). */
export async function nativeProjects(): Promise<boolean> {
  return (await nativeCore()) != null;
}

/** True when every byte of the model is in the cache (or there is no model): the native writer can take it. */
export function allCached(model: ModelBytes | null | undefined, companions: { data: ModelBytes }[] = []): boolean {
  return (!model || isCached(model)) && companions.every((c) => isCached(c.data));
}

function abortError(): Error {
  return new DOMException("Cancelled", "AbortError");
}

function rethrow(e: unknown, signal?: AbortSignal, settled = false): never {
  const coreCancel = e instanceof CoreError && (e.code === "cancelled" || e.code === "aborted");
  // Settled writes report what the core did: an error after a cancel is that error, not "cancelled".
  if (coreCancel || (signal?.aborted && !settled)) throw abortError();
  throw e;
}

/** Writes a project file (kind/path as writeFileAtomic). `onProgress` gets 0..1. */
export async function writeProjectNative(kind: AtomicKind, path: string, entries: NativeEntry[], opts: { signal?: AbortSignal; onProgress?: (f: number | null) => void } = {}): Promise<void> {
  const arrays: Record<string, Uint8Array> = {};
  const list = entries.map((e, i) => {
    if (e.data instanceof Uint8Array) {
      arrays[`e${i}`] = e.data;
      return { path: e.path, level: e.level, array: `e${i}` };
    }
    return { path: e.path, level: e.level, cached: e.data.cached };
  });
  try {
    // A cancel waits for the core's answer: a save already renamed over the file is reported as saved.
    await callCore("project_write", { kind, path, entries: list }, arrays, { signal: opts.signal, onProgress: (_s, f) => opts.onProgress?.(f), settleOnCancel: true });
  } catch (e) {
    rethrow(e, opts.signal, true);
  }
}

/** What a project file holds: small entries as bytes, model and companions as cache files. */
export interface NativeProjectParts {
  small: Record<string, Uint8Array>;
  cached: Record<string, CachedFile>;
}

export async function readProjectNative(path: string, opts: { signal?: AbortSignal; onProgress?: (f: number | null) => void } = {}): Promise<NativeProjectParts> {
  let d;
  try {
    d = await callCore("project_read", { path }, {}, { signal: opts.signal, onProgress: (_s, f) => opts.onProgress?.(f) });
  } catch (e) {
    rethrow(e, opts.signal);
  }
  const small: Record<string, Uint8Array> = {};
  const cached: Record<string, CachedFile> = {};
  for (const e of d.meta.entries as { path: string; array?: string; cached?: { file: string; sha256: string; size: number } }[]) {
    if (e.array) small[e.path] = d.arrays[e.array] as Uint8Array;
    else if (e.cached) cached[e.path] = { cached: e.cached.file, size: e.cached.size, sha256: e.cached.sha256 };
  }
  return { small, cached };
}
