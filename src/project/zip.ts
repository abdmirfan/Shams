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
        else w.reject(new Error(ev.data.message));
      };
      worker.onerror = (ev) => {
        for (const w of waiting.values()) w.reject(new Error(`zip worker failed: ${ev.message || "unknown error"}`));
        waiting.clear();
        worker?.terminate();
        worker = null;
      };
    } catch {
      broken = true;
      return null;
    }
  }
  return worker;
}

function call<T>(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  const w = getWorker()!;
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    w.postMessage({ ...msg, id }, transfer);
  });
}

/** Blobs are passed by reference; Uint8Array entries are copied into the message. */
export function zipInWorker(entries: ZipEntry[]): Promise<Uint8Array> {
  return getWorker() ? call<Uint8Array>({ op: "zip", entries }) : zipEntries(entries);
}

/**
 * When `bytes` spans its whole buffer, the buffer is transferred (no copy of a
 * big project on the UI thread) and `bytes` is detached afterwards.
 */
export async function unzipInWorker(bytes: Uint8Array): Promise<ReturnType<typeof unzipParts>> {
  if (!getWorker()) return unzipParts(bytes);
  const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer;
  return call({ op: "unzip", bytes }, whole ? [bytes.buffer as ArrayBuffer] : []);
}
