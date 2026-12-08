/**
 * .noor zip work that runs in zip-worker.ts (or in place where Web Workers
 * are missing, e.g. tests). The model goes in and out as a Blob, so the UI
 * thread never copies, checksums or compresses its bytes: fflate's own async
 * zip still ran the CRC-32 on the calling thread (1.1 s for a 300 MB OBJ).
 */
import { unzipSync, zipSync, type Zippable } from "fflate";

export interface ZipEntry { path: string; data: Blob | Uint8Array; level: 0 | 6 }

/** Entries whose bytes come back as Uint8Array; every other entry comes back as a Blob. */
export const SMALL_ENTRIES = new Set(["project.json", "thumbnail.png"]);

export async function zipEntries(entries: ZipEntry[]): Promise<Uint8Array> {
  const files: Zippable = {};
  for (const e of entries) files[e.path] = [e.data instanceof Uint8Array ? e.data : new Uint8Array(await e.data.arrayBuffer()), { level: e.level }];
  return zipSync(files);
}

export function unzipParts(bytes: Uint8Array): { small: Record<string, Uint8Array>; blobs: Record<string, Blob> } {
  const files = unzipSync(bytes);
  const small: Record<string, Uint8Array> = {}, blobs: Record<string, Blob> = {};
  for (const [k, v] of Object.entries(files)) {
    if (SMALL_ENTRIES.has(k)) small[k] = v;
    else blobs[k] = new Blob([v as BlobPart]);
  }
  return { small, blobs };
}
