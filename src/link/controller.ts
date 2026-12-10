/**
 * Live link, page side (docs/live-link.md section 7): follows the link
 * server's status and brings each new revision into the scene through the
 * normal import (worker, progress card, Cancel), keeping the user's
 * settings and the view.
 *
 * - The linked model is followed when it is the model on screen (or no
 *   model is open): each new revision is loaded, at most one at a time;
 *   revisions that arrive meanwhile are merged into one more load.
 * - When the user opened another model or a project, updates wait for
 *   "Load linked model".
 * - Cancelling an update pauses following until "Update now".
 */
import type * as THREE from "three";
import { t } from "../i18n";
import type { ImportReport } from "../import/types";
import { startTask } from "../ui/progress";
import { applySettings, captureSettings, type CarriedSettings } from "./carry";
import { fetchSnapshot, linkAvailable, linkStatus, onLinkStatus, startLink, stopLink, STOPPED, type LinkStatus, type SnapshotSource } from "./client";
import { northAngle } from "./format";

/** What the controller needs from the app (App implements it). */
export interface LinkHost {
  /**
   * Imports a snapshot like a dropped file without switching panels. `carry` runs when the new
   * model replaces the old one: capture() before the old one is disposed, apply() once the new
   * one is in. `keepView` keeps the camera (moved with the model) instead of a new view.
   */
  importLinked(file: File, opts: { carry: LinkCarry | null; keepView: boolean }): Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  /** An import or a project open is running. */
  busy(): boolean;
  model(): { root: THREE.Object3D; report: ImportReport } | null;
  north(): number;
  setNorth(deg: number): void;
  /** Something the panel shows changed. */
  changed(): void;
}

export interface LinkCarry {
  capture(root: THREE.Object3D): void;
  apply(root: THREE.Object3D): void;
}

/** Wait after a status before loading: a plugin's commit often comes with a second one right after. */
const SETTLE_MS = 300;

export class LinkController {
  status: LinkStatus = STOPPED;
  /** Revision on screen, and the root it was loaded into. */
  private shown: { revision: number; root: THREE.Object3D } | null = null;
  loading = false;
  paused = false;
  error: string | null = null;
  /** Settings kept / dropped at the last update (shown when something was dropped). */
  lastCarry: { kept: number; dropped: number } | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private abort: AbortController | null = null;
  private unlisten: (() => void) | null = null;

  constructor(private host: LinkHost, private source?: SnapshotSource, readonly available = linkAvailable()) {
    if (!available) return;
    void onLinkStatus((s) => this.onStatus(s)).then((u) => (this.unlisten = u)).catch(() => {});
    void linkStatus().then((s) => this.onStatus(s)).catch(() => {});
  }

  dispose() {
    this.unlisten?.();
    if (this.timer) clearTimeout(this.timer);
  }

  /** The linked model is the one on screen. */
  get following(): boolean {
    const m = this.host.model();
    return !!m && !!this.shown && this.shown.root === m.root;
  }

  /** A received revision is newer than what is on screen (or not on screen at all). */
  get updateWaiting(): boolean {
    return this.status.revision > 0 && (!this.following || this.status.revision > (this.shown?.revision ?? 0));
  }

  /** Noor's north angle from the source's true north, or null. */
  get sourceNorth(): number | null {
    return northAngle(this.status.trueNorth);
  }

  northNow(): number {
    return this.host.north();
  }

  /** Sets Noor's north angle to the source's true north (a button: never automatic). */
  useSourceNorth() {
    const n = this.sourceNorth;
    if (n !== null) this.host.setNorth(n);
    this.host.changed();
  }

  async start() {
    this.error = null;
    try {
      this.onStatus(await startLink());
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.host.changed();
    }
  }

  async stop() {
    this.abort?.abort();
    try {
      this.onStatus(await stopLink());
    } catch { /* already stopped */ }
  }

  /** "Load linked model" / "Update now": loads the newest revision and follows again. */
  loadNow() {
    this.paused = false;
    this.schedule(0);
  }

  onStatus(s: LinkStatus) {
    this.status = s;
    if (s.running && s.revision > 0 && !this.paused) {
      const nothingOpen = !this.host.model();
      if ((this.following && s.revision > (this.shown?.revision ?? 0)) || (nothingOpen && !this.shown)) this.schedule(SETTLE_MS);
    }
    this.host.changed();
  }

  private schedule(ms: number) {
    if (this.loading) {
      this.again = true;
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.load(); }, ms);
  }

  private async load() {
    if (this.loading) { this.again = true; return; }
    if (this.host.busy()) { this.schedule(500); return; } // a file or project is opening: after it
    this.loading = true;
    this.again = false;
    this.error = null;
    this.host.changed();
    const abort = (this.abort = new AbortController());
    const T = t().link;
    const task = startTask(T.receiving, { onCancel: () => abort.abort() });
    task.update(T.receiving, 0);
    let cancelled = false;
    try {
      const snap = await fetchSnapshot({ signal: abort.signal, source: this.source, onProgress: (f) => task.update(T.receiving, f) });
      task.done();
      const prev = this.host.model();
      // Same document from the same program: keep the user's settings and the view.
      const same = !!prev && prev.report.format === "noorlink" && prev.report.fileName === snap.file.name;
      let captured: CarriedSettings | null = null;
      const carry: LinkCarry | null = same
        ? {
            capture: (root) => { captured = captureSettings(root); },
            apply: (root) => { if (captured) this.lastCarry = applySettings(root, captured); },
          }
        : null;
      this.lastCarry = null;
      const r = await this.host.importLinked(snap.file, { carry, keepView: same });
      const now = this.host.model();
      if (r.ok && now) this.shown = { revision: snap.revision, root: now.root };
      else if (r.cancelled) cancelled = true;
      else this.error = r.error ?? T.failed;
    } catch (e) {
      if ((e as Error)?.name === "AbortError" || abort.signal.aborted) cancelled = true;
      else this.error = e instanceof Error ? e.message : String(e);
    } finally {
      task.done();
      this.loading = false;
      if (this.abort === abort) this.abort = null;
      if (cancelled) this.paused = true;
      this.host.changed();
      const newer = this.status.revision > (this.shown?.revision ?? 0);
      if (!this.paused && !this.error && (this.again || (newer && this.following))) this.schedule(SETTLE_MS);
    }
  }
}
