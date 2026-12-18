/**
 * Notes of the Model panel's import report that are pure functions of the report (testable in
 * Node): reader warning codes in the user's language (review IMP-11) and the size sanity check
 * (review IMP-4).
 */
import { fmt, t } from "../i18n";
import type { ImportReport } from "../import/types";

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
