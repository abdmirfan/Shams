/**
 * ÖKOBAUDAT on-device client (soda4LCA REST API of the German federal LCA database, BMWSB/BBSR).
 *
 * Noor redistributes nothing: the user's own machine fetches generic datasets from the official
 * service, and the values are kept only in the user's local cache (CarbonCacheStore, which the
 * main build can back with a file or IndexedDB; in-memory by default). Each cached dataset is
 * stamped with its UUID, version and fetch date, and is shown with "Data: ÖKOBAUDAT (BBSR),
 * unmodified values": the GWP numbers are used exactly as published, per declared unit.
 *
 * API used (soda4LCA service API; ÖKOBAUDAT manual v2.1 p. 26; ECO Portal API guide):
 *   GET {base}/processes?search=true&name=<term>&format=JSON&pageSize=<n>&startIndex=<i>
 *       → { startIndex, pageSize, totalCount, data: [{ uuid, name, version, classific, subType, geo, refYear, ... }] }
 *   GET {base}/processes/<uuid>?format=JSON&view=extended[&version=<v>]
 *       → ILCD+EPD process dataset as JSON: LCIAResults.LCIAResult[].other.anies[] = { module, scenario?, value }
 *         and the reference exchange's flowProperties / materialProperties (gross density).
 *
 * STATUS: built from the published documentation and the JSON shape of a published ILCD+EPD
 * dataset (epdx test fixture 0b4c397d-…); the live service could not be reached from the build
 * environment (proxy refused www.oekobaudat.de), so the client is UNTESTED LIVE. In a Tauri
 * webview the request may also need the HTTP plugin (CORS): pass that as `fetch`.
 */
import type { CarbonFactor, DeclaredUnit, Module, UnitKind } from "./types";

export const OEKOBAUDAT_BASE = "https://www.oekobaudat.de/OEKOBAU.DAT/resource";
export const OEKOBAUDAT_ATTRIBUTION = "Data: ÖKOBAUDAT (BBSR), unmodified values";
export const OEKOBAUDAT_NOTICE =
  "Contains data from ÖKOBAUDAT, Federal Ministry for Housing, Urban Development and Building (BMWSB) / BBSR, www.oekobaudat.de. Unmodified dataset values, fetched by the user's own copy of Noor; dataset UUID and version shown with each value. BMWSB/BBSR assume no responsibility for the accuracy of the data.";
/** EN 15804+A1 "Global warming potential (GWP)" LCIA method (seen in published ILCD+EPD datasets). */
export const GWP_A1_METHOD = "77e416eb-a363-4258-a04e-171d843a6460";

/** The few bits of fetch the client uses (window.fetch, Tauri's HTTP plugin, or a test stub). */
export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Local cache. The main build may back it with a file in the app data folder or IndexedDB. */
export interface CarbonCacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
}

export class MemoryStore implements CarbonCacheStore {
  private m = new Map<string, string>();
  async get(k: string) { return this.m.get(k) ?? null; }
  async set(k: string, v: string) { this.m.set(k, v); }
  async keys(prefix: string) { return [...this.m.keys()].filter((k) => k.startsWith(prefix)); }
}

export interface SearchHit {
  uuid: string;
  name: string;
  version: string;
  classification: string;
  subType: string;
  geo: string;
  refYear: string;
  /** subType "generic dataset" (Noor offers only these by default: manufacturer EPDs are excluded). */
  generic: boolean;
}

export interface SearchResult { total: number; hits: SearchHit[] }

export interface ModuleValue { module: Module; scenario?: string; value: number }

export interface OekobaudatDataset {
  uuid: string;
  version: string;
  name: string;
  geo: string;
  refYear: string;
  /** Declared unit (reference flow): kind, amount and the unit as written; null when not kg / m3 / m2. */
  unit: DeclaredUnit | null;
  /** kg per declared unit (mass flow property, or gross density × volume). */
  kgPerUnit: number | null;
  grossDensity: number | null;
  /** Name of the LCIA indicator read (GWP-total, or GWP under EN 15804+A1). */
  indicator: string;
  /** Every module value of that indicator, as published (per declared unit). */
  values: ModuleValue[];
  scenarios: string[];
  /** ISO time the user's machine fetched it. */
  fetched: string;
  url: string;
}

const KEEP: Record<string, Module> = { "A1-A3": "A1-A3", A4: "A4", C3: "C3", C4: "C4", D: "D" };

const asArray = <T>(x: T | T[] | undefined | null): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);

/** First text of an ILCD multilang field ([{ lang, value }] or a plain string), English preferred. */
export function langText(x: unknown, prefer = "en"): string {
  if (typeof x === "string") return x;
  const arr = asArray(x as { lang?: string; value?: string }[]);
  return (arr.find((t) => t?.lang === prefer) ?? arr.find((t) => t?.lang === "de") ?? arr[0])?.value ?? "";
}

/** "A1-A3", "A1–A3", "a1-a3" → "A1-A3"; other modules as upper case. */
export const normModule = (m: string) => m.trim().toUpperCase().replace(/[–—]/g, "-").replace(/\s+/g, "");

const num = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(s) ? Number(s) : null;
};

function unitKind(u: string): UnitKind | null {
  const s = u.trim().toLowerCase().replace(/\^/g, "").replace(/²/g, "2").replace(/³/g, "3");
  if (s === "kg") return "kg";
  if (s === "m3") return "m3";
  if (s === "m2") return "m2";
  return null;
}

export function searchUrl(term: string, o: { pageSize?: number; startIndex?: number; base?: string } = {}): string {
  const q = new URLSearchParams({ search: "true", name: term, format: "JSON", pageSize: String(o.pageSize ?? 25), startIndex: String(o.startIndex ?? 0) });
  return `${o.base ?? OEKOBAUDAT_BASE}/processes?${q}`;
}

export function datasetUrl(uuid: string, version?: string, base = OEKOBAUDAT_BASE): string {
  const q = new URLSearchParams({ format: "JSON", view: "extended" });
  if (version) q.set("version", version);
  return `${base}/processes/${encodeURIComponent(uuid)}?${q}`;
}

export function parseSearch(json: unknown): SearchResult {
  const o = (json ?? {}) as { totalCount?: number; data?: unknown[] };
  const hits = asArray(o.data as Record<string, unknown>[]).map((d): SearchHit => {
    const subType = String(d.subType ?? "");
    return {
      uuid: String(d.uuid ?? ""),
      name: langText(d.name),
      version: String(d.version ?? ""),
      classification: typeof d.classific === "string" ? d.classific : langText(d.classific),
      subType,
      geo: String(d.geo ?? ""),
      refYear: String(d.refYear ?? ""),
      generic: /generic/i.test(subType),
    };
  }).filter((h) => /^[0-9a-f-]{36}$/i.test(h.uuid));
  return { total: typeof o.totalCount === "number" ? o.totalCount : hits.length, hits };
}

const isGwpTotal = (desc: string) =>
  !/fossil|biogen|luluc|land use/i.test(desc) && (/gwp[- ]?total|climate change\W*total|global warming potential\W*total/i.test(desc));
const isGwpA1 = (desc: string, id: string) => id === GWP_A1_METHOD || /^\s*global warming potential \(gwp\)\s*$/i.test(desc);

/** Reads one ILCD+EPD process dataset (format=JSON, view=extended). Throws on a dataset without GWP. */
export function parseDataset(json: unknown, fetched: string, url: string): OekobaudatDataset {
  const d = (json ?? {}) as Record<string, any>;
  const info = d.processInformation?.dataSetInformation ?? {};
  const uuid = String(info.UUID ?? "");
  const version = String(d.administrativeInformation?.publicationAndOwnership?.dataSetVersion ?? d.version ?? "");
  const name = langText(info.name?.baseName);
  const geo = String(d.processInformation?.geography?.locationOfOperationSupplyOrProduction?.location ?? "");
  const refYear = String(d.processInformation?.time?.referenceYear ?? "");

  // Reference flow and declared unit.
  const refIds = asArray(d.processInformation?.quantitativeReference?.referenceToReferenceFlow).map(Number);
  const exchanges = asArray(d.exchanges?.exchange as Record<string, any>[]);
  const ref = exchanges.find((x) => refIds.includes(Number(x.dataSetInternalID))) ?? exchanges[0];
  let unit: DeclaredUnit | null = null, kgPerUnit: number | null = null, grossDensity: number | null = null;
  if (ref) {
    const amount = num(ref.resultingflowAmount) ?? num(ref.meanAmount) ?? 1;
    const props = asArray(ref.flowProperties as Record<string, any>[]);
    const refProp = props.find((p) => p.referenceFlowProperty === true) ?? props[0];
    const refUnit = String(refProp?.referenceUnit ?? "");
    const kind = unitKind(refUnit);
    const per = num(refProp?.meanValue) ?? 1;
    if (kind) unit = { kind, amount: amount * per, raw: `${amount * per} ${refUnit}` };
    const mass = props.find((p) => String(p.referenceUnit ?? "").toLowerCase() === "kg");
    for (const mp of asArray(ref.materialProperties as Record<string, any>[])) {
      if (/gross density|rohdichte/i.test(langText(mp.name))) grossDensity = num(mp.value);
    }
    if (kind === "kg") kgPerUnit = amount * per;
    else if (mass && num(mass.meanValue) != null && per > 0) kgPerUnit = (num(mass.meanValue)! / per) * amount * per;
    else if (kind === "m3" && grossDensity != null) kgPerUnit = grossDensity * amount * per;
  }

  // GWP-total (EN 15804+A2), or GWP (EN 15804+A1).
  const results = asArray(d.LCIAResults?.LCIAResult as Record<string, any>[]);
  const desc = (r: Record<string, any>) => langText(r.referenceToLCIAMethodDataSet?.shortDescription);
  const rid = (r: Record<string, any>) => String(r.referenceToLCIAMethodDataSet?.refObjectId ?? "");
  const gwp = results.find((r) => isGwpTotal(desc(r))) ?? results.find((r) => isGwpA1(desc(r), rid(r)));
  if (!gwp) throw new Error(`ÖKOBAUDAT dataset ${uuid}: no GWP-total indicator`);

  const raw: { module: string; scenario?: string; value: number }[] = [];
  for (const a of asArray(gwp.other?.anies as Record<string, unknown>[])) {
    if (typeof a?.module !== "string") continue;
    const v = num(a.value);
    if (v == null) continue; // "ND" / "MND" (not declared): left out, never read as 0
    raw.push({ module: normModule(a.module), ...(typeof a.scenario === "string" ? { scenario: a.scenario } : {}), value: v });
  }
  const values: ModuleValue[] = [];
  for (const r of raw) if (KEEP[r.module]) values.push({ module: KEEP[r.module], ...(r.scenario ? { scenario: r.scenario } : {}), value: r.value });
  // A1, A2, A3 given separately and no A1-A3 total: the manual (p. 16) says the total is their sum.
  if (!values.some((v) => v.module === "A1-A3")) {
    const parts = ["A1", "A2", "A3"].map((m) => raw.find((r) => r.module === m && !r.scenario));
    if (parts.every(Boolean)) values.unshift({ module: "A1-A3", value: parts.reduce((s, p) => s + p!.value, 0) });
  }
  const scenarios = [...new Set(values.map((v) => v.scenario).filter((s): s is string => !!s))];
  return { uuid, version, name, geo, refYear, unit, kgPerUnit, grossDensity, indicator: desc(gwp) || rid(gwp), values, scenarios, fetched, url };
}

/** The dataset as a factor (null without a usable declared unit). `scenario` picks among C/D scenarios (default: first). */
export function oekobaudatFactor(ds: OekobaudatDataset, scenario?: string): CarbonFactor | null {
  if (!ds.unit) return null;
  const sc = scenario && ds.scenarios.includes(scenario) ? scenario : ds.scenarios[0];
  const values: Partial<Record<Module, number>> = {};
  for (const v of ds.values) {
    if (v.scenario && v.scenario !== sc) continue;
    if (values[v.module] == null) values[v.module] = v.value;
  }
  return {
    unit: ds.unit, values,
    ...(ds.kgPerUnit ? { kgPerUnit: ds.kgPerUnit } : {}),
    ...(sc ? { scenario: sc } : {}),
    source: {
      kind: "oekobaudat",
      label: `ÖKOBAUDAT · ${ds.name}`,
      version: `UUID ${ds.uuid}, version ${ds.version}${ds.refYear ? `, reference year ${ds.refYear}` : ""}`,
      region: ds.geo || "DE",
      attribution: OEKOBAUDAT_ATTRIBUTION,
      ref: `${ds.uuid}@${ds.version}`,
      url: ds.url,
      retrieved: ds.fetched,
    },
  };
}

export class OekobaudatError extends Error {
  constructor(msg: string, readonly status?: number) { super(msg); this.name = "OekobaudatError"; }
}

export interface ClientOptions {
  fetch?: FetchLike;
  store?: CarbonCacheStore;
  base?: string;
  now?: () => Date;
}

const KEY = "oekobaudat:";

export class OekobaudatClient {
  readonly store: CarbonCacheStore;
  private readonly fetchFn: FetchLike | null;
  private readonly base: string;
  private readonly now: () => Date;

  constructor(o: ClientOptions = {}) {
    this.store = o.store ?? new MemoryStore();
    // window.fetch must be called unbound from its object ("Illegal invocation" otherwise).
    this.fetchFn = o.fetch ?? (typeof fetch === "function" ? (fetch.bind(globalThis) as unknown as FetchLike) : null);
    this.base = o.base ?? OEKOBAUDAT_BASE;
    this.now = o.now ?? (() => new Date());
  }

  private async get(url: string, signal?: AbortSignal): Promise<unknown> {
    if (!this.fetchFn) throw new OekobaudatError("no network access in this build");
    const r = await this.fetchFn(url, { headers: { Accept: "application/json" }, signal });
    if (!r.ok) throw new OekobaudatError(`ÖKOBAUDAT answered HTTP ${r.status}`, r.status);
    return r.json();
  }

  /** Searches process datasets by name. Generic datasets only unless `all`. */
  async search(term: string, o: { pageSize?: number; all?: boolean; signal?: AbortSignal } = {}): Promise<SearchResult> {
    const res = parseSearch(await this.get(searchUrl(term, { pageSize: o.pageSize, base: this.base }), o.signal));
    return o.all ? res : { total: res.total, hits: res.hits.filter((h) => h.generic) };
  }

  /** A dataset from the local cache, or null. Without a version: the most recently fetched one. */
  async cached(uuid: string, version?: string): Promise<OekobaudatDataset | null> {
    let key = version ? `${KEY}${uuid}@${version}` : null;
    if (!key) {
      const keys = await this.store.keys(`${KEY}${uuid}@`);
      let best: OekobaudatDataset | null = null;
      for (const k of keys) {
        const ds = await this.read(k);
        if (ds && (!best || ds.fetched > best.fetched)) best = ds;
      }
      return best;
    }
    return this.read(key);
  }

  private async read(key: string): Promise<OekobaudatDataset | null> {
    const s = await this.store.get(key);
    if (!s) return null;
    try { return JSON.parse(s) as OekobaudatDataset; } catch { return null; }
  }

  /** Fetches a dataset (or returns the cached copy unless `refresh`) and stores it in the local cache. */
  async dataset(uuid: string, version?: string, o: { refresh?: boolean; signal?: AbortSignal } = {}): Promise<OekobaudatDataset> {
    if (!o.refresh) {
      const c = await this.cached(uuid, version);
      if (c) return c;
    }
    const url = datasetUrl(uuid, version, this.base);
    const ds = parseDataset(await this.get(url, o.signal), this.now().toISOString(), url);
    if (!ds.uuid) throw new OekobaudatError("dataset without UUID");
    await this.store.set(`${KEY}${ds.uuid}@${ds.version}`, JSON.stringify(ds));
    return ds;
  }

  /** Every dataset in the local cache (for the factor resolver at start-up). */
  async all(): Promise<OekobaudatDataset[]> {
    const out: OekobaudatDataset[] = [];
    for (const k of await this.store.keys(KEY)) { const d = await this.read(k); if (d) out.push(d); }
    return out;
  }
}
