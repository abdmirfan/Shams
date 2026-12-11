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
import { SARAH_CREDIT_SHORT } from "../export/credits";

export interface ClimateSource {
  data: EpwData;
  /** Release name for result headers and exports, e.g. "Baghdad ERA5 2026.2". */
  label: string;
  /** Short attribution for charts. */
  credit: string;
  /** The file's own text (daylight hands it to Radiance's gendaymtx). Absent in tests that build a source by hand. */
  text?: string;
  /** Set when this is the project's future weather file: its short label, e.g. "SSP2-4.5 2050s". */
  future?: string;
  /** Its direct/diffuse split was corrected to PVGIS-SARAH3 (release 2026.2d): exports add SARAH_CREDIT. */
  satellite?: boolean;
}

/** Short CC-BY credit for chart footers (the full text is in the EPW header and on the methods page). */
export const ERA5_CREDIT_SHORT = "Contains modified Copernicus Climate Change Service information 2026 (ERA5, Hersbach et al., CC-BY-4.0)";

/**
 * The shipped files: exactly those listed in data/epw/releases.json, provided by the Vite plugin in
 * tools/climate/shipping.mjs (one `?url` asset per listed file). There is deliberately no glob over
 * data/epw: a folder there that the manifest does not list (an internal build, a comparison file)
 * is never bundled, and `npm run check:climate` stops any build that would include one. Only URLs
 * are collected here; a file is fetched when its city's climate is first needed.
 *
 * Release names are "YYYY.N" (plain ERA5, e.g. 2026.2) with an optional letter for a different
 * processing of the same record (2026.2b = elevation-adjusted). Station-corrected "c" releases can
 * never be listed. Every shipped release of a city is kept, so a project can ask for the one it was
 * made with.
 */
import { DEFAULT_RELEASE, FILES } from "virtual:noor-climate-releases";

/** Newer first: by year.half numerically, then a lettered variant before the plain release. */
export function compareReleases(a: string, b: string): number {
  const pa = /^(\d{4})\.(\d+)([a-z]?)$/.exec(a), pb = /^(\d{4})\.(\d+)([a-z]?)$/.exec(b);
  if (!pa || !pb) return a.localeCompare(b);
  return Number(pb[1]) - Number(pa[1]) || Number(pb[2]) - Number(pa[2]) || pb[3].localeCompare(pa[3]);
}

const BUILTIN = new Map<string, { url: string; release: string }[]>();
for (const f of FILES) {
  const list = BUILTIN.get(f.site) ?? [];
  list.push({ url: f.url, release: f.release });
  list.sort((x, y) => compareReleases(x.release, y.release));
  BUILTIN.set(f.site, list);
}

/** The release new projects use (the manifest's explicit `default`, not simply the newest). */
export const DEFAULT_CLIMATE_RELEASE: string = DEFAULT_RELEASE;

/** True when the climate file of a site is part of this build. */
export function hasBuiltinClimate(siteId: string): boolean {
  return BUILTIN.has(siteId);
}
/**
 * Release a new project uses for a site: the manifest default when that site has it, else the
 * site's newest shipped release (null if the site has none).
 */
export function builtinRelease(siteId: string): string | null {
  const list = BUILTIN.get(siteId);
  if (!list) return null;
  return list.find((e) => e.release === DEFAULT_RELEASE)?.release ?? list[0].release;
}
/** Every shipped release of a site, newest first. */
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
const texts = new Map<string, Promise<string>>();
let last: ClimateSource | null = null;

/** The installed file for a site and release (the site's default release when that one is not installed). */
function builtinEntry(siteId: string, release?: string) {
  const list = BUILTIN.get(siteId);
  return list?.find((e) => e.release === release) ?? list?.find((e) => e.release === builtinRelease(siteId));
}

/**
 * The text of a site's built-in EPW, exactly as shipped (fetched once per site and release; same
 * choice of release as loadBuiltinClimate). For tools that rewrite the file line by line, such as
 * future-climate morphing. Rejects with ClimateMissingError if the site has no file.
 */
export function builtinClimateText(siteId = "baghdad", release?: string): Promise<string> {
  const entry = builtinEntry(siteId, release);
  if (!entry) return Promise.reject(new ClimateMissingError(siteId));
  const key = `${siteId}@${entry.release}`;
  let p = texts.get(key);
  if (!p) {
    p = fetch(entry.url).then((r) => {
      if (!r.ok) throw new Error(`Climate file could not be read (${r.status}).`);
      return r.text();
    });
    p.catch(() => texts.delete(key));
    texts.set(key, p);
  }
  return p;
}

/**
 * A change applied to one site's built-in file before anything reads it: the project's future
 * weather file (src/project/futureclimate.ts). It applies only to its own site and release, so
 * another city, or a project whose release is not installed, gets the plain file.
 */
export interface ClimateTransform {
  site: string;
  release: string;
  /** Unique per installed transform (cache key): a new transform never meets an old one's cached data. */
  key: string;
  /**
   * The changed text, its short label for result headers ("SSP2-4.5 2050s") and its credit for
   * chart footers; null when it could not be built (the plain file is used and the app says why).
   */
  apply(baseText: string): Promise<{ text: string; label: string; credit: string } | null>;
}
let transform: ClimateTransform | null = null;

/** Installs (or with null removes) the project's climate transform. Callers reset their climate results. */
export function setClimateTransform(t: ClimateTransform | null) {
  transform = t;
  last = null;
  // Parsed files of earlier transforms are never asked for again (keys are unique): free them.
  for (const k of [...loaded.keys()]) if (k.includes("#")) loaded.delete(k);
}
function transformFor(siteId: string, release: string): ClimateTransform | null {
  return transform && transform.site === siteId && transform.release === release ? transform : null;
}

/**
 * Identifies the data loadBuiltinClimate gives for a site and release right now: changes when the
 * release or the project's transform changes, so a view holding older data knows to reload.
 */
export function climateKey(siteId: string, release?: string): string {
  const entry = builtinEntry(siteId, release);
  const tr = entry ? transformFor(siteId, entry.release) : null;
  return `${siteId}@${entry?.release ?? release ?? ""}${tr ? `#${tr.key}` : ""}`;
}

/**
 * The project's climate file as text: the built-in file with the project's transform applied when it
 * matches (a future weather file), else exactly as shipped. For engines that read the EPW itself.
 */
export async function projectClimateText(siteId = "baghdad", release?: string): Promise<string> {
  const entry = builtinEntry(siteId, release);
  if (!entry) throw new ClimateMissingError(siteId);
  const base = await builtinClimateText(siteId, entry.release);
  const tr = transformFor(siteId, entry.release);
  return (tr ? (await tr.apply(base))?.text : null) ?? base;
}

/**
 * Load (once) and parse the climate file of a site: the built-in file, with the project's transform
 * applied when one matches (setClimateTransform). `release` picks a specific installed release
 * (e.g. the one a saved project was made with); if it is not installed, the site's default (builtinRelease).
 * Rejects with ClimateMissingError if the site has no file.
 */
export function loadBuiltinClimate(siteId = "baghdad", release?: string): Promise<ClimateSource> {
  const entry = builtinEntry(siteId, release);
  const tr = entry ? transformFor(siteId, entry.release) : null;
  const key = `${siteId}@${entry?.release ?? ""}${tr ? `#${tr.key}` : ""}`;
  let p = loaded.get(key);
  if (!p) {
    if (!entry) return Promise.reject(new ClimateMissingError(siteId));
    p = builtinClimateText(siteId, entry.release).then(async (base) => {
      const changed = tr ? await tr.apply(base) : null;
      const src = sourceFromText(changed?.text ?? base);
      if (changed) {
        src.future = changed.label;
        src.label = `${src.label} · ${changed.label}`;
        src.credit = [src.credit, changed.credit].filter(Boolean).join(" ");
      }
      // Only the source of the transform still installed becomes "last" (a slow load of a removed one does not).
      if (!tr || transform === tr) last = src;
      return src;
    });
    p.catch(() => loaded.delete(key));
    loaded.set(key, p);
  }
  return p;
}

/** Wrap a parsed EPW (built-in or a user's) for the charts. */
export function sourceFromText(text: string): ClimateSource {
  const data = parseEpw(text);
  const ours = /ERA5/i.test(data.location.source);
  // The split-corrected releases say so in COMMENTS 1 (tools/climate/split_correct.py NOTE).
  const satellite = ours && text.slice(0, 4096).includes("PVGIS-SARAH3");
  const credit = ours ? (satellite ? `${ERA5_CREDIT_SHORT}; ${SARAH_CREDIT_SHORT}` : ERA5_CREDIT_SHORT) : "";
  return { data, label: epwLabel(data), credit, text, ...(satellite ? { satellite } : {}) };
}

/** The most recently loaded climate source (null before the first load finishes). */
export function currentClimate(): ClimateSource | null {
  return last;
}
export function setCurrentClimate(s: ClimateSource) {
  last = s;
}
