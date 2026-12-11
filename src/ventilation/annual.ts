/**
 * Natural (cross-) ventilation through the year, room by room (docs/cross-ventilation.md).
 *
 * Rooms come from the energy model (src/energy/rooms.ts makeRooms): every operable window in a
 * wall (tilt 60–120°) on an outdoor face is an opening of area × open fraction over its full height;
 * roof windows and skylights stay shut. Heights are measured from the ground (see fitBlock). The
 * building block for the wind-pressure coefficients is the minimum-area rectangle around all rooms
 * in plan (long-axis azimuth and side ratio) and low-rise unless it is at least three times as tall
 * as its shorter side (EnergyPlus AirflowNetwork: LowRise when the height is less than 3 × width). Each hour (airflow.ts): wind at the opening heights, Cp per
 * façade, large-opening flow with stack, indoor pressure by mass balance; single-sided rooms also
 * get the wind-turbulence flow 0.025 A U (CIBSE AM10).
 *
 * The indoor air is not simulated: it is the outdoor air plus `dT` (default 2 K, CIBSE AM10's usual
 * design assumption), so the stack is a design estimate. Neighbours' shelter, doors between rooms
 * and the air speed inside are not modelled (stated on the Methods page).
 *
 * Plain data: no THREE, no DOM (runs in workers and tests).
 */
import type { EnergyRoom, Vec3 } from "../energy/model";
import { azimuthDeg, polygonArea, roomVolume, tiltDeg } from "../energy/model";
import { runningMeanOutdoor } from "../energy/comfort-inputs";
import { CD_OPENING, facadeOf, flowSetup, hourFlow, type Block, type FlowSetup, type Opening, type Terrain } from "./airflow";

// ------------------------------------------------------------------ the building block

export interface BlockFit {
  block: Block;
  /** Plan sides of the rectangle (m), long first, and the height of all rooms (m). */
  long: number;
  short: number;
  height: number;
  /** Ground level (m): opening heights and the block height are measured from it. */
  groundZ: number;
  /** Where the ground level came from: set by the user, the top of the rooms' ground-contact faces, or the lowest room point. */
  groundFrom: GroundFrom;
}

export type GroundFrom = "set" | "groundFaces" | "lowestRoom";

/** Convex hull of plan points (Andrew's monotone chain), counter-clockwise. */
function hull(pts: [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const crossZ = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of p) {
    while (lower.length >= 2 && crossZ(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && crossZ(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * The block of the rooms: the minimum-area rectangle around them in plan (one of its sides lies on a
 * hull edge), its long-axis azimuth (degrees clockwise from true north, 0–180) and side ratio.
 *
 * Ground level: `groundZ` when given; else the top of the faces that touch the ground (the slab on
 * grade, the tops of basement walls); else the lowest room point.
 */
export function fitBlock(rooms: EnergyRoom[], northDeg: number, groundZ?: number | null): BlockFit {
  const pts: [number, number][] = [];
  let zMin = Infinity, zMax = -Infinity, gTop = -Infinity;
  for (const r of rooms) for (const f of r.faces) for (const v of f.polygon) {
    pts.push([v[0], v[1]]);
    zMin = Math.min(zMin, v[2]); zMax = Math.max(zMax, v[2]);
    if (f.boundary.kind === "ground") gTop = Math.max(gTop, v[2]);
  }
  if (!pts.length) throw new Error("no rooms");
  const h = hull(pts);
  let best = { area: Infinity, ux: 1, uy: 0, w: 0, d: 0 };
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-9) continue;
    const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
    let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const q of h) {
      const s = q[0] * ux + q[1] * uy, t = -q[0] * uy + q[1] * ux;
      s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
    }
    const area = (s1 - s0) * (t1 - t0);
    if (area < best.area - 1e-9) best = { area, ux, uy, w: s1 - s0, d: t1 - t0 };
  }
  if (!Number.isFinite(best.area)) best = { area: 0, ux: 1, uy: 0, w: 0, d: 0 };
  // Long axis along u (or across it).
  let ax = best.ux, ay = best.uy, long = best.w, short = best.d;
  if (best.d > best.w) { ax = -best.uy; ay = best.ux; long = best.d; short = best.w; }
  const fromY = (Math.atan2(ax, ay) * 180) / Math.PI;
  const azimuth = (((fromY + northDeg) % 180) + 180) % 180;
  const [ground, groundFrom]: [number, GroundFrom] = groundZ != null && Number.isFinite(groundZ) ? [groundZ, "set"]
    : Number.isFinite(gTop) ? [gTop, "groundFaces"] : [zMin, "lowestRoom"];
  const height = Math.max(0, zMax - ground);
  const type = short > 0 && height >= 3 * short ? "highRise" : "lowRise";
  return { block: { type, azimuth, aspect: long > 0 ? short / long : 1 }, long, short, height, groundZ: ground, groundFrom };
}

// ------------------------------------------------------------------ rooms

export interface VentRoom {
  id: string;
  name: string;
  volume: number;
  openings: Opening[];
  /** Total open area (m²). */
  openArea: number;
  /** Openings on wall façades at least 90° apart (as the EnergyPlus export of the engines thread). */
  cross: boolean;
  /** Operable windows in walls on outdoor faces (0 = nothing opens; with a non-positive volume the room is not closed). */
  windows: number;
  /** Counts for the occupied-hours statistics (EnergyRoom.regularlyOccupied). */
  occupied: boolean;
}

/** Default open fraction of an operable window when the room does not say (as src/energy). */
export const OPEN_FRACTION = 0.5;

const minMax = (p: Vec3[]) => {
  let lo = Infinity, hi = -Infinity;
  for (const v of p) { lo = Math.min(lo, v[2]); hi = Math.max(hi, v[2]); }
  return [lo, hi];
};

/** Angle between two azimuths, 0–180. */
const azDiff = (a: number, b: number) => { const d = Math.abs((((a - b) % 360) + 360) % 360); return Math.min(d, 360 - d); };

/** The openings of a room: its operable windows in walls (tilt 60–120°) on outdoor faces. */
export function ventRoom(room: EnergyRoom, northDeg: number, fit: BlockFit): VentRoom {
  const openings: Opening[] = [];
  const wallAz: number[] = [];
  for (const f of room.faces) {
    if (f.boundary.kind !== "outdoors") continue;
    for (const a of f.apertures) {
      if (!a.operable) continue;
      // Roof windows and skylights stay shut (stated on the Methods page).
      const tilt = tiltDeg(a.polygon);
      if (!(tilt >= 60 && tilt <= 120)) continue;
      const frac = Math.min(1, Math.max(0, a.openFraction ?? OPEN_FRACTION));
      const area = polygonArea(a.polygon) * frac;
      if (!(area > 1e-6)) continue;
      const az = azimuthDeg(a.polygon, northDeg);
      const [lo, hi] = minMax(a.polygon);
      const azz = Number.isFinite(az) ? az : 0;
      // A face the model keeps out of the wind (EnergyPlus NoWind) gets no wind pressure: façade 0.
      const facade = f.boundary.wind === false ? 0 : facadeOf(fit.block, azz, tilt);
      openings.push({ area, z0: Math.max(0, lo - fit.groundZ), z1: Math.max(0, hi - fit.groundZ), azimuth: azz, facade });
      if (Number.isFinite(az)) wallAz.push(az);
    }
  }
  let cross = false;
  for (let i = 0; i < wallAz.length && !cross; i++) for (let j = i + 1; j < wallAz.length; j++) if (azDiff(wallAz[i], wallAz[j]) >= 90 - 1e-9) { cross = true; break; }
  return {
    id: room.id, name: room.name, volume: roomVolume(room), openings,
    openArea: openings.reduce((s, o) => s + o.area, 0), cross, occupied: room.regularlyOccupied, windows: openings.length,
  };
}

// ------------------------------------------------------------------ the year

export interface VentWeather {
  dryBulb: ArrayLike<number>;
  windSpeed: ArrayLike<number>;
  windDir: ArrayLike<number>;
  pressure?: ArrayLike<number>;
}

export interface VentSettings {
  terrain: Terrain;
  /** Indoor air above outdoor (K): the stack. */
  dT: number;
  /** Occupied hours of each day [from, to) (0–24). */
  hours: [number, number];
  /** Air changes per hour counted as "enough". */
  targetAch: number;
  /** Lowest outdoor temperature (°C) at which outdoor air is useful for cooling. */
  usefulMin: number;
  cd?: number;
}

export const VENT_DEFAULTS: VentSettings = { terrain: "suburbs", dT: 2, hours: [8, 18], targetAch: 5, usefulMin: 20 };

/**
 * EN 16798-1:2019 adaptive upper limit, category II (θ_max = 0.33 θrm + 18.8 + 3 °C). The standard
 * applies for θrm between 10 and 30 °C; outside, the running mean is held at the nearer end (stated).
 */
export function adaptiveUpper(rm: number): number {
  return 0.33 * Math.min(30, Math.max(10, rm)) + 21.8;
}

export interface VentRoomResult {
  id: string;
  name: string;
  volume: number;
  openArea: number;
  cross: boolean;
  /** Air changes per hour, every hour of the year. */
  ach: Float32Array;
  /** Hours counted (the occupied hours of the year). */
  hours: number;
  mean: number;
  median: number;
  p10: number;
  /** Share of the counted hours with at least the target air changes. */
  atTarget: number;
  /** Counted hours when the outdoor air is useful for cooling, and of them the share at the target. */
  useful: number;
  usefulAtTarget: number;
}

export interface VentResult {
  fit: BlockFit;
  rooms: VentRoomResult[];
  /** Rooms with no operable window (left out). */
  closed: { id: string; name: string }[];
  /** Hour mask (1 = counted) and the useful-cooling mask (1 = outdoor air useful). */
  counted: Uint8Array;
  usefulHour: Uint8Array;
}

/** Percentile (0–1) of a sorted array, linear between ranks. */
function pct(sorted: Float64Array, q: number): number {
  if (!sorted.length) return 0;
  const x = q * (sorted.length - 1), i = Math.floor(x), f = x - i;
  return i + 1 < sorted.length ? sorted[i] + f * (sorted[i + 1] - sorted[i]) : sorted[i];
}

/** What every room's year needs: the flow setup, the weather and the hour masks (one per run). */
export interface VentPrep {
  setup: FlowSetup;
  weather: VentWeather;
  settings: VentSettings;
  /** Hour mask (1 = counted) and the useful-cooling mask (1 = outdoor air useful). */
  counted: Uint8Array;
  usefulHour: Uint8Array;
}

export function ventPrepare(block: Block, weather: VentWeather, settings: VentSettings): VentPrep {
  const setup = flowSetup(block, settings.terrain, settings.cd ?? CD_OPENING);
  const n = weather.dryBulb.length;
  const rm = runningMeanOutdoor(weather.dryBulb);
  const counted = new Uint8Array(n), usefulHour = new Uint8Array(n);
  const [h0, h1] = settings.hours;
  for (let i = 0; i < n; i++) {
    const h = i % 24;
    const t = weather.dryBulb[i];
    // Hours with no temperature or wind in the file are not counted.
    const ok = Number.isFinite(t) && Number.isFinite(weather.windSpeed[i]) && Number.isFinite(weather.windDir[i]);
    counted[i] = ok && (h0 <= h1 ? h >= h0 && h < h1 : h >= h0 || h < h1) ? 1 : 0;
    usefulHour[i] = t >= settings.usefulMin && t <= adaptiveUpper(rm[i]) ? 1 : 0;
  }
  return { setup, weather, settings, counted, usefulHour };
}

/** One room's year (a room with openings and a volume). */
export function ventRoomYear(p: VentPrep, r: VentRoom): VentRoomResult {
  const { weather, settings, counted, usefulHour } = p;
  const n = weather.dryBulb.length;
  const ach = new Float32Array(n);
  const vals: number[] = [];
  let atT = 0, useful = 0, usefulT = 0, sum = 0;
  for (let i = 0; i < n; i++) {
    const tOut = weather.dryBulb[i], pa = weather.pressure?.[i];
    if (!Number.isFinite(tOut) || !Number.isFinite(weather.windSpeed[i]) || !Number.isFinite(weather.windDir[i])) { ach[i] = NaN; continue; } // missing in the file
    const f = hourFlow(p.setup, r.openings, {
      tOut, tIn: tOut + settings.dT, wind: weather.windSpeed[i], windDir: weather.windDir[i],
      pressure: pa !== undefined && pa > 5e4 && pa < 1.2e5 ? pa : undefined, // a missing value is NaN or 999999
    }, !r.cross);
    const a = (f.inflow * 3600) / r.volume;
    ach[i] = a;
    if (!counted[i]) continue;
    vals.push(a); sum += a;
    if (a >= settings.targetAch) atT++;
    if (usefulHour[i]) { useful++; if (a >= settings.targetAch) usefulT++; }
  }
  const sorted = Float64Array.from(vals).sort();
  return {
    id: r.id, name: r.name, volume: r.volume, openArea: r.openArea, cross: r.cross, ach,
    hours: vals.length, mean: vals.length ? sum / vals.length : NaN, median: vals.length ? pct(sorted, 0.5) : NaN, p10: vals.length ? pct(sorted, 0.1) : NaN,
    atTarget: vals.length ? atT / vals.length : NaN, useful, usefulAtTarget: useful ? usefulT / useful : NaN,
  };
}

/** A room gets a year when it has an opening and a volume; else it is listed as closed. */
export const ventilated = (r: VentRoom) => r.openings.length > 0 && r.volume > 0;

/**
 * Runs the year on this thread (tests, small models; the panel runs ventRoomYear in the workers).
 * `progress(done, total)` is called per room; `cancelled()` stops between rooms (returns null).
 */
export function runVentilation(
  rooms: EnergyRoom[], northDeg: number, weather: VentWeather, settings: VentSettings,
  progress?: (done: number, total: number) => void, cancelled?: () => boolean,
): VentResult | null {
  const fit = fitBlock(rooms, northDeg);
  const prep = ventPrepare(fit.block, weather, settings);
  const out: VentRoomResult[] = [], closed: { id: string; name: string }[] = [];
  const vr = rooms.map((r) => ventRoom(r, northDeg, fit));
  for (let k = 0; k < vr.length; k++) {
    if (cancelled?.()) return null;
    const r = vr[k];
    if (ventilated(r)) out.push(ventRoomYear(prep, r));
    else closed.push({ id: r.id, name: r.name });
    progress?.(k + 1, vr.length);
  }
  return { fit, rooms: out, closed, counted: prep.counted, usefulHour: prep.usefulHour };
}
