/**
 * Autosave and crash recovery.
 * Every 2 minutes, and 5 s after any change to the project, the current project is
 * written as `<name>.autosave.noor` (a recovery copy; never over the user's file).
 * Nothing is written when nothing changed. At most 10 autosaves are kept (the storage prunes).
 */
import type { ProjectStorage, RecentEntry } from "./storage";

export const AUTOSAVE_INTERVAL_MS = 2 * 60_000;
export const AUTOSAVE_DEBOUNCE_MS = 5_000;
const RUNNING_KEY = "shams.running";

export interface AutosaveSnapshot {
  /** Used for the file name. */
  name: string;
  bytes: Uint8Array;
  meta: Omit<RecentEntry, "id" | "autosave" | "path">;
}

export interface AutosaveHost {
  storage: ProjectStorage;
  /** Cheap string that changes when the project changes (without the modified time). */
  fingerprint(): string;
  /** Builds the file. Null when there is nothing to save. */
  snapshot(): Promise<AutosaveSnapshot | null>;
  /**
   * Told about the first failure of a run of failures (not on every tick), so the user learns
   * that crash recovery has stopped; told again only after an autosave has worked in between.
   */
  onError?(e: unknown): void;
}

export class Autosaver {
  private last: string;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  /** True after a failed write, until one works again (one notice per run of failures). */
  failing = false;
  /** While true (e.g. a project is being opened) nothing is written. */
  paused = false;

  constructor(private host: AutosaveHost, private intervalMs = AUTOSAVE_INTERVAL_MS, private debounceMs = AUTOSAVE_DEBOUNCE_MS) {
    this.last = host.fingerprint();
  }

  start() {
    this.stop();
    this.interval = setInterval(() => void this.flush(), this.intervalMs);
  }
  stop() {
    if (this.interval) clearInterval(this.interval);
    if (this.timer) clearTimeout(this.timer);
    this.interval = this.timer = null;
  }

  /** The project is now as saved or freshly opened: nothing to autosave until it changes. */
  markClean() {
    this.last = this.host.fingerprint();
  }

  /** Call after any change; writes 5 s later (restarts the wait on further changes). */
  notifyChange() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.debounceMs);
  }

  /** Writes now if something changed since the last write. Returns true if it wrote. */
  async flush(): Promise<boolean> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.busy || this.paused) return false;
    const fp = this.host.fingerprint();
    if (fp === this.last) return false;
    this.busy = true;
    try {
      const snap = await this.host.snapshot();
      if (!snap) return false;
      await this.host.storage.writeAutosave(snap.name, snap.bytes, snap.meta);
      this.last = fp;
      this.failing = false;
      return true;
    } catch (e) {
      console.warn("autosave failed", e);
      if (!this.failing) {
        this.failing = true;
        try { this.host.onError?.(e); } catch { /* a notice must never break the autosaver */ }
      }
      return false;
    } finally {
      this.busy = false;
    }
  }
}

/**
 * Crash detection: the flag is set on start and cleared on a clean close.
 * Returns true if the previous session did not close cleanly. Call once at start.
 */
export function startSession(win: Pick<Window, "addEventListener"> = window, store: Pick<Storage, "getItem" | "setItem" | "removeItem"> = localStorage): boolean {
  const crashed = store.getItem(RUNNING_KEY) === "1";
  store.setItem(RUNNING_KEY, "1");
  win.addEventListener("beforeunload", () => store.removeItem(RUNNING_KEY));
  return crashed;
}

/** Marks a clean close (call when the window is closing). */
export function endSession(store: Pick<Storage, "removeItem"> = localStorage) {
  store.removeItem(RUNNING_KEY);
}

/** Newest autosave, if any. */
export async function newestAutosave(storage: ProjectStorage): Promise<RecentEntry | null> {
  return (await storage.listAutosaves())[0] ?? null;
}
