/**
 * The energy model: rooms (thermal zones), their faces, apertures, doors and
 * shades, plus programs (loads), schedules and construction choices. It is
 * Noor's own schema. It plays the role of a Honeybee Model, but no Honeybee
 * code is used. EnergyPlus input is written from it (idf.ts), and the
 * architect tools and reports read rooms and results from it.
 *
 * Conventions:
 * - metres, world coordinates, Z up, north given by `northDeg` (CCW from +Y,
 *   as the rest of Noor: src/solar/time.ts);
 * - polygons are planar, listed counter-clockwise seen from OUTSIDE the room,
 *   so the right-hand normal points out of the room (EnergyPlus
 *   "Counterclockwise" vertex entry, UpperLeftCorner start is not required);
 * - ids are stable strings (letters, digits, '-', '_'): they become EnergyPlus
 *   object names and link results back to rooms, faces and apertures.
 *
 * Plain data: no THREE, no DOM (runs in workers and tests).
 */

export type Vec3 = [number, number, number];
/** Planar polygon, counter-clockwise seen from outside. */
export type Polygon = Vec3[];

export type FaceType = "wall" | "roof" | "floor" | "airBoundary";

export type Boundary =
  | { kind: "outdoors"; sun: boolean; wind: boolean }
  | { kind: "ground" }
  | { kind: "adiabatic" }
  /** The matching face of a neighbouring room (interior wall, floor/ceiling). */
  | { kind: "surface"; roomId: string; faceId: string };

export interface EnergyAperture {
  id: string;
  name: string;
  polygon: Polygon;
  /** Glazing material id in the material library (src/materials). */
  glazingId: string;
  operable: boolean;
  /** Fraction of the aperture area that opens when operable (EnergyPlus natural ventilation); default 0.5. */
  openFraction?: number;
}

export interface EnergyDoor {
  id: string;
  name: string;
  polygon: Polygon;
  /** Construction id (opaque) or glazing id (glass door). */
  constructionId: string;
  glass: boolean;
}

export interface EnergyFace {
  id: string;
  name: string;
  type: FaceType;
  polygon: Polygon;
  boundary: Boundary;
  /** Construction id; null = the room's construction set default for this type and boundary. */
  constructionId: string | null;
  apertures: EnergyAperture[];
  doors: EnergyDoor[];
}

export interface EnergyRoom {
  id: string;
  name: string;
  faces: EnergyFace[];
  /** Program (loads + schedules) id. */
  programId: string;
  /** Construction set id. */
  constructionSetId: string;
  /** Heated/cooled (true) or free-running (false) in an HVAC run. */
  conditioned: boolean;
  /** The real system serving this room in run mode "hvac" (EnergyModel.hvacSystems); null/absent = none. */
  hvacSystemId?: string | null;
  /** Counts for occupied-hours metrics, LEED "regularly occupied", TM52/59 (reports thread). */
  regularlyOccupied: boolean;
  /** Identical rooms simulated once and counted n times (EnergyPlus zone multiplier). */
  multiplier: number;
  storey?: string;
  /** Imported objects this room was made from (src/import object ids). */
  sourceObjectIds: string[];
}

export interface EnergyShade {
  id: string;
  name: string;
  polygon: Polygon;
  /** context = neighbours, trees, terrain; attached = louvres, overhangs, fins on the building. */
  kind: "context" | "attached";
  /** Solar transmittance 0-1 (trees, screens); constant, or a schedule id. */
  transmittance?: number | string;
  /** Solar and visible reflectance, for EnergyPlus reflection calculation (default 0.2). */
  reflectance?: number;
}

/** Fraction schedules hold 0-1; temperature schedules °C; on/off 0 or 1. */
export type ScheduleType = "fraction" | "temperature" | "onoff" | "activity";

/**
 * A yearly schedule as day profiles. Iraq's weekend is Friday and Saturday,
 * so day types are named by role, not by weekday: `workday` runs on the
 * project's working days, `weekend` on the rest (see Calendar).
 */
export interface Schedule {
  id: string;
  names: { en: string; ar: string };
  type: ScheduleType;
  /**
   * 24 hourly values for each day type; hour i covers i:00-(i+1):00. A day may instead hold 48, 96 or 144
   * values (half-hour, quarter-hour, 10-minute steps), e.g. a thermostat that ramps up over an hour.
   */
  days: { workday: number[]; weekend: number[]; holiday?: number[]; summerDesign?: number[]; winterDesign?: number[] };
  /** Optional month-by-month override of the day profiles (e.g. school holidays). */
  months?: Partial<Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12, { workday: number[]; weekend: number[] }>>;
  /** Or a full 8760-value year (from a file or a power-cut scenario); takes precedence over `days`. */
  hourly?: number[];
}

export interface Calendar {
  /** 0 = Sunday ... 6 = Saturday. Iraq: Sunday-Thursday. */
  workdays: number[];
  /** Day of week of 1 January in the simulated year (EnergyPlus RunPeriod start day). */
  jan1: number;
  /** Public holidays as [month, day]. */
  holidays: [number, number][];
}

export const IRAQ_CALENDAR: Calendar = { workdays: [0, 1, 2, 3, 4], jan1: 0, holidays: [] };

export interface Program {
  id: string;
  names: { en: string; ar: string };
  /** People per m² of floor, and the occupancy schedule. */
  people: { perArea: number; scheduleId: string; activityScheduleId: string } | null;
  /**
   * W/m² installed, with schedule; radiant and visible fractions default to 0.32 and 0.25 (EnergyPlus/Honeybee).
   * No return-air fraction is modelled (ideal loads, no plenum): the rest is convective heat in the room.
   */
  lighting: { wPerArea: number; scheduleId: string; radiantFraction?: number; visibleFraction?: number } | null;
  /** radiantFraction: share of the heat given off as long-wave radiation (default 0.3, EnergyPlus's typical office value). */
  equipment: { wPerArea: number; scheduleId: string; radiantFraction?: number } | null;
  /**
   * Infiltration, m³/s per m² of exterior surface area (walls, windows and roofs: Honeybee's convention),
   * or per m² of exterior wall area incl. windows (`perExteriorWallArea`, the DOE prototypes' basis). Give one.
   */
  infiltration: ({ perExteriorArea: number; perExteriorWallArea?: undefined } | { perExteriorWallArea: number; perExteriorArea?: undefined }) & { scheduleId: string } | null;
  /** Outdoor air, m³/s per person + per m² floor (ASHRAE 62.1 style) + air changes per hour (dwellings), summed. */
  ventilation: { perPerson: number; perArea: number; ach?: number; scheduleId?: string } | null;
  /**
   * A plain ventilation fan bringing in outdoor air (e.g. night flushing), m³/s per m² of floor, by schedule.
   * Independent of the heating/cooling system: it runs in free-running runs too. No fan heat, no heat recovery.
   */
  ventilationFan?: { m3sPerArea: number; scheduleId: string } | null;
  setpoint: { heatingScheduleId: string; coolingScheduleId: string; humidifyingRh?: number; dehumidifyingRh?: number } | null;
  /** Where the values come from (cited on the Methods page). */
  source: string;
}

export interface ConstructionSet {
  id: string;
  names: { en: string; ar: string };
  /** Material-library construction ids (src/materials Construction) by face role. */
  exteriorWall: string;
  interiorWall: string;
  roof: string;
  /** Floor over another room. */
  interiorFloor: string;
  groundFloor: string;
  /** Floor exposed to outside air (over a pilotis). */
  exposedFloor: string;
  window: string;
  skylight: string;
  door: string;
}

/**
 * Ductless split unit, heat pump type (Iraq's most common system): one indoor unit per room with a DX cooling
 * coil, a DX heating coil and a supply fan (EnergyPlus ZoneHVAC:PackagedTerminalHeatPump). Efficiencies are
 * EnergyPlus "gross rated" COPs: compressor and outdoor fan only, the indoor fan counted separately.
 * Performance curves: docs/energy-hvac.md (split unit); they are fitted up to 46.1 °C outdoor air.
 */
export interface SplitHeatPump {
  id: string;
  names: { en: string; ar: string };
  template: "split-heat-pump";
  /** Gross rated cooling COP (W/W) at AHRI conditions (35 °C outdoor, 26.7/19.4 °C indoor). */
  coolingCop: number;
  /** Gross rated heating COP (W/W) at 8.3 °C outdoor. */
  heatingCop: number;
  /** Electric backup heater in the unit, used when the heat pump alone cannot meet the load. */
  backupHeat: boolean;
  /**
   * Indoor fan: "cycling" runs only with the compressor; "continuous" is always on while the system is available;
   * "outdoorAir" is continuous while the program asks for outdoor air (its ventilation schedule is above 0),
   * so the air is delivered, and cycling otherwise (Honeybee's PTHP does the same with occupancy).
   */
  fan: "cycling" | "continuous" | "outdoorAir";
  /**
   * true: the unit has an outdoor-air duct (as a packaged terminal unit) and brings in the zone's design outdoor
   * air whenever its fan runs. false (ductless wall splits): the program's outdoor air enters separately, on its
   * own schedule, as unconditioned ventilation air (windows, trickle vents, extract fans).
   */
  outdoorAir: boolean;
  /**
   * Outdoor dry-bulb (°C) up to which the cooling performance curves are used; above it EnergyPlus holds them.
   * Default 55 (checked against measurements, src/energy/hvac/split.ts); 46.1 = the curves' fitted range (Honeybee).
   */
  coolingCurveMaxOutdoorC?: number;
}

/**
 * Evaporative air cooler (مبردة هواء, the Iraqi desert cooler): 100 % outdoor air blown through wet pads into the
 * room, with an optional electric heater for winter. Details and sources: src/energy/hvac/evaporative.ts.
 */
export interface EvaporativeCooler {
  id: string;
  names: { en: string; ar: string };
  template: "evaporative-cooler";
  /** Saturation effectiveness of the wet pad, 0-1: (Tdb,in - Tsupply) / (Tdb,in - Twb,in) at the pad inlet (outdoor air plus fan heat). */
  effectiveness: number;
  /** Supply airflow in air changes per hour of the room's volume (20-40 recommended in hot, dry climates). */
  airChangesPerHour: number;
  /** Winter heating: an electric heater sized from the heating design day, or none. */
  heater: "electric" | "none";
  /** Room relative humidity (%) above which the cooler stops; null/absent = never. */
  shutOffRh?: number | null;
}

/**
 * Window air conditioner (مكيف شباك): cooling only, one unit per room, with an optional electric heater for winter.
 * Details and sources: src/energy/hvac/window.ts.
 */
export interface WindowAC {
  id: string;
  names: { en: string; ar: string };
  template: "window-ac";
  /** Net energy efficiency ratio at 35 °C outdoor (Btu/Wh, fan included): cooling capacity / electric input. */
  eer: number;
  /** Winter heating: an electric heater sized from the heating design day, or none. */
  heater: "electric" | "none";
  /** true: the vent damper is open and the unit brings in the room's design outdoor air while its fan runs; false: the program's outdoor air enters separately. */
  outdoorAir: boolean;
  /** Outdoor dry-bulb (°C) above which the cooling curves are held. Default 55. */
  coolingCurveMaxOutdoorC?: number;
}

export type HvacSystem = SplitHeatPump | EvaporativeCooler | WindowAC;

export interface EnergyModel {
  schema: 1;
  /** Degrees CCW from +Y to true north (Noor convention). */
  northDeg: number;
  rooms: EnergyRoom[];
  shades: EnergyShade[];
  programs: Program[];
  schedules: Schedule[];
  constructionSets: ConstructionSet[];
  calendar: Calendar;
  /** Real heating/cooling systems for run mode "hvac" (docs/energy-hvac.md). */
  hvacSystems?: HvacSystem[];
  /** Inputs this model was built from, for the result stamp. */
  source: { modelSha: string; materialsLibrary: string };
}

// ---------------------------------------------------------------- geometry

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Area vector (Newell): direction = outward normal, length = area. */
export function areaVector(p: Polygon): Vec3 {
  const n: Vec3 = [0, 0, 0];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return [n[0] / 2, n[1] / 2, n[2] / 2];
}

export const polygonArea = (p: Polygon) => Math.hypot(...areaVector(p));

export function unitNormal(p: Polygon): Vec3 {
  const v = areaVector(p);
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Floor area: sum of floor faces (gross, as EnergyPlus reports zone floor area). */
export function roomFloorArea(r: EnergyRoom): number {
  return r.faces.filter((f) => f.type === "floor").reduce((s, f) => s + polygonArea(f.polygon), 0);
}

/**
 * Volume of the closed room by the divergence theorem over its faces
 * (outward polygons). Faces must close the volume; an open room returns
 * a wrong value, so `validateModel` checks closure first.
 */
export function roomVolume(r: EnergyRoom): number {
  let v = 0;
  for (const f of r.faces) {
    const p = f.polygon;
    for (let i = 1; i + 1 < p.length; i++) {
      const c = cross(sub(p[i], p[0]), sub(p[i + 1], p[0]));
      v += (p[0][0] * c[0] + p[0][1] * c[1] + p[0][2] * c[2]) / 6;
    }
  }
  return v;
}

/** Tilt from vertical-up normal: 0 = roof facing up, 90 = wall, 180 = floor facing down. */
export function tiltDeg(p: Polygon): number {
  return (Math.acos(Math.max(-1, Math.min(1, unitNormal(p)[2]))) * 180) / Math.PI;
}

/** Azimuth of the outward normal, degrees clockwise from true north (0 N, 90 E). NaN for horizontal. */
export function azimuthDeg(p: Polygon, northDeg: number): number {
  const n = unitNormal(p);
  if (Math.hypot(n[0], n[1]) < 1e-6) return NaN;
  // Project angle: from +Y clockwise is atan2(x, y); north is northDeg CCW from +Y.
  const fromY = (Math.atan2(n[0], n[1]) * 180) / Math.PI;
  return (((fromY + northDeg) % 360) + 360) % 360;
}
