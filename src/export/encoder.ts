/**
 * Main-thread side of the export compression worker (encode-core.ts).
 * Falls back to doing the work in place where Web Workers are missing.
 *
 *   const data = await flateRgb(ctx.getImageData(...).data);      // PDF band
 *   const png = new PngSink(W, H, alpha);
 *   await png.addRows(rgba, rows);   // waits only when 4 slices are queued
 *   const chunks = await png.finish();
 */
import { encode, type FromEncoder, type ToEncoder } from "./encode-core";
import type { PngStream } from "./png";

let worker: Worker | null = null;
let broken = false;
let nextId = 1;
const waiting = new Map<number, { resolve: (m: FromEncoder) => void; reject: (e: Error) => void }[]>();
const local = new Map<number, PngStream>();

function getWorker(): Worker | null {
  if (broken || typeof Worker === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("./encode-worker.ts", import.meta.url), { type: "module", name: "noor-encode" });
      worker.onmessage = (ev: MessageEvent<FromEncoder>) => {
        const q = waiting.get(ev.data.id);
        const w = q?.shift();
        if (q && !q.length) waiting.delete(ev.data.id);
        if (!w) return;
        if (ev.data.op === "error") w.reject(new Error(ev.data.message));
        else w.resolve(ev.data);
      };
      worker.onerror = (ev) => {
        const err = new Error(`export encoder failed: ${ev.message || "unknown error"}`);
        for (const q of waiting.values()) for (const w of q) w.reject(err);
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

function send(msg: ToEncoder, transfer: Transferable[] = []): Promise<FromEncoder> {
  const w = getWorker();
  if (!w) {
    const [reply] = encode(msg, local);
    return reply.op === "error" ? Promise.reject(new Error(reply.message)) : Promise.resolve(reply);
  }
  return new Promise((resolve, reject) => {
    const q = waiting.get(msg.id) ?? [];
    q.push({ resolve, reject });
    waiting.set(msg.id, q);
    w.postMessage(msg, transfer);
  });
}

/** zlib stream of the RGB bytes of RGBA pixels (PDF FlateDecode image). The input is moved to the worker. */
export async function flateRgb(rgba: Uint8ClampedArray | Uint8Array): Promise<Uint8Array> {
  const r = await send({ op: "flate", id: nextId++, rgba }, [rgba.buffer]);
  return (r as Extract<FromEncoder, { op: "flate" }>).data;
}

/** A PNG made in the worker, rows sent slice by slice. */
export class PngSink {
  private id = nextId++;
  private inflight: Promise<unknown>[] = [];
  private started: Promise<unknown>;
  constructor(width: number, height: number, alpha: boolean) {
    this.started = send({ op: "pngStart", id: this.id, width, height, alpha });
  }
  /** Moves `rgba` (width x rows x 4 bytes) to the worker; waits while 4 slices are still being compressed. */
  async addRows(rgba: Uint8ClampedArray | Uint8Array, rows: number): Promise<void> {
    await this.started;
    const p = send({ op: "pngRows", id: this.id, rgba, rows }, [rgba.buffer]);
    p.catch(() => undefined); // reported by the await below or by finish()
    this.inflight.push(p);
    if (this.inflight.length >= 4) await this.inflight.shift();
  }
  /** Export cancelled: the worker forgets the half-made image. */
  drop(): void {
    void send({ op: "pngDrop", id: this.id }).catch(() => undefined);
  }
  async finish(): Promise<Uint8Array[]> {
    await this.started;
    await Promise.all(this.inflight);
    const r = await send({ op: "pngFinish", id: this.id });
    return (r as Extract<FromEncoder, { op: "pngFinish" }>).chunks;
  }
}
