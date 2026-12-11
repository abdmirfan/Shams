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
    if (!this.root) return Promise.reject(new Error("No model is open."));
    let p: Promise<RoomSnapshot>;
    if (this.cached) p = Promise.resolve(this.cached);
    else if (this.running) p = this.running.promise;
    else {
      const ctrl = new AbortController();
      const { input, transfer } = collectRoomInput(this.root, this.kindOf, this.northDeg());
      const promise = makeRoomsOffThread(input, this.opts(), ctrl.signal, transfer).then((r) => {
        const snap: RoomSnapshot = { ...r, version: ++this.version };
        if (this.running?.ctrl === ctrl) { this.running = null; this.cached = snap; this.emit(snap); }
        return snap;
      }, (e) => { if (this.running?.ctrl === ctrl) this.running = null; throw e; });
      this.running = { promise, ctrl };
      p = promise;
    }
    if (!signal) return p;
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new DOMException("Cancelled.", "AbortError"));
      const stop = () => reject(new DOMException("Cancelled.", "AbortError"));
      signal.addEventListener("abort", stop, { once: true });
      p.then((v) => { signal.removeEventListener("abort", stop); resolve(v); }, (e) => { signal.removeEventListener("abort", stop); reject(e); });
    });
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

  private emit(s: RoomSnapshot | null) { for (const f of this.listeners) f(s); }
}
