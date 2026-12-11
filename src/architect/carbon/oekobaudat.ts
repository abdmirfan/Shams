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
 * STATUS: the URLs are exactly the two forms the app's ÖKOBAUDAT service accepts
 * (src/ui/analyses/carbonhost.ts carbonRequestFor; src-tauri/src/carbon.rs url_for): search with
 * a trimmed name of 1-100 characters and pageSize 1-100, dataset with a version of digits and
 * dots only. GWP-total is found by LCIA method UUID first (EF 3.1, EF 3.0, then the EN 15804+A1
 * GWP method), then by name in any language. The parser is tested against the structure of a
 * live EF 3.1 dataset (fixture oekobaudat-ef31-b822aa09.json, copied from the live API on
 * 11 Dec 2026). The build environment itself cannot reach www.oekobaudat.de.
 */
import type { CarbonFactor, DeclaredUnit, Module, UnitKind } from "./types";

export const OEKOBAUDAT_BASE = "https://www.oekobaudat.de/OEKOBAU.DAT/resource";
export const OEKOBAUDAT_ATTRIBUTION = "Data: ÖKOBAUDAT (BBSR), unmodified values";
export const OEKOBAUDAT_NOTICE =
  "Contains data from ÖKOBAUDAT, Federal Ministry for Housing, Urban Development and Building (BMWSB) / BBSR, www.oekobaudat.de. Unmodified dataset values, fetched by the user's own copy of Noor; dataset UUID and version shown with each value. BMWSB/BBSR assume no responsibility for the accuracy of the data.";
/** EN 15804+A1 "Global warming potential (GWP)" LCIA method (seen in published ILCD+EPD datasets). */
export const GWP_A1_METHOD = "77e416eb-a363-4258-a04e-171d843a6460";
/** EN 15804+A2, EF 3.0: "Global Warming Potential - total (GWP-total)" (ÖKOBAUDAT lciamethods/6a37f984-…, v04.00.017). */
export const GWP_TOTAL_EF30_METHOD = "6a37f984-a4b3-458a-a20a-64418c145fa2";
/** EN 15804+A2, EF 3.1: English short name "Climate change" (German "… - total (GWP-total)"); ÖKOBAUDAT 20.26.x. */
export const GWP_TOTAL_EF31_METHOD = "a7ea142a-9749-11ed-a8fc-0242ac120002";
/** GWP indicator methods by UUID, in order of preference, with the label shown. */
export const GWP_METHODS: { uuid: string; label: string }[] = [
  { uuid: GWP_TOTAL_EF31_METHOD, label: "GWP-total (EN 15804+A2, EF 3.1)" },
  { uuid: GWP_TOTAL_EF30_METHOD, label: "GWP-total (EN 15804+A2, EF 3.0)" },
  { uuid: GWP_A1_METHOD, label: "GWP (EN 15804+A1)" },
];
/** Search page size the app's service accepts (1-100) and search-term length (1-100 characters). */
export const MAX_PAGE_SIZE = 100;
export const MAX_TERM = 100;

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
  /** Name of the LCIA indicator read (GWP-total, or GWP under EN 15804+A1), with its method. */
  indicator: string;
  /** The dataset's own licence / copyright fields (publicationAndOwnership), when it gives them. */
  licence?: string;
  /** Every module value of that indicator, as published (per declared unit). */
  values: ModuleValue[];
  scenarios: string[];
  /** ISO time the user's machine fetched it. */
  fetched: string;
  url: string;
}

/** Modules read (A5 and B1-B7 are not used by the tool and are left out). */
const KEEP: Record<string, Module> = { "A1-A3": "A1-A3", A4: "A4", C1: "C1", C2: "C2", C3: "C3", C4: "C4", D: "D" };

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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VERSION_RE = /^[0-9.]{1,16}$/;

/** Search URL; throws on a term the app's service would refuse (empty, > 100 characters, control characters). */
export function searchUrl(term: string, o: { pageSize?: number; startIndex?: number; base?: string } = {}): string {
  const name = term.trim();
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > MAX_TERM || /[\u0000-\u001f\u007f-\u009f]/.test(name)) throw new OekobaudatError(`search term must be 1-${MAX_TERM} characters`);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.round(o.pageSize ?? 25)));
  const startIndex = Math.max(0, Math.round(o.startIndex ?? 0));
  const q = new URLSearchParams({ search: "true", name, format: "JSON", pageSize: String(pageSize), startIndex: String(startIndex) });
  return `${o.base ?? OEKOBAUDAT_BASE}/processes?${q}`;
}

/** Dataset URL; throws on a UUID or version the app's service would refuse. */
export function datasetUrl(uuid: string, version?: string, base = OEKOBAUDAT_BASE): string {
  if (!UUID_RE.test(uuid)) throw new OekobaudatError("not a dataset UUID");
  if (version && !VERSION_RE.test(version)) throw new OekobaudatError(`not a dataset version: ${version}`);
  const q = new URLSearchParams({ format: "JSON", view: "extended" });
  if (version) q.set("version", version);
  return `${base}/processes/${uuid}?${q}`;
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

/** Every text of an ILCD multilang field, any language. */
const allTexts = (x: unknown): string[] =>
  typeof x === "string" ? [x] : asArray(x as { value?: unknown }[]).map((t) => (typeof t?.value === "string" ? t.value : "")).filter(Boolean);
const notPart = (t: string) => !/fossil|biogen|luluc|land use|landnutzung/i.test(t);
/** GWP-total by name, any language: "(GWP-total)", "GWP total", "… - total", or exactly "Climate change" (EF 3.1 English). */
const isGwpTotalName = (texts: string[]) =>
  texts.some((t) => notPart(t) && (/gwp[- ]?total|climate change\W*total|global warming potential\W*total|erwärmungspotenzial\W*total/i.test(t) || /^\s*climate change\s*$/i.test(t)));
const isGwpA1Name = (texts: string[]) => texts.some((t) => /^\s*(global warming potential|globales erwärmungspotenzial) \(gwp\)\s*$/i.test(t));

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
    // Live datasets give the Mass flow property without a referenceUnit: match its name too.
    const mass = props.find((p) => p !== refProp && (String(p.referenceUnit ?? "").toLowerCase() === "kg" || allTexts(p.name).some((t) => /^\s*(mass|masse)\s*$/i.test(t))));
    for (const mp of asArray(ref.materialProperties as Record<string, any>[])) {
      if (/gross density|rohdichte/i.test(langText(mp.name))) grossDensity = num(mp.value);
    }
    if (kind === "kg") kgPerUnit = amount * per;
    else if (mass && num(mass.meanValue) != null && per > 0) kgPerUnit = (num(mass.meanValue)! / per) * amount * per;
    else if (kind === "m3" && grossDensity != null) kgPerUnit = grossDensity * amount * per;
  }

  // GWP-total (EN 15804+A2, EF 3.1 or EF 3.0), or GWP (EN 15804+A1): by method UUID first, then by name.
  const results = asArray(d.LCIAResults?.LCIAResult as Record<string, any>[]);
  const desc = (r: Record<string, any>) => langText(r.referenceToLCIAMethodDataSet?.shortDescription);
  const texts = (r: Record<string, any>) => allTexts(r.referenceToLCIAMethodDataSet?.shortDescription);
  const rid = (r: Record<string, any>) => String(r.referenceToLCIAMethodDataSet?.refObjectId ?? "").toLowerCase();
  let gwp: Record<string, any> | undefined, indicator = "";
  for (const m of GWP_METHODS) {
    gwp = results.find((r) => rid(r) === m.uuid);
    if (gwp) { indicator = m.label; break; }
  }
  if (!gwp) { gwp = results.find((r) => isGwpTotalName(texts(r))); if (gwp) indicator = `GWP-total (by name: ${desc(gwp)})`; }
  if (!gwp) { gwp = results.find((r) => isGwpA1Name(texts(r))); if (gwp) indicator = `GWP (EN 15804+A1, by name: ${desc(gwp)})`; }
  if (!gwp) throw new OekobaudatError(`ÖKOBAUDAT dataset ${uuid}: no GWP-total indicator`);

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
  // The dataset's own copyright / licence fields, shown with its values.
  const po = d.administrativeInformation?.publicationAndOwnership ?? {};
  const lic = [po.licenseType ? String(po.licenseType) : "", langText(po.accessRestrictions), po.copyright === true ? "copyright: yes" : ""].filter(Boolean).join("; ");
  return { uuid, version, name, geo, refYear, unit, kgPerUnit, grossDensity, indicator, ...(lic ? { licence: lic } : {}), values, scenarios, fetched, url };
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
      attribution: ds.licence ? `${OEKOBAUDAT_ATTRIBUTION}; dataset terms: ${ds.licence}` : OEKOBAUDAT_ATTRIBUTION,
      ref: `${ds.uuid}@${ds.version}`,
      url: ds.url,
      retrieved: ds.fetched,
    },
  };
}

export type OekobaudatErrorKind = "offline" | "network" | "http" | "data" | "request";

export class OekobaudatError extends Error {
  constructor(msg: string, readonly status?: number, readonly kind: OekobaudatErrorKind = status != null ? "http" : "data") { super(msg); this.name = "OekobaudatError"; }
}

export interface ClientOptions {
  /** Network access; null = none in this build (search and download are not offered). Default: window.fetch. */
  fetch?: FetchLike | null;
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
    this.fetchFn = o.fetch === null ? null : o.fetch ?? (typeof fetch === "function" ? (fetch.bind(globalThis) as unknown as FetchLike) : null);
    this.base = o.base ?? OEKOBAUDAT_BASE;
    this.now = o.now ?? (() => new Date());
  }

  /** Whether this build can reach ÖKOBAUDAT at all (the cache works either way). */
  get online(): boolean { return !!this.fetchFn; }

  private async get(url: string, signal?: AbortSignal): Promise<unknown> {
    if (!this.fetchFn) throw new OekobaudatError("no network access in this build", undefined, "offline");
    let r: Awaited<ReturnType<FetchLike>>;
    try { r = await this.fetchFn(url, { headers: { Accept: "application/json" }, signal }); } catch (e) {
      if ((e as Error)?.name === "AbortError") throw e;
      // The app's service rejects with a plain string (Rust error); window.fetch with a TypeError.
      throw new OekobaudatError(e instanceof Error ? e.message : String(e), undefined, "network");
    }
    if (!r.ok) {
      const why = r.status === 404 ? "not found" : r.status >= 500 ? "service unavailable" : "request refused";
      throw new OekobaudatError(`ÖKOBAUDAT answered HTTP ${r.status} (${why})`, r.status, "http");
    }
    try { return await r.json(); } catch { throw new OekobaudatError("ÖKOBAUDAT's answer is not JSON", r.status, "data"); }
  }

  /** Searches process datasets by name. Generic datasets only unless `all`. */
  async search(term: string, o: { pageSize?: number; all?: boolean; signal?: AbortSignal } = {}): Promise<SearchResult> {
    let url: string;
    try { url = searchUrl(term, { pageSize: o.pageSize, base: this.base }); } catch (e) { throw new OekobaudatError((e as Error).message, undefined, "request"); }
    const res = parseSearch(await this.get(url, o.signal));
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
    let url: string;
    try { url = datasetUrl(uuid, version, this.base); } catch (e) { throw new OekobaudatError((e as Error).message, undefined, "request"); }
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
