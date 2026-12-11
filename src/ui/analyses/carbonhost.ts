/**
 * Host services for the carbon panel (src/architect/carbon/module.ts reads them structurally):
 *  - httpFetch: ÖKOBAUDAT through the app (src-tauri/src/carbon.rs), since the webview may not call
 *    outside hosts. Only the two ÖKOBAUDAT requests the client makes pass; the app rebuilds the URL.
 *  - carbonStore(): the user's local cache of fetched datasets, in IndexedDB (the app's own data
 *    folder). Values stay on this computer; Noor ships none of them.
 */
import { isTauri } from "../../project/storage";

const ORIGIN = "https://www.oekobaudat.de";
const PATH = "/OEKOBAU.DAT/resource/processes";

type CarbonRequest =
  | { kind: "search"; name: string; pageSize: number; startIndex: number }
  | { kind: "dataset"; uuid: string; version: string | null };

/** The app request for an ÖKOBAUDAT URL the carbon client built, or null for anything else. */
export function carbonRequestFor(url: string): CarbonRequest | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.origin !== ORIGIN || u.username || u.password || u.hash) return null;
  const q = u.searchParams;
  const int = (k: string, d: number) => (q.has(k) ? (/^\d{1,7}$/.test(q.get(k)!) ? Number(q.get(k)) : NaN) : d);
  if (u.pathname === PATH) {
    if (q.get("search") !== "true" || q.get("format") !== "JSON" || !q.get("name")) return null;
    const pageSize = int("pageSize", 25), startIndex = int("startIndex", 0);
    if (!Number.isFinite(pageSize) || !Number.isFinite(startIndex)) return null;
    return { kind: "search", name: q.get("name")!, pageSize, startIndex };
  }
  const m = /^\/OEKOBAU\.DAT\/resource\/processes\/([0-9a-fA-F-]{36})$/.exec(u.pathname);
  if (m && q.get("format") === "JSON" && q.get("view") === "extended") return { kind: "dataset", uuid: m[1], version: q.get("version") };
  return null;
}

type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** ÖKOBAUDAT through the app; undefined outside the desktop app. */
export function carbonFetch(): FetchLike | undefined {
  if (!isTauri()) return undefined;
  return async (url, init) => {
    const req = carbonRequestFor(url);
    if (!req) throw new Error(`Noor only fetches ÖKOBAUDAT searches and datasets, not ${url}`);
    if (init?.signal?.aborted) throw new DOMException("cancelled", "AbortError");
    const { invoke } = await import("@tauri-apps/api/core");
    const r = await invoke<{ status: number; body: string }>("carbon_fetch", { req });
    if (init?.signal?.aborted) throw new DOMException("cancelled", "AbortError");
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => JSON.parse(r.body) as unknown };
  };
}

export interface CarbonCacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
}

const DB = "noor-carbon", STORE = "cache";

/** The local cache in IndexedDB (null where IndexedDB is missing: the panel then keeps a session cache). */
export function carbonStore(): CarbonCacheStore | null {
  if (typeof indexedDB === "undefined") return null;
  let dbp: Promise<IDBDatabase> | null = null;
  const db = () => (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { dbp = null; reject(r.error); };
  }));
  const run = <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) =>
    db().then((d) => new Promise<T>((resolve, reject) => {
      const req = f(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  return {
    get: async (k) => ((await run("readonly", (s) => s.get(k))) as string | undefined) ?? null,
    set: async (k, v) => { await run("readwrite", (s) => s.put(v, k)); },
    keys: async (prefix) => ((await run("readonly", (s) => s.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}￿`)))) as IDBValidKey[]).map(String),
  };
}
