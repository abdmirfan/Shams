/**
 * The booklet's energy section: runs Noor's full-year energy study (src/architect/annual/run.ts
 * simulateYear) once for the open model, with the inputs every energy run in Noor reads
 * (powerCutDeps: rooms, model hash, climate, engine, material data), and reduces its result to
 * plain facts for the energy page (energy-page.ts). No calculation of its own: every number here is
 * a field of AnnualResult, a sum of its rows, or a share of one sum in another.
 *
 * The booklet never fails because of this section: no engine, no rooms or a failed run give a
 * "skipped" value with the reason, and the page says why. Only cancelling stops the booklet
 * (the AbortError is thrown on).
 */
import { savedAnnualSettings } from "../annual/current";
import type { AnalysisHost } from "../../ui/analyses";
import { DEFAULT_CONSTRUCTION_SETS, DEFAULT_PROGRAMS } from "../../energy/assemble";
import type { Carrier, EndUse, RunMode } from "../../energy/results";
import { powerCutDeps } from "../powercut/module";
import type { EngineState } from "../powercut/panel";
import type { PowerCutDeps } from "../powercut/run";
import type { EnergyTerrain } from "../powercut/scenario";
import {
  defaultAnnualSettings, NoRoomsError, normalizeAnnualSettings, simulateYear, systemName,
  type AnnualResult, type AnnualSettings, type AnnualStage, type SystemChoice,
} from "../annual/run";
import { AR as AAR, EN as AEN } from "../annual/strings";

/** What the booklet's energy section needs from the app. bookletEnergyDeps(host) builds it. */
export interface BookletEnergyDeps {
  /** Rooms, model hash, climate, engine, material data: powerCutDeps(host).run, or fakes in tests. */
  run: PowerCutDeps;
  /** Whether EnergyPlus can run here (powerCutDeps(host).engine). */
  engine(): Promise<EngineState>;
  /**
   * The full-year study's settings to use (the project's "energyYear" settings, any shape: they are
   * normalised). Absent or undefined: Noor's defaults (defaultAnnualSettings).
   */
  settings?(): unknown;
}

export function bookletEnergyDeps(host: AnalysisHost): BookletEnergyDeps {
  const base = powerCutDeps(host);
  return { run: base.run, engine: base.engine, settings: savedAnnualSettings };
}

/** Text in both languages (the page picks one). */
export interface Both { id: string; en: string; ar: string }

export interface EnergyRoomFact {
  name: string;
  conditioned: boolean;
  /** Heat removed from / added to the room over the year, kWh (null: the run gives none). */
  coolingKWh: number | null;
  heatingKWh: number | null;
  /** This room's share of the cooling delivered to all rooms, % (null when no cooling was delivered). */
  coolingSharePct: number | null;
  /** Highest hourly operative temperature, °C. */
  maxOperativeC: number;
}

export interface EnergyUseFact {
  endUse: EndUse;
  carrier: Carrier;
  kWh: number;
  /** Share of the year's energy at the building (all uses, all carriers), %. */
  sharePct: number;
}

/** Plain data for the energy page: AnnualResult reduced to what the page prints. */
export interface EnergyFacts {
  mode: RunMode;
  /** "project": the settings came from the project; "default": Noor's defaults for the study. */
  settingsSource: "project" | "default";
  system: Both;
  program: Both;
  construction: Both;
  terrain: EnergyTerrain;
  coolerShutOffRh: number | null;
  climateLabel: string;
  engineVersion: string;
  floorArea: number;
  conditionedArea: number;
  /** Energy at the building over the year, all uses and carriers, kWh (EnergyPlus site energy). */
  totalKWh: number;
  /** Electricity over the year, kWh. */
  electricityKWh: number;
  /** kWh per m² of conditioned floor per year, from EnergyPlus (null when nothing is conditioned). */
  eui: number | null;
  /** Electricity per m² of floor (all floor, conditioned or not) per year (null without floor area). */
  electricityPerM2: number | null;
  /** Uses, largest first (rows under 0.05 kWh are dropped by the study). */
  endUses: EnergyUseFact[];
  /** Cooling and heating as uses: all carriers, the electricity part, and its share of all electricity (%, null when there is no electricity). */
  cooling: { kWh: number; electricityKWh: number; shareOfElectricityPct: number | null };
  heating: { kWh: number; electricityKWh: number; shareOfElectricityPct: number | null };
  /** Heat removed from / added to all rooms over the year, kWh (sum of the room rows; null when no room has any). */
  deliveredCoolingKWh: number | null;
  deliveredHeatingKWh: number | null;
  peaks: { heatingKW: number; coolingKW: number; hvacElectricityKW: number | null };
  unmetHours: { heating: number; cooling: number };
  waterM3: number | null;
  design: { heatingC: number; coolingC: number; coolingWetBulbC: number };
  /** Rooms ranked by cooling delivered ("cooling"), or by highest operative temperature when no room is cooled ("temperature"). */
  rankBy: "cooling" | "temperature";
  /** The first rooms of that ranking (at most TOP_ROOMS). */
  topRooms: EnergyRoomFact[];
  roomCount: number;
  /** Rooms the engine gave no series for (names). */
  missing: string[];
  /** The study's run notes (English, as the engine and the model builder wrote them). */
  notes: string[];
}

export type SkipReason =
  /** The model has no rooms. */
  | "noRooms"
  /** EngineState reasons (src/architect/powercut/panel.ts). */
  | "noApp" | "missing" | "noHostRooms" | "noHostSha" | "noModel" | "noSha"
  /** The run itself failed (detail: the error message, English). */
  | "failed";

export type BookletEnergy = { ok: true; facts: EnergyFacts } | { ok: false; reason: SkipReason; detail?: string };

export const TOP_ROOMS = 5;

const abortError = () => new DOMException("Cancelled.", "AbortError");
const isAbort = (e: unknown) => (e instanceof DOMException && e.name === "AbortError") || (e as Error)?.name === "AbortError" || (e as Error)?.name === "CancelledError";

/**
 * Runs the full-year study once and returns its facts, or why it was skipped. `onProgress` gets the
 * study's stage ("rooms", "climate", "model", "simulation", "results": AnnualStage, labels in
 * src/architect/annual/strings.ts stages) and a fraction 0-1 (null while EnergyPlus starts up).
 * Throws an AbortError when cancelled.
 */
export async function runBookletEnergy(
  deps: BookletEnergyDeps,
  opts: { signal?: AbortSignal; onProgress?(stage: string, f: number | null): void } = {},
): Promise<BookletEnergy> {
  const signal = opts.signal ?? new AbortController().signal;
  if (signal.aborted) throw abortError();
  const st = await deps.engine().catch((e): EngineState => ({ ok: false, why: "missing", detail: e instanceof Error ? e.message : String(e) }));
  if (signal.aborted) throw abortError();
  if (!st.ok) return st.why === "missing" ? { ok: false, reason: "missing", detail: st.detail } : { ok: false, reason: st.why };
  const saved = deps.settings?.();
  const settings = saved === undefined ? defaultAnnualSettings() : normalizeAnnualSettings(saved);
  let r: AnnualResult;
  try {
    r = await simulateYear(settings, deps.run, { signal, onStage: (stage: AnnualStage, f) => opts.onProgress?.(stage, f) });
  } catch (e) {
    if (signal.aborted || isAbort(e)) throw abortError();
    if (e instanceof NoRoomsError) return { ok: false, reason: "noRooms" };
    return { ok: false, reason: "failed", detail: e instanceof Error ? e.message : String(e) };
  }
  if (signal.aborted) throw abortError();
  return { ok: true, facts: energyFacts(r, saved === undefined ? "default" : "project") };
}

const programOf = (id: string): Both => { const p = DEFAULT_PROGRAMS.find((x) => x.id === id); return { id, en: p?.names.en ?? id, ar: p?.names.ar ?? id }; };
const setOf = (id: string): Both => { const c = DEFAULT_CONSTRUCTION_SETS.find((x) => x.id === id); return { id, en: c?.names.en ?? id, ar: c?.names.ar ?? id }; };
const systemOf = (id: SystemChoice): Both => ({ id, en: systemName(id, false, AEN), ar: systemName(id, true, AAR) });
const share = (part: number, whole: number) => (whole > 0 ? (100 * part) / whole : null);
const fin = (x: number | null | undefined) => (x !== null && x !== undefined && Number.isFinite(x) ? x : null);

/** AnnualResult reduced to the page's facts (pure). */
export function energyFacts(r: AnnualResult, settingsSource: "project" | "default" = "default"): EnergyFacts {
  const s: AnnualSettings = r.settings;
  const total = r.endUses.reduce((a, e) => a + e.kWh, 0);
  const elec = r.endUses.filter((e) => e.carrier === "electricity").reduce((a, e) => a + e.kWh, 0);
  const use = (u: EndUse) => {
    const rows = r.endUses.filter((e) => e.endUse === u);
    const kWh = rows.reduce((a, e) => a + e.kWh, 0);
    const electricityKWh = rows.filter((e) => e.carrier === "electricity").reduce((a, e) => a + e.kWh, 0);
    return { kWh, electricityKWh, shareOfElectricityPct: share(electricityKWh, elec) };
  };
  const cond = r.rooms.filter((x) => x.conditioned);
  const sumOf = (k: "coolingKWh" | "heatingKWh") => {
    const v = cond.map((x) => x[k]).filter((x): x is number => x !== null && Number.isFinite(x));
    return v.length ? v.reduce((a, b) => a + b, 0) : null;
  };
  const cool = sumOf("coolingKWh"), heat = sumOf("heatingKWh");
  const rankBy: EnergyFacts["rankBy"] = r.mode !== "free-running" && cool !== null && cool > 0 ? "cooling" : "temperature";
  const rooms: EnergyRoomFact[] = r.rooms.map((x) => ({
    name: x.name, conditioned: x.conditioned,
    coolingKWh: x.conditioned ? fin(x.coolingKWh) : null, heatingKWh: x.conditioned ? fin(x.heatingKWh) : null,
    coolingSharePct: x.conditioned && cool !== null && x.coolingKWh !== null ? share(x.coolingKWh, cool) : null,
    maxOperativeC: x.maxOperativeC,
  }));
  const key = (x: EnergyRoomFact) => (rankBy === "cooling" ? x.coolingKWh ?? -Infinity : Number.isFinite(x.maxOperativeC) ? x.maxOperativeC : -Infinity);
  const top = [...rooms].sort((a, b) => { const ka = key(a), kb = key(b); return ka === kb ? 0 : kb > ka ? 1 : -1; }).slice(0, TOP_ROOMS);
  return {
    mode: r.mode, settingsSource,
    system: systemOf(s.system), program: programOf(s.programId), construction: setOf(s.constructionSetId),
    terrain: s.terrain, coolerShutOffRh: s.coolerShutOffRh,
    climateLabel: r.climateLabel, engineVersion: r.engineVersion,
    floorArea: r.floorArea, conditionedArea: r.conditionedArea,
    totalKWh: total, electricityKWh: elec,
    eui: r.conditionedArea > 0 ? fin(r.eui) : null,
    electricityPerM2: r.floorArea > 0 ? elec / r.floorArea : null,
    endUses: r.endUses.map((e) => ({ endUse: e.endUse, carrier: e.carrier, kWh: e.kWh, sharePct: share(e.kWh, total) ?? 0 })),
    cooling: use("cooling"), heating: use("heating"),
    deliveredCoolingKWh: r.mode === "free-running" ? null : cool,
    deliveredHeatingKWh: r.mode === "free-running" ? null : heat,
    peaks: { heatingKW: r.peaks.heating, coolingKW: r.peaks.cooling, hvacElectricityKW: r.peaks.hvacElectricity ?? null },
    unmetHours: { ...r.unmetHours }, waterM3: r.waterM3, design: { ...r.design },
    rankBy, topRooms: top, roomCount: r.rooms.length, missing: [...r.missing], notes: [...r.notes],
  };
}
