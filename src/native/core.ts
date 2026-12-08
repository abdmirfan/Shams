/**
 * The native geometry core (noor-core, docs/native-core.md) from the
 * WebView: capability check, calls with binary bodies sent and read in
 * pieces, progress events and cancel.
 *
 *   const core = await nativeCore();          // null in the browser or when the core is off
 *   const out = await callCore("core_import", meta, arrays, { onProgress, signal });
 *
 * The TypeScript code stays the reference and the fallback: callers try the
 * core first and use their TS path when nativeCore() is null or a call
 * fails with code "fallback".
 */
import { decodeWire, encodeWire, type Decoded, type WireArray } from "./wire";

export interface CoreInfo {
  version: string;
  threads: number;
  wire: string;
}

/** Bodies and results above this go in pieces (8-16 MB was fastest, docs/native-core.md section 2). */
export const PIECE = 8 * 1024 * 1024;

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** localStorage "noor.native" = "off" turns the core off (to compare with the TS path). */
function switchedOff() {
  try {
    return globalThis.localStorage?.getItem("noor.native") === "off";
  } catch {
    return false;
  }
}

let infoP: Promise<CoreInfo | null> | null = null;

/** What the core offers, or null (browser, old app, core turned off). Asked once. */
export function nativeCore(): Promise<CoreInfo | null> {
  if (!isTauri() || switchedOff()) return Promise.resolve(null);
  infoP ??= import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke<CoreInfo>("core_info"))
    .then((i) => (i && i.wire === "NCB1" ? i : null))
    .catch(() => null);
  return infoP;
}

/** Error from the core: `code` is an ImportError code, "fallback", "cancelled" or undefined. */
export class CoreError extends Error {
  constructor(message: string, public code?: string, public params: Record<string, string | number> = {}) {
    super(message);
    this.name = code === "cancelled" ? "AbortError" : "CoreError";
  }
}

function coreError(e: unknown): CoreError {
  const s = e instanceof Error ? e.message : String(e);
  if (s === "cancelled") return new CoreError(s, "cancelled");
  try {
    const j = JSON.parse(s) as { code?: string; params?: Record<string, string | number>; message?: string };
    if (j && typeof j === "object" && typeof j.code === "string") return new CoreError(j.message ?? j.code, j.code, j.params ?? {});
  } catch { /* plain text */ }
  return new CoreError(s);
}

let seq = 0;
const newId = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export interface CallOptions {
  /** Stage label from the core ("parse", "split", "rays"...) and fraction (null = unknown). */
  onProgress?: (stage: string, fraction: number | null) => void;
  signal?: AbortSignal;
}

/**
 * Runs one core command on an NCB1 body and returns the decoded result.
 * Rejects with CoreError (code "cancelled", name AbortError, when the signal aborts).
 */
export async function callCore(cmd: string, meta: Record<string, unknown>, arrays: Record<string, WireArray | null | undefined>, opts: CallOptions = {}): Promise<Decoded> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const jobId = newId("core");
  let cancelled = !!opts.signal?.aborted;
  let started = false;
  const sendCancel = () => { if (started) void invoke("core_cancel", { jobId }).catch(() => {}); };
  const onAbort = () => { cancelled = true; sendCancel(); };
  opts.signal?.addEventListener("abort", onAbort);
  let unlisten: (() => void) | null = null;
  let upload: string | null = null;
  try {
    if (opts.onProgress) {
      unlisten = await listen<{ jobId: string; stage: string; fraction: number | null }>("core-progress", (e) => {
        if (e.payload.jobId === jobId && !cancelled) opts.onProgress!(e.payload.stage, e.payload.fraction ?? null);
      });
    }
    const body = encodeWire({ ...meta, jobId }, arrays);
    let headers: Record<string, string> | undefined;
    if (body.byteLength > PIECE) {
      // Upload in pieces, then run the command on the stored body.
      const blob = (upload = newId("up"));
      for (let off = 0; off < body.byteLength; off += PIECE) {
        if (cancelled) throw new CoreError("cancelled", "cancelled");
        await invoke("core_blob_write", body.subarray(off, Math.min(body.byteLength, off + PIECE)), {
          headers: { "noor-blob": blob, "noor-offset": String(off), "noor-total": String(body.byteLength) },
        });
      }
      headers = { "noor-blob": blob };
    }
    if (cancelled) throw new CoreError("cancelled", "cancelled");
    const run = invoke<ArrayBuffer>(cmd, headers ? new Uint8Array(0) : body, headers ? { headers } : undefined);
    started = true;
    upload = null; // the command takes the stored body
    if (cancelled) sendCancel();
    let out = new Uint8Array(await run);
    let dec = decodeWire(out);
    const blobId = dec.meta.blobId as string | undefined;
    if (blobId) {
      // Large result: read it in pieces, then free it.
      const length = dec.meta.length as number;
      const all = new Uint8Array(length);
      try {
        for (let off = 0; off < length; off += PIECE) {
          if (cancelled) throw new CoreError("cancelled", "cancelled");
          const piece = new Uint8Array(await invoke<ArrayBuffer>("core_blob_read", { blobId, offset: off, length: Math.min(PIECE, length - off) }));
          all.set(piece, off);
        }
      } finally {
        void invoke("core_blob_free", { blobId }).catch(() => {});
      }
      out = all;
      dec = decodeWire(out);
    }
    if (cancelled) throw new CoreError("cancelled", "cancelled");
    return dec;
  } catch (e) {
    if (upload) void invoke("core_blob_free", { blobId: upload }).catch(() => {});
    if (cancelled) throw new CoreError("cancelled", "cancelled");
    throw e instanceof CoreError ? e : coreError(e);
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
    unlisten?.();
  }
}

/** A copy of a view with its own ArrayBuffer (results are views into one big response). */
export function own<T extends WireArray>(a: T): T {
  return a.slice() as T;
}
