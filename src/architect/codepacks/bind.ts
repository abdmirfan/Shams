/**
 * How the existing checks read limits from the active packs (DESIGN.md §5).
 *
 * packLimit(key, fallback): the first active pack (primary, then extras) with an applicable,
 * in-force row for `key` whose status is "verified" (checked against the official PDF) supplies
 * the value and its code / edition / clause; otherwise the module's own constant is used and
 * labelled as Noor's default. Rows that are only transcribed (pending), or not transcribed, never
 * change a number. Zone-scoped rows bind only when the project's zone is known and matches; rows
 * that depend on the window-to-wall ratio never bind (no check here knows it). codeRefs(keys) lists what every active pack says about those keys, for
 * the "Code references" block of each panel.
 */
import { activePacks, activeSettings, activeZone, type CodePackSettings } from "./active";
import { type ZoneResult } from "./zones";
import { applies, inForce, todayIso } from "./applies";
import type { CodePack, Requirement, Status } from "./types";

/** Keys the existing checks bind, with Noor's default and where that default comes from. */
export const CHECK_DEFAULTS: Record<string, { value: number; module: "compliance" | "overheating" | "condensation"; basis: string }> = {
  "leed.sda.avg1": { value: 0.4, module: "compliance", basis: "compliance/leed.ts, checked against LEEDuser NC-v4.1 EQc7" },
  "leed.sda.avg2": { value: 0.55, module: "compliance", basis: "compliance/leed.ts, checked against LEEDuser NC-v4.1 EQc7" },
  "leed.sda.avg3": { value: 0.75, module: "compliance", basis: "compliance/leed.ts, checked against LEEDuser NC-v4.1 EQc7" },
  "leed.sda.exemplary": { value: 0.75, module: "compliance", basis: "compliance/leed.ts (Healthcare exemplary performance), checked against LEEDuser NC-v4.1 EQc7" },
  "leed.sda.space": { value: 0.55, module: "compliance", basis: "compliance/leed.ts, checked against LEEDuser NC-v4.1 EQc7" },
  "leed.ase.max": { value: 0.1, module: "compliance", basis: "compliance/leed.ts, checked against LEEDuser NC-v4.1 EQc7" },
  "tm52.c1.share": { value: 0.03, module: "overheating", basis: "overheating/criteria.ts (research/urban-analysis-part2.md §4.2)" },
  "tm52.c2.max": { value: 6, module: "overheating", basis: "overheating/criteria.ts (research/urban-analysis-part2.md §4.2)" },
  "tm52.c3.max": { value: 4, module: "overheating", basis: "overheating/criteria.ts (research/urban-analysis-part2.md §4.2)" },
  "tm59.b.limitC": { value: 26, module: "overheating", basis: "overheating/criteria.ts (research/urban-analysis-part2.md §4.2)" },
  "tm59.b.maxHours": { value: 32, module: "overheating", basis: "overheating/criteria.ts: 1 % of 3285 night hours, 33 h or more fails" },
  "iso13788.phiSiCr": { value: 0.8, module: "condensation", basis: "condensation/glaser.ts (ISO 13788:2012 5.3 as documented there)" },
};

export interface CodeRef {
  pack: string;
  code: string;
  edition: string;
  clause: string;
  status: Status;
  url: string;
}

export interface BoundLimit {
  value: number;
  from: "pack" | "default";
  ref?: CodeRef;
}

const refOf = (p: CodePack, r: Requirement): CodeRef => ({ pack: p.id, code: r.code, edition: r.edition, clause: r.clause, status: r.status, url: r.source.url });

function rowsFor(key: string, s: CodePackSettings, packs: CodePack[], today: string, zone: ZoneResult | null): { p: CodePack; r: Requirement }[] {
  const out: { p: CodePack; r: Requirement }[] = [];
  const ctx = { settings: s, zone, today };
  for (const p of packs) for (const r of p.requirements) {
    if (r.check !== key || !applies(p, r, ctx) || inForce(r, today) !== "inForce") continue;
    const a = r.applicability;
    if (a?.wwr) continue;
    // Binding is stricter than display: a letterless zone (no rain data) does not bind a lettered row.
    if (a?.zones && !(zone && a.zones.system === zone.system && a.zones.list.some((z) => z === zone.zone || (/^\d$/.test(z) && Number(z) === zone.thermal)))) continue;
    out.push({ p, r });
  }
  return out;
}

export function packLimit(key: string, fallback: number, s: CodePackSettings = activeSettings(), packs: CodePack[] = activePacks(s), today = todayIso(), zone: ZoneResult | null = activeZone()): BoundLimit {
  const hit = rowsFor(key, s, packs, today, zone).find(({ r }) => r.status === "verified" && typeof r.limit === "number");
  return hit ? { value: hit.r.limit!, from: "pack", ref: refOf(hit.p, hit.r) } : { value: fallback, from: "default" };
}

export interface RefLine {
  key: string;
  /** "pack": a verified pack value is used; "default": Noor's value is used. */
  used: "pack" | "default";
  value: number;
  /** The row that supplied the value (used === "pack"). */
  ref?: CodeRef;
  /** Every active pack row for this key (verified or not), in pack order. */
  rows: (CodeRef & { limit: number | null; candidate: number | null })[];
}

export function codeRefs(keys: string[], s: CodePackSettings = activeSettings(), packs: CodePack[] = activePacks(s), today = todayIso(), zone: ZoneResult | null = activeZone()): RefLine[] {
  return keys.map((key) => {
    const d = CHECK_DEFAULTS[key];
    const b = packLimit(key, d?.value ?? NaN, s, packs, today, zone);
    const rows = rowsFor(key, s, packs, today, zone).map(({ p, r }) => ({ ...refOf(p, r), limit: r.limit, candidate: r.candidate?.value ?? null }));
    return { key, used: b.from, value: b.value, ...(b.ref ? { ref: b.ref } : {}), rows };
  });
}
