/**
 * The full-year energy study: climate file -> design days -> energy model with the chosen air
 * conditioning (src/energy/assemble.ts, run mode "hvac" for a real system, "ideal-loads" or
 * "free-running") -> one EnergyPlus run over the whole year -> the totals and per-room numbers the
 * panel shows, and the room temperatures the overheating check reads.
 *
 * Everything the app gives comes in through the power-cut study's deps (same rooms, climate,
 * engine and material data), so tests run it with a fake engine. The engine's hourly buffers are
 * reduced at once: only each room's operative temperature (for the overheating check) is kept.
 */
import { parseEpw, epwLabel } from "../../climate/epw";
import { buildEnergyModel, DEFAULT_CONSTRUCTION_SETS, DEFAULT_HVAC_SYSTEMS, DEFAULT_PROGRAMS } from "../../energy/assemble";
import { designConditions } from "../../energy/design-days";
import type { EnergyModel } from "../../energy/model";
import type { Carrier, EndUse, RunOptions } from "../../energy/results";
import type { PowerCutDeps } from "../powercut/run";
import { NoRoomsError, progressOfLine } from "../powercut/run";
import { EPLUS_TERRAIN, ENERGY_TERRAINS, type EnergyTerrain } from "../powercut/scenario";
import { fromEnergyResult, type OverheatingInput } from "../overheating/adapter";

export { NoRoomsError };

/** Air conditioning for every conditioned room: a real system (DEFAULT_HVAC_SYSTEMS id), the ideal system, or none. */
export type SystemChoice = "ideal" | "none" | (typeof SYSTEM_IDS)[number];
export const SYSTEM_IDS = ["split-901-2019", "evaporative-wood-wool", "evaporative-honeycomb", "window-ac-eer-8.5"] as const;
export const SYSTEM_CHOICES: SystemChoice[] = [...SYSTEM_IDS, "ideal", "none"];

export interface AnnualSettings {
  v: 1;
  system: SystemChoice;
  /** Program and construction set for rooms that have none of their own. */
  programId: string;
  constructionSetId: string;
  terrain: EnergyTerrain;
  /** Evaporative coolers stop when the room's relative humidity is above this (%); null = never (the default, see docs/energy-hvac.md). */
  coolerShutOffRh: number | null;
}

export const PROGRAM_IDS = DEFAULT_PROGRAMS.map((p) => p.id);
export const CONSTRUCTION_SET_IDS = DEFAULT_CONSTRUCTION_SETS.map((c) => c.id);

export function defaultAnnualSettings(): AnnualSettings {
  return { v: 1, system: "split-901-2019", programId: "apartment", constructionSetId: "iraq-typical", terrain: "suburbs", coolerShutOffRh: null };
}

/** Settings from a project file: any unknown or damaged value falls back to its default. */
export function normalizeAnnualSettings(s: unknown): AnnualSettings {
  const d = defaultAnnualSettings();
  const o = s && typeof s === "object" && !Array.isArray(s) ? (s as Record<string, unknown>) : {};
  const pick = <T extends string>(x: unknown, list: readonly T[], def: T): T => (list.includes(x as T) ? (x as T) : def);
  return {
    v: 1,
    system: pick(o.system, SYSTEM_CHOICES, d.system),
    programId: pick(o.programId, PROGRAM_IDS, d.programId),
    constructionSetId: pick(o.constructionSetId, CONSTRUCTION_SET_IDS, d.constructionSetId),
    terrain: pick(o.terrain, ENERGY_TERRAINS, d.terrain),
    coolerShutOffRh: typeof o.coolerShutOffRh === "number" && o.coolerShutOffRh > 0 && o.coolerShutOffRh <= 100 ? Math.max(1, Math.round(o.coolerShutOffRh)) : null,
  };
}

export type AnnualStage = "rooms" | "climate" | "model" | "simulation" | "results";

export interface EndUseRow { endUse: EndUse; carrier: Carrier; kWh: number }

export interface RoomRow {
  id: string;
  name: string;
  /** Conditioned by the chosen system (false: never heated or cooled). */
  conditioned: boolean;
  /** Heat delivered to the room over the year, kWh (null when the run gives none). */
  heatingKWh: number | null;
  coolingKWh: number | null;
  /** Highest hourly operative temperature, °C, and highest hourly relative humidity, %. */
  maxOperativeC: number;
  maxRh: number;
}

export interface AnnualResult {
  settings: AnnualSettings;
  mode: RunOptions["mode"];
  endUses: EndUseRow[];
  /** kWh/m² of conditioned floor (EnergyPlus's site energy; NaN when nothing is conditioned). */
  eui: number;
  conditionedArea: number;
  floorArea: number;
  peaks: { heating: number; cooling: number; hvacElectricity?: number };
  unmetHours: { heating: number; cooling: number };
  /** m³ of water over the year (evaporative coolers). */
  waterM3: number | null;
  rooms: RoomRow[];
  /** Rooms the engine gave no series for (names). */
  missing: string[];
  overheating: OverheatingInput;
  design: { heatingC: number; coolingC: number; coolingWetBulbC: number };
  notes: string[];
  climateLabel: string;
  engineVersion: string;
  roomsVersion?: number;
}

const abortError = () => new DOMException("Cancelled.", "AbortError");
const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));

/** Occupied hours of a room (1 = the program's occupancy above zero), for the overheating check. Null when the program has no people. */
export function occupiedHours(model: EnergyModel, roomId: string): Uint8Array | null {
  const room = model.rooms.find((r) => r.id === roomId);
  const prog = room && model.programs.find((p) => p.id === room.programId);
  const sch = prog?.people && model.schedules.find((s) => s.id === prog.people!.scheduleId);
  if (!sch) return null;
  const out = new Uint8Array(8760);
  if (sch.hourly?.length === 8760) { for (let h = 0; h < 8760; h++) out[h] = sch.hourly[h] > 0 ? 1 : 0; return out; }
  const cal = model.calendar;
  const monthStart = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365];
  for (let d = 0; d < 365; d++) {
    const month = (monthStart.findIndex((x) => x > d)) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
    const work = cal.workdays.includes((cal.jan1 + d) % 7);
    const days = sch.months?.[month] ?? sch.days;
    const p = work ? days.workday : days.weekend;
    const step = p.length / 24; // sub-hourly profiles: occupied when any step in the hour is
    for (let h = 0; h < 24; h++) {
      let on = 0;
      for (let k = 0; k < step; k++) if ((p[h * step + k] ?? 0) > 0) on = 1;
      out[d * 24 + h] = on;
    }
  }
  return out;
}

const sum = (a: Float32Array | undefined) => { if (!a) return null; let s = 0; for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i])) s += a[i]; return s; };
const max = (a: Float32Array | undefined) => { let m = -Infinity; if (a) for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; };

export async function simulateYear(
  s: AnnualSettings,
  deps: PowerCutDeps,
  opts: { signal: AbortSignal; onStage?(stage: AnnualStage, fraction: number | null): void },
): Promise<AnnualResult> {
  const { signal } = opts;
  const stage = (st: AnnualStage, f: number | null) => { if (signal.aborted) throw abortError(); opts.onStage?.(st, f); };

  stage("rooms", 0);
  const input = await deps.rooms(signal);
  if (!input.rooms.length) throw new NoRoomsError();
  const modelSha = deps.modelSha();

  stage("climate", 0.02);
  const epwText = await deps.weatherText();
  const epw = parseEpw(epwText);
  const design = designConditions(epw);

  stage("model", 0.04);
  const real = (SYSTEM_IDS as readonly string[]).includes(s.system);
  const built = buildEnergyModel(input, {
    northDeg: deps.northDeg(), modelSha, programId: s.programId, constructionSetId: s.constructionSetId,
    // The chosen unit for every conditioned room, also rooms that carry a system of their own.
    ...(real ? { hvacSystemId: s.system, roomHvac: Object.fromEntries(input.rooms.map((r) => [r.id, s.system])) } : {}),
    ...(real && s.coolerShutOffRh !== null ? { hvacSystems: DEFAULT_HVAC_SYSTEMS.filter((x) => x.id === s.system && x.template === "evaporative-cooler").map((x) => ({ ...x, shutOffRh: s.coolerShutOffRh })) } : {}),
  });
  const mode: RunOptions["mode"] = real ? "hvac" : s.system === "none" ? "free-running" : "ideal-loads";
  const thermal = deps.thermal();
  const site = { name: epw.location.city || "Site", latitude: epw.location.lat, longitude: epw.location.lon, timeZone: epw.location.tz, elevation: epw.location.elevation };

  // The first progress lines come only after start-up, shading and warm-up: no fraction until one measures something.
  stage("simulation", null);
  const run = await deps.engine({
    model: built.model, thermal, site, epwText, climateRelease: deps.climateRelease(), terrain: EPLUS_TERRAIN[s.terrain],
    // Design days size real equipment; the ideal system is left without a capacity limit (pure demand).
    designDays: mode === "hvac" ? design : undefined, options: { mode },
  }, {
    signal,
    onProgress: (line) => {
      const f = progressOfLine(line);
      if (f === null || signal.aborted || !(f > 0)) return;
      opts.onStage?.("simulation", 0.05 + 0.9 * f);
    },
  });

  stage("results", 0.96);
  const r = run.result;
  const byRoom = new Map(r.zones.map((z) => [z.roomId, z]));
  const rooms: RoomRow[] = [];
  const missing: string[] = [];
  for (let i = 0; i < built.model.rooms.length; i++) {
    if (i && i % 20 === 0) { await yieldNow(); if (signal.aborted) throw abortError(); }
    const room = built.model.rooms[i];
    const z = byRoom.get(room.id);
    if (!z) { missing.push(room.name); continue; }
    rooms.push({
      id: room.id, name: room.name, conditioned: mode !== "free-running" && room.conditioned,
      heatingKWh: sum(z.heatingLoad), coolingKWh: sum(z.coolingLoad), maxOperativeC: max(z.operativeTemp), maxRh: max(z.relativeHumidity),
    });
  }
  const endUses = new Map<string, EndUseRow>();
  for (const e of r.endUses) {
    const k = `${e.endUse}|${e.carrier}`;
    const row = endUses.get(k) ?? { endUse: e.endUse, carrier: e.carrier, kWh: 0 };
    row.kWh += e.annual;
    endUses.set(k, row);
  }
  const overheating = fromEnergyResult(r, { rooms: built.model.rooms, occupied: (id) => occupiedHours(built.model, id) });
  overheating.source = `EnergyPlus ${r.stamp.engineVersion}, ${mode === "hvac" ? s.system : mode}, full year`;
  const notes = [
    ...built.notes, ...run.notes, ...(thermal.defaulted?.() ?? []).map((d) => `Default surface property used: ${d}`), ...r.warnings.slice(0, 20),
  ];
  return {
    settings: structuredClone(s), mode,
    endUses: [...endUses.values()].filter((e) => e.kWh > 0.05).sort((a, b) => b.kWh - a.kWh),
    eui: r.conditionedArea > 0 ? r.eui : NaN, conditionedArea: r.conditionedArea, floorArea: r.floorArea,
    peaks: r.peaks, unmetHours: r.unmetHours, waterM3: r.water?.evaporativeCoolers ?? null,
    rooms, missing, overheating,
    design: { heatingC: design.heating.dryBulb, coolingC: design.cooling.dryBulb, coolingWetBulbC: design.cooling.wetBulb },
    notes: [...new Set(notes)], climateLabel: epwLabel(epw), engineVersion: r.stamp.engineVersion, roomsVersion: input.version,
  };
}

/** The system's label in the language asked for. */
export function systemName(id: SystemChoice, ar: boolean, T: { ideal: string; none: string }): string {
  if (id === "ideal") return T.ideal;
  if (id === "none") return T.none;
  const h = DEFAULT_HVAC_SYSTEMS.find((x) => x.id === id);
  return h ? (ar ? h.names.ar : h.names.en) : id;
}
