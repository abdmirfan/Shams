/**
 * The one place the app gets rooms from (energy runs, cross-ventilation,
 * daylight per room, reports): rooms, their ids and the issues are made once
 * per model state and shared, so every analysis sees the same rooms.
 *
 * The store runs makeRooms off the UI thread (rooms-client.ts) on the first
 * request and caches the result. It drops the cache when the scene's roles or
 * glass marks change (the import's "rolechange" event on the model root), when
 * another model is loaded (`setRoot`), or when the caller says so
 * (`invalidate`, e.g. room options changed). Listeners hear about each new
 * result, so the issue list is shown once, wherever the UI puts it.
 */
import type * as THREE from "three";
import { collectRoomInput, type KindOf } from "./room-input";
import { makeRoomsOffThread } from "./rooms-client";
import type { RoomOptions, RoomResult } from "./rooms";

export interface RoomSnapshot extends RoomResult {
  /** Increases with every new result; analyses can stamp it and re-run when it changes. */
  version: number;
}

export class RoomStore {
  private root: THREE.Object3D | null = null;
  private cached: RoomSnapshot | null = null;
  private running: { promise: Promise<RoomSnapshot>; ctrl: AbortController } | null = null;
  private version = 0;
  private listeners = new Set<(s: RoomSnapshot | null) => void>();
  private readonly onRoles = () => this.invalidate();

  constructor(private kindOf: KindOf, private northDeg: () => number, private opts: () => RoomOptions = () => ({})) {}

  /** The model whose rooms are made (null: no model). */
  setRoot(root: THREE.Object3D | null) {
    if (root === this.root) return;
    this.root?.removeEventListener("rolechange" as never, this.onRoles);
    this.root = root;
    root?.addEventListener("rolechange" as never, this.onRoles);
    this.invalidate();
  }

  /** The last result, if it is still valid (no work started). */
  current(): RoomSnapshot | null { return this.cached; }

  /**
   * Rooms for the current model state: the cached result, the run already
   * going on, or a new run. `signal` only stops this caller's wait; the run
   * goes on for the others unless the store is invalidated.
   */
  rooms(signal?: AbortSignal): Promise<RoomSnapshot> {
    const p = this.shared();
    if (!signal) return p;
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new DOMException("Cancelled.", "AbortError"));
      const stop = () => reject(new DOMException("Cancelled.", "AbortError"));
      signal.addEventListener("abort", stop, { once: true });
      p.then((v) => { signal.removeEventListener("abort", stop); resolve(v); }, (e) => { signal.removeEventListener("abort", stop); reject(e); });
    });
  }

  /**
   * The cached result or the shared run. A run dropped by `invalidate` (roles changed while it worked)
   * starts again for those waiting on it, so their wait ends with rooms for the new state, not a cancel.
   */
  private shared(): Promise<RoomSnapshot> {
    if (!this.root) return Promise.reject(new Error("No model is open."));
    if (this.cached) return Promise.resolve(this.cached);
    if (!this.running) {
      const ctrl = new AbortController();
      let promise: Promise<RoomSnapshot>;
      try {
        const root = this.root;
        promise = collectRoomInput(root, this.kindOf, this.northDeg(), ctrl.signal)
          .then(({ input, transfer }) => makeRoomsOffThread(input, this.opts(), ctrl.signal, transfer)).then((r) => {
          const snap: RoomSnapshot = { ...r, version: ++this.version };
          if (this.running?.ctrl === ctrl) { this.running = null; this.cached = snap; this.emit(snap); }
          return snap;
        }, (e) => { if (this.running?.ctrl === ctrl) this.running = null; throw e; });
      } catch (e) {
        promise = Promise.reject(e as Error);
      }
      this.running = { promise, ctrl };
    }
    const { promise, ctrl } = this.running;
    return promise.catch((e) => { if (ctrl.signal.aborted) return this.shared(); throw e; });
  }

  /** Forget the rooms (the next request makes them again); a run going on is cancelled. */
  invalidate() {
    this.running?.ctrl.abort();
    this.running = null;
    if (this.cached) { this.cached = null; this.emit(null); }
  }

  /** Called with each new result, and with null when the rooms become out of date. Returns an unsubscribe function. */
  subscribe(fn: (s: RoomSnapshot | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(s: RoomSnapshot | null) {
    // One listener's error must not reject the run for every caller (the result is already cached).
    for (const f of this.listeners) { try { f(s); } catch (e) { console.error("Room listener failed:", e); } }
  }
}
