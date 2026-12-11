/**
 * EnergyPlus input (IDF, version 25.2) from Noor's energy model. Own code:
 * object choices follow the EnergyPlus Input Output Reference, defaults
 * follow Honeybee's documented defaults so results can be compared with it.
 *
 * What is written:
 * - simulation settings: whole year from the climate file, 6 time steps per
 *   hour, CTF heat balance, TARP inside / DOE-2 outside convection,
 *   full exterior shadowing with reflections off, as Honeybee's defaults;
 * - materials and constructions from the thermal data (thermal.ts): opaque
 *   layers as Material / Material:AirGap; glazing as its glass panes and
 *   gas gaps (WindowMaterial:Glazing, spectral averages, + WindowMaterial:Gas)
 *   when the glazing is defined by layers, else as
 *   WindowMaterial:SimpleGlazingSystem (U, SHGC, VT). The simple model is an
 *   approximation of the layers: in BESTEST it ran 2-6.5 % warmer in
 *   cooling than the same glass as layers;
 * - zones, surfaces (BuildingSurface:Detailed), windows and doors
 *   (FenestrationSurface:Detailed), shades (Shading:Building:Detailed);
 * - schedules (Schedule:Compact by day type, or Schedule:File for 8760
 *   values), loads (People, Lights, ElectricEquipment, infiltration, outdoor
 *   air) and setpoints;
 * - in ideal-loads mode, an ideal loads air system per conditioned zone with
 *   an availability schedule (power-cut patterns); in free-running mode no
 *   heating, cooling or thermostat at all;
 * - hourly outputs that results.ts reads.
 *
 * The output is deterministic: the same model and options give the same bytes
 * (the input hash in the result stamp depends on it).
 */
import { azimuthDeg, polygonArea, roomFloorArea, roomVolume, tiltDeg, unitNormal, type Boundary, type EnergyFace, type EnergyModel, type EnergyRoom, type Polygon, type Schedule } from "./model";
import { runPeriodDays, type RunOptions } from "./results";
import type { DesignConditions } from "./design-days";
import { COOL_CURVE_FIT_MAX_C, DEFAULT_COOL_CURVE_MAX_C, writeSplitHeatPump } from "./hvac/split";
import { writeEvaporativeCooler } from "./hvac/evaporative";
import { writeWindowAC } from "./hvac/window";
import { systemOutputVariables } from "./hvac";

export const IDF_VERSION = "25.2";

/** One opaque layer as EnergyPlus needs it. */
export type EnergyLayer =
  | {
      kind: "material";
      name: string;
      roughness: "VeryRough" | "Rough" | "MediumRough" | "MediumSmooth" | "Smooth" | "VerySmooth";
      thickness: number; // m
      conductivity: number; // W/m·K
      density: number; // kg/m³
      specificHeat: number; // J/kg·K
      thermalAbsorptance: number;
      solarAbsorptance: number;
      visibleAbsorptance: number;
    }
  | { kind: "airGap"; name: string; resistance: number /* m²K/W */ }
  /** A layer with resistance but no heat capacity (EnergyPlus Material:NoMass), e.g. insulation given only as R; may be an outer layer, unlike an air gap. */
  | {
      kind: "noMass";
      name: string;
      roughness: "VeryRough" | "Rough" | "MediumRough" | "MediumSmooth" | "Smooth" | "VerySmooth";
      resistance: number; // m²K/W
      thermalAbsorptance: number;
      solarAbsorptance: number;
      visibleAbsorptance: number;
    };

/** Where thermal data comes from (the material library in the app, stubs in tests). */
export interface ThermalData {
  /** Opaque construction layers, outside first, and the U-value Noor shows for it. */
  opaque(constructionId: string): { layers: EnergyLayer[]; uValue: number };
  /**
   * Glazing whole-unit values (shown to the user, and used by EnergyPlus's simple glazing model) and, when
   * the glazing is defined by its panes, the layers: EnergyPlus then models the panes themselves.
   */
  glazing(glazingId: string): { u: number; shgc: number; vt: number; layers?: EnergyGlazingLayers };
}

/** One glass pane, spectral averages at normal incidence; "front" faces outside. */
export interface EnergyGlassPane {
  name: string;
  thickness: number; // m
  conductivity: number; // W/m·K
  solTrans: number; solReflFront: number; solReflBack: number;
  visTrans: number; visReflFront: number; visReflBack: number;
  /** Hemispherical infrared emissivity of the front and back face (infrared transmittance 0). */
  irFront: number; irBack: number;
}

/** Glazing by layers: panes outside first, one gas gap between each pair. */
export interface EnergyGlazingLayers {
  panes: EnergyGlassPane[];
  gaps: { width: number; gas: "Air" | "Argon" | "Krypton" | "Xenon" }[];
}

export interface IdfInput {
  model: EnergyModel;
  options: RunOptions;
  thermal: ThermalData;
  /** Site from the climate file header (used for design days and the IDF header; the run takes the EPW's own). */
  site: { name: string; latitude: number; longitude: number; timeZone: number; elevation: number };
  /**
   * Ground contact. "kiva" (default): EnergyPlus's Kiva 2-D ground model,
   * driven by the climate file, for every floor on the ground (slab on grade,
   * exposed perimeter from the walls standing on its edges; no ground
   * temperatures needed). "fixed": the plain Ground boundary with
   * `groundTemps` (monthly °C) or EnergyPlus's constant 18 °C, as Honeybee
   * writes it (for like-for-like validation).
   */
  ground?: "kiva" | "fixed";
  /** Monthly building-surface ground temperatures, °C ("fixed" ground only); omitted = EnergyPlus default (18 °C). */
  groundTemps?: number[];
  /**
   * Design-day conditions (design-days.ts). With them the ideal-loads system
   * is sized on the design days (Honeybee's way: capacity and air-flow limits
   * autosized, sizing factors 1.25 heating / 1.15 cooling, differential
   * dry-bulb economizer). Without them it has no limits and no economizer
   * (EnergyPlus needs a cooling air-flow limit for an economizer).
   */
  designDays?: DesignConditions;
  /**
   * Terrain around the site, for EnergyPlus's wind speed at each surface's height (outside
   * convection, wind-driven ventilation). Default "City" (Honeybee's default; dense urban
   * surroundings, the usual case for Noor's sites). "Country" is open flat land, "Suburbs" low
   * houses and trees, "Ocean" open water.
   */
  terrain?: "Country" | "Suburbs" | "City" | "Ocean" | "Urban";
}

export interface IdfOutput {
  idf: string;
  /** Extra files the IDF refers to (Schedule:File CSVs), written next to it. */
  files: { name: string; text: string }[];
  /** Notes for the run log (fallbacks used, objects skipped). */
  notes: string[];
}

// ---------------------------------------------------------------- formatting

/** Invariant number text: no exponent for ordinary values, at most 6 decimals, "-0" avoided. */
export function num(x: number): string {
  if (!Number.isFinite(x)) throw new Error(`not a finite number: ${x}`);
  // 6 decimals, but at least 7 significant digits for small values (infiltration per m² is ~1e-4).
  // Below 1e-8 is geometry noise (no IDF input is that small): written as 0.
  const a = Math.abs(x);
  const r = a >= 0.1 ? Math.round(x * 1e6) / 1e6 : a < 1e-8 ? 0 : Number(x.toPrecision(7));
  return (Object.is(r, -0) ? 0 : r).toString();
}

/**
 * Why these glazing layers cannot be written, or null: EnergyPlus's own rules (emissivity strictly between
 * 0 and 1, transmittance + reflectance at most 1, one gas gap between panes) and Noor's sanity limits (1-4
 * panes, pane up to 50 mm and 10 W/m·K, gap up to 100 mm).
 */
export function glazingLayersProblem(L: EnergyGlazingLayers): string | null {
  if (L.panes.length < 1 || L.panes.length > 4) return `${L.panes.length} panes (1 to 4 supported)`;
  if (L.gaps.length !== L.panes.length - 1) return `${L.gaps.length} gaps for ${L.panes.length} panes`;
  const in01 = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;
  for (const p of L.panes) {
    if (!(p.thickness > 0 && p.thickness <= 0.05 && p.conductivity > 0 && p.conductivity <= 10)) return `pane ${p.name}: thickness ${p.thickness} m, conductivity ${p.conductivity}`;
    const v = [p.solTrans, p.solReflFront, p.solReflBack, p.visTrans, p.visReflFront, p.visReflBack];
    if (!v.every(in01) || p.solTrans + p.solReflFront > 1 || p.solTrans + p.solReflBack > 1 || p.visTrans + p.visReflFront > 1 || p.visTrans + p.visReflBack > 1) return `pane ${p.name}: transmittance + reflectance outside 0-1`;
    if (!(p.irFront > 0 && p.irFront < 1 && p.irBack > 0 && p.irBack < 1)) return `pane ${p.name}: infrared emissivity outside 0-1`;
  }
  for (const gap of L.gaps) if (!(gap.width > 0 && gap.width <= 0.1)) return `gap width ${gap.width} m`;
  return null;
}

/**
 * EnergyPlus names: no commas, semicolons or '!', at most 100 characters,
 * and nothing the engine runner reads as a path or a macro ('\\', "..", a
 * leading '/', '~', '#' or drive letter), which it would refuse.
 */
export function safeName(s: string): string {
  const clean = s.replace(/[,;!\r\n\\]/g, "_").replace(/\.\.+/g, "_").trim().replace(/^[/~#]/, "_").replace(/^([A-Za-z]):/, "$1_");
  if (!clean) throw new Error("empty EnergyPlus name");
  if (clean.length > 100) throw new Error(`EnergyPlus name too long: ${clean.slice(0, 40)}…`);
  return clean;
}

/** FNV-1a, 32 bits, as 8 hex digits: short stable suffixes for names. */
function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

class Writer {
  private out: string[] = [];
  obj(cls: string, fields: (string | number | null | undefined)[], comment?: string) {
    if (comment) this.out.push(`! ${comment.replace(/[\r\n]/g, " ")}`);
    const vals = fields.map((f) => (f === null || f === undefined ? "" : typeof f === "number" ? num(f) : f));
    // Trailing blanks are dropped (optional fields).
    while (vals.length && vals[vals.length - 1] === "") vals.pop();
    if (!vals.length) { this.out.push(`${cls};`, ""); return; }
    this.out.push(`${cls},`);
    vals.forEach((v, i) => this.out.push(`  ${v}${i === vals.length - 1 ? ";" : ","}`));
    this.out.push("");
  }
  text() { return this.out.join("\n"); }
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** "Until: hh:mm, v" pairs of one 24-hour profile, merging equal neighbours. */
function untilFields(day: number[], name: string): string[] {
  const k = day.length / 24;
  if (![1, 2, 4, 6].includes(k) || day.some((v) => !Number.isFinite(v))) throw new Error(`schedule ${name}: a day needs 24 finite values (or 48, 96, 144 for half-hour, quarter-hour, 10-minute steps)`);
  const f: string[] = [];
  const step = 60 / k;
  for (let i = 0; i < day.length; i++) {
    if (i < day.length - 1 && day[i + 1] === day[i]) continue;
    const end = (i + 1) * step;
    f.push(`Until: ${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`, num(day[i]));
  }
  return f;
}

const TYPE_LIMITS: Record<Schedule["type"], string> = { fraction: "Fraction", temperature: "Temperature", onoff: "OnOff", activity: "ActivityLevel" };

function writeSchedule(w: Writer, s: Schedule, model: EnergyModel, files: IdfOutput["files"]) {
  const name = safeName(s.id);
  const limits = TYPE_LIMITS[s.type];
  if (s.hourly) {
    if (s.hourly.length !== 8760 || s.hourly.some((v) => !Number.isFinite(v))) throw new Error(`schedule ${s.id}: hourly needs 8760 finite values`);
    const file = `sch-${name.replace(/[^A-Za-z0-9_-]/g, "_")}.csv`;
    files.push({ name: file, text: s.hourly.map(num).join("\n") + "\n" });
    w.obj("Schedule:File", [name, limits, file, 1, 0, 8760, "Comma", "No", 60]);
    return;
  }
  const work = model.calendar.workdays.map((d) => DAY_NAMES[d]);
  const weekend = DAY_NAMES.filter((_, i) => !model.calendar.workdays.includes(i));
  const f: string[] = [name, limits];
  const block = (p: { workday: number[]; weekend: number[] }) => {
    if (work.length) f.push(`For: ${work.join(" ")}`, ...untilFields(p.workday, s.id));
    if (weekend.length) f.push(`For: ${weekend.join(" ")}`, ...untilFields(p.weekend, s.id));
    f.push("For: Holidays", ...untilFields(s.days.holiday ?? p.weekend, s.id));
    f.push("For: SummerDesignDay", ...untilFields(s.days.summerDesign ?? p.workday, s.id));
    f.push("For: WinterDesignDay", ...untilFields(s.days.winterDesign ?? p.workday, s.id));
    f.push("For: AllOtherDays", ...untilFields(p.workday, s.id));
  };
  if (!s.months) {
    f.push("Through: 12/31");
    block(s.days);
  } else {
    // Consecutive months with the same profile share one Through block.
    for (let m = 1; m <= 12; m++) {
      const cur = s.months[m as 1] ?? s.days;
      const next = m < 12 ? s.months[(m + 1) as 1] ?? s.days : null;
      if (next && JSON.stringify(next) === JSON.stringify(cur)) continue;
      f.push(`Through: ${String(m).padStart(2, "0")}/${MONTH_DAYS[m - 1]}`);
      block(cur);
    }
  }
  w.obj("Schedule:Compact", f);
}

// ---------------------------------------------------------------- geometry

/**
 * The polygon's vertices, started at its upper-left corner as seen from outside.
 * GlobalGeometryRules says UpperLeftCorner, and EnergyPlus relies on it: with walls
 * and windows started at the lower-left corner, an overhang over a south window
 * shaded almost nothing in 25.2 (window solar +38 % against the same model with
 * upper-left starts). The order around the polygon (counterclockwise) is kept.
 * "Up" is world +z laid onto the surface; on a level surface it is +y (plan north).
 */
export function upperLeftFirst(p: Polygon): Polygon {
  const n = unitNormal(p);
  const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const onPlane = (d: [number, number, number]): [number, number, number] | null => {
    const k = dot(d, n);
    const v: [number, number, number] = [d[0] - k * n[0], d[1] - k * n[1], d[2] - k * n[2]];
    const l = Math.hypot(...v);
    return l < 1e-6 ? null : [v[0] / l, v[1] / l, v[2] / l];
  };
  const up = onPlane([0, 0, 1]) ?? onPlane([0, 1, 0])!;
  // right = up x normal: seen from outside (looking along -normal), +right is to the right
  const right = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]];
  const top = Math.max(...p.map((v) => dot(v, up)));
  let best = -1;
  for (let i = 0; i < p.length; i++) {
    if (dot(p[i], up) < top - 1e-4) continue;
    if (best < 0 || dot(p[i], right) < dot(p[best], right)) best = i;
  }
  return [...p.slice(best), ...p.slice(0, best)];
}

function vertices(p: Polygon): number[] {
  if (p.length < 3) throw new Error("a polygon needs at least 3 vertices");
  const out: number[] = [p.length];
  for (const v of upperLeftFirst(p)) out.push(v[0], v[1], v[2]);
  return out;
}

function surfaceType(f: EnergyFace): string {
  if (f.type === "wall" || f.type === "airBoundary") return "Wall";
  if (f.type === "floor") return "Floor";
  // A roof with a room above is that room's floor's partner: EnergyPlus calls it a ceiling.
  return f.boundary.kind === "surface" ? "Ceiling" : "Roof";
}

function boundaryFields(b: Boundary): [string, string, string, string] {
  switch (b.kind) {
    case "outdoors": return ["Outdoors", "", b.sun ? "SunExposed" : "NoSun", b.wind ? "WindExposed" : "NoWind"];
    case "ground": return ["Ground", "", "NoSun", "NoWind"];
    case "adiabatic": return ["Adiabatic", "", "NoSun", "NoWind"];
    case "surface": return ["Surface", safeName(b.faceId), "NoSun", "NoWind"];
  }
}

/** Default construction id of a face from its room's construction set. */
function setConstruction(model: EnergyModel, room: EnergyRoom, f: EnergyFace): string {
  const set = model.constructionSets.find((c) => c.id === room.constructionSetId);
  if (!set) throw new Error(`room ${room.id}: construction set ${room.constructionSetId} not found`);
  const b = f.boundary.kind;
  if (f.type === "wall" || f.type === "airBoundary") return b === "outdoors" ? set.exteriorWall : b === "ground" ? set.exteriorWall : set.interiorWall;
  if (f.type === "roof") return b === "surface" || b === "adiabatic" ? set.interiorFloor : set.roof;
  return b === "ground" ? set.groundFloor : b === "outdoors" ? set.exposedFloor : set.interiorFloor;
}

/**
 * Length of a floor's edges that carry an outside wall of the same room (the
 * slab's exposed perimeter for Kiva). An edge counts when a wall with an
 * outdoors boundary has both its end points on it (within 1 mm).
 */
export function exposedPerimeter(room: EnergyRoom, floor: EnergyFace): number {
  const p = floor.polygon;
  const near = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-3;
  const onSegment = (q: number[], a: number[], b: number[]) => {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], aq = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
    const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    const t = (aq[0] * ab[0] + aq[1] * ab[1] + aq[2] * ab[2]) / l2;
    return t >= -1e-6 && t <= 1 + 1e-6 && near(q, [a[0] + t * ab[0], a[1] + t * ab[1], a[2] + t * ab[2]]);
  };
  let total = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    // Covered length: walls standing on this edge, measured along it.
    let covered = 0;
    for (const w of room.faces) {
      if (w.type !== "wall" || w.boundary.kind !== "outdoors") continue;
      const on = w.polygon.filter((q) => onSegment(q, a, b));
      if (on.length < 2) continue;
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const ts = on.map((q) => ((q[0] - a[0]) * ab[0] + (q[1] - a[1]) * ab[1] + (q[2] - a[2]) * ab[2]) / len);
      covered += Math.max(...ts) - Math.min(...ts);
    }
    total += Math.min(len, covered);
  }
  return total;
}

// ---------------------------------------------------------------- main

/**
 * Checks that the model can be written: unique ids, closed references,
 * matching interior pairs, apertures inside their face's plane. Returns
 * problems in plain words (empty = fine).
 */
export function checkModel(model: EnergyModel): string[] {
  const problems: string[] = [];
  const ids = new Map<string, string>();
  const claim = (id: string, what: string) => {
    const k = id.toLowerCase();
    if (ids.has(k)) problems.push(`Two objects share the id "${id}" (${ids.get(k)} and ${what}).`);
    else ids.set(k, what);
  };
  const faces = new Map<string, { room: EnergyRoom; face: EnergyFace }>();
  for (const r of model.rooms) {
    claim(r.id, `room ${r.name}`);
    if (!r.faces.length) problems.push(`Room ${r.name} has no faces.`);
    if (!(r.multiplier >= 1 && Number.isInteger(r.multiplier))) problems.push(`Room ${r.name}: multiplier must be a whole number ≥ 1.`);
    if (!model.programs.some((p) => p.id === r.programId)) problems.push(`Room ${r.name}: program ${r.programId} not found.`);
    for (const f of r.faces) {
      claim(f.id, `face of ${r.name}`);
      faces.set(f.id, { room: r, face: f });
      if (polygonArea(f.polygon) < 1e-6) problems.push(`Face ${f.id} of ${r.name} has no area.`);
      for (const a of f.apertures) claim(a.id, `window of ${r.name}`);
      for (const d of f.doors) claim(d.id, `door of ${r.name}`);
    }
  }
  for (const s of model.shades) claim(s.id, "shade");
  const frac = (x: number | undefined) => x === undefined || (x >= 0 && x <= 1);
  for (const p of model.programs) {
    const l = p.lighting, e = p.equipment;
    if (l && !(frac(l.radiantFraction) && frac(l.visibleFraction) && (l.radiantFraction ?? 0.32) + (l.visibleFraction ?? 0.25) <= 1)) problems.push(`Program ${p.id}: lighting radiant and visible fractions must be 0-1 and add up to at most 1.`);
    if (e && !frac(e.radiantFraction)) problems.push(`Program ${p.id}: equipment radiant fraction must be 0-1.`);
    if (p.infiltration && (p.infiltration.perExteriorArea === undefined) === (p.infiltration.perExteriorWallArea === undefined)) problems.push(`Program ${p.id}: infiltration needs exactly one of per exterior area and per exterior wall area.`);
    if (p.ventilationFan && !(p.ventilationFan.m3sPerArea >= 0)) problems.push(`Program ${p.id}: ventilation fan flow cannot be negative.`);
    if (p.ventilation && !(p.ventilation.ach === undefined || p.ventilation.ach >= 0)) problems.push(`Program ${p.id}: ventilation air changes cannot be negative.`);
  }
  for (const h of model.hvacSystems ?? []) {
    claim(h.id, `system ${h.names.en}`);
    if (h.template === "split-heat-pump" && !(h.coolingCop > 0 && h.coolingCop < 15 && h.heatingCop > 0 && h.heatingCop < 15)) problems.push(`System ${h.id}: rated COPs must be between 0 and 15.`);
    if (h.template === "window-ac" && !(h.eer > 0 && h.eer < 40)) problems.push(`System ${h.id}: EER must be between 0 and 40.`);
    if ((h.template === "window-ac" || h.template === "split-heat-pump") && h.coolingCurveMaxOutdoorC !== undefined && !(h.coolingCurveMaxOutdoorC >= 35 && h.coolingCurveMaxOutdoorC <= 60)) problems.push(`System ${h.id}: cooling curve limit must be 35-60 °C.`);
    if (h.template === "evaporative-cooler") {
      if (!(h.effectiveness > 0 && h.effectiveness <= 1)) problems.push(`System ${h.id}: pad effectiveness must be above 0 and at most 1.`);
      if (!(h.airChangesPerHour > 0 && h.airChangesPerHour <= 120)) problems.push(`System ${h.id}: air changes per hour must be above 0 and at most 120.`);
      if (h.shutOffRh != null && !(h.shutOffRh > 0 && h.shutOffRh <= 100)) problems.push(`System ${h.id}: shut-off humidity must be 0-100 %.`);
    }
  }
  for (const r of model.rooms) {
    if (r.hvacSystemId && !(model.hvacSystems ?? []).some((h) => h.id === r.hvacSystemId)) problems.push(`Room ${r.name}: system ${r.hvacSystemId} not found.`);
  }
  for (const { room, face } of faces.values()) {
    if (face.boundary.kind !== "surface") continue;
    const other = faces.get(face.boundary.faceId);
    if (!other) { problems.push(`Face ${face.id} of ${room.name} faces ${face.boundary.faceId}, which does not exist.`); continue; }
    if (other.room.id !== face.boundary.roomId) problems.push(`Face ${face.id}: its neighbour ${other.face.id} belongs to ${other.room.id}, not ${face.boundary.roomId}.`);
    if (other.face.boundary.kind !== "surface" || other.face.boundary.faceId !== face.id) problems.push(`Faces ${face.id} and ${other.face.id} do not point at each other.`);
    if (Math.abs(polygonArea(other.face.polygon) - polygonArea(face.polygon)) > 0.01 * polygonArea(face.polygon) + 1e-4) problems.push(`Faces ${face.id} and ${other.face.id} are neighbours but differ in area.`);
  }
  return problems;
}

export function writeIdf(input: IdfInput): IdfOutput {
  const { model, options, thermal, site } = input;
  const problems = checkModel(model);
  if (problems.length) throw new Error(`The energy model has problems:\n${problems.join("\n")}`);
  const w = new Writer();
  const files: IdfOutput["files"] = [];
  const notes: string[] = [];
  const conditioned = options.mode !== "free-running";

  w.obj("Version", [IDF_VERSION]);
  const sizing = conditioned && !!input.designDays;
  // Zone sizing, system sizing, plant sizing, run sizing periods, run weather file, HVAC sizing run, max HVAC sizing passes.
  w.obj("SimulationControl", [sizing ? "Yes" : "No", "No", "No", "No", "Yes", "No", 1]);
  w.obj("Building", [safeName(site.name || "Building"), model.northDeg, input.terrain ?? "City", 0.04, 0.4, "FullExterior", 25, 6]);
  w.obj("Timestep", [6]);
  w.obj("GlobalGeometryRules", ["UpperLeftCorner", "Counterclockwise", "Relative", "Relative", "Relative"]);
  w.obj("SurfaceConvectionAlgorithm:Inside", ["TARP"]);
  w.obj("SurfaceConvectionAlgorithm:Outside", ["DOE-2"]);
  w.obj("HeatBalanceAlgorithm", ["ConductionTransferFunction", 200]);
  w.obj("ShadowCalculation", ["PolygonClipping", "Periodic", 30, 15000]);
  w.obj("Site:Location", [safeName(site.name || "Site"), site.latitude, site.longitude, site.timeZone, site.elevation]);
  const kiva = (input.ground ?? "kiva") === "kiva";
  if (input.groundTemps && !kiva) {
    if (input.groundTemps.length !== 12) throw new Error("groundTemps needs 12 monthly values");
    w.obj("Site:GroundTemperature:BuildingSurface", input.groundTemps);
  }
  // The climate-file year, or the requested part of it (with its lead-in). The start weekday comes from
  // the calendar (Iraq: Sunday-Thursday workdays), moved on to the first simulated day.
  const period = runPeriodDays(options.runPeriod);
  const md = (day: number) => { let m = 0; while (day >= MONTH_DAYS[m]) day -= MONTH_DAYS[m++]; return [m + 1, day + 1]; };
  const [bm, bd] = md(period.first), [em, ed] = md(period.last);
  if (options.runPeriod && period.first > options.runPeriod.startDay - (options.runPeriod.leadInDays ?? 14)) notes.push(`The lead-in before the simulated days was cut at 1 January (${options.runPeriod.startDay - period.first} days).`);
  w.obj("RunPeriod", ["Year", bm, bd, null, em, ed, null, DAY_NAMES[(model.calendar.jan1 + period.first) % 7], "No", "No", "No", "Yes", "Yes"]);
  for (const [m, d] of model.calendar.holidays) w.obj("RunPeriodControl:SpecialDays", [`Holiday ${m}-${d}`, `${m}/${d}`, 1, "Holiday"]);
  if (sizing) {
    const { heating: h, cooling: c } = input.designDays!;
    w.obj("SizingPeriod:DesignDay", [
      "Heating 99.6% design day", h.month, 21, "WinterDesignDay", h.dryBulb, 0, "DefaultMultipliers", null, "Wetbulb", h.dryBulb,
      null, null, null, null, h.pressure, h.wind, 0, "No", "No", "No", "ASHRAEClearSky", null, null, null, null, 0,
    ], `Design conditions: ${input.designDays!.method}`);
    w.obj("SizingPeriod:DesignDay", [
      "Cooling 0.4% design day", c.month, 21, "SummerDesignDay", c.dryBulb, c.range, "DefaultMultipliers", null, "Wetbulb", c.wetBulb,
      null, null, null, null, c.pressure, c.wind, 0, "No", "No", "No", "ASHRAEClearSky", null, null, null, null, 1,
    ]);
  } else if (conditioned) {
    notes.push("No design days given: the ideal loads system has no capacity limit and no economizer.");
  }

  // Schedule type limits used by every schedule.
  w.obj("ScheduleTypeLimits", ["Fraction", 0, 1, "Continuous"]);
  w.obj("ScheduleTypeLimits", ["Temperature", -60, 200, "Continuous", "Temperature"]);
  w.obj("ScheduleTypeLimits", ["OnOff", 0, 1, "Discrete", "Availability"]);
  w.obj("ScheduleTypeLimits", ["ActivityLevel", 0, null, "Continuous", "ActivityLevel"]);
  w.obj("ScheduleTypeLimits", ["ControlType", 0, 4, "Discrete"]);
  const usedSchedules = new Set<string>();
  const useSchedule = (id: string | undefined) => {
    if (id === undefined) return undefined;
    if (!model.schedules.some((s) => s.id === id)) throw new Error(`schedule ${id} not found`);
    usedSchedules.add(id);
    return safeName(id);
  };

  // ------------------------------------------------ constructions
  const writtenMaterials = new Map<string, string>(); // name -> canonical text, to share identical layers
  const writtenConstructions = new Set<string>();
  const writeLayer = (l: EnergyLayer): string => {
    const name = safeName(l.name);
    const fields = l.kind === "material"
      ? ["Material", [name, l.roughness, l.thickness, l.conductivity, l.density, l.specificHeat, l.thermalAbsorptance, l.solarAbsorptance, l.visibleAbsorptance]] as const
      : l.kind === "noMass"
        ? ["Material:NoMass", [name, l.roughness, l.resistance, l.thermalAbsorptance, l.solarAbsorptance, l.visibleAbsorptance]] as const
        : ["Material:AirGap", [name, l.resistance]] as const;
    const key = JSON.stringify(fields.slice(0, 1).concat(fields[1].slice(1) as never));
    // Materials are global in EnergyPlus: the same library material at another thickness (or bridged
    // differently) gets its own name, made unique by a hash of its values.
    let unique = name;
    if (writtenMaterials.has(name) && writtenMaterials.get(name) !== key) unique = safeName(`${name.slice(0, 90)}_${fnv(key)}`);
    if (!writtenMaterials.has(unique)) {
      w.obj(fields[0], [unique, ...fields[1].slice(1)]);
      writtenMaterials.set(unique, key);
    }
    return unique;
  };
  /** Writes the construction (or its reverse, for the second face of an interior pair); returns its name. */
  const opaqueConstruction = (id: string, reversed = false): string => {
    const { layers } = thermal.opaque(id);
    if (!layers.length) throw new Error(`construction ${id} has no layers`);
    const names = layers.map(writeLayer);
    const symmetric = names.every((n, i) => n === names[names.length - 1 - i]);
    const name = safeName(reversed && !symmetric ? `${id}_rev` : id);
    if (!writtenConstructions.has(name)) {
      w.obj("Construction", [name, ...(reversed && !symmetric ? [...names].reverse() : names)]);
      writtenConstructions.add(name);
    }
    return name;
  };
  const glazingConstruction = (id: string): string => {
    const g = thermal.glazing(id);
    if (!(g.u > 0 && g.u <= 7 && g.shgc > 0 && g.shgc < 1 && g.vt >= 0 && g.vt <= 1)) throw new Error(`glazing ${id}: U ${g.u}, SHGC ${g.shgc}, VT ${g.vt} outside the range EnergyPlus accepts`);
    const name = safeName(`glz_${id}`);
    if (writtenConstructions.has(name)) return name;
    const L = g.layers;
    if (L) {
      const bad = glazingLayersProblem(L);
      if (bad) throw new Error(`glazing ${id}: ${bad}`);
      const names: string[] = [];
      L.panes.forEach((p, i) => {
        const pn = safeName(`${name}_pane${i + 1}`);
        w.obj("WindowMaterial:Glazing", [pn, "SpectralAverage", null, p.thickness, p.solTrans, p.solReflFront, p.solReflBack, p.visTrans, p.visReflFront, p.visReflBack, 0, p.irFront, p.irBack, p.conductivity]);
        names.push(pn);
        const gap = L.gaps[i];
        if (gap) {
          const gn = safeName(`${name}_gap${i + 1}`);
          w.obj("WindowMaterial:Gas", [gn, gap.gas, gap.width]);
          names.push(gn);
        }
      });
      w.obj("Construction", [name, ...names]);
    } else {
      w.obj("WindowMaterial:SimpleGlazingSystem", [`${name}_mat`, g.u, g.shgc, g.vt]);
      w.obj("Construction", [name, `${name}_mat`]);
    }
    writtenConstructions.add(name);
    return name;
  };

  // ------------------------------------------------ zones and surfaces
  const kivaFloors: { name: string; perimeter: number }[] = [];
  for (const room of model.rooms) {
    const zone = safeName(room.id);
    w.obj("Zone", [zone, 0, 0, 0, 0, 1, room.multiplier, "autocalculate", "autocalculate", "autocalculate", null, null, "Yes"], room.name);
    for (const f of room.faces) {
      const cid = f.constructionId ?? setConstruction(model, room, f);
      // Of an interior pair, the face with the larger id gets the reversed layer order.
      const reversed = f.boundary.kind === "surface" && f.id > f.boundary.faceId;
      const cname = opaqueConstruction(cid, reversed);
      let [obc, obcObj, sun, wind] = boundaryFields(f.boundary);
      const onKiva = kiva && f.boundary.kind === "ground" && f.type === "floor";
      if (onKiva) { obc = "Foundation"; obcObj = "Slab_on_grade"; kivaFloors.push({ name: safeName(f.id), perimeter: exposedPerimeter(room, f) }); }
      w.obj("BuildingSurface:Detailed", [safeName(f.id), surfaceType(f), cname, zone, null, obc, obcObj, sun, wind, "autocalculate", ...vertices(f.polygon)]);
      for (const a of f.apertures) {
        w.obj("FenestrationSurface:Detailed", [safeName(a.id), "Window", glazingConstruction(a.glazingId), safeName(f.id), null, "autocalculate", null, 1, ...vertices(a.polygon)]);
      }
      for (const d of f.doors) {
        const dc = d.glass ? glazingConstruction(d.constructionId) : opaqueConstruction(d.constructionId);
        w.obj("FenestrationSurface:Detailed", [safeName(d.id), d.glass ? "GlassDoor" : "Door", dc, safeName(f.id), null, "autocalculate", null, 1, ...vertices(d.polygon)]);
      }
    }
  }
  if (kivaFloors.length) {
    // Slab on grade, no footing wall or insulation of its own (the floor construction's layers carry any insulation);
    // Kiva's default soil (conductivity 1.73 W/m·K, density 1842 kg/m³, specific heat 419 J/kg·K).
    w.obj("Foundation:Kiva", ["Slab_on_grade"]);
    for (const k of kivaFloors) w.obj("SurfaceProperty:ExposedFoundationPerimeter", [k.name, "TotalExposedPerimeter", k.perimeter]);
    const none = kivaFloors.filter((k) => k.perimeter <= 0);
    if (none.length) notes.push(`${none.length} ground floor(s) have no outside wall on their edges: Kiva treats them as fully interior slabs.`);
  }
  if (model.rooms.some((r) => r.faces.some((f) => f.type === "airBoundary"))) notes.push("Air boundaries are written as walls with their construction (EnergyPlus air-boundary mixing is a later stage).");

  // ------------------------------------------------ shades
  for (const s of model.shades) {
    let trans: string | undefined;
    if (typeof s.transmittance === "string") trans = useSchedule(s.transmittance);
    else if (typeof s.transmittance === "number" && s.transmittance > 0) {
      trans = safeName(`${s.id}_trans`);
      w.obj("Schedule:Constant", [trans, "Fraction", s.transmittance]);
    }
    w.obj("Shading:Building:Detailed", [safeName(s.id), trans ?? null, ...vertices(s.polygon)]);
    if (s.reflectance !== undefined) w.obj("ShadingProperty:Reflectance", [safeName(s.id), s.reflectance, s.reflectance]);
  }

  // ------------------------------------------------ loads
  for (const room of model.rooms) {
    const zone = safeName(room.id);
    const prog = model.programs.find((p) => p.id === room.programId)!;
    if (prog.people) w.obj("People", [`${zone}_people`, zone, useSchedule(prog.people.scheduleId), "People/Area", null, prog.people.perArea, null, 0.3, "autocalculate", useSchedule(prog.people.activityScheduleId)]);
    if (prog.lighting) w.obj("Lights", [`${zone}_lights`, zone, useSchedule(prog.lighting.scheduleId), "Watts/Area", null, prog.lighting.wPerArea, null, 0, prog.lighting.radiantFraction ?? 0.32, prog.lighting.visibleFraction ?? 0.25, 1]);
    if (prog.equipment) w.obj("ElectricEquipment", [`${zone}_equipment`, zone, useSchedule(prog.equipment.scheduleId), "Watts/Area", null, prog.equipment.wPerArea, null, 0, prog.equipment.radiantFraction ?? 0.3, 0]);
    if (prog.ventilationFan) {
      // Ventilation type Intake with no pressure rise: outdoor air at the scheduled rate, no fan heat; the rate does not vary with wind or temperature.
      w.obj("ZoneVentilation:DesignFlowRate", [`${zone}_fan`, zone, useSchedule(prog.ventilationFan.scheduleId), "Flow/Area", null, prog.ventilationFan.m3sPerArea, null, null, "Intake", 0, 1, 1, 0, 0, 0]);
    }
    if (prog.infiltration) {
      const wall = prog.infiltration.perExteriorWallArea !== undefined;
      w.obj("ZoneInfiltration:DesignFlowRate", [`${zone}_infiltration`, zone, useSchedule(prog.infiltration.scheduleId), wall ? "Flow/ExteriorWallArea" : "Flow/ExteriorArea", null, null, wall ? prog.infiltration.perExteriorWallArea : prog.infiltration.perExteriorArea, null, 1, 0, 0, 0]);
    }
  }

  // ------------------------------------------------ natural ventilation
  const nv = options.naturalVentilation;
  if (nv) {
    const sched = useSchedule(nv.scheduleId) ?? null;
    for (const room of model.rooms) {
      const zone = safeName(room.id);
      const openings = room.faces.filter((f) => f.boundary.kind === "outdoors").flatMap((f) => f.apertures.filter((a) => a.operable));
      // Wind drives flow through a room only with openings on two sides (cross ventilation):
      // then EnergyPlus works out Cw from the wind angle; single-sided rooms get stack flow only.
      const az = openings.filter((a) => tiltDeg(a.polygon) > 60).map((a) => azimuthDeg(a.polygon, model.northDeg));
      // Two openings at least 90° apart (angular distance of their azimuths).
      const cross = az.some((x, i) => az.some((y, j) => j > i && Math.abs(((x - y + 540) % 360) - 180) >= 90));
      for (const a of openings) {
        const zs = a.polygon.map((v) => v[2]);
        // Stack flow through one opening (CIBSE AM10 single-sided: Q = Cd·(A/3)·√(g·H·ΔT/T)).
        // EnergyPlus computes Q = Cd·A·√(2·g·ΔH·ΔT/T) with the whole area, so the same flow
        // needs ΔH = H/18. (Using the full window height H, as Honeybee does by default,
        // gives about 4.2 times that flow.)
        const height = (Math.max(...zs) - Math.min(...zs)) / 18;
        const area = polygonArea(a.polygon) * (a.openFraction ?? 0.5);
        if (area <= 0) continue;
        w.obj("ZoneVentilation:WindandStackOpenArea", [
          `${safeName(a.id)}_opening`, zone, area, sched, cross ? "autocalculate" : 0,
          azimuthDeg(a.polygon, model.northDeg), height, nv.dischargeCoefficient ?? "autocalculate",
          nv.minIndoorC, null, nv.maxIndoorC, null, nv.deltaC, null, nv.minOutdoorC, null, nv.maxOutdoorC, null, 40,
        ]);
      }
    }
  }

  // ------------------------------------------------ HVAC
  const oaNodes: string[] = [];
  if (!conditioned && model.programs.some((p) => p.ventilation)) notes.push("Free-running: the programs' mechanical outdoor air is not simulated (it comes with the ideal-loads system); infiltration and opening windows are.");
  const hvac = options.mode === "hvac";
  if (hvac && !input.designDays) throw new Error("Run mode hvac needs design days (IdfInput.designDays): real equipment is sized from them.");
  // Systems that serve a conditioned room (only these are written and noted).
  const usedSystems = hvac ? (model.hvacSystems ?? []).filter((h) => model.rooms.some((r) => r.conditioned && r.hvacSystemId === h.id && model.programs.find((p) => p.id === r.programId)?.setpoint)) : [];
  if (hvac) {
    const splits = usedSystems.filter((h) => h.template === "split-heat-pump");
    if (splits.length) {
      const maxC = Math.max(...splits.map((h) => h.coolingCurveMaxOutdoorC ?? DEFAULT_COOL_CURVE_MAX_C));
      if (maxC > COOL_CURVE_FIT_MAX_C) notes.push(`Split-unit cooling performance is extrapolated from 46.1 °C (the curves' fitted range) to ${maxC} °C outdoor air, checked against measured units (Methods); hotter hours use the ${maxC} °C performance.`);
      notes.push("Split-unit cooling curves are held at their limits below 21.1 °C outdoor air and outside 12.8-23.9 °C indoor wet-bulb.");
      if (input.designDays && input.designDays.cooling.dryBulb > maxC) notes.push(`The cooling design day (${input.designDays.cooling.dryBulb} °C) is above ${maxC} °C: units are sized with the curves held at their limit.`);
    }
    const windows = usedSystems.filter((h) => h.template === "window-ac");
    if (windows.length) {
      const maxW = Math.max(...windows.map((h) => h.coolingCurveMaxOutdoorC ?? 55));
      notes.push(`Window-AC cooling curves (a measured window unit) are used from 21.1 to ${maxW} °C outdoor air and 12.8-23.9 °C indoor wet-bulb, and held outside; at 52-55 °C they are at or just below units measured by ORNL.`);
      if (windows.some((h) => h.heater === "none")) notes.push("Rooms with a window AC and no heater have no heating: every hour below the heating setpoint counts as unmet.");
    }
    if (usedSystems.some((h) => h.template === "evaporative-cooler")) {
      notes.push("Evaporative coolers blow outdoor air through wet pads and cannot cool below the outdoor wet-bulb: on hot afternoons (dry or humid) the room stays above the cooling setpoint and those hours count as unmet. They run whenever the room is above its cooling setpoint, in any month. The program's outdoor air is added separately, also while the cooler runs.");
      if (usedSystems.some((h) => h.template === "evaporative-cooler" && h.shutOffRh == null)) notes.push("Evaporative coolers keep running however humid the room gets (no humidity shut-off is set): check the room humidity results, especially in humid places such as Basra.");
      if (usedSystems.some((h) => h.template === "evaporative-cooler" && h.heater === "none")) notes.push("Rooms with an evaporative cooler and no heater have no heating: every hour below the heating setpoint counts as unmet.");
    }
    const missing = model.rooms.filter((r) => r.conditioned && !r.hvacSystemId).map((r) => r.name);
    if (missing.length) throw new Error(`Run mode hvac: these conditioned rooms have no system: ${missing.join(", ")}.`);
  }
  if (conditioned) {
    let avail = "Always_On";
    w.obj("Schedule:Constant", ["Always_On", "OnOff", 1]);
    if (hvac) w.obj("Schedule:Constant", ["Always_Off", "OnOff", 0]);
    if (options.availability) {
      if (options.availability.length !== 8760) throw new Error("availability needs 8760 hourly values");
      avail = "HVAC_Availability";
      files.push({ name: "sch-availability.csv", text: Array.from(options.availability, (v) => (v ? "1" : "0")).join("\n") + "\n" });
      w.obj("Schedule:File", [avail, "OnOff", "sch-availability.csv", 1, 0, 8760, "Comma", "No", 60]);
    }
    w.obj("Schedule:Constant", ["Dual_Setpoint_Control", "ControlType", 4]);
    for (const room of model.rooms) {
      if (!room.conditioned) continue;
      const zone = safeName(room.id);
      const prog = model.programs.find((p) => p.id === room.programId)!;
      if (!prog.setpoint) { notes.push(`Room ${room.name} is conditioned but its program has no setpoints: left free-running.`); continue; }
      w.obj("ThermostatSetpoint:DualSetpoint", [`${zone}_setpoints`, useSchedule(prog.setpoint.heatingScheduleId), useSchedule(prog.setpoint.coolingScheduleId)]);
      w.obj("ZoneControl:Thermostat", [`${zone}_thermostat`, zone, "Dual_Setpoint_Control", "ThermostatSetpoint:DualSetpoint", `${zone}_setpoints`]);
      let oa: string | null = null;
      if (prog.ventilation) {
        oa = `${zone}_outdoor_air`;
        w.obj("DesignSpecification:OutdoorAir", [oa, "Sum", prog.ventilation.perPerson, prog.ventilation.perArea, 0, prog.ventilation.ach ?? 0, useSchedule(prog.ventilation.scheduleId) ?? null]);
      }
      // Honeybee's ideal-air defaults: 50 °C / 13 °C supply, autosized limits, differential dry-bulb
      // economizer, no heat recovery. Without design days: no limits and no economizer (see IdfInput.designDays).
      if (hvac) {
        const sys = model.hvacSystems!.find((x) => x.id === room.hvacSystemId)!;
        const oaNode = `${zone}_oa_inlet`;
        const withOa = !!oa && (sys.template === "split-heat-pump" || sys.template === "window-ac") && sys.outdoorAir;
        oaNodes.push(oaNode);
        const emit = (c: string, f: (string | number | null | undefined)[], m?: string) => w.obj(c, f, m);
        const eq = sys.template === "split-heat-pump"
          ? [writeSplitHeatPump(emit, sys, {
            zone, availability: avail, alwaysOn: "Always_On", alwaysOff: "Always_Off",
            inletNode: `${zone}_supply`, exhaustNode: `${zone}_exhaust`, oaNode, outdoorAir: withOa,
            outdoorAirSchedule: withOa ? useSchedule(prog.ventilation!.scheduleId) ?? null : null,
          })]
          : sys.template === "window-ac"
          ? writeWindowAC(emit, sys, {
            zone, availability: avail, alwaysOn: "Always_On", alwaysOff: "Always_Off", inletNode: `${zone}_supply`, exhaustNode: `${zone}_exhaust`, oaNode,
            outdoorAir: withOa, outdoorAirSchedule: withOa ? useSchedule(prog.ventilation!.scheduleId) ?? null : null,
          })
          : writeEvaporativeCooler(emit, sys, {
            zone, availability: avail, alwaysOn: "Always_On", inletNode: `${zone}_supply`, exhaustNode: `${zone}_exhaust`, oaNode,
            designFlow: roomVolume(room) * sys.airChangesPerHour / 3600,
          });
        if (oa && !withOa) {
          // Ductless unit: the program's outdoor air enters on its own schedule, unconditioned (windows, vents,
          // extract fans), the same quantity ideal-loads runs supply. Flow/Person uses the zone's design occupancy.
          const v = prog.ventilation!, sch = useSchedule(v.scheduleId) ?? "Always_On";
          const parts: [string, string, (number | null)[]][] = [["person", "Flow/Person", [null, null, v.perPerson, null]], ["area", "Flow/Area", [null, v.perArea, null, null]], ["ach", "AirChanges/Hour", [null, null, null, v.ach ?? 0]]];
          for (const [k, method, vals] of parts) {
            if (!(vals.some((x) => x !== null && x > 0))) continue;
            w.obj("ZoneVentilation:DesignFlowRate", [`${zone}_outdoor_air_${k}`, zone, sch, method, ...vals, "Natural", 0, 1, 1, 0, 0, 0]);
          }
        }
        // Supply air 13.9 °C (57 °F) cooling and 50 °C heating, as the DOE prototypes and Honeybee size zone equipment.
        w.obj("Sizing:Zone", [zone, "SupplyAirTemperature", 13.8888889, null, "SupplyAirTemperature", 50, null, 0.008, 0.008, withOa ? oa : null, 1.25, 1.15, "DesignDay"]);
        w.obj("ZoneHVAC:EquipmentList", [`${zone}_equipment_list`, "SequentialLoad", ...(eq as { type: string; name: string; cooling?: number; heating?: number }[]).flatMap((e, i) => [e.type, e.name, e.cooling ?? i + 1, e.heating ?? i + 1, null, null])]);
        w.obj("ZoneHVAC:EquipmentConnections", [zone, `${zone}_equipment_list`, `${zone}_supply`, `${zone}_exhaust`, `${zone}_air_node`, `${zone}_return`]);
        continue;
      }
      const limit = sizing ? "LimitFlowRateAndCapacity" : "NoLimit";
      const size = sizing ? "autosize" : null;
      const oaNode = oa ? `${zone}_oa_inlet` : null;
      if (oaNode) oaNodes.push(oaNode);
      w.obj("ZoneHVAC:IdealLoadsAirSystem", [
        `${zone}_ideal_loads`, avail, `${zone}_supply`, null, null, 50, 13, 0.0156, 0.0077,
        limit, size, size, limit, size, size, null, null,
        "ConstantSensibleHeatRatio", 0.7, "None", oa, oaNode, "None", oa && sizing ? "DifferentialDryBulb" : "NoEconomizer", "None", 0, 0,
      ]);
      if (sizing) {
        w.obj("Sizing:Zone", [zone, "SupplyAirTemperature", 13, null, "SupplyAirTemperature", 50, null, 0.0077, 0.0156, oa, 1.25, 1.15, "DesignDay"]);
      }
      w.obj("ZoneHVAC:EquipmentList", [`${zone}_equipment_list`, "SequentialLoad", "ZoneHVAC:IdealLoadsAirSystem", `${zone}_ideal_loads`, 1, 1]);
      w.obj("ZoneHVAC:EquipmentConnections", [zone, `${zone}_equipment_list`, `${zone}_supply`, null, `${zone}_air_node`, `${zone}_return`]);
    }
  }

  if (oaNodes.length) w.obj("OutdoorAir:NodeList", oaNodes);

  // Schedules last, only those used (so unused library schedules do not bloat the input).
  for (const s of model.schedules) if (usedSchedules.has(s.id)) writeSchedule(w, s, model, files);

  // ------------------------------------------------ outputs
  const hourly = (v: string) => w.obj("Output:Variable", ["*", v, "Hourly"]);
  ["Site Outdoor Air Drybulb Temperature", "Zone Mean Air Temperature", "Zone Operative Temperature", "Zone Air Relative Humidity"].forEach(hourly);
  if (conditioned && !hvac) ["Zone Ideal Loads Zone Total Heating Energy", "Zone Ideal Loads Zone Total Cooling Energy"].forEach(hourly);
  if (hvac) systemOutputVariables(usedSystems).forEach(hourly);
  if (conditioned) {
    ["Zone Heating Setpoint Not Met Time", "Zone Cooling Setpoint Not Met Time"].forEach(hourly);
    // An hour counts as unmet when the room is more than 1.11 K (2 °F) off its setpoint: the tolerance
    // commonly used for 90.1 Appendix G and LEED energy models, and by Honeybee (EnergyPlus's default: 0.2 K).
    w.obj("OutputControl:ReportingTolerances", [1.11, 1.11]);
  }
  if (model.rooms.some((r) => r.faces.some((f) => f.apertures.length || f.doors.some((d) => d.glass)))) {
    ["Surface Window Transmitted Solar Radiation Energy", "Surface Window Heat Gain Energy", "Surface Window Heat Loss Energy"].forEach(hourly);
  }
  // Only meters that exist (EnergyPlus warns about a meter with nothing on it).
  const used = model.programs.filter((p) => model.rooms.some((r) => r.programId === p.id));
  const meters = ["Electricity:Facility"];
  if (used.some((p) => p.lighting)) meters.push("InteriorLights:Electricity");
  if (used.some((p) => p.equipment)) meters.push("InteriorEquipment:Electricity");
  // Ideal loads report their heating and cooling on the district meters.
  if (conditioned && !hvac) meters.push("DistrictHeatingWater:Facility", "DistrictCooling:Facility");
  // Real systems: delivered electricity by end use.
  if (hvac) meters.push("Heating:Electricity", "Cooling:Electricity", "Fans:Electricity", "Electricity:HVAC");
  // Evaporative coolers' pad water (evaporation plus blowdown), m³.
  if (usedSystems.some((h) => h.template === "evaporative-cooler")) meters.push("Cooling:Water");
  for (const m of meters) w.obj("Output:Meter", [m, "Hourly"]);
  w.obj("Output:SQLite", ["SimpleAndTabular"]);
  w.obj("OutputControl:Table:Style", ["CommaAndHTML", "None"]);
  w.obj("Output:Table:SummaryReports", ["AllSummary"]);
  w.obj("Output:Diagnostics", ["DisplayExtraWarnings"]);
  return { idf: w.text(), files, notes };
}

/**
 * Envelope summary rows that the reports thread needs, straight from the model and thermal data. Window U and
 * SHGC are the values Noor shows (EN 673 / EN 410); EnergyPlus simulates glazing defined by panes with its own
 * window model, whose values differ slightly (see the Methods page).
 */
export function envelopeSummary(model: EnergyModel, thermal: ThermalData) {
  const rows: import("./results").SurfaceSummary[] = [];
  for (const room of model.rooms) {
    for (const f of room.faces) {
      const cid = f.constructionId ?? setConstruction(model, room, f);
      const openings = f.apertures.reduce((s, a) => s + polygonArea(a.polygon), 0) + f.doors.reduce((s, d) => s + polygonArea(d.polygon), 0);
      const kind = f.type === "floor" ? "floor" : f.type === "roof" ? "roof" : "wall";
      rows.push({ id: f.id, roomId: room.id, kind, boundary: f.boundary.kind, area: polygonArea(f.polygon) - openings, azimuth: azimuthDeg(f.polygon, model.northDeg), tilt: tiltDeg(f.polygon), constructionId: cid, uValue: thermal.opaque(cid).uValue });
      for (const a of f.apertures) {
        const g = thermal.glazing(a.glazingId);
        const t = tiltDeg(a.polygon);
        rows.push({ id: a.id, roomId: room.id, kind: t < 60 ? "skylight" : "window", boundary: f.boundary.kind, area: polygonArea(a.polygon), azimuth: azimuthDeg(a.polygon, model.northDeg), tilt: t, constructionId: a.glazingId, uValue: g.u, shgc: g.shgc, vt: g.vt });
      }
      for (const d of f.doors) {
        const u = d.glass ? thermal.glazing(d.constructionId).u : thermal.opaque(d.constructionId).uValue;
        rows.push({ id: d.id, roomId: room.id, kind: "door", boundary: f.boundary.kind, area: polygonArea(d.polygon), azimuth: azimuthDeg(d.polygon, model.northDeg), tilt: tiltDeg(d.polygon), constructionId: d.constructionId, uValue: u });
      }
    }
  }
  return rows;
}

export { roomFloorArea };
