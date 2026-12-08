/**
 * Main-thread side of the .noor zip worker (zip-core.ts). One worker, made on
 * first use; in place where Web Workers are missing.
 */
import { unzipParts, zipEntries, type ZipEntry } from "./zip-core";

let worker: Worker | null = null;
let broken = false;
let nextId = 1;
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (broken || typeof Worker === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("./zip-worker.ts", import.meta.url), { type: "module", name: "noor-zip" });
      worker.onmessage = (ev: MessageEvent<{ id: number; ok: boolean; value?: unknown; message?: string }>) => {
        const w = waiting.get(ev.data.id);
        waiting.delete(ev.data.id);
        if (!w) return;
        if (ev.data.ok) w.resolve(ev.data.value);
        else w.reject(Object.assign(new Error(ev.data.message), { zipError: true })); // the data, not the worker
      };
      worker.onerror = (ev) => stopWorker(new Error(`zip worker failed: ${ev.message || "unknown error"}`));
    } catch {
      broken = true;
      return null;
    }
  }
  return worker;
}

/** Ends the worker (the only way to stop a zip mid-way) and fails every call on it; the next call makes a new one. */
function stopWorker(err: Error) {
  for (const w of waiting.values()) w.reject(err);
  waiting.clear();
  worker?.terminate();
  worker = null;
}

function abortError(): Error {
  return typeof DOMException !== "undefined" ? new DOMException("Cancelled", "AbortError") : Object.assign(new Error("Cancelled"), { name: "AbortError" });
}

function call<T>(msg: Record<string, unknown>, transfer: Transferable[] = [], signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError());
  const w = getWorker()!;
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => stopWorker(abortError());
    const done = <V>(f: (v: V) => void) => (v: V) => { signal?.removeEventListener("abort", onAbort); f(v); };
    waiting.set(id, { resolve: done(resolve), reject: done(reject) });
    signal?.addEventListener("abort", onAbort);
    w.postMessage({ ...msg, id }, transfer);
  });
}

/**
 * Blobs are passed by reference; Uint8Array entries are copied into the message. With a signal,
 * Cancel ends the worker at once (nothing is written: the caller writes only the returned bytes).
 */
export function zipInWorker(entries: ZipEntry[], signal?: AbortSignal): Promise<Uint8Array> {
  return getWorker() ? call<Uint8Array>({ op: "zip", entries }, [], signal) : zipEntries(entries);
}

/**
 * When `bytes` spans its whole buffer, the buffer is transferred (no copy of a
 * big project on the UI thread) and `bytes` is detached afterwards.
 */
export async function unzipInWorker(bytes: Uint8Array, signal?: AbortSignal): Promise<ReturnType<typeof unzipParts>> {
  if (!getWorker()) {
    try {
      return unzipParts(bytes);
    } catch (e) {
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { zipError: true });
    }
  }
  const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer;
  return call({ op: "unzip", bytes }, whole ? [bytes.buffer as ArrayBuffer] : [], signal);
}
