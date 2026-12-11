/**
 * ANSI/ASHRAE Standard 140-2023, Section 7 (building thermal envelope and
 * fabric load tests, "BESTEST" cases 600-995), built through Noor's own
 * pipeline: box and glass geometry -> makeRooms -> EnergyModel -> writeIdf.
 *
 * Case inputs follow the standard as encoded in the Modelica Buildings
 * Library's validation models (Buildings.ThermalZones.Detailed.Validation.
 * BESTEST, BSD-3 licence, lbl-srg/modelica-buildings), since the standard's
 * own files (data.ashrae.org) are not reachable from the build machine.
 * Values only; no code from that library.
 *
 * What Noor cannot express yet is listed in UNSUPPORTED with the reason; the
 * cases there are not run.
 */
import { makeRooms, type RoomSourceObject } from "../../../src/energy/rooms";
import type { EnergyGlassPane, EnergyGlazingLayers, EnergyLayer, ThermalData } from "../../../src/energy/idf";
import { IRAQ_CALENDAR, type EnergyModel, type Schedule, type Vec3 } from "../../../src/energy/model";

/** Denver TMY3 (USA_CO_Denver.Intl.AP.725650_TMY3.epw), as Standard 140-2023 uses it. */
export const SITE = { name: "Denver Intl AP", latitude: 39.83, longitude: -104.65, timeZone: -7, elevation: 1650 };

// ---------------------------------------------------------------- constructions (outside layer first)

type Rough = Extract<EnergyLayer, { kind: "material" }>["roughness"];
const ABS = { thermalAbsorptance: 0.9, solarAbsorptance: 0.6, visibleAbsorptance: 0.6 };
const mat = (name: string, thickness: number, conductivity: number, density: number, specificHeat: number, roughness: Rough = "Rough"): EnergyLayer =>
  ({ kind: "material", name, roughness, thickness, conductivity, density, specificHeat, ...ABS });
const noMass = (name: string, thickness: number, conductivity: number): EnergyLayer =>
  ({ kind: "noMass", name, roughness: "Rough", resistance: thickness / conductivity, ...ABS });

const WOOD_SIDING = (t: number) => mat(`wood siding ${t * 1000}mm`, t, 0.14, 530, 900);
const PLASTERBOARD = (t: number) => mat(`plasterboard ${t * 1000}mm`, t, 0.16, 950, 840);

/** Layers by construction id. U-values are for information only (EnergyPlus works from the layers). */
const OPAQUE: Record<string, EnergyLayer[]> = {
  // Low mass (600 series).
  "wall-600": [WOOD_SIDING(0.009), mat("fibreglass quilt 66mm", 0.066, 0.04, 12, 840), PLASTERBOARD(0.012)],
  "roof-600": [WOOD_SIDING(0.019), mat("fibreglass quilt 111.8mm", 0.1118, 0.04, 12, 840), PLASTERBOARD(0.01)],
  "floor-600": [noMass("floor insulation 1003mm", 1.003, 0.04), mat("timber flooring 25mm", 0.025, 0.14, 650, 1200)],
  // High mass (900 series).
  "wall-900": [WOOD_SIDING(0.009), mat("foam insulation 61.5mm", 0.0615, 0.04, 10, 1400), mat("concrete block 100mm", 0.1, 0.51, 1400, 1000)],
  "floor-900": [noMass("floor insulation 1007mm", 1.007, 0.04), mat("concrete slab 80mm", 0.08, 1.13, 1400, 1000)],
  // Increased insulation (680, 980).
  "wall-680": [WOOD_SIDING(0.009), mat("foam insulation 250mm", 0.25, 0.04, 10, 1400), PLASTERBOARD(0.012)],
  "roof-680": [WOOD_SIDING(0.019), mat("fibreglass quilt 400mm", 0.4, 0.04, 12, 840), PLASTERBOARD(0.01)],
  "wall-980": [WOOD_SIDING(0.009), mat("foam insulation 245.2mm", 0.2452, 0.04, 10, 1400), mat("concrete block 100mm", 0.1, 0.51, 1400, 1000)],
  // Case 960: common wall between the back zone and the sunspace.
  "partition-960": [mat("concrete common wall 200mm", 0.2, 0.51, 1400, 1000)],
};

/**
 * The standard's glazings as layers (Section 5.2.1.10 and 5.3.3): glass600 is 3.048 mm clear float (τsol 0.834,
 * ρsol 0.075 both faces, εIR 0.84, k 1.0 W/mK; visible properties set equal to the solar ones, as the standard
 * gives none); glass660's outer pane is 3.18 mm low-e (τsol 0.452, ρsol 0.359 front / 0.397 back, εIR 0.84 /
 * 0.047). EnergyPlus models these layers, as it does for every Noor glazing defined by its panes.
 *
 * U (W/m²K, with films at EnergyPlus's NFRC conditions), SHGC and VT are EnergyPlus's own Envelope Summary for
 * these layers: shown only, and used by the "-simple" comparison runs (simple glazing model, as Noor uses for a
 * custom glazing given only U, SHGC and VT).
 */
const pane = (name: string, thickness: number, solTrans: number, reflFront: number, reflBack: number, irFront: number, irBack: number): EnergyGlassPane => ({
  name, thickness, conductivity: 1.0, solTrans, solReflFront: reflFront, solReflBack: reflBack, visTrans: solTrans, visReflFront: reflFront, visReflBack: reflBack, irFront, irBack,
});
const CLEAR = pane("glass600 3.048mm", 0.003048, 0.834, 0.075, 0.075, 0.84, 0.84);
const LOWE = pane("glass660 low-e 3.18mm", 0.00318, 0.452, 0.359, 0.397, 0.84, 0.047);
const LAYERS: Record<string, EnergyGlazingLayers> = {
  "glass-600": { panes: [CLEAR, CLEAR], gaps: [{ width: 0.012, gas: "Air" }] },
  "glass-660": { panes: [LOWE, CLEAR], gaps: [{ width: 0.012, gas: "Argon" }] },
  "glass-670": { panes: [CLEAR], gaps: [] },
};
export const GLAZING: Record<string, { u: number; shgc: number; vt: number; layers: EnergyGlazingLayers }> = {
  "glass-600": { u: 2.74, shgc: 0.76, vt: 0.7, layers: LAYERS["glass-600"] },
  "glass-660": { u: 1.38, shgc: 0.438, vt: 0.39, layers: LAYERS["glass-660"] },
  "glass-670": { u: 5.904, shgc: 0.859, vt: 0.834, layers: LAYERS["glass-670"] },
};

export const thermal: ThermalData = {
  opaque(id) {
    const layers = OPAQUE[id];
    if (!layers) throw new Error(`BESTEST: no construction ${id}`);
    let r = 0.17; // inside + outside film, for the information-only U
    for (const l of layers) r += l.kind === "material" ? l.thickness / l.conductivity : l.resistance;
    return { layers, uValue: 1 / r };
  },
  glazing(id) {
    const g = GLAZING[id];
    if (!g) throw new Error(`BESTEST: no glazing ${id}`);
    return g;
  },
};

// ---------------------------------------------------------------- geometry

/** A closed box as 12 triangles. */
function box(id: string, a: Vec3, b: Vec3, kind: RoomSourceObject["kind"] = "room"): RoomSourceObject {
  const [x0, y0, z0] = a, [x1, y1, z1] = b;
  const v: Vec3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const tris: number[][] = [];
  for (const [p, q, r, s] of quads) tris.push([p, q, r], [p, r, s]);
  const positions = new Float32Array(tris.flat().flatMap((i) => v[i]));
  return { id, name: id, layer: id, positions, index: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i), kind };
}
/** A flat quad (glass pane or shade), corners in order. */
function quad(id: string, p: Vec3[], kind: RoomSourceObject["kind"]): RoomSourceObject {
  const positions = new Float32Array([p[0], p[1], p[2], p[0], p[2], p[3]].flat());
  return { id, name: id, layer: id, positions, index: Uint32Array.from([0, 1, 2, 3, 4, 5]), kind };
}

// Room: 8 m east-west (x), 6 m north-south (y), 2.7 m high; south wall at y = 0. Panes sit 5 cm outside the wall.
const W = 8, D = 6, H = 2.7, OUT = -0.05;
const southWindows = (y = 0) => [
  quad("window-s1", [[0.5, y + OUT, 0.2], [3.5, y + OUT, 0.2], [3.5, y + OUT, 2.2], [0.5, y + OUT, 2.2]], "glass"),
  quad("window-s2", [[4.5, y + OUT, 0.2], [7.5, y + OUT, 0.2], [7.5, y + OUT, 2.2], [4.5, y + OUT, 2.2]], "glass"),
];
/** Case 960 sunspace depth (m), south of the back zone: 8 x 2 x 2.7 m. */
const SUN_D = 2;
const eastWestWindows = () => [
  quad("window-e", [[W - OUT, 1.5, 0.2], [W - OUT, 4.5, 0.2], [W - OUT, 4.5, 2.2], [W - OUT, 1.5, 2.2]], "glass"),
  quad("window-w", [[OUT, 4.5, 0.2], [OUT, 1.5, 0.2], [OUT, 1.5, 2.2], [OUT, 4.5, 2.2]], "glass"),
];
/** 1 m overhang at roof level across the whole south wall (case 610). */
const southOverhang = () => [quad("overhang-s", [[0, 0, H], [W, 0, H], [W, -1, H], [0, -1, H]], "shade")];
/** Overhang 1 m deep at roof level over each east/west window, and 1 m side fins at its edges, roof to ground (case 630). */
const eastWestShades = () => [
  quad("overhang-e", [[W, 1.5, H], [W + 1, 1.5, H], [W + 1, 4.5, H], [W, 4.5, H]], "shade"),
  quad("fin-e1", [[W, 1.5, 0], [W + 1, 1.5, 0], [W + 1, 1.5, H], [W, 1.5, H]], "shade"),
  quad("fin-e2", [[W, 4.5, 0], [W + 1, 4.5, 0], [W + 1, 4.5, H], [W, 4.5, H]], "shade"),
  quad("overhang-w", [[0, 1.5, H], [0, 4.5, H], [-1, 4.5, H], [-1, 1.5, H]], "shade"),
  quad("fin-w1", [[0, 1.5, 0], [-1, 1.5, 0], [-1, 1.5, H], [0, 1.5, H]], "shade"),
  quad("fin-w2", [[0, 4.5, 0], [-1, 4.5, 0], [-1, 4.5, H], [0, 4.5, H]], "shade"),
];

// ---------------------------------------------------------------- cases

export interface CaseDef {
  id: string;
  title: string;
  wall: string; roof: string; floor: string; glazing: string;
  windows: "south" | "eastWest";
  shading?: "southOverhang" | "eastWest";
  /** Heating and cooling setpoints by hour (°C); null = free floating. */
  heat: number[] | null; cool: number[] | null;
  /** Night ventilation fan (650/950 series): 1700 m³/h from 18:00 to 07:00. */
  nightVent?: true;
  /**
   * Case 960: the 600 room (no windows) is the back zone; an unconditioned 8 x 2 x 2.7 m high-mass sunspace
   * (900 wall and floor, 600 roof, the two south windows) sits south of it, behind a 200 mm concrete common wall.
   * Only the back zone has gains and setpoints; the standard reports its loads.
   */
  sunspace?: true;
}

const flat = (v: number) => Array<number>(24).fill(v);
/**
 * Case 640/940: 10 °C from 23:00 to 07:00, ramping linearly to 20 °C between 07:00 and 08:00 (Standard
 * 140-2020 onwards; the setpoint at the end of each 10-minute step), 20 °C until 23:00. 144 ten-minute values,
 * matching the run's 6 time steps per hour.
 */
const setback = Array.from({ length: 144 }, (_, i) => (i < 42 ? 10 : i < 48 ? 10 + (10 * (i - 41)) / 6 : i < 138 ? 20 : 10));

const base = { roof: "roof-600", glazing: "glass-600", windows: "south" as const, heat: flat(20), cool: flat(27) };
const lo = { ...base, wall: "wall-600", floor: "floor-600" };
const hi = { ...base, wall: "wall-900", floor: "floor-900" };
const ff = { heat: null, cool: null };
const single = { heat: flat(19.9), cool: flat(20.1) };

/**
 * 650/950: heating off; cooling to 27 °C from 07:00 to 18:00 only; fan on from 18:00 to 07:00 at 1700 m³/h
 * (Standard 140 Table 5-160, programs that correct air density for altitude). EnergyPlus does: it turns
 * volume into mass with the weather file's barometric pressure (83.7 kPa in Denver), so the sea-level
 * input of 1409 m³/h (x 1.0156/1.2255, as Modelica Buildings uses with its sea-level air) would
 * reduce the flow twice.
 */
const night = { heat: flat(-50), cool: Array.from({ length: 24 }, (_, i) => (i >= 7 && i < 18 ? 27 : 100)), nightVent: true as const };
export const FAN_M3S = 1700 / 3600;

export const CASES: CaseDef[] = [
  { id: "600", title: "Low mass, south windows", ...lo },
  { id: "610", title: "600 with south overhang", ...lo, shading: "southOverhang" },
  { id: "620", title: "600 with east/west windows", ...lo, windows: "eastWest" },
  { id: "630", title: "620 with overhangs and fins", ...lo, windows: "eastWest", shading: "eastWest" },
  { id: "640", title: "600 with night setback", ...lo, heat: setback },
  { id: "660", title: "600 with low-e argon windows", ...lo, glazing: "glass-660" },
  { id: "670", title: "600 with single-pane windows", ...lo, glazing: "glass-670" },
  { id: "680", title: "600 with more insulation", ...lo, wall: "wall-680", roof: "roof-680" },
  { id: "685", title: "600 with 20/20 °C thermostat", ...lo, ...single },
  { id: "695", title: "680 with 20/20 °C thermostat", ...lo, wall: "wall-680", roof: "roof-680", ...single },
  { id: "900", title: "High mass, south windows", ...hi },
  { id: "910", title: "900 with south overhang", ...hi, shading: "southOverhang" },
  { id: "920", title: "900 with east/west windows", ...hi, windows: "eastWest" },
  { id: "930", title: "920 with overhangs and fins", ...hi, windows: "eastWest", shading: "eastWest" },
  { id: "940", title: "900 with night setback", ...hi, heat: setback },
  { id: "980", title: "900 with more insulation", ...hi, wall: "wall-980", roof: "roof-680" },
  { id: "985", title: "900 with 20/20 °C thermostat", ...hi, ...single },
  { id: "995", title: "980 with 20/20 °C thermostat", ...hi, wall: "wall-980", roof: "roof-680", ...single },
  { id: "650", title: "600 with night ventilation, cooling by day only", ...lo, ...night },
  { id: "950", title: "900 with night ventilation, cooling by day only", ...hi, ...night },
  { id: "960", title: "Sunspace: 600 back zone behind a high-mass sunspace", ...lo, sunspace: true },
  { id: "600FF", title: "600 free floating", ...lo, ...ff },
  { id: "680FF", title: "680 free floating", ...lo, wall: "wall-680", roof: "roof-680", ...ff },
  { id: "900FF", title: "900 free floating", ...hi, ...ff },
  { id: "980FF", title: "980 free floating", ...hi, wall: "wall-980", roof: "roof-680", ...ff },
  { id: "650FF", title: "650 free floating (night ventilation)", ...lo, ...ff, nightVent: true },
  { id: "950FF", title: "950 free floating (night ventilation)", ...hi, ...ff, nightVent: true },
];

export const UNSUPPORTED: Record<string, string> = {};

/**
 * Infiltration 0.5 air changes per hour (Standard 140 section 5.2.1.6). Section 5.2.1.6.1 asks for
 * 0.414 only from programs that do not correct air density for altitude. EnergyPlus does (barometric
 * pressure from the weather file), so 0.414 would cut the flow twice, to 82.8 % of the specified 0.5 ACH.
 */
export const ACH = 0.5;
const INFILTRATION_M3S = (W * D * H * ACH) / 3600;
/** EnergyPlus's "Flow/ExteriorArea" counts every surface facing outside air (windows included): walls, roof and the raised floor. */
const EXTERIOR_AREA = 2 * (W + D) * H + 2 * W * D;
/** Case 960: back zone without its south wall (now the common wall); sunspace walls, roof and floor. */
const BACK_EXTERIOR_AREA = EXTERIOR_AREA - W * H;
const SUN_EXTERIOR_AREA = (W + 2 * SUN_D) * H + 2 * W * SUN_D;
const SUN_INFILTRATION_M3S = (W * SUN_D * H * ACH) / 3600;

const sched = (id: string, type: Schedule["type"], day: number[]): Schedule => ({ id, names: { en: id, ar: id }, type, days: { workday: day, weekend: day } });

/** The EnergyModel of a case, made by makeRooms from the box and glass, plus the case's issues (should be none). */
export function buildCase(c: CaseDef): { model: EnergyModel; issues: string[] } {
  const objects: RoomSourceObject[] = [box("zone", [0, 0, 0], [W, D, H])];
  if (c.sunspace) objects.push(box("sunspace", [0, -SUN_D, 0], [W, 0, H]), ...southWindows(-SUN_D));
  else objects.push(...(c.windows === "south" ? southWindows() : eastWestWindows()));
  if (c.shading === "southOverhang") objects.push(...southOverhang());
  if (c.shading === "eastWest") objects.push(...eastWestShades());
  const res = makeRooms({ objects, northDeg: 0 }, { programId: "bestest", constructionSetId: "bestest", glazingId: c.glazing });
  const room = res.rooms.find((r) => r.sourceObjectIds.includes("zone"))!;
  const sun = c.sunspace ? res.rooms.find((r) => r.sourceObjectIds.includes("sunspace"))! : null;
  for (const r of res.rooms) {
    // The standard's floor is raised over outside air with no sun and no wind (Standard 140-2020 onwards), not on the ground.
    for (const f of r.faces) if (f.type === "floor") f.boundary = { kind: "outdoors", sun: false, wind: false };
    for (const f of r.faces) for (const a of f.apertures) a.operable = false;
  }
  room.conditioned = c.heat !== null;
  if (sun) { sun.conditioned = false; sun.programId = "sunspace"; sun.constructionSetId = "sunspace"; }
  const schedules = [sched("always", "fraction", flat(1))];
  if (c.heat && c.cool) schedules.push(sched("heat", "temperature", c.heat), sched("cool", "temperature", c.cool));
  if (c.nightVent) schedules.push(sched("night-fan", "fraction", Array.from({ length: 24 }, (_, i) => (i < 7 || i >= 18 ? 1 : 0))));
  const model: EnergyModel = {
    schema: 1,
    northDeg: 0,
    rooms: sun ? [room, sun] : [room],
    shades: res.shades,
    programs: [{
      id: "bestest", names: { en: "BESTEST", ar: "BESTEST" },
      people: null, lighting: null,
      // 200 W continuous, 60 % radiative, 40 % convective, no latent.
      equipment: { wPerArea: 200 / (W * D), scheduleId: "always", radiantFraction: 0.6 },
      infiltration: { perExteriorArea: INFILTRATION_M3S / (c.sunspace ? BACK_EXTERIOR_AREA : EXTERIOR_AREA), scheduleId: "always" },
      ventilation: null,
      ventilationFan: c.nightVent ? { m3sPerArea: FAN_M3S / (W * D), scheduleId: "night-fan" } : null,
      setpoint: c.heat && c.cool ? { heatingScheduleId: "heat", coolingScheduleId: "cool" } : null,
      source: "ANSI/ASHRAE Standard 140-2023 Section 7",
    }, ...(sun ? [{
      id: "sunspace", names: { en: "BESTEST sunspace", ar: "BESTEST sunspace" },
      people: null, lighting: null, equipment: null,
      infiltration: { perExteriorArea: SUN_INFILTRATION_M3S / SUN_EXTERIOR_AREA, scheduleId: "always" },
      ventilation: null, ventilationFan: null, setpoint: null,
      source: "ANSI/ASHRAE Standard 140-2023 Section 7 (case 960)",
    }] : [])],
    schedules,
    constructionSets: [
      { id: "bestest", names: { en: c.id, ar: c.id }, exteriorWall: c.wall, interiorWall: c.sunspace ? "partition-960" : c.wall, roof: c.roof, interiorFloor: c.floor, groundFloor: c.floor, exposedFloor: c.floor, window: c.glazing, skylight: c.glazing, door: c.wall },
      ...(sun ? [{ id: "sunspace", names: { en: "960 sunspace", ar: "960 sunspace" }, exteriorWall: "wall-900", interiorWall: "partition-960", roof: "roof-600", interiorFloor: "floor-900", groundFloor: "floor-900", exposedFloor: "floor-900", window: c.glazing, skylight: c.glazing, door: "wall-900" }] : []),
    ],
    calendar: { ...IRAQ_CALENDAR, holidays: [] },
    source: { modelSha: `bestest-${c.id}`, materialsLibrary: "bestest" },
  };
  return { model, issues: res.issues.map((i) => i.code) };
}
