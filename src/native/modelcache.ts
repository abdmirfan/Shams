/**
 * Models opened from disk in the desktop app (2 GB work, step 2).
 *
 * An OBJ or STL the user picks or drops is imported by path: the native core
 * copies it into Noor's private model cache while hashing it and reads that
 * copy (core_import_path), so the file never crosses into the page. The page
 * keeps only a reference to the cache copy (`CachedFile`); saving a project
 * reads it back in pieces when the project is written (`toBlob`).
 *
 * Other formats, and the core's "fallback" answer, read the picked file into
 * a File in pieces (`readDiskFile`) and use the import worker as before.
 */
import { PIECE } from "./core";

import type { ModelBytes } from "../import/types";

/**
 * A model file the core can read without the page holding it: one the user
 * picked in the open dialog or dropped on the window (its path is in the fs
 * scope), or a model-cache copy (unpacked from a project file, or imported
 * before) under the name the importer goes by.
 */
export type DiskFile = { path: string; name: string } | { cached: CachedFile; name: string };

/** A file in the model cache: its cache name (`<sha256>.<ext>`), size and hash. */
export type CachedFile = Exclude<ModelBytes, Blob>;
export type { ModelBytes };

export const isCached = (d: ModelBytes | Uint8Array): d is CachedFile =>
  typeof (d as CachedFile).cached === "string" && !(typeof Blob !== "undefined" && d instanceof Blob);

/** Name part of a Windows or POSIX path. */
export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export const diskFile = (path: string): DiskFile => ({ path, name: baseName(path) });

/**
 * The bytes as a Blob: a cache file is read in pieces of PIECE bytes (each piece
 * becomes part of the Blob, which the browser may keep on disk), never as one
 * whole-file buffer on this thread.
 */
export async function toBlob(d: ModelBytes, signal?: AbortSignal): Promise<Blob> {
  if (!isCached(d)) return d;
  const { invoke } = await import("@tauri-apps/api/core");
  const parts: Blob[] = [];
  for (let offset = 0; offset < d.size; offset += PIECE) {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    const length = Math.min(PIECE, d.size - offset);
    const buf = new Uint8Array(await invoke<ArrayBuffer>("model_cache_read", { file: d.cached, offset, length }));
    if (buf.length !== length) throw new Error("The model's working copy is shorter than expected; open the model again.");
    parts.push(new Blob([buf]));
  }
  return new Blob(parts);
}

/** Size in bytes of a disk file. */
export async function diskSize(f: DiskFile): Promise<number> {
  if ("cached" in f) return f.cached.size;
  const fs = await import("@tauri-apps/plugin-fs");
  return (await fs.stat(f.path)).size;
}

/** A picked or dropped file read into a File, in pieces (formats the core does not read). */
export async function readDiskFile(f: DiskFile, signal?: AbortSignal): Promise<File> {
  if ("cached" in f) return new File([await toBlob(f.cached, signal)], f.name);
  const fs = await import("@tauri-apps/plugin-fs");
  const handle = await fs.open(f.path, { read: true });
  try {
    const parts: Blob[] = [];
    const buf = new Uint8Array(PIECE);
    for (;;) {
      if (signal?.aborted) throw new DOMException("aborted", "AbortError");
      const n = await handle.read(buf);
      if (n === null || n === 0) break;
      parts.push(new Blob([buf.slice(0, n)]));
    }
    return new File(parts, f.name);
  } finally {
    await handle.close().catch(() => {});
  }
}

/** The model-cache names a kept model uses (its model and companions that are cache copies). */
export function cacheNames(data: ModelBytes | null | undefined, companions?: { data: ModelBytes }[]): string[] {
  return [data, ...(companions ?? []).map((c) => c.data)].filter((d): d is CachedFile => !!d && isCached(d)).map((d) => d.cached);
}

/**
 * Marks cache files as used now, so pruning at another Noor window's start
 * never takes them (review S2). Returns the names that are gone.
 */
export async function touchCache(files: string[]): Promise<string[]> {
  if (!files.length) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string[]>("model_cache_touch", { files });
}
