/**
 * The page's side of the live link (src-tauri/src/link): start and stop the
 * server, its status and `link-status` events, and reading the current
 * model as a .noorlink snapshot in 8 MB pieces (each piece becomes a Blob
 * at once, so the whole snapshot never sits in one JS buffer on this
 * thread). Only in the desktop app: `linkAvailable()` is false in a browser.
 */
import type { Units } from "../import/types";

/** What Noor's link server reports (src-tauri/src/link/server.rs Status). */
export interface LinkStatus {
  running: boolean;
  /** Different for every start of the link: revisions start again at 0 with a new epoch. */
  epoch: number;
  port: number;
  token: string;
  code: string;
  /** The discovery file was written (plugins find Noor without the code). */
  discovery: boolean;
  connected: boolean;
  receiving: boolean;
  revision: number;
  objects: number;
  triangles: number;
  bytes: number;
  layers: number;
  source: string;
  app: string;
  document: string;
  units: Units | "";
  trueNorth?: [number, number];
  lastUpdate: number;
  lastSeen: number;
  /** English detail of the last refused frame (for the log), and its code: badFrame, version, tooBig, internal. */
  lastError: string | null;
  lastErrorCode: string | null;
}

export const STOPPED: LinkStatus = {
  running: false, epoch: 0, port: 0, token: "", code: "", discovery: false, connected: false, receiving: false, revision: 0, objects: 0, triangles: 0, bytes: 0, layers: 0,
  source: "", app: "", document: "", units: "", lastUpdate: 0, lastSeen: 0, lastError: null, lastErrorCode: null,
};

/** Same piece size as the native core's transfers (docs/native-core.md section 2). */
export const PIECE = 8 * 1024 * 1024;

export const linkAvailable = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export const startLink = () => invoke<LinkStatus>("link_start");
export const stopLink = () => invoke<LinkStatus>("link_stop");
export const linkStatus = () => invoke<LinkStatus>("link_status");

/** Calls `f` with every status the server sends; returns the unsubscribe function. */
export async function onLinkStatus(f: (s: LinkStatus) => void): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<LinkStatus>("link-status", (e) => f(e.payload));
}

export interface Snapshot {
  file: File;
  revision: number;
}

/** Raw access to the snapshot commands (tests replace it). */
export interface SnapshotSource {
  open(): Promise<{ id: string; revision: number; length: number; name: string }>;
  read(id: string, offset: number, length: number): Promise<ArrayBuffer>;
  close(id: string): Promise<void>;
}

export const tauriSnapshots: SnapshotSource = {
  open: () => invoke("link_snapshot_open"),
  read: (id, offset, length) => invoke<ArrayBuffer>("link_snapshot_read", { id, offset, length }),
  close: (id) => invoke<void>("link_snapshot_close", { id }).catch(() => {}),
};

/**
 * Reads the current model in pieces into a File named like the snapshot ("House (Rhino
 * link).noorlink"). Rejects with an AbortError when `signal` aborts.
 */
export async function fetchSnapshot(opts: { signal?: AbortSignal; onProgress?: (f: number) => void; source?: SnapshotSource } = {}): Promise<Snapshot> {
  const src = opts.source ?? tauriSnapshots;
  const abortError = () => new DOMException("Live link update cancelled", "AbortError");
  if (opts.signal?.aborted) throw abortError();
  const info = await src.open();
  try {
    const parts: Blob[] = [];
    let o = 0;
    while (o < info.length) {
      if (opts.signal?.aborted) throw abortError();
      const buf = await src.read(info.id, o, Math.min(PIECE, info.length - o));
      if (!buf.byteLength) throw new Error("live link: the snapshot ended early");
      parts.push(new Blob([buf]));
      o += buf.byteLength;
      opts.onProgress?.(o / info.length);
    }
    if (o !== info.length) throw new Error("live link: the snapshot has the wrong length");
    return { file: new File(parts, info.name, { type: "application/octet-stream" }), revision: info.revision };
  } finally {
    void src.close(info.id);
  }
}
