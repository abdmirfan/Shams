/**
 * Main-thread side of the .noor zip worker (zip-core.ts); in place where Web
 * Workers are missing.
 *
 * Two lanes, each with its own worker, made on first use: "user" (Save, Open)
 * and "autosave". Cancel ends the worker of its own lane only (the only way to
 * stop a zip mid-way), so cancelling a Save or an Open never kills an autosave
 * running at the same time, and the reverse (re-review R4).
 */
import { unzipParts, zipEntries, type ZipEntry } from "./zip-core";

export type ZipLane = "user" | "autosave";

interface Lane {
  worker: Worker | null;
  waiting: Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>;
}

const lanes: Record<ZipLane, Lane> = { user: { worker: null, waiting: new Map() }, autosave: { worker: null, waiting: new Map() } };
let broken = false;
let nextId = 1;

function getWorker(name: ZipLane): Worker | null {
  if (broken || typeof Worker === "undefined") return null;
  const lane = lanes[name];
  if (!lane.worker) {
    try {
      const w = new Worker(new URL("./zip-worker.ts", import.meta.url), { type: "module", name: `noor-zip-${name}` });
      w.onmessage = (ev: MessageEvent<{ id: number; ok: boolean; value?: unknown; message?: string }>) => {
        const job = lane.waiting.get(ev.data.id);
        lane.waiting.delete(ev.data.id);
        if (!job) return;
        if (ev.data.ok) job.resolve(ev.data.value);
        else job.reject(Object.assign(new Error(ev.data.message), { zipError: true })); // the data, not the worker
      };
      w.onerror = (ev) => stopWorker(name, new Error(`zip worker failed: ${ev.message || "unknown error"}`));
      lane.worker = w;
    } catch {
      broken = true;
      return null;
    }
  }
  return lane.worker;
}

/** Ends a lane's worker and fails every call on it; the next call on that lane makes a new one. */
function stopWorker(name: ZipLane, err: Error) {
  const lane = lanes[name];
  for (const w of lane.waiting.values()) w.reject(err);
  lane.waiting.clear();
  lane.worker?.terminate();
  lane.worker = null;
}

function abortError(): Error {
  return typeof DOMException !== "undefined" ? new DOMException("Cancelled", "AbortError") : Object.assign(new Error("Cancelled"), { name: "AbortError" });
}

function call<T>(name: ZipLane, msg: Record<string, unknown>, transfer: Transferable[] = [], signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError());
  const w = getWorker(name)!;
  const lane = lanes[name];
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => stopWorker(name, abortError());
    const done = <V>(f: (v: V) => void) => (v: V) => { signal?.removeEventListener("abort", onAbort); f(v); };
    lane.waiting.set(id, { resolve: done(resolve), reject: done(reject) });
    signal?.addEventListener("abort", onAbort);
    w.postMessage({ ...msg, id }, transfer);
  });
}

/**
 * Blobs are passed by reference; Uint8Array entries are copied into the message. With a signal,
 * Cancel ends the lane's worker at once (nothing is written: the caller writes only the returned bytes).
 */
export function zipInWorker(entries: ZipEntry[], signal?: AbortSignal, lane: ZipLane = "user"): Promise<Uint8Array> {
  return getWorker(lane) ? call<Uint8Array>(lane, { op: "zip", entries }, [], signal) : zipEntries(entries);
}

/**
 * When `bytes` spans its whole buffer, the buffer is transferred (no copy of a
 * big project on the UI thread) and `bytes` is detached afterwards.
 */
export async function unzipInWorker(bytes: Uint8Array, signal?: AbortSignal): Promise<ReturnType<typeof unzipParts>> {
  if (!getWorker("user")) {
    try {
      return unzipParts(bytes);
    } catch (e) {
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { zipError: true });
    }
  }
  const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer;
  return call("user", { op: "unzip", bytes }, whole ? [bytes.buffer as ArrayBuffer] : [], signal);
}
