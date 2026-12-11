/**
 * The project's code-pack choice, shared by every check (DESIGN.md §4). Set by the code-pack
 * panel (its applySettings runs when a project with codePacks settings opens); read by bind.ts.
 */
import { DEFAULT_PACK, getPack } from "./registry";
import { BUILDING_TYPES, ELEMENTS, type BuildingType, type CodePack, type Element } from "./types";
import type { ZoneResult } from "./zones";

export type ConstructionChoice = Partial<Record<Element, string>>;

export interface CodePackSettings {
  v: 1;
  /** Primary pack id. */
  pack: string;
  /** Extra packs checked as well (never the primary, never noor-defaults). */
  extras: string[];
  buildingType: BuildingType;
  /** Per pack: option id → value id. */
  options: Record<string, Record<string, string>>;
  /** Library construction (or glazing material) per element for the envelope check. */
  constructions: ConstructionChoice;
}

export const defaultCodePackSettings = (): CodePackSettings => ({ v: 1, pack: DEFAULT_PACK, extras: [], buildingType: "nonDwelling", options: {}, constructions: {} });

const idOk = (x: unknown): x is string => typeof x === "string" && /^[a-z0-9-]{1,48}$/.test(x);

/** Settings from a project file (maybe older, maybe hand-edited): unknown packs and values are dropped. */
export function normalizeCodePackSettings(s: unknown, known: (id: string) => CodePack | undefined = getPack): CodePackSettings {
  const d = defaultCodePackSettings();
  const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
  const pack = idOk(o.pack) && known(o.pack) ? o.pack : d.pack;
  const extras = Array.isArray(o.extras) ? [...new Set(o.extras.filter((x): x is string => idOk(x) && !!known(x) && x !== pack && x !== DEFAULT_PACK))].slice(0, 6) : [];
  const buildingType = BUILDING_TYPES.includes(o.buildingType as BuildingType) ? (o.buildingType as BuildingType) : d.buildingType;
  const options: CodePackSettings["options"] = {};
  if (o.options && typeof o.options === "object") {
    for (const [pid, m] of Object.entries(o.options as Record<string, unknown>)) {
      const p = known(pid);
      if (!p || !m || typeof m !== "object") continue;
      for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
        const opt = p.options?.find((x) => x.id === k);
        if (opt && opt.values.some((x) => x.id === v)) (options[pid] ??= {})[k] = v as string;
      }
    }
  }
  const constructions: ConstructionChoice = {};
  if (o.constructions && typeof o.constructions === "object") {
    for (const [k, v] of Object.entries(o.constructions as Record<string, unknown>)) if (ELEMENTS.includes(k as Element) && idOk(v)) constructions[k as Element] = v;
  }
  return { v: 1, pack, extras, buildingType, options, constructions };
}

let current: CodePackSettings = defaultCodePackSettings();
let zone: ZoneResult | null = null;
const listeners = new Set<() => void>();

export const activeSettings = (): CodePackSettings => current;

/** The active packs: primary first, then extras (unknown ids skipped). */
export function activePacks(s: CodePackSettings = current, known: (id: string) => CodePack | undefined = getPack): CodePack[] {
  return [s.pack, ...s.extras].map((id) => known(id)).filter((p): p is CodePack => !!p);
}

/** What can change a bound limit or a code reference: everything but the envelope constructions. */
const signature = (s: CodePackSettings, z: ZoneResult | null) => JSON.stringify([s.pack, s.extras, s.buildingType, s.options, z?.zone ?? null]);

/**
 * Stores a copy (callers keep mutating their own object). Listeners run only when something that
 * can change another check changed: a construction choice never wakes the other panels.
 */
export function setActiveSettings(s: CodePackSettings) {
  const before = signature(current, zone);
  current = structuredClone(s);
  if (signature(current, zone) !== before) notify();
}

/** The project's resolved climate zone (set by the code-pack panel), for zone-scoped rows. */
export const activeZone = (): ZoneResult | null => zone;
export function setActiveZone(z: ZoneResult | null) {
  const before = signature(current, zone);
  zone = z;
  if (signature(current, zone) !== before) notify();
}

function notify() { for (const f of [...listeners]) f(); }

/** Called when the choice changes; returns the unsubscribe function. */
export function onActivePacks(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** The option value a pack uses (the project's choice, else the pack's default). */
export function optionValue(p: CodePack, id: string, s: CodePackSettings = current): string | undefined {
  return s.options[p.id]?.[id] ?? p.options?.find((o) => o.id === id)?.default;
}
