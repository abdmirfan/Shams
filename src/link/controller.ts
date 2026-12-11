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
 * - The model on screen is never replaced while an analysis runs: the
 *   update waits, and "Update now" is offered once the analysis is done.
 *   Updates also wait for "Update now" when "Update automatically" is off
 *   or the linked model is large (AUTO_MAX_TRIANGLES).
 * - Cancelling an update pauses following until "Update now".
 * - Every start of the link has its own epoch: revisions start again at 1,
 *   so a new epoch means "nothing of this run is on screen yet".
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
  importLinked(file: File, opts: { carry: LinkCarry | null; keepView: boolean }): Promise<{ ok: boolean; cancelled?: boolean; held?: boolean; error?: string }>;
  /** An import or a project open is running. */
  busy(): boolean;
  /**
   * An analysis (sun hours, radiation, an analysis panel) is running on the model on screen. The
   * model is then not replaced; importLinked also refuses to swap it in ({ held: true }) when one
   * started while the update was being read.
   */
  analysisRunning?(): boolean;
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

/**
 * Above this many triangles an update replacing the model on screen waits for "Update now":
 * each update is a full import (docs/live-link.md section 9). A first load with nothing open
 * is not held.
 */
export const AUTO_MAX_TRIANGLES = 1_000_000;

/** Why an update waits: an analysis runs, "Update automatically" is off, or the model is large. */
export type LinkHold = "analysis" | "manual" | "large";

const AUTO_KEY = "noor.link.auto";

function readAuto(): boolean {
  try {
    return globalThis.localStorage?.getItem(AUTO_KEY) !== "0";
  } catch {
    return true;
  }
}

export class LinkController {
  status: LinkStatus = STOPPED;
  /** Revision on screen (of the current epoch; 0 = one from an earlier start), the root it was loaded into, and its source. */
  private shown: { revision: number; root: THREE.Object3D; source: string } | null = null;
  /** Epoch of the last running status (0 before the first). */
  private epoch = 0;
  loading = false;
  paused = false;
  /** Why the newest revision is not loaded by itself (null when nothing waits for that). */
  held: LinkHold | null = null;
  /** "Update automatically" (kept in localStorage). */
  auto = readAuto();
  /** The page's own error, in the UI language (a failed start, a failed update). */
  error: string | null = null;
  private forced = false;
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
      const msg = e instanceof Error ? e.message : String(e);
      console.error("live link did not start:", msg);
      // The server's messages are English, for the log; the user gets them in the UI language.
      this.error = msg.startsWith("noFreePort") ? t().link.noFreePort : t().link.startFailed;
      this.host.changed();
    }
  }

  async stop() {
    this.abort?.abort();
    try {
      this.onStatus(await stopLink());
    } catch { /* already stopped */ }
  }

  /** An analysis runs on the model on screen (the update waits for it). */
  get analysisRunning(): boolean {
    return !!this.host.model() && !!this.host.analysisRunning?.();
  }

  /** "Update automatically" on or off. Turning it on loads a waiting update. */
  setAuto(on: boolean) {
    this.auto = on;
    try {
      globalThis.localStorage?.setItem(AUTO_KEY, on ? "1" : "0");
    } catch { /* private mode: for this session only */ }
    if (on && this.held === "manual") this.held = null;
    this.consider(0);
    this.host.changed();
  }

  /** "Load linked model" / "Update now": loads the newest revision and follows again (not while an analysis runs). */
  loadNow() {
    this.paused = false;
    this.held = null;
    this.forced = true;
    this.schedule(0);
  }

  onStatus(s: LinkStatus) {
    // A status of an earlier start arriving late (after Stop, or after a quick Stop then Start):
    // it would show a dead link code. Epochs grow with each start (re-review N3).
    if (s.running && s.epoch && this.epoch && s.epoch < this.epoch) return;
    if (s.epoch && s.epoch !== this.epoch) {
      // A new start of the link: its revisions count from 1 again. What is on screen came from
      // an earlier run, so any revision of this one is newer; the root is kept, so the same
      // document keeps its settings. A pause or hold from the earlier run does not carry over.
      if (this.epoch && this.shown) this.shown = { ...this.shown, revision: 0 };
      if (this.epoch) {
        this.paused = false;
        this.held = null;
        this.error = null;
      }
      this.epoch = s.epoch;
    }
    this.status = s;
    this.consider(SETTLE_MS);
    this.host.changed();
  }

  /** A revision should be on screen that is not: the linked model is followed and newer, or nothing is open. */
  private wanted(): boolean {
    const s = this.status;
    if (!s.running || s.revision <= 0) return false;
    if (this.following) return s.revision > (this.shown?.revision ?? 0);
    return !this.host.model() && !this.shown;
  }

  /** Why an automatic update must wait now (null: it may load). Nothing on screen: nothing to protect. */
  private holdReason(): LinkHold | null {
    if (!this.host.model()) return null;
    if (this.host.analysisRunning?.()) return "analysis";
    if (!this.auto) return "manual";
    if (this.status.triangles > AUTO_MAX_TRIANGLES) return "large";
    return null;
  }

  /** Loads the newest revision if it is wanted and nothing holds it. */
  private consider(ms: number) {
    if (this.paused) return;
    if (!this.wanted()) {
      this.held = null;
      return;
    }
    const why = this.holdReason();
    this.held = why;
    if (!why) this.schedule(ms);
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
    const forced = this.forced;
    this.forced = false;
    // Checked again here: an analysis may have started, or the setting changed, since the status.
    const why = forced ? (this.analysisRunning ? "analysis" : null) : this.holdReason();
    if (why) {
      this.held = why;
      this.host.changed();
      return;
    }
    this.held = null;
    const epoch = this.epoch;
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
      // The linked model on screen, from the same program: keep the user's settings and the view.
      // Keyed on what was loaded, not the file name, so Save As or saving an untitled document
      // in the CAD program keeps them too.
      const same = !!prev && !!this.shown && this.shown.root === prev.root && this.shown.source === this.status.source;
      let captured: CarriedSettings | null = null;
      const carry: LinkCarry | null = same
        ? {
            capture: (root) => { captured = captureSettings(root); },
            apply: (root) => { if (captured) this.lastCarry = applySettings(root, captured); },
          }
        : null;
      this.lastCarry = null;
      const source = this.status.source;
      const r = await this.host.importLinked(snap.file, { carry, keepView: same });
      const now = this.host.model();
      // A snapshot read before a restart of the link belongs to the earlier run: revision 0.
      if (r.ok && now) this.shown = { revision: this.epoch === epoch ? snap.revision : 0, root: now.root, source };
      else if (r.held) this.held = "analysis";
      else if (r.cancelled) cancelled = true;
      else this.error = r.error ?? T.failed;
    } catch (e) {
      if ((e as Error)?.name === "AbortError" || abort.signal.aborted) cancelled = true;
      else {
        console.error("live link update failed", e);
        this.error = T.failed;
      }
    } finally {
      task.done();
      this.loading = false;
      if (this.abort === abort) this.abort = null;
      if (cancelled) this.paused = true;
      // "Update now" pressed during this load: load again if there is something newer to load.
      const forcedAgain = this.again && this.forced;
      this.again = false;
      this.forced = false;
      if (!this.paused && !this.error && !this.held) {
        if (forcedAgain && (!this.following || this.status.revision > (this.shown?.revision ?? 0))) {
          this.forced = true;
          this.schedule(SETTLE_MS);
        } else this.consider(SETTLE_MS);
      }
      this.host.changed();
    }
  }
}
