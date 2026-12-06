/**
 * Built-in climate files.
 *
 * Bundling choice: the release EPW is imported as a Vite `?url` asset (copied
 * unchanged into the app, ~1.7 MB, loaded from disk, so it works offline)
 * and parsed on first use by the same parser a user's own EPW will go
 * through. Reasons:
 *  - The shipped file stays byte-identical to the release (its header keeps
 *    the CC-BY credit and release name; the spec embeds this same file in
 *    .noor projects), so there is no second, converted copy to keep in step
 *    with each 6-monthly refresh.
 *  - It is fetched only when Climate charts open, so it does not grow the
 *    start-up JavaScript. Parsing 8760 rows takes ~20 ms.
 */
import baghdadUrl from "../../data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw?url";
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

const BUILTIN: Record<string, { url: string; release: string }> = {
  baghdad: { url: baghdadUrl, release: "2026.2" },
};

const loaded = new Map<string, Promise<ClimateSource>>();
let last: ClimateSource | null = null;

/** Load (once) and parse the built-in file of a site. */
export function loadBuiltinClimate(siteId = "baghdad"): Promise<ClimateSource> {
  let p = loaded.get(siteId);
  if (!p) {
    const entry = BUILTIN[siteId];
    if (!entry) return Promise.reject(new Error(`No built-in climate file for ${siteId}.`));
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
