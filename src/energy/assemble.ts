/**
 * Rooms (from the room store or makeRooms) + a program + a construction set
 * -> a complete EnergyModel ready for writeIdf / runEnergyPlus.
 *
 * Programs and schedules default to programs-data.ts (U.S. DOE prototype
 * buildings, mapped to the Iraqi week; see tools/engines/programs/extract.py).
 * The default construction set is typical Iraqi construction from Noor's
 * material library. Windows found on import carry the placeholder glazing
 * "generic-window" (it has only a visible transmittance); they get the set's
 * window or skylight glazing here, and the notes say so.
 *
 * Plain data in, plain data out: the input rooms are not changed.
 */
import { LIBRARY_VERSION } from "../materials/data";
import { IRAQ_CALENDAR, type Calendar, type ConstructionSet, type EnergyModel, type EnergyRoom, type EnergyShade, type HvacSystem, type Program, type Schedule } from "./model";
import { DEFAULT_PROGRAMS, DEFAULT_SCHEDULES } from "./programs-data";

export { DEFAULT_PROGRAMS, DEFAULT_SCHEDULES };

/** The glazing id makeRooms gives windows that were not identified (src/materials "generic-window"). */
export const PLACEHOLDER_GLAZING = "generic-window";

export const DEFAULT_CONSTRUCTION_SETS: ConstructionSet[] = [{
  id: "iraq-typical",
  names: { en: "Typical Iraqi construction (brick walls, concrete slab roof, single glazing)", ar: "إنشاء عراقي نموذجي (جدران طابوق، سقف خرساني، زجاج مفرد)" },
  exteriorWall: "wall-brick-240",
  interiorWall: "partition-brick-120",
  roof: "roof-slab",
  interiorFloor: "floor-intermediate",
  groundFloor: "floor-ground-slab",
  exposedFloor: "floor-exposed",
  window: "glass-single-clear",
  skylight: "glass-single-clear",
  door: "door-timber",
}];

/**
 * Default real system (run mode "hvac"): a ductless wall split heat pump at the ASHRAE 90.1-2019 minimum for
 * an air-cooled split-system heat pump under 65,000 Btu/h (Table 6.8.1-2: SEER 14.0, HSPF 8.2; values as
 * NREL openstudio-standards lists them), converted to EnergyPlus gross COPs without the indoor fan with the
 * Appendix G equations used for the DOE prototypes (COP = -0.0076 SEER² + 0.3796 SEER = 3.82;
 * COP = -0.0296 HSPF² + 0.7134 HSPF = 3.86). Ductless: no outdoor-air duct (the program's outdoor air enters
 * separately), indoor fan cycling with the compressor, no electric backup heater (Iraqi wall units generally
 * have none). Older units installed in Iraq are likely less efficient; no cited Iraqi figures yet
 * (docs/energy-hvac.md).
 */
export const DEFAULT_HVAC_SYSTEMS: HvacSystem[] = [{
  id: "split-901-2019",
  names: { en: "Wall split unit (ASHRAE 90.1-2019 minimum: SEER 14, HSPF 8.2)", ar: "سبلت جداري (أدنى كفاءة وفق ASHRAE 90.1-2019: SEER 14، HSPF 8.2)" },
  template: "split-heat-pump",
  coolingCop: 3.82,
  heatingCop: 3.86,
  backupHeat: false,
  fan: "cycling",
  outdoorAir: false,
}, {
  // Sources for these values: src/energy/hvac/evaporative.ts.
  id: "evaporative-wood-wool",
  names: { en: "Evaporative air cooler, wood-wool pads (70 %), 30 air changes/h, electric heater in winter", ar: "مبردة هواء بحشوة خشبية (كفاءة 70٪)، 30 تغييراً للهواء في الساعة، مدفأة كهربائية شتاءً" },
  template: "evaporative-cooler",
  effectiveness: 0.7,
  airChangesPerHour: 30,
  heater: "electric",
}, {
  id: "evaporative-honeycomb",
  names: { en: "Evaporative air cooler, honeycomb pads (80 %), 30 air changes/h, electric heater in winter", ar: "مبردة هواء بحشوة خلايا (كفاءة 80٪)، 30 تغييراً للهواء في الساعة، مدفأة كهربائية شتاءً" },
  template: "evaporative-cooler",
  effectiveness: 0.8,
  airChangesPerHour: 30,
  heater: "electric",
}, {
  // Sources for these values: src/energy/hvac/window.ts.
  id: "window-ac-eer-8.5",
  names: { en: "Window AC, older unit (EER 8.5), electric heater in winter", ar: "مكيف شباك قديم (EER 8.5)، مدفأة كهربائية شتاءً" },
  template: "window-ac",
  eer: 8.5,
  heater: "electric",
  outdoorAir: false,
}, {
  id: "window-ac-ceer-16",
  names: { en: "Window AC, efficient unit (US 2026 minimum, CEER 16.0), electric heater in winter", ar: "مكيف شباك عالي الكفاءة (الحد الأدنى الأمريكي 2026، CEER 16.0)، مدفأة كهربائية شتاءً" },
  template: "window-ac",
  eer: 16,
  heater: "electric",
  outdoorAir: false,
}];
export const DEFAULT_HVAC_SYSTEM_ID = "split-901-2019";

export const DEFAULT_PROGRAM_ID = "apartment";
export const DEFAULT_CONSTRUCTION_SET_ID = "iraq-typical";

export interface BuildEnergyOptions {
  /** Degrees CCW from +Y to true north (Noor convention). */
  northDeg: number;
  /** Hash of the imported model, for the result stamp. */
  modelSha: string;
  /** Program for every room (default "apartment"), unless `roomPrograms` names one or the room already has its own. */
  programId?: string;
  roomPrograms?: Record<string, string>;
  constructionSetId?: string;
  roomConstructionSets?: Record<string, string>;
  /** Extra or replacement programs, schedules and sets (same id replaces the default). */
  programs?: Program[];
  schedules?: Schedule[];
  constructionSets?: ConstructionSet[];
  calendar?: Calendar;
  /** Real system for every conditioned room (run mode "hvac"; default the 90.1-2019 split unit), unless `roomHvac` names one. */
  hvacSystemId?: string;
  roomHvac?: Record<string, string>;
  hvacSystems?: HvacSystem[];
}

export interface BuiltEnergyModel {
  model: EnergyModel;
  /** What was filled in (placeholder glazing replaced), for the run log. */
  notes: string[];
}

const byId = <T extends { id: string }>(defaults: T[], extra: T[] = []) => {
  const m = new Map(defaults.map((x) => [x.id, x]));
  for (const x of extra) m.set(x.id, x);
  return m;
};

/** Schedule ids a program uses. */
export function programScheduleIds(p: Program): string[] {
  const ids = [
    p.people?.scheduleId, p.people?.activityScheduleId, p.lighting?.scheduleId, p.equipment?.scheduleId,
    p.infiltration?.scheduleId, p.ventilation?.scheduleId, p.ventilationFan?.scheduleId, p.setpoint?.heatingScheduleId, p.setpoint?.coolingScheduleId,
  ];
  return [...new Set(ids.filter((x): x is string => !!x))];
}

export function buildEnergyModel(input: { rooms: readonly EnergyRoom[]; shades: readonly EnergyShade[] }, opts: BuildEnergyOptions): BuiltEnergyModel {
  if (!input.rooms.length) throw new Error("There are no rooms to simulate.");
  const programs = byId(DEFAULT_PROGRAMS, opts.programs);
  const schedules = byId(DEFAULT_SCHEDULES, opts.schedules);
  const sets = byId(DEFAULT_CONSTRUCTION_SETS, opts.constructionSets);
  const systems = byId(DEFAULT_HVAC_SYSTEMS, opts.hvacSystems);
  const notes: string[] = [];
  const rooms: EnergyRoom[] = structuredClone(input.rooms as EnergyRoom[]);
  let replaced = 0;
  for (const r of rooms) {
    // Per-room choice, then a room's own (anything but makeRooms' "default"), then the model-wide option.
    const own = (x: string) => (x && x !== "default" ? x : undefined);
    r.programId = opts.roomPrograms?.[r.id] ?? own(r.programId) ?? opts.programId ?? DEFAULT_PROGRAM_ID;
    r.constructionSetId = opts.roomConstructionSets?.[r.id] ?? own(r.constructionSetId) ?? opts.constructionSetId ?? DEFAULT_CONSTRUCTION_SET_ID;
    if (!programs.has(r.programId)) throw new Error(`Room ${r.name}: there is no program "${r.programId}".`);
    r.hvacSystemId = r.conditioned ? opts.roomHvac?.[r.id] ?? r.hvacSystemId ?? opts.hvacSystemId ?? DEFAULT_HVAC_SYSTEM_ID : null;
    if (r.hvacSystemId && !systems.has(r.hvacSystemId)) throw new Error(`Room ${r.name}: there is no system "${r.hvacSystemId}".`);
    const set = sets.get(r.constructionSetId);
    if (!set) throw new Error(`Room ${r.name}: there is no construction set "${r.constructionSetId}".`);
    for (const f of r.faces) for (const a of f.apertures) {
      if (a.glazingId !== PLACEHOLDER_GLAZING) continue;
      a.glazingId = f.type === "roof" ? set.skylight : set.window;
      replaced++;
    }
    for (const f of r.faces) for (const d of f.doors) {
      if (d.constructionId !== PLACEHOLDER_GLAZING) continue;
      d.constructionId = set.window;
      replaced++;
    }
  }
  const ids = new Set(rooms.map((r) => r.id));
  const unknown = [...Object.keys(opts.roomPrograms ?? {}), ...Object.keys(opts.roomConstructionSets ?? {}), ...Object.keys(opts.roomHvac ?? {})].filter((id) => !ids.has(id));
  if (unknown.length) notes.push(`Settings for rooms that no longer exist were ignored: ${[...new Set(unknown)].join(", ")}.`);
  if (replaced) notes.push(`${replaced} window(s) or glass door(s) with unidentified glass use the construction set's glazing.`);

  const usedPrograms = [...new Set(rooms.map((r) => r.programId))].map((id) => programs.get(id)!);
  const usedSchedules: Schedule[] = [];
  for (const id of new Set(usedPrograms.flatMap(programScheduleIds))) {
    const s = schedules.get(id);
    if (!s) throw new Error(`Schedule "${id}" is used by a program but does not exist.`);
    usedSchedules.push(s);
  }
  const usedSets = [...new Set(rooms.map((r) => r.constructionSetId))].map((id) => sets.get(id)!);

  return {
    model: {
      schema: 1,
      northDeg: opts.northDeg,
      rooms,
      shades: structuredClone(input.shades as EnergyShade[]),
      programs: structuredClone(usedPrograms),
      schedules: structuredClone(usedSchedules),
      constructionSets: structuredClone(usedSets),
      calendar: structuredClone(opts.calendar ?? IRAQ_CALENDAR),
      hvacSystems: structuredClone([...new Set(rooms.map((r) => r.hvacSystemId).filter((x): x is string => !!x))].map((id) => systems.get(id)!)),
      source: { modelSha: opts.modelSha, materialsLibrary: LIBRARY_VERSION },
    },
    notes,
  };
}
