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
import { allocArray, decodeWire, readHeader, shapeOf, wireHeader, type Decoded, type WireArray, type WireShape } from "./wire";

export interface CoreInfo {
  version: string;
  threads: number;
  wire: string;
  /** Peak bytes one import may use in the core. */
  importBudget?: number;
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
    // reset: what an earlier page (before a reload) left in the core is dropped (asked once per page).
    .then(({ invoke }) => invoke<CoreInfo>("core_info", { reset: true }))
    .then((i) => (i && i.wire === "NCB1" ? i : null))
    .catch(() => null);
  return infoP;
}

/** Frees the core's shading context `contextId` (or any when omitted) if it is still the one installed (review S5). */
export async function clearCoreContext(contextId?: number): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("core_clear_context", contextId === undefined ? {} : { contextId }).catch(() => {});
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

/** An array of a request body: a typed array, or a Blob (a File) read in pieces as bytes. */
export type BodyArray = WireArray | Blob;

export interface CallOptions {
  /** Stage label from the core ("parse", "split", "rays"...) and fraction (null = unknown). */
  onProgress?: (stage: string, fraction: number | null) => void;
  signal?: AbortSignal;
  /**
   * Called with every piece of a Blob array as it is read, before it is sent
   * (`offset` within that array). nativeImport keeps the model's bytes this
   * way, without a second whole-file copy on the UI thread (review B2/R3).
   */
  onPiece?: (name: string, bytes: Uint8Array, offset: number) => void;
  /**
   * Once the command runs, a cancel asks the core to stop and then waits for
   * its answer instead of rejecting at once: a job past its point of no
   * return (a save renamed over the file) answers with its real result, so
   * the page never reports "nothing was written" after the file was replaced
   * (review of the 2 GB work, S1). The upload before it still rejects at once.
   */
  settleOnCancel?: boolean;
}

const isBlob = (a: BodyArray): a is Blob => typeof Blob !== "undefined" && a instanceof Blob;
const shapeOfBody = (a: BodyArray): WireShape => (isBlob(a) ? { type: "u8", length: a.size } : shapeOf(a));
const byteLength = (a: BodyArray) => (isBlob(a) ? a.size : a.byteLength);

/**
 * Runs one core command on an NCB1 body and returns the decoded result.
 *
 * No step copies a whole body or result on the UI thread (review B2): a body
 * over PIECE is never built, its header and then each array go to
 * `core_blob_write` in pieces of at most PIECE bytes (typed arrays as views,
 * Blobs read with `slice().arrayBuffer()`); a kept result is read array by
 * array, each straight into its own buffer, so the arrays need no copy
 * afterwards (`own` returns them as they are).
 *
 * Rejects with CoreError (code "cancelled", name AbortError) as soon as the
 * signal aborts (review S1); the core is told to stop, and a result that
 * still arrives is freed.
 */
export async function callCore(cmd: string, meta: Record<string, unknown>, arrays: Record<string, BodyArray | null | undefined>, opts: CallOptions = {}): Promise<Decoded> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const jobId = newId("core");
  let cancelled = false;
  let started = false;
  let rejectAbort: (e: unknown) => void = () => {};
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
  aborted.catch(() => {});
  const cancelError = () => new CoreError("cancelled", "cancelled");
  const onAbort = () => {
    if (cancelled) return;
    cancelled = true;
    if (started) void invoke("core_cancel", { jobId }).catch(() => {});
    if (!(started && opts.settleOnCancel)) rejectAbort(cancelError());
  };
  if (opts.signal?.aborted) throw cancelError();
  opts.signal?.addEventListener("abort", onAbort);
  /** Waits for `p`, or rejects at once when the signal aborts. */
  const race = <T>(p: Promise<T>): Promise<T> => Promise.race([p, aborted]);
  const check = () => { if (cancelled) throw cancelError(); };
  let unlisten: (() => void) | null = null;
  let upload: string | null = null;
  try {
    if (opts.onProgress) {
      unlisten = await race(listen<{ jobId: string; stage: string; fraction: number | null }>("core-progress", (e) => {
        if (e.payload.jobId === jobId && !cancelled) opts.onProgress!(e.payload.stage, e.payload.fraction ?? null);
      }));
    }
    const entries = Object.entries(arrays).filter((e): e is [string, BodyArray] => !!e[1]);
    const { head, offsets, total } = wireHeader({ ...meta, jobId }, entries.map(([n, a]) => [n, shapeOfBody(a)]));
    /** Every piece of every array, in order: (array index, offset in it, bytes). */
    async function* pieces(): AsyncGenerator<[number, number, Uint8Array]> {
      for (let i = 0; i < entries.length; i++) {
        const [name, a] = entries[i];
        const n = byteLength(a);
        for (let o = 0; o < n; o += PIECE) {
          const len = Math.min(PIECE, n - o);
          let bytes: Uint8Array;
          if (isBlob(a)) {
            bytes = new Uint8Array(await race(a.slice(o, o + len).arrayBuffer()));
            check();
            opts.onPiece?.(name, bytes, o);
          } else {
            bytes = new Uint8Array(a.buffer, a.byteOffset + o, len);
          }
          yield [i, o, bytes];
        }
      }
    }
    let run: Promise<ArrayBuffer>;
    if (total <= PIECE) {
      // Small: one body (at most PIECE bytes copied).
      const body = new Uint8Array(total);
      body.set(head, 0);
      for await (const [i, o, bytes] of pieces()) body.set(bytes, offsets[i] + o);
      check();
      run = invoke<ArrayBuffer>(cmd, body);
    } else {
      // Large: header, then each array, written into a blob in the core; the command then takes the blob.
      const blob = (upload = newId("up"));
      const write = (offset: number, bytes: Uint8Array) =>
        race(invoke("core_blob_write", bytes, { headers: { "noor-blob": blob, "noor-offset": String(offset), "noor-total": String(total) } }));
      await write(0, head);
      for await (const [i, o, bytes] of pieces()) {
        check();
        await write(offsets[i] + o, bytes);
      }
      check();
      run = invoke<ArrayBuffer>(cmd, new Uint8Array(0), { headers: { "noor-blob": blob } });
    }
    started = true;
    const settle = !!opts.settleOnCancel;
    // A result that arrives after a cancel is freed (it may be a kept blob).
    run.then((buf) => {
      if (!cancelled || settle) return;
      try {
        const id = decodeWire(new Uint8Array(buf)).meta.blobId;
        if (typeof id === "string") void invoke("core_blob_free", { blobId: id }).catch(() => {});
      } catch { /* not a container */ }
    }, () => {});
    const first = new Uint8Array(await (settle ? run : race(run)));
    upload = null; // the command took the stored body
    if (!settle) check();
    const dec = decodeWire(first);
    const blobId = dec.meta.blobId as string | undefined;
    if (!blobId) return dec;
    try {
      return await readKept(invoke, blobId, dec.meta.length as number, race, check);
    } finally {
      void invoke("core_blob_free", { blobId }).catch(() => {});
    }
  } catch (e) {
    // The upload is freed whatever failed (core_blob_free is idempotent; review S5).
    if (upload) void invoke("core_blob_free", { blobId: upload }).catch(() => {});
    // Settled: the core's own answer stands (its "cancelled", or the error that stopped it).
    if (cancelled && !(started && opts.settleOnCancel)) throw cancelError();
    throw e instanceof CoreError ? e : coreError(e);
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
    unlisten?.();
  }
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** Reads a kept result: its header, then each array into its own buffer, in pieces of PIECE bytes. */
async function readKept(invoke: Invoke, blobId: string, length: number, race: <T>(p: Promise<T>) => Promise<T>, check: () => void): Promise<Decoded> {
  const read = async (offset: number, n: number) => new Uint8Array(await race(invoke<ArrayBuffer>("core_blob_read", { blobId, offset, length: n })));
  const lead = await read(0, 8);
  if (lead.length < 8 || lead[0] !== 0x4e || lead[1] !== 0x43 || lead[2] !== 0x42 || lead[3] !== 0x31) throw new Error("not an NCB1 buffer");
  const h = new DataView(lead.buffer, lead.byteOffset, 8).getUint32(4, true);
  if (8 + h > length) throw new Error("NCB1 header truncated");
  const headBytes = new Uint8Array(h);
  for (let o = 0; o < h; o += PIECE) headBytes.set(await read(8 + o, Math.min(PIECE, h - o)), o);
  const header = readHeader(headBytes);
  const arrays: Record<string, WireArray> = {};
  for (const a of header.arrays) {
    const out = allocArray(a.type, a.length);
    const bytes = new Uint8Array(out.buffer);
    if (a.offset + bytes.length > length) throw new Error(`NCB1: array ${a.name} runs past the end`);
    for (let o = 0; o < bytes.length; o += PIECE) {
      check();
      const piece = await read(a.offset + o, Math.min(PIECE, bytes.length - o));
      if (piece.length !== Math.min(PIECE, bytes.length - o)) throw new Error("NCB1: short read");
      bytes.set(piece, o);
    }
    arrays[a.name] = out;
  }
  return { meta: header.meta, arrays };
}

/** The array with its own ArrayBuffer: as it is when it already has one, else a copy (results are views into one response). */
export function own<T extends WireArray>(a: T): T {
  if (a.byteOffset === 0 && a.byteLength === a.buffer.byteLength) return a;
  return a.slice() as T;
}
