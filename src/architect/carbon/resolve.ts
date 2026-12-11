/**
 * Picks the factor of each material from the user's choice (pure): bundled CLF row,
 * ÖKOBAUDAT dataset from the local cache, the user's own value, or nothing. Never falls
 * back silently: every outcome says where the value came from, or why there is none.
 */
import { CLF, clfEntry, clfFactor, clfMatches, type ClfFile } from "./clf";
import { carbonMapping, type CarbonMapping } from "./mapping";
import { oekobaudatFactor, type OekobaudatDataset } from "./oekobaudat";
import type { MaterialChoice } from "./settings";
import type { CarbonFactor } from "./types";

export type Resolution =
  | { status: "ok"; factor: CarbonFactor }
  /** Material explicitly without data (site surface, placeholder, local soil) or user chose none. */
  | { status: "none"; reason: "noData" | "chosenNone" | "noClf" | "unmapped" }
  /** "My own value" chosen but not complete yet: needs a value above zero and its source. */
  | { status: "userIncomplete"; needs: ("value" | "source")[] }
  /** ÖKOBAUDAT dataset chosen but not in this machine's cache (fetch again). */
  | { status: "needsFetch"; uuid: string; version: string }
  /** The source row exists but its declared unit cannot be used (enter a user value). */
  | { status: "badUnit"; label: string };

export interface ResolveContext {
  clf?: ClfFile;
  /** Cached ÖKOBAUDAT datasets by `${uuid}@${version}` (and by uuid for the latest). */
  oekobaudat: Map<string, OekobaudatDataset>;
  today?: string;
}

export function datasetIndex(list: readonly OekobaudatDataset[]): Map<string, OekobaudatDataset> {
  const m = new Map<string, OekobaudatDataset>();
  for (const d of list) {
    m.set(`${d.uuid}@${d.version}`, d);
    const prev = m.get(d.uuid);
    if (!prev || d.fetched > prev.fetched) m.set(d.uuid, d);
  }
  return m;
}

/** What a "My own value" choice still lacks: a value above zero and the source it comes from. */
export function userNeeds(c: Extract<MaterialChoice, { source: "user" }>): ("value" | "source")[] {
  const out: ("value" | "source")[] = [];
  if (c.value == null || !Number.isFinite(c.value) || c.value <= 0) out.push("value");
  if (!c.note.trim()) out.push("source");
  return out;
}

/** The user's value as a factor (A1-A3 only; C and D stay undeclared for this material). Check userNeeds first. */
export function userFactor(c: Extract<MaterialChoice, { source: "user" }>, today = ""): CarbonFactor {
  return {
    unit: { kind: c.unit, amount: c.amount, raw: `${c.amount} ${c.unit}` },
    values: c.value != null ? { "A1-A3": c.value } : {},
    source: {
      kind: "user", label: c.note || "user value", version: "user value", region: c.region || "?",
      attribution: c.note || "user value", ...(today ? { retrieved: today } : {}),
    },
  };
}

export function resolveFactor(materialId: string, choice: MaterialChoice | undefined, ctx: ResolveContext, map: CarbonMapping | undefined = carbonMapping(materialId)): Resolution {
  const clf = ctx.clf ?? CLF;
  const c = choice ?? { source: "auto" };
  switch (c.source) {
    case "none": return { status: "none", reason: "chosenNone" };
    case "user": {
      const needs = userNeeds(c);
      return needs.length ? { status: "userIncomplete", needs } : { status: "ok", factor: userFactor(c, ctx.today) };
    }
    case "oekobaudat": {
      const ds = ctx.oekobaudat.get(`${c.uuid}@${c.version}`) ?? (c.version ? undefined : ctx.oekobaudat.get(c.uuid));
      if (!ds) return { status: "needsFetch", uuid: c.uuid, version: c.version };
      const f = oekobaudatFactor(ds, c.scenario);
      return f ? { status: "ok", factor: f } : { status: "badUnit", label: ds.name };
    }
    case "clf": {
      const e = clfEntry(c.id, clf);
      if (!e) return { status: "none", reason: "noClf" };
      const f = clfFactor(e, clf);
      return f ? { status: "ok", factor: f } : { status: "badUnit", label: e.productType || e.category };
    }
    case "auto": {
      if (!map) return { status: "none", reason: "unmapped" };
      if (map.noData) return { status: "none", reason: "noData" };
      // The mapping's chosen CLF row (see mapping.ts for why each was chosen), else an unambiguous match.
      const def = map.clfDefault ? clfEntry(map.clfDefault, clf) : undefined;
      const defFactor = def ? clfFactor(def, clf) : null;
      if (defFactor) return { status: "ok", factor: defFactor };
      const usable = clfMatches(map.clf, clf).map((e) => clfFactor(e, clf)).filter((f): f is CarbonFactor => !!f);
      // Only an unambiguous CLF row is used automatically; several rows → the user picks one.
      return usable.length === 1 ? { status: "ok", factor: usable[0] } : { status: "none", reason: "noClf" };
    }
  }
}
