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

const BUILTIN = new Map<string, { url: string; release: string }>();
for (const [path, url] of Object.entries(FILES)) {
  const m = /\/IRQ_([A-Za-z]+)_ERA5-Shams_([\d.]+)\.epw$/.exec(path);
  if (!m) continue;
  const id = m[1].toLowerCase();
  const cur = BUILTIN.get(id);
  // Newest release wins when a city has more than one.
  if (!cur || m[2].localeCompare(cur.release, undefined, { numeric: true }) > 0) BUILTIN.set(id, { url, release: m[2] });
}

/** True when the climate file of a site is part of this build. */
export function hasBuiltinClimate(siteId: string): boolean {
  return BUILTIN.has(siteId);
}
/** Release name of a site's installed file (null if none). */
export function builtinRelease(siteId: string): string | null {
  return BUILTIN.get(siteId)?.release ?? null;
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

/** Load (once) and parse the built-in file of a site. Rejects with ClimateMissingError if it is not installed. */
export function loadBuiltinClimate(siteId = "baghdad"): Promise<ClimateSource> {
  let p = loaded.get(siteId);
  if (!p) {
    const entry = BUILTIN.get(siteId);
    if (!entry) return Promise.reject(new ClimateMissingError(siteId));
    p = fetch(entry.url)
      .then((r) => {
        if (!r.ok) throw new Error(`Climate file could not be read (${r.status}).`);
        return r.text();
      })
      .then((text) => (last = sourceFromText(text)));
    p.catch(() => loaded.delete(siteId));
    loaded.set(siteId, p);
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
