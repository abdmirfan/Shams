/**
 * Built-in climate files.
 *
 * Bundling choice: each release EPW is imported as a Vite `?url` asset (copied
 * unchanged into the app, ~1.7 MB each, loaded from disk, so it works offline)
 * and parsed on first use by the same parser a user's own EPW will go
 * through. Reasons:
 *  - The shipped file stays byte-identical to the release (its header keeps
 *    the CC-BY credit and release name; the spec embeds this same file in
 *    .noor projects), so there is no second, converted copy to keep in step
 *    with each 6-monthly refresh.
 *  - It is fetched only when Climate charts open, so it does not grow the
 *    start-up JavaScript. Parsing 8760 rows takes ~20 ms.
 */
import { lang } from "../i18n";
import { siteById } from "../site";
import { epwLabel, parseEpw, type EpwData } from "./epw";

export interface ClimateSource {
  data: EpwData;
  /** Release name for result headers and exports, e.g. "Baghdad ERA5 2026.2". */
  label: string;
  /** Short attribution for charts. */
  credit: string;
}

/** Short CC-BY credit for chart footers (the full text is in the EPW header and on the methods page). */
export const ERA5_CREDIT_SHORT = "Contains modified Copernicus Climate Change Service information 2026 (ERA5, Hersbach et al., CC-BY-4.0)";

/**
 * Every data/epw/<release>/IRQ_<Name>_ERA5-Shams_<release>.epw is found at build time, so a
 * city's file starts working as soon as it is committed, with no code change. Only URLs are
 * collected here; a file is fetched when its city's climate is first needed.
 */
const FILES = import.meta.glob("../../data/epw/*/*.epw", { query: "?url", import: "default", eager: true }) as Record<string, string>;

/**
 * Release names are "YYYY.N" (plain ERA5, e.g. 2026.2) with an optional letter for a different
 * processing of the same record, e.g. "2026.2c" = station-corrected (tools/climate/bias_correct.py,
 * shipped only after the licence check in docs/climate-licences.md). Every installed release of a
 * city is kept, so a project can ask for the one it was made with.
 */
const RELEASE_RE = /\/IRQ_([A-Za-z]+)_ERA5-Shams_(\d{4}\.\d+[a-z]?)\.epw$/;

/** Newer first: by year.half numerically, then a lettered variant before the plain release. */
export function compareReleases(a: string, b: string): number {
  const pa = /^(\d{4})\.(\d+)([a-z]?)$/.exec(a), pb = /^(\d{4})\.(\d+)([a-z]?)$/.exec(b);
  if (!pa || !pb) return a.localeCompare(b);
  return Number(pb[1]) - Number(pa[1]) || Number(pb[2]) - Number(pa[2]) || pb[3].localeCompare(pa[3]);
}

const BUILTIN = new Map<string, { url: string; release: string }[]>();
for (const [path, url] of Object.entries(FILES)) {
  const m = RELEASE_RE.exec(path);
  if (!m) continue;
  const id = m[1].toLowerCase();
  const list = BUILTIN.get(id) ?? [];
  list.push({ url, release: m[2] });
  list.sort((x, y) => compareReleases(x.release, y.release));
  BUILTIN.set(id, list);
}

/** True when the climate file of a site is part of this build. */
export function hasBuiltinClimate(siteId: string): boolean {
  return BUILTIN.has(siteId);
}
/** Release name of a site's default (newest) installed file (null if none). */
export function builtinRelease(siteId: string): string | null {
  return BUILTIN.get(siteId)?.[0].release ?? null;
}
/** Every installed release of a site, newest first. */
export function builtinReleases(siteId: string): string[] {
  return (BUILTIN.get(siteId) ?? []).map((e) => e.release);
}

/** Thrown when a city's file is not installed (sun and shadow features still work). */
export class ClimateMissingError extends Error {
  constructor(readonly siteId: string) {
    const site = siteById(siteId);
    const en = site?.name.en ?? siteId, ar = site?.name.ar ?? siteId;
    super(lang() === "ar" ? `بيانات مناخ ${ar} غير مثبّتة بعد.` : `Climate data for ${en} is not installed yet.`);
    this.name = "ClimateMissingError";
  }
}

const loaded = new Map<string, Promise<ClimateSource>>();
let last: ClimateSource | null = null;

/**
 * Load (once) and parse the built-in file of a site. `release` picks a specific installed release
 * (e.g. the one a saved project was made with); if it is not installed, the default (newest) is used.
 * Rejects with ClimateMissingError if the site has no file.
 */
export function loadBuiltinClimate(siteId = "baghdad", release?: string): Promise<ClimateSource> {
  const list = BUILTIN.get(siteId);
  const entry = list?.find((e) => e.release === release) ?? list?.[0];
  const key = `${siteId}@${entry?.release ?? ""}`;
  let p = loaded.get(key);
  if (!p) {
    if (!entry) return Promise.reject(new ClimateMissingError(siteId));
    p = fetch(entry.url)
      .then((r) => {
        if (!r.ok) throw new Error(`Climate file could not be read (${r.status}).`);
        return r.text();
      })
      .then((text) => (last = sourceFromText(text)));
    p.catch(() => loaded.delete(key));
    loaded.set(key, p);
  }
  return p;
}

/** Wrap a parsed EPW (built-in or a user's) for the charts. */
export function sourceFromText(text: string): ClimateSource {
  const data = parseEpw(text);
  const ours = /ERA5/i.test(data.location.source);
  return { data, label: epwLabel(data), credit: ours ? ERA5_CREDIT_SHORT : "" };
}

/** The most recently loaded climate source (null before the first load finishes). */
export function currentClimate(): ClimateSource | null {
  return last;
}
export function setCurrentClimate(s: ClimateSource) {
  last = s;
}
