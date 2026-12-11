/**
 * Reads EnergyPlus results (noor-series.bin) into an EnergyResult in a worker:
 * a model with hundreds of rooms and windows has tens of millions of hourly
 * values, too much for the UI thread (standing no-freeze rule). The series
 * bytes are moved to the worker and the result's arrays moved back, never
 * copied. Without Web Workers (Node tests) it runs in place after one yield.
 */
import { buildResult, decodeSeries, type BuildInput } from "./read-results";
import type { EnergyResult } from "./results";

export type ResultJob = Omit<BuildInput, "series"> & { bytes: Uint8Array };

export function runResultJob(job: ResultJob): EnergyResult {
  const { bytes, ...rest } = job;
  return buildResult({ ...rest, series: decodeSeries(bytes) });
}

/** Buffers of every typed array in the result (to move them back without copying). */
export function resultBuffers(r: EnergyResult): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  const add = (v: unknown) => { if (ArrayBuffer.isView(v) && v.buffer instanceof ArrayBuffer) out.add(v.buffer); };
  for (const z of r.zones) for (const v of Object.values(z)) add(v);
  for (const w of r.windows) for (const v of Object.values(w)) add(v);
  add(r.outdoor.dryBulb); add(r.outdoor.runningMean);
  return [...out];
}

const abortError = () => new DOMException("Cancelled.", "AbortError");

export function buildResultOffThread(job: ResultJob, signal?: AbortSignal): Promise<EnergyResult> {
  if (signal?.aborted) return Promise.reject(abortError());
  if (typeof Worker === "undefined") {
    return new Promise((resolve, reject) => setTimeout(() => {
      if (signal?.aborted) return reject(abortError());
      try { resolve(runResultJob(job)); } catch (e) { reject(e as Error); }
    }, 0));
  }
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./result-worker.ts", import.meta.url), { type: "module", name: "noor-energy-results" });
    const done = () => { w.terminate(); signal?.removeEventListener("abort", onAbort); };
    const onAbort = () => { done(); reject(abortError()); };
    signal?.addEventListener("abort", onAbort, { once: true });
    w.onmessage = (ev: MessageEvent<{ result?: EnergyResult; error?: string }>) => {
      done();
      if (ev.data.result) resolve(ev.data.result); else reject(new Error(ev.data.error ?? "Reading the EnergyPlus results failed."));
    };
    w.onerror = (ev) => { done(); reject(new Error(ev.message || "Reading the EnergyPlus results failed.")); };
    // The availability array is the caller's: copied, not moved.
    const own = job.bytes.byteOffset === 0 && job.bytes.byteLength === job.bytes.buffer.byteLength && job.bytes.buffer instanceof ArrayBuffer;
    w.postMessage(job, own ? [job.bytes.buffer as ArrayBuffer] : []);
  });
}
