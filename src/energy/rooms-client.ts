/**
 * Runs makeRooms in its own worker so the app never freezes (standing rule:
 * nothing long on the UI thread). One worker per call; aborting the signal
 * terminates it at once and the promise rejects with an AbortError. Where
 * Web Workers do not exist (Node tests) it runs in place after one yield.
 */
import { makeRooms, type RoomInput, type RoomOptions, type RoomResult } from "./rooms";

const abortError = () => new DOMException("Room making was cancelled.", "AbortError");

export function makeRoomsOffThread(input: RoomInput, opts: RoomOptions = {}, signal?: AbortSignal, transfer: ArrayBuffer[] = []): Promise<RoomResult> {
  if (signal?.aborted) return Promise.reject(abortError());
  if (typeof Worker === "undefined") {
    return new Promise((resolve, reject) => setTimeout(() => {
      if (signal?.aborted) return reject(abortError());
      try { resolve(makeRooms(input, opts)); } catch (e) { reject(e as Error); }
    }, 0));
  }
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./rooms-worker.ts", import.meta.url), { type: "module", name: "noor-rooms" });
    const done = () => { w.terminate(); signal?.removeEventListener("abort", onAbort); };
    const onAbort = () => { done(); reject(abortError()); };
    signal?.addEventListener("abort", onAbort, { once: true });
    w.onmessage = (ev: MessageEvent<{ result?: RoomResult; error?: string }>) => {
      done();
      if (ev.data.result) resolve(ev.data.result); else reject(new Error(ev.data.error ?? "Room making failed."));
    };
    w.onerror = (ev) => { done(); reject(new Error(ev.message || "Room making failed.")); };
    w.postMessage({ input, opts }, transfer);
  });
}
