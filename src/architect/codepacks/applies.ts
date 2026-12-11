/** Whether a requirement applies to the project (building type, pack option, zone, date). */
import { optionValue, type CodePackSettings } from "./active";
import type { CodePack, Requirement } from "./types";
import { zoneMatches, type ZoneResult } from "./zones";

export interface ApplyContext {
  settings: CodePackSettings;
  /** The resolved climate zone, or null while unknown (zone filters then do not hide rows). */
  zone: ZoneResult | null;
  /** Today, YYYY-MM-DD. */
  today: string;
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
  return true;
}

export const todayIso = (d = new Date()) => d.toISOString().slice(0, 10);
