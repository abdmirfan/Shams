/** Whether a requirement applies to the project (building type, pack option, zone, date). */
import { isAnalysisHidden } from "../../ui/analyses/hidden";
import { optionValue, type CodePackSettings } from "./active";
import type { CodePack, Requirement } from "./types";
import { zoneMatches, type ZoneResult } from "./zones";

export interface ApplyContext {
  settings: CodePackSettings;
  /** The resolved climate zone, or null while unknown (zone filters then do not hide rows). */
  zone: ZoneResult | null;
  /** Today, YYYY-MM-DD. */
  today: string;
  /** Window-to-wall ratio in %, or null/absent while unknown (WWR rows then wait for it). */
  wwr?: number | null;
}

/** Whether a WWR in % lies in a row's range (inclusive bounds unless flagged exclusive). */
export function wwrIn(w: NonNullable<NonNullable<Requirement["applicability"]>["wwr"]>, pct: number): boolean {
  if (w.min !== undefined && (w.minExclusive ? !(pct > w.min) : !(pct >= w.min))) return false;
  if (w.max !== undefined && (w.maxExclusive ? !(pct < w.max) : !(pct <= w.max))) return false;
  return true;
}

export type InForce = "inForce" | "notYet" | "superseded";

export function inForce(r: Requirement, today: string): InForce {
  const a = r.applicability;
  if (a?.effectiveFrom && today < a.effectiveFrom) return "notYet";
  if (a?.effectiveUntil && today >= a.effectiveUntil) return "superseded";
  return "inForce";
}

/** Applies to this project (ignoring dates, which are reported separately). */
export function applies(p: CodePack, r: Requirement, c: ApplyContext): boolean {
  const a = r.applicability;
  if (!a) return true;
  if (a.buildingTypes && !a.buildingTypes.includes(c.settings.buildingType)) return false;
  for (const o of a.options ?? []) {
    const v = optionValue(p, o.id, c.settings);
    if (v === undefined || !o.values.includes(v)) return false;
  }
  if (a.zones && c.zone && a.zones.system === c.zone.system && !zoneMatches(a.zones.list, c.zone)) return false;
  if (a.wwr && c.wwr != null && !wwrIn(a.wwr, c.wwr)) return false;
  return true;
}

export const todayIso = (d = new Date()) => d.toISOString().slice(0, 10);

/**
 * Rows whose check is run by a tool that is hidden (src/ui/analyses/hidden.ts) are not listed: LEED
 * daylight and EN 17037 (daylight, green-building pre-checks), TM52/TM59 (overheating). They come
 * back with the tool.
 */
const CHECK_TOOLS: [RegExp, string[]][] = [
  [/^(leed|en17037)\./, ["daylight", "greenPrechecks"]],
  [/^tm5[29]\./, ["overheatingCheck"]],
];

export function checkIsHidden(check: string): boolean {
  return CHECK_TOOLS.some(([re, ids]) => re.test(check) && ids.every(isAnalysisHidden));
}

/** True while the tools that the pack texts name (daylight, overheating, green-building pre-checks) are all hidden. */
export const packTextsHidden = () => ["daylight", "overheatingCheck", "greenPrechecks"].every(isAnalysisHidden);
