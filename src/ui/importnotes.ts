/**
 * Notes of the Model panel's import report that are pure functions of the report (testable in
 * Node): reader warning codes in the user's language (review IMP-11), the size sanity check
 * (review IMP-4), the glass found per layer (review IMP-10), the recentring note (review IMP-12)
 * and the open-shell count (review IMP-13).
 */
import { fmt, lang, t } from "../i18n";
import { UNIT_SCALE, type ImportReport } from "../import/types";

/** A reader warning code (ImportReport.warnings: "code" or "code|key=value|...") in the current language; unknown text as it is. */
export function warningText(w: string): string {
  const T = t().report;
  const [code, ...kv] = w.split("|");
  if (code === "mtlMissing") return T.mtlMissing;
  const text = (T.w as Record<string, string>)[code];
  if (!text) return w;
  return fmt(text, Object.fromEntries(kv.map((x) => { const i = x.indexOf("="); return [x.slice(0, i), x.slice(i + 1)]; })));
}

/**
 * A size that is unusual for one building, for a "check the units" note (review IMP-4): over
 * 60 m tall with fewer than 50,000 triangles (a two-storey house read in cm came out 105 m tall
 * and 266 m long), or a plan over 2 km with fewer than 50,000 triangles.
 */
export function implausibleSize(r: Pick<ImportReport, "size" | "triangles">): boolean {
  const [x, y, z] = r.size;
  return r.triangles < 50_000 && (z > 60 || Math.max(x, y) > 2000);
}

/** Layers shown in the glass list before "and N more". */
export const GLASS_LAYERS_SHOWN = 8;

/**
 * Glass objects per layer (objectroles.ts glassSummary byLayer), most first, for the Model
 * panel, so the user can check what was taken as glass (review IMP-10: a pool and IFC space
 * volumes were glass and only a count was shown). Null when there is no glass.
 */
export function glassLayerList(byLayer: Record<string, number>): { items: [string, number][]; more: number } | null {
  const all = Object.entries(byLayer).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (!all.length) return null;
  return { items: all.slice(0, GLASS_LAYERS_SHOWN), more: Math.max(0, all.length - GLASS_LAYERS_SHOWN) };
}

/** Above this plan distance (m) between the file's origin and the model, the Model panel says the model was moved (review IMP-12). */
export const RECENTRED_NOTE_M = 1000;

/**
 * Plan distance (m) from the file's origin to the centre of the model in plan: the file
 * coordinates subtracted before converting to 32-bit floats (sourceOrigin) plus the centring
 * shift (importer.ts applyPlacement). Every model is centred for viewing; only a large distance
 * (georeferenced or site coordinates) is worth a note.
 */
export function offsetFromFileOrigin(r: Pick<ImportReport, "shift" | "sourceOrigin" | "units" | "upAxis">): number {
  const k = UNIT_SCALE[r.units] ?? 1;
  const [sx, sy, sz] = r.sourceOrigin ?? [0, 0, 0];
  // File axes to Noor's (applyPlacement): Y-up files turn +90° about X, (x, y, z) -> (x, -z, y).
  const wx = sx * k, wy = (r.upAxis === "y" ? -sz : sy) * k;
  return Math.hypot(wx - r.shift[0], wy - r.shift[1]);
}

/** Layers named in the open-shell note before "...". */
export const OPEN_LAYERS_SHOWN = 5;

/**
 * Closed-solid row and open-object note of the Model panel (review IMP-13), from report.shells;
 * null for reports without the check (very large models, projects saved before it).
 */
export function shellNotes(r: Pick<ImportReport, "shells">): { row: string; open: string | null } | null {
  const s = r.shells;
  if (!s) return null;
  const T = t().report;
  const n = s.closed + s.open;
  const row = fmt(T.closedOf, { c: s.closed.toLocaleString("en-US"), n: n.toLocaleString("en-US") });
  if (!s.open) return { row, open: null };
  const sep = lang() === "ar" ? "، " : ", ";
  const layers = Object.entries(s.openByLayer).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const list = layers.slice(0, OPEN_LAYERS_SHOWN).map(([l, k]) => `\u2068${l}\u2069 ${k.toLocaleString("en-US")}`).join(sep) + (layers.length > OPEN_LAYERS_SHOWN ? `${sep}…` : "");
  return { row, open: fmt(T.openShells, { n: s.open.toLocaleString("en-US"), list }) };
}
