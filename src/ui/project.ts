/**
 * Project lifecycle for the app: name and unsaved dot, Save / Save As / Open,
 * the project browser, autosave and crash recovery. The App provides the host
 * hooks (read and apply state, import a model, capture a thumbnail).
 */
import { fmt, lang, t } from "../i18n";
import { Autosaver, endSession, newestAutosave, startSession } from "../project/autosave";
import { cacheNames, toBlob, touchCache, type CachedFile, type ModelBytes } from "../native/modelcache";
import { nativeEntries, readShamsAsync, safeFileName, shamsFiles, ShamsFileError, writeShamsAsync, type BlobFile, type ProjectState, type ShamsFiles } from "../project/format";
import { allCached, nativeProjects, readProjectNative, writeProjectNative, type NativeProjectWrite } from "../project/nativefile";
import { CoreError } from "../native/core";
import type { ZipLane } from "../project/zip";
import { startTask } from "./progress";
import { getStorage, recentThumbnail, isTauri, type ProjectBody, type RecentEntry, type SaveResult } from "../project/storage";
import { SITES } from "../site";
import { h } from "./dom";
import { Home } from "./home";

export interface ProjectHost {
  /** Current settings. Name and times are filled in by the controller. */
  getProjectState(): ProjectState;
  applyProjectState(s: ProjectState): void;
  /** The model file from the last import. */
  lastModel: KeptModel | null;
  captureThumbnail(): Promise<Uint8Array | null>;
  /**
   * Imports model bytes like a dropped file, without touching the scene: the current project stays
   * as it is until `commit()` (a cancelled or failed import changes nothing).
   */
  prepareModel(name: string, data: ModelBytes | Uint8Array, companions?: { name: string; data: ModelBytes | Uint8Array }[], parse?: { ifcIncludeServices?: boolean }): Promise<PreparedModel>;
  /** Back to an empty scene with default settings. */
  resetProject(): void;
  pickModelFile(): void;
}

/**
 * The model of the last import, as saving needs it: in memory, or (opened from disk in the
 * desktop app) a reference to its copy in the model cache, read back when a project is written.
 */
export interface KeptModel {
  name: string;
  data: ModelBytes;
  companions?: { name: string; data: ModelBytes }[];
}

/** The kept model as Blobs for the zip worker (a cache copy is read back in pieces). */
async function modelForZip(m: KeptModel | null, signal?: AbortSignal): Promise<{ data: Blob | null; companions: BlobFile[] | undefined }> {
  if (!m) return { data: null, companions: undefined };
  const companions = m.companions ? await Promise.all(m.companions.map(async (c) => ({ name: c.name, data: await toBlob(c.data, signal) }))) : undefined;
  return { data: await toBlob(m.data, signal), companions };
}

/**
 * Deflate level of the model in projects the core writes. Measured on a
 * 241 MB OBJ: level 6 took 5.6 s for 50 MB, level 3 1.6 s for 53 MB, level 1
 * 1.0 s for 82 MB. Saves use 3 (a 2 GB model in ~15 s instead of ~50 s, 6 %
 * larger); autosaves, every few minutes and up to ten kept, use 1.
 */
const MODEL_LEVEL: Record<ZipLane, number> = { user: 3, autosave: 1 };

/**
 * The project file for `state`: with the desktop app's core and a model in the
 * model cache (or none), a write the core does from the cache (nothing of the
 * model passes through the page); otherwise the zip worker's bytes.
 */
async function projectBody(native: boolean, state: ProjectState, thumb: Uint8Array | null, kept: KeptModel | null, lane: ZipLane, signal?: AbortSignal, onProgress?: (f: number | null) => void): Promise<ProjectBody> {
  if (native && allCached(kept?.data, kept?.companions)) {
    const entries = nativeEntries(state, (kept?.data as CachedFile | undefined) ?? null, thumb, (kept?.companions ?? []) as { name: string; data: CachedFile }[], MODEL_LEVEL[lane]);
    const w: NativeProjectWrite = { native: true, write: (kind, path) => writeProjectNative(kind, path, entries, { signal, onProgress }) };
    return w;
  }
  const m = await modelForZip(kept, signal);
  return writeShamsAsync(state, m.data, thumb, m.companions, signal, lane);
}

/** A native open error as the open flow reports it: a damaged file is a ShamsFileError. */
function openError(e: unknown): unknown {
  if (e instanceof CoreError && e.code === "notZip") return new ShamsFileError("notZip", e.message);
  return e;
}

/**
 * The user's words for an error the core answers a project write or read with
 * (projectio.rs), or null for one without its own message (shown as it is).
 */
export function coreErrorText(e: unknown): string | null {
  if (!(e instanceof CoreError)) return null;
  const T = t().project.core;
  switch (e.code) {
    case "diskFull": {
      const gb = Number(e.params.gb);
      if (!(gb > 0)) return T.diskFullAny;
      return fmt(e.params.drive === "data" ? T.diskFullData : T.diskFullProject, { gb: gb.toFixed(1) });
    }
    case "notAllowed": return T.notAllowed;
    case "refused": return T.refused;
    case "workingCopy": return Number(e.params.damaged) ? T.workingCopyDamaged : T.workingCopyGone;
    // The system's own words (in the language Windows is set to) inside a sentence in Noor's (review S6).
    case "io": return fmt(T.io, { e: e.message });
    default: return null;
  }
}

const errorText = (e: unknown) => coreErrorText(e) ?? (e instanceof Error ? e.message : String(e));

/** A model imported for a project being opened, not yet in the scene. */
/** `errorText`, when given, re-reads the message in the current language (shown again after a language switch). */
export type PreparedModel = { ok: true; commit(): void } | { ok: false; cancelled: boolean; error: string; errorText?: () => string };

const baseName = (file: string) => file.replace(/\.[^.]+$/, "");

export class ProjectController {
  private storage = getStorage();
  private name = "";
  private created = new Date().toISOString();
  private ref: SaveResult | null = null;
  private dirty = false;
  private savedFp = "";
  private lastSeenFp = "";
  readonly home: Home;
  private autosaver: Autosaver;
  private chip = h("span", { class: "proj-name" });
  private busy = false;
  /** Projects are written and read by the native core (desktop app with the core on). */
  private native: Promise<boolean>;

  constructor(private host: ProjectHost, root: HTMLElement) {
    this.native = this.storage.native ? nativeProjects() : Promise.resolve(false);
    this.home = new Home(
      this.storage,
      {
        newProject: () => this.newProject(),
        openProject: () => void this.openProject(),
        openModel: () => this.host.pickModelFile(),
        openRecent: (e) => void this.openEntry(e),
      },
      () => true,
    );
    root.append(this.home.el);
    this.autosaver = new Autosaver({
      storage: this.storage,
      fingerprint: () => this.fingerprint(),
      snapshot: () => this.snapshot(),
      // While Save or Open runs, wait: the autosave would zip the same big model a second time, or
      // write the half-opened project (re-review R4).
      isBusy: () => this.busy,
      // Non-blocking notice (EN + AR), once per run of failures: crash recovery has stopped.
      onError: (e) => this.toast(fmt(t().project.autosaveFailed, { e: errorText(e) }), true),
    });
    window.addEventListener("keydown", (e) => this.onKey(e));
  }

  private async touchModel() {
    const m = this.host.lastModel;
    if (m) await touchCache(cacheNames(m.data, m.companions)).catch(() => []);
  }

  /** Call once, after the App finished building its UI. */
  async start() {
    // Desktop: the clean-close flag is cleared only by the close handler below, after the
    // recovery copy is on disk (WebView2 may fire beforeunload even when that failed).
    const crashed = startSession(isTauri() ? { addEventListener: () => {} } : window);
    this.savedFp = this.lastSeenFp = this.fingerprint();
    this.autosaver.markClean();
    this.autosaver.start();
    setInterval(() => this.poll(), 1000);
    // Desktop: the model's working copy is marked as used every hour, so another Noor window
    // starting up never prunes it while this one may still save from it.
    if (isTauri()) setInterval(() => void this.touchModel(), 3600_000);
    this.refreshChip();
    await this.home.show();
    // WebView2 does not reliably fire beforeunload when the window closes, so
    // in the desktop app: last autosave + clean-close flag on the close request.
    if (isTauri()) {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().onCloseRequested(async () => {
        // A Save in progress finishes first (closing mid-write would leave a big temporary file
        // beside the project); then the recovery copy of unsaved changes. With a big model that
        // can take a while, so a card says so. Only when it is on disk is this a clean close;
        // otherwise the next start offers the newest recovery copy.
        const card = this.saving || this.dirty ? startTask(t().project.closing) : null;
        try {
          if (this.saving) await this.saving.catch(() => undefined);
          const ok = await Promise.race([this.autosaver.settle(), new Promise<boolean>((r) => setTimeout(() => r(false), 60_000))]);
          if (ok) endSession();
        } finally {
          card?.done();
        }
      });
      // Opened by double-clicking a .noor file in Explorer: open that project.
      const { invoke } = await import("@tauri-apps/api/core");
      const file = await invoke<string | null>("launch_file").catch(() => null);
      if (file) {
        const fileName = file.split(/[\\/]/).pop() ?? file;
        const parsed = await this.openEntry({ id: file, path: file, name: baseName(fileName), city: "", siteId: "", modified: new Date().toISOString(), autosave: false });
        if (parsed) await this.rememberOpened(file, file, parsed);
        return;
      }
    }
    if (crashed) {
      const latest = await newestAutosave(this.storage).catch(() => null);
      // Offer it only if it is newer than the saved project of the same name.
      const saved = latest ? (await this.storage.listRecent().catch(() => [])).find((e) => !e.autosave && e.name === latest.name) : undefined;
      if (latest && !(saved && saved.modified.localeCompare(latest.modified) >= 0)) this.offerRestore(latest);
    }
  }

  // ------------------------------------------------------------ top bar

  get displayName() {
    return this.name || (this.host.lastModel ? baseName(this.host.lastModel.name) : "") || t().project.untitled;
  }

  /** Items for the top bar: the Projects button and the project name chip. */
  topBarItems(): Node[] {
    this.refreshChip();
    return [h("button", { class: "btn", onclick: () => void this.home.show() }, t().home.button), this.chip];
  }

  private chipName = "";

  private refreshChip() {
    this.chipName = this.displayName;
    this.chip.textContent = "";
    this.chip.title = this.dirty ? t().project.unsaved : this.displayName;
    this.chip.append(h("bdi", { class: "nm" }, this.displayName)); // isolated: "01_house.obj" must not reorder in Arabic
    if (this.dirty) this.chip.append(h("span", { class: "dirty-dot", role: "img", "aria-label": t().project.unsaved }));
  }

  // ------------------------------------------------------------ state

  private stateNow(): ProjectState {
    const s = this.host.getProjectState();
    const m = this.host.lastModel;
    s.name = this.displayName;
    s.created = this.created;
    s.modified = new Date().toISOString();
    if (m) s.modelName = m.name;
    else delete s.modelName;
    return s;
  }

  /** Changes whenever something worth saving changes. The camera and clock time stamps are left out. */
  private fingerprint(): string {
    const { camera: _c, modified: _m, created: _cr, name: _n, ...rest } = this.host.getProjectState();
    const m = this.host.lastModel;
    return JSON.stringify([rest, m ? [m.name, m.data.size] : null]);
  }

  private poll() {
    const fp = this.fingerprint();
    if (fp !== this.lastSeenFp) {
      this.lastSeenFp = fp;
      this.autosaver.notifyChange();
    }
    const dirty = fp !== this.savedFp;
    // Also refresh when the name changes (e.g. a new model in an unsaved project).
    if (dirty !== this.dirty || this.chipName !== this.displayName) {
      this.dirty = dirty;
      this.refreshChip();
    }
  }

  private city(s: ProjectState) {
    return SITES.find((x) => x.id === s.site.id)?.name[lang()] ?? `${s.site.lat.toFixed(2)}, ${s.site.lon.toFixed(2)}`;
  }

  private async snapshot() {
    const state = this.stateNow();
    const thumb = await this.host.captureThumbnail();
    // Its own zip worker: cancelling a Save or Open never ends an autosave (re-review R4).
    const bytes = await projectBody(await this.native, state, thumb, this.host.lastModel, "autosave");
    return {
      name: safeFileName(state.name),
      bytes,
      meta: { name: state.name, city: this.city(state), siteId: state.site.id, modified: state.modified, thumbnail: await recentThumbnail(thumb) },
    };
  }

  // ------------------------------------------------------------ save

  /** The user's Save in progress (closing the app waits for it). */
  private saving: Promise<void> | null = null;

  async save(asNew: boolean) {
    if (this.busy) return;
    const run = this.saveNow(asNew);
    this.saving = run;
    try {
      await run;
    } finally {
      if (this.saving === run) this.saving = null;
    }
  }

  private async saveNow(asNew: boolean) {
    this.busy = true;
    const T = t();
    try {
      const fp = this.fingerprint();
      const state = this.stateNow();
      const thumb = await this.host.captureThumbnail();
      const kept = this.host.lastModel;
      let written: ProjectState = state;
      const ctrl = new AbortController();
      const native = await this.native;
      let task: ReturnType<typeof startTask> | null = null;
      const res = await this.storage.save(
        (name) => {
          written = { ...state, name };
          // Compressed in workers, or written by the core from the model cache; the card shows
          // while it runs (seconds to minutes with a big embedded model). Cancel ends the zip
          // worker or the core's write; nothing is written over the file (atomic writes).
          task = startTask(T.tasks.saveProject, { onCancel: () => ctrl.abort() });
          task.update(T.tasks.stageCompress, null);
          return projectBody(native, written, thumb, kept, "user", ctrl.signal, (f) => task?.update(T.tasks.stageCompress, f));
        },
        safeFileName(state.name),
        { target: asNew ? null : this.ref?.id ?? null, dialogTitle: T.project.saveDialog, namePrompt: T.project.namePrompt },
      ).finally(() => (task as ReturnType<typeof startTask> | null)?.done());
      if (!res) return;
      this.ref = res;
      this.name = res.name;
      this.savedFp = fp;
      this.dirty = this.fingerprint() !== fp;
      this.autosaver.markClean();
      this.refreshChip();
      await this.storage.upsertRecent({
        id: res.id, path: res.path, name: res.name, city: this.city(state), siteId: state.site.id, modified: written.modified, autosave: false,
        thumbnail: await recentThumbnail(thumb),
      });
      this.toast(T.project.saved);
    } catch (e) {
      if ((e as Error)?.name === "AbortError") this.toast(T.project.saveCancelled);
      else this.toast(fmt(T.project.saveFailed, { e: errorText(e) }), true);
    } finally {
      this.busy = false;
    }
  }

  // ------------------------------------------------------------ open

  async openProject() {
    try {
      if ((await this.native) && this.storage.pickPath) {
        const p = await this.storage.pickPath({ dialogTitle: t().project.openDialog });
        if (!p) return;
        const parsed = await this.openParts(this.nativeParse(p.path), { id: p.id, path: p.path, fileName: p.fileName, name: baseName(p.fileName) });
        if (parsed) await this.rememberOpened(p.id, p.path, parsed);
        return;
      }
      const picked = await this.storage.pickAndRead({ dialogTitle: t().project.openDialog });
      if (!picked) return;
      const parsed = await this.openBytes(picked.bytes, { id: picked.id, path: picked.path, fileName: picked.fileName, name: baseName(picked.fileName) });
      if (parsed) await this.rememberOpened(picked.id, picked.path, parsed);
    } catch (e) {
      this.home.setNote(fmt(t().home.openFailed, { e: errorText(e) }));
    }
  }

  /** Opens a recent entry; returns what was opened (null if it failed). */
  async openEntry(entry: RecentEntry): Promise<ShamsFiles | null> {
    try {
      // An autosave opens as an unsaved copy; a normal project keeps its file.
      const ref = entry.autosave ? null : { id: entry.id, path: entry.path, fileName: entry.name, name: entry.name };
      if (await this.native) return await this.openParts(this.nativeParse(entry.id), ref, entry.autosave);
      const bytes = await this.storage.read(entry.id);
      return await this.openBytes(bytes, ref, entry.autosave);
    } catch (e) {
      this.home.setNote(fmt(t().home.openFailed, { e: errorText(e) }));
      return null;
    }
  }

  /** Adds an opened project to the recent list (from the parts already read: no second unzip). */
  private async rememberOpened(id: string, path: string | undefined, r: ShamsFiles) {
    try {
      await this.storage.upsertRecent({ id, path, name: this.name, city: this.city(r.state), siteId: r.state.site.id, modified: r.state.modified, autosave: false, thumbnail: await recentThumbnail(r.thumbnail) });
    } catch { /* already reported */ }
  }

  /**
   * Loads a project file into the app. Returns what was read, or null if it could not be opened.
   * `bytes` is handed to the zip worker (detached afterwards).
   *
   * All or nothing (re-review R2): the file is unzipped and its model imported while the current
   * project stays on screen and untouched. Only when both have worked is the current project
   * replaced. A Cancel (on the unzip or on the model import card) or a model that cannot be imported
   * abandons the whole open: the previous project, its model and the file it is saved in stay as
   * they were, so a following Ctrl+S can never write a project without its model over the file.
   */
  private openBytes(bytes: Uint8Array, ref: SaveResult | null, keepDirty = false): Promise<ShamsFiles | null> {
    return this.openParts((signal) => readShamsAsync(bytes, signal), ref, keepDirty);
  }

  /** Reading a project file with the core: the model and companions are unpacked into the model cache. */
  private nativeParse(path: string): (signal: AbortSignal, onProgress: (f: number | null) => void) => Promise<ShamsFiles> {
    return (signal, onProgress) =>
      readProjectNative(path, { signal, onProgress }).then((p) => shamsFiles(p.small, p.cached), (e) => Promise.reject(openError(e)));
  }

  private async openParts(parse: (signal: AbortSignal, onProgress: (f: number | null) => void) => Promise<ShamsFiles>, ref: SaveResult | null, keepDirty = false): Promise<ShamsFiles | null> {
    if (this.busy) return null; // a Save or another Open is running
    this.busy = true;
    try {
      return await this.openNow(parse, ref, keepDirty);
    } finally {
      this.busy = false;
    }
  }

  private async openNow(parse: (signal: AbortSignal, onProgress: (f: number | null) => void) => Promise<ShamsFiles>, ref: SaveResult | null, keepDirty: boolean): Promise<ShamsFiles | null> {
    const T = t();
    let parsed;
    const ctrl = new AbortController();
    const task = startTask(T.tasks.openProject, { onCancel: () => ctrl.abort() });
    task.update(T.tasks.stageUnpack, null);
    try {
      parsed = await parse(ctrl.signal, (f) => task.update(T.tasks.stageUnpack, f));
    } catch (e) {
      task.done();
      if ((e as Error)?.name === "AbortError") {
        this.toast(T.project.openCancelled); // the open project stays as it was
        return null;
      }
      // A damaged file says so; anything else (out of memory, a crashed worker) is shown as it is.
      const msg = e instanceof ShamsFileError
        ? fmt(T.project.errors[e.code], { e: e.message })
        : coreErrorText(e) ?? fmt(T.project.openError, { e: e instanceof Error ? e.message : String(e) });
      this.home.setNote(fmt(T.home.openFailed, { e: msg }));
      if (!this.home.isOpen) this.toast(msg, true);
      return null;
    }
    task.done(); // the model import shows its own card (with Cancel)
    let model: PreparedModel | null = null;
    if (parsed.model && parsed.modelName) {
      model = await this.host.prepareModel(parsed.modelName, parsed.model, parsed.companions, parsed.state.importOptions);
      if (!model.ok) {
        if (model.cancelled) this.toast(T.project.openCancelled);
        else {
          const msg = fmt(T.project.openModelFailed, { e: model.error });
          this.home.setNote(fmt(T.home.openFailed, { e: msg }));
          if (!this.home.isOpen) this.toast(msg, true);
        }
        return null;
      }
    }
    // Keep a recovery copy of unsaved changes before they are replaced, then stop autosaving
    // until the new project is in.
    await this.flushShown(true);
    this.autosaver.paused = true;
    try {
      this.host.resetProject();
      if (model?.ok) model.commit();
      this.host.applyProjectState(parsed.state);
    } finally {
      this.autosaver.paused = false;
    }
    this.name = parsed.state.name;
    this.created = parsed.state.created;
    this.ref = ref;
    this.savedFp = this.lastSeenFp = this.fingerprint();
    this.dirty = keepDirty;
    if (keepDirty) this.savedFp = "";
    this.autosaver.markClean();
    this.refreshChip();
    this.home.hide();
    if (!parsed.model) this.toast(T.project.modelMissing);
    else this.toast(keepDirty ? T.project.restored : fmt(T.project.opened, { name: this.name }));
    return parsed;
  }

  /** The recovery copy of unsaved changes, with a card while it is written (seconds with a big model; review N10). */
  private async flushShown(force?: boolean) {
    const card = this.dirty ? startTask(t().project.keeping) : null;
    try {
      await this.autosaver.flush(force);
    } finally {
      card?.done();
    }
  }

  async newProject() {
    await this.flushShown(); // recovery copy of unsaved changes
    this.host.resetProject();
    this.name = "";
    this.created = new Date().toISOString();
    this.ref = null;
    this.savedFp = this.lastSeenFp = this.fingerprint();
    this.dirty = false;
    this.autosaver.markClean();
    this.refreshChip();
  }

  // ------------------------------------------------------------ recovery and UI bits

  private offerRestore(entry: RecentEntry) {
    const T = t();
    const when = new Date(entry.modified).toLocaleString(lang() === "ar" ? "ar-IQ" : undefined, { dateStyle: "medium", timeStyle: "short" });
    const box = h("div", { class: "restore", role: "alertdialog", "aria-label": T.project.restoreTitle },
      h("b", {}, T.project.restoreTitle),
      h("span", {}, fmt(T.project.restoreText, { name: entry.name, d: when })),
      h("div", { class: "row" },
        h("button", { class: "btn", onclick: () => box.remove() }, T.project.discard),
        h("button", { class: "btn primary", onclick: async () => { box.remove(); await this.openEntry(entry); } }, T.project.restore),
      ),
    );
    document.body.append(box);
    (box.querySelector(".primary") as HTMLElement).focus();
  }

  toast(text: string, isError = false) {
    const el = h("div", { class: `toast${isError ? " error-toast" : ""}`, role: "status" }, text);
    document.body.append(el);
    setTimeout(() => el.remove(), isError ? 6000 : 2500);
  }

  /** Shortcuts bind to physical keys (event.code), so they work on an Arabic layout too. */
  private onKey(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.code === "KeyS") {
      e.preventDefault();
      void this.save(e.shiftKey);
    } else if (e.code === "KeyO" && !e.shiftKey) {
      e.preventDefault();
      void this.openProject();
    }
  }
}
