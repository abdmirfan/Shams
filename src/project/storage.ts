/**
 * Where projects live. One interface, two implementations:
 *  - Tauri: native dialogs, files, autosave folder and recent.json in the app data dir
 *    (official plugins: fs, dialog, opener).
 *  - Browser (dev and tests): IndexedDB holds projects and the recent list; Save also
 *    downloads a .noor file, and Open uses a file input.
 */
import { writeFileAtomic, type InvokeFn } from "./atomic";
import { EXTENSION, LEGACY_EXTENSIONS } from "./format";
import { isNativeWrite, type NativeProjectWrite } from "./nativefile";

/** A project file's contents: its bytes, or (desktop app) a write the native core does at the path given. */
export type ProjectBody = Uint8Array | NativeProjectWrite;

/** The browser storage only takes bytes (the native writer exists only in the desktop app). */
function bytesOnly(b: ProjectBody): Uint8Array {
  if (isNativeWrite(b)) throw new Error("native project writes need the desktop app");
  return b;
}

export interface RecentEntry {
  /** Native: the file path. Browser: a random id. */
  id: string;
  name: string;
  city: string;
  /** Built-in site id, so the city can be shown in the current language. */
  siteId?: string;
  /** ISO time of the last save. */
  modified: string;
  /** PNG data URL (512 x 320). */
  thumbnail?: string;
  autosave: boolean;
  /** Native path, when there is one (enables "Show in folder"). */
  path?: string;
}

export interface SaveResult {
  id: string;
  path?: string;
  /** File name without folder, e.g. "House.noor". */
  fileName: string;
  /** Project name = file name without the extension. */
  name: string;
}

export interface SaveOptions {
  /** Id of the file the project already lives in (Save). Null asks where to save (Save As, first save). */
  target: string | null;
  /** Texts for native dialogs and the browser name prompt. */
  dialogTitle: string;
  namePrompt: string;
}

export interface OpenOptions {
  dialogTitle: string;
}

export interface ProjectStorage {
  readonly native: boolean;
  /**
   * Saves a project. `build(name)` makes the file once the name is known (the user may rename it
   * in the dialog, and the name is stored inside the file). Returns null if the user cancelled.
   */
  save(build: (name: string) => ProjectBody | Promise<ProjectBody>, suggestedName: string, opts: SaveOptions): Promise<SaveResult | null>;
  /** Desktop app: asks the user for a .noor file without reading it (the core reads it). Null if cancelled. */
  pickPath?(opts: OpenOptions): Promise<{ id: string; path: string; fileName: string } | null>;
  /** Asks the user for a .noor file. Null if cancelled. */
  pickAndRead(opts: OpenOptions): Promise<{ id: string; path?: string; fileName: string; bytes: Uint8Array } | null>;
  read(id: string): Promise<Uint8Array>;
  listRecent(): Promise<RecentEntry[]>;
  upsertRecent(entry: RecentEntry): Promise<void>;
  /** Removes from the list only; never deletes the project file. */
  removeRecent(id: string): Promise<void>;
  /** Writes `<name>.autosave.noor` and keeps at most MAX_AUTOSAVES. */
  writeAutosave(name: string, bytes: ProjectBody, meta: Omit<RecentEntry, "id" | "autosave" | "path">): Promise<void>;
  /** Newest first. */
  listAutosaves(): Promise<RecentEntry[]>;
  reveal(id: string): Promise<void>;
}

export const MAX_AUTOSAVES = 10;
/** Most bytes all autosaves may take together (each one embeds its model). */
export const MAX_AUTOSAVE_BYTES = 5 * 1024 ** 3;
export const MAX_RECENT = 40;

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function bytesToDataUrl(bytes: Uint8Array, mime = "image/png"): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(s)}`;
}

/**
 * Largest thumbnail kept in recent.json, and its largest side (review NS1).
 * Noor writes 512 x 320 PNGs of a few hundred kB; a project file from
 * elsewhere may hold anything (a 64 MB render froze the window for 3 s on
 * open, and recent.json is in the roaming profile and is read at every
 * autosave and Home listing).
 */
export const MAX_RECENT_THUMB_BYTES = 512 * 1024;
export const MAX_THUMB_SIDE = 1024;
/** A recent.json thumbnail longer than this (written before the limit) is dropped. */
const MAX_RECENT_THUMB_CHARS = Math.ceil(MAX_RECENT_THUMB_BYTES / 3) * 4 + 32;

/** Width and height from a PNG's header (IHDR), or null when the bytes are not a PNG. */
export function pngSize(b: Uint8Array): { w: number; h: number } | null {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (b.length < 24 || sig.some((v, i) => b[i] !== v) || String.fromCharCode(b[12], b[13], b[14], b[15]) !== "IHDR") return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { w: dv.getUint32(16), h: dv.getUint32(20) };
}

/**
 * A project thumbnail as a data URL for recent.json, or undefined when it is
 * not a small PNG (over MAX_RECENT_THUMB_BYTES, or a side over
 * MAX_THUMB_SIDE: a decode bomb for the Home card). Encoded by FileReader,
 * off the main thread.
 */
export async function recentThumbnail(bytes: Uint8Array | null | undefined): Promise<string | undefined> {
  if (!bytes || bytes.length > MAX_RECENT_THUMB_BYTES) return undefined;
  const s = pngSize(bytes);
  if (!s || !s.w || !s.h || s.w > MAX_THUMB_SIDE || s.h > MAX_THUMB_SIDE) return undefined;
  if (typeof FileReader === "undefined") return bytesToDataUrl(bytes); // tests: a few hundred kB at most
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === "string" ? r.result : undefined);
    r.onerror = () => resolve(undefined);
    r.readAsDataURL(new Blob([bytes as BlobPart], { type: "image/png" }));
  });
}

const byNewest = (a: RecentEntry, b: RecentEntry) => b.modified.localeCompare(a.modified);

/** Same file, however the path was spelled (Windows paths are case-insensitive; / and \\ both occur). */
export function recentKey(id: string) {
  return /^[a-zA-Z]:[\\/]|^\\\\/.test(id) ? id.replace(/\//g, "\\").toLowerCase() : id;
}

/** Keeps the list tidy: newest first, one entry per file, saved projects capped. */
export function tidyRecent(list: RecentEntry[]): RecentEntry[] {
  const seen = new Set<string>();
  const out: RecentEntry[] = [];
  for (const e of [...list].sort(byNewest)) {
    const k = recentKey(e.id);
    if (seen.has(k)) continue;
    seen.add(k);
    // An outsized thumbnail from before the limit (review NS1) leaves at the next write.
    out.push(e.thumbnail && e.thumbnail.length > MAX_RECENT_THUMB_CHARS ? { ...e, thumbnail: undefined } : e);
  }
  return [...out.filter((e) => !e.autosave).slice(0, MAX_RECENT), ...out.filter((e) => e.autosave).slice(0, MAX_AUTOSAVES)].sort(byNewest);
}

/** Serialises async work so recent.json is never written by two calls at once. */
class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(f: () => Promise<T>): Promise<T> {
    const p = this.tail.then(f, f);
    this.tail = p.catch(() => undefined);
    return p;
  }
}

// ------------------------------------------------------------------------ Tauri

/** What TauriStorage uses from the Tauri plugins (injected in tests). */
export interface TauriDeps {
  fs(): Promise<Pick<typeof import("@tauri-apps/plugin-fs"), "readFile" | "readTextFile" | "readDir" | "remove" | "stat" | "exists">>;
  path(): Promise<Pick<typeof import("@tauri-apps/api/path"), "appDataDir" | "appLocalDataDir" | "join" | "basename">>;
  dialog(): Promise<Pick<typeof import("@tauri-apps/plugin-dialog"), "save" | "open">>;
  invoke?: InvokeFn;
}

const tauriDeps: TauriDeps = {
  fs: () => import("@tauri-apps/plugin-fs"),
  path: () => import("@tauri-apps/api/path"),
  dialog: () => import("@tauri-apps/plugin-dialog"),
};

/** Temporary files of interrupted atomic writes (savefile.rs: "<file>.<pid>-<n>.tmp"). */
const STALE_TMP = /\.\d+-\d+\.tmp$/;

export class TauriStorage implements ProjectStorage {
  readonly native = true;
  private lock = new Mutex();
  constructor(private deps: TauriDeps = tauriDeps) {}
  private fs = () => this.deps.fs();
  private write = (kind: "project" | "appdata", path: string, body: ProjectBody) =>
    isNativeWrite(body) ? body.write(kind, path) : writeFileAtomic(kind, path, body, this.deps.invoke);

  private async dirs() {
    const p = await this.deps.path();
    const base = await p.appDataDir();
    // Autosaves embed the model: the local app data folder, never roamed with a Windows profile
    // (savefile.rs appdata_base; older autosaves are moved there at start-up).
    const local = await p.appLocalDataDir();
    return { base, autosave: await p.join(local, "autosave"), recent: await p.join(base, "recent.json"), join: p.join, basename: p.basename };
  }

  async save(build: (name: string) => ProjectBody | Promise<ProjectBody>, suggestedName: string, opts: SaveOptions): Promise<SaveResult | null> {
    let path = opts.target;
    if (!path) {
      const dialog = await this.deps.dialog();
      path = await dialog.save({ title: opts.dialogTitle, defaultPath: `${suggestedName}${EXTENSION}`, filters: [{ name: "Noor", extensions: ["noor"] }] });
      if (!path) return null;
      if (!path.toLowerCase().endsWith(EXTENSION)) path += EXTENSION;
    }
    const { basename } = await this.dirs();
    const fileName = await basename(path);
    const name = opts.target ? suggestedName : fileName.replace(/\.(noor|shams)$/i, "");
    const bytes = await build(name);
    // Atomic everywhere (D:\, a USB stick, a full disk): a temporary file next to it, flushed,
    // then renamed over it (src-tauri/src/savefile.rs). On any failure the user's file is untouched;
    // there is no direct write over it (re-review R1).
    await this.write("project", path, bytes);
    return { id: path, path, fileName, name };
  }

  async pickPath(opts: OpenOptions) {
    const dialog = await this.deps.dialog();
    const picked = await dialog.open({ title: opts.dialogTitle, multiple: false, directory: false, filters: [{ name: "Noor", extensions: ["noor", "shams"] }] });
    if (!picked || Array.isArray(picked)) return null;
    const { basename } = await this.dirs();
    return { id: picked, path: picked, fileName: await basename(picked) };
  }

  async pickAndRead(opts: OpenOptions) {
    const p = await this.pickPath(opts);
    return p ? { ...p, bytes: await this.read(p.path) } : null;
  }

  async read(id: string) {
    return (await this.fs()).readFile(id);
  }

  private async readRecentFile(): Promise<RecentEntry[]> {
    const fs = await this.fs();
    const { recent } = await this.dirs();
    try {
      const list = JSON.parse(await fs.readTextFile(recent));
      return Array.isArray(list) ? await this.movedAutosaves(list) : [];
    } catch {
      return [];
    }
  }
  /**
   * Autosaves listed in the roaming folder (Noor before 2.0) that start-up has
   * moved to the local one (savefile.rs move_autosaves, on a background
   * thread): their entries point at the new place once the file is there.
   * One still on its way keeps its old place, so it is never dropped.
   */
  private async movedAutosaves(list: RecentEntry[]): Promise<RecentEntry[]> {
    const d = await this.dirs();
    const old = await d.join(d.base, "autosave");
    if (old === d.autosave || !list.some((e) => e.autosave)) return list;
    const fs = await this.fs();
    return Promise.all(list.map(async (e) => {
      if (!e.autosave || typeof e.id !== "string") return e;
      const name = await d.basename(e.id).catch(() => "");
      if (!name || e.id !== (await d.join(old, name))) return e;
      const now = await d.join(d.autosave, name);
      return (await fs.exists(now).catch(() => false)) ? { ...e, id: now, path: now } : e;
    }));
  }
  /** Atomic, so a crash mid-write never empties the list (re-review R6). */
  private async writeRecentFile(list: RecentEntry[]) {
    await this.write("appdata", "recent.json", new TextEncoder().encode(JSON.stringify(tidyRecent(list))));
  }

  listRecent() {
    return this.lock.run(async () => {
      const fs = await this.fs();
      const list = await this.readRecentFile();
      // Drop entries whose file is gone (moved or deleted outside Noor).
      const alive: RecentEntry[] = [];
      for (const e of list) if (await fs.exists(e.id).catch(() => false)) alive.push(e);
      const tidy = tidyRecent(alive);
      if (tidy.length !== list.length) await this.writeRecentFile(tidy);
      return tidy;
    });
  }
  upsertRecent(entry: RecentEntry) {
    return this.lock.run(async () => this.writeRecentFile([entry, ...(await this.readRecentFile()).filter((e) => recentKey(e.id) !== recentKey(entry.id))]));
  }
  removeRecent(id: string) {
    return this.lock.run(async () => this.writeRecentFile((await this.readRecentFile()).filter((e) => e.id !== id)));
  }

  writeAutosave(name: string, bytes: ProjectBody, meta: Omit<RecentEntry, "id" | "autosave" | "path">) {
    return this.lock.run(async () => {
      const fs = await this.fs();
      const d = await this.dirs();
      const fileName = `${name}.autosave${EXTENSION}`;
      const file = await d.join(d.autosave, fileName);
      // Atomic: a crash mid-write keeps the previous recovery copy (re-review R6).
      await this.write("appdata", `autosave/${fileName}`, bytes);
      // Prune: newest 10 files stay. Temporary files of a write a crash interrupted go too
      // (every autosave write runs under this lock, so none is in progress now).
      const all = await fs.readDir(d.autosave);
      // Only leftovers older than an hour: another Noor window may be writing its own autosave now.
      for (const e of all) {
        if (!e.isFile || !STALE_TMP.test(e.name)) continue;
        const p = await d.join(d.autosave, e.name);
        const st = await fs.stat(p).catch(() => null);
        if (st?.mtime && Date.now() - new Date(st.mtime).getTime() > 3600_000) await fs.remove(p).catch(() => undefined);
      }
      const entries = all.filter((e) => e.isFile && /\.autosave\.(noor|shams)$/i.test(e.name));
      const withTime: { path: string; t: number; size: number }[] = [];
      for (const e of entries) {
        const p = await d.join(d.autosave, e.name);
        const st = await fs.stat(p).catch(() => null);
        withTime.push({ path: p, t: st?.mtime ? new Date(st.mtime).getTime() : 0, size: st?.size ?? 0 });
      }
      withTime.sort((a, b) => (b.path === file ? 1 : 0) - (a.path === file ? 1 : 0) || b.t - a.t);
      // Newest MAX_AUTOSAVES, and at most MAX_AUTOSAVE_BYTES in all (each embeds its model);
      // the one just written always stays.
      let total = 0;
      const keep = withTime.filter((x, i) => {
        total += x.size;
        return x.path === file || (i < MAX_AUTOSAVES && total <= MAX_AUTOSAVE_BYTES);
      });
      for (const old of withTime) if (!keep.includes(old)) await fs.remove(old.path).catch(() => undefined);
      const kept = new Set(keep.map((x) => x.path));
      // An autosave still in the roaming folder (its move at start-up is not done yet) stays listed.
      const roaming = await d.join(d.base, "autosave");
      const list = (await this.readRecentFile()).filter((e) => !e.autosave || kept.has(e.id) || (roaming !== d.autosave && e.id.startsWith(roaming)));
      await this.writeRecentFile([{ ...meta, id: file, path: file, autosave: true }, ...list.filter((e) => e.id !== file)]);
    });
  }
  async listAutosaves() {
    return (await this.listRecent()).filter((e) => e.autosave);
  }

  async reveal(id: string) {
    const opener = await import("@tauri-apps/plugin-opener");
    await opener.revealItemInDir(id);
  }
}

// ---------------------------------------------------------------------- Browser

const DB = "shams";
const STORES = ["projects", "recent", "autosaves"] as const;
type Store = (typeof STORES)[number];

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

class BrowserStorage implements ProjectStorage {
  readonly native = false;
  private dbp: Promise<IDBDatabase> | null = null;
  private lock = new Mutex();

  private db() {
    return (this.dbp ??= openDb());
  }
  private async tx<T>(store: Store, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.db();
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = f(t.objectStore(store));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  private getAll<T>(store: Store) {
    return this.tx<T[]>(store, "readonly", (s) => s.getAll() as IDBRequest<T[]>);
  }

  private download(bytes: Uint8Array, fileName: string) {
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/zip" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async save(build: (name: string) => ProjectBody | Promise<ProjectBody>, suggestedName: string, opts: SaveOptions): Promise<SaveResult | null> {
    let id = opts.target;
    let name = suggestedName;
    if (!id) {
      const answer = window.prompt(opts.namePrompt, suggestedName);
      if (answer == null || !answer.trim()) return null;
      name = answer.trim();
      id = crypto.randomUUID();
    }
    const fileName = `${name}${EXTENSION}`;
    const bytes = bytesOnly(await build(name));
    await this.tx("projects", "readwrite", (s) => s.put({ id, bytes, fileName }, id));
    this.download(bytes, fileName);
    return { id, fileName, name };
  }

  pickAndRead(): Promise<{ id: string; fileName: string; bytes: Uint8Array } | null> {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = [EXTENSION, ...LEGACY_EXTENSIONS].join(",");
      input.onchange = async () => {
        const f = input.files?.[0];
        if (!f) return resolve(null);
        const bytes = new Uint8Array(await f.arrayBuffer());
        const id = crypto.randomUUID();
        await this.tx("projects", "readwrite", (s) => s.put({ id, bytes, fileName: f.name }, id));
        resolve({ id, fileName: f.name, bytes });
      };
      input.oncancel = () => resolve(null);
      input.click();
    });
  }

  async read(id: string): Promise<Uint8Array> {
    const rec = (await this.tx("projects", "readonly", (s) => s.get(id))) ?? (await this.tx("autosaves", "readonly", (s) => s.get(id)));
    if (!rec) throw new Error("Project not found in browser storage.");
    return rec.bytes as Uint8Array;
  }

  listRecent() {
    return this.getAll<RecentEntry>("recent").then((l) => l.sort(byNewest));
  }
  upsertRecent(entry: RecentEntry) {
    return this.lock.run(async () => {
      await this.tx("recent", "readwrite", (s) => s.put(entry, entry.id));
      await this.trim();
    });
  }
  removeRecent(id: string) {
    return this.lock.run(async () => {
      await this.tx("recent", "readwrite", (s) => s.delete(id));
    });
  }
  /** Keeps the list within its caps. */
  private async trim() {
    const all = await this.getAll<RecentEntry>("recent");
    const keep = new Set(tidyRecent(all).map((e) => e.id));
    for (const e of all) if (!keep.has(e.id)) await this.tx("recent", "readwrite", (s) => s.delete(e.id));
  }

  writeAutosave(name: string, body: ProjectBody, meta: Omit<RecentEntry, "id" | "autosave" | "path">) {
    const bytes = bytesOnly(body);
    return this.lock.run(async () => {
      const id = `${name}.autosave${EXTENSION}`;
      await this.tx("autosaves", "readwrite", (s) => s.put({ id, bytes, fileName: id }, id));
      await this.tx("recent", "readwrite", (s) => s.put({ ...meta, id, autosave: true }, id));
      const autos = (await this.getAll<RecentEntry>("recent")).filter((e) => e.autosave).sort(byNewest);
      for (const old of autos.slice(MAX_AUTOSAVES)) {
        await this.tx("autosaves", "readwrite", (s) => s.delete(old.id));
        await this.tx("recent", "readwrite", (s) => s.delete(old.id));
      }
    });
  }
  async listAutosaves() {
    return (await this.listRecent()).filter((e) => e.autosave);
  }

  async reveal() {
    /* not available in the browser */
  }
}

let instance: ProjectStorage | null = null;
export function getStorage(): ProjectStorage {
  return (instance ??= isTauri() ? new TauriStorage() : new BrowserStorage());
}
