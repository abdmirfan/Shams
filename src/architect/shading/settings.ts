/**
 * Settings of the shading device designer, and everything that turns them into
 * numbers: window frame, device elements, sizing, candidate quad for the
 * "where shade helps" view. No DOM and no i18n here, so it runs in plain
 * Node tests; panel.ts only draws it.
 *
 * ShadingSettings is plain JSON (saved with the project). `version` lets a
 * later release migrate old files; unknown or broken fields fall back to the
 * defaults in normalizeSettings().
 */
import { verticalWindow, facingAzimuth, type Vec3, type WindowFrame } from "./frame";
import { elementsFor, type DeviceSpec, type Element } from "./devices";
import { cutoffSamples, DEFAULT_CUTOFF, DEFAULT_WINTER, type CutoffPeriod, type Site } from "./period";
import { sizeParameter, type SizeResult, overhangExtensionsClosedForm } from "./sizing";

export type DeviceKind = "overhang" | "fins" | "eggcrate" | "louvresH" | "louvresV" | "screen";
export const DEVICE_KINDS: DeviceKind[] = ["overhang", "fins", "eggcrate", "louvresH", "louvresV", "screen"];
export type FinSides = "left" | "right" | "both";

/** Largest depth tried when sizing (m). */
export const MAX_SIZE = 5;

/** A model window fitted from glass triangles (frame in the model's axes). */
export interface ModelWindow {
  name: string;
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  n: Vec3;
  width: number;
  height: number;
  fill: number;
}

export interface WindowSettings {
  mode: "typed" | "model";
  /** Compass direction the typed window faces (deg clockwise from north). */
  facing: number;
  width: number;
  height: number;
  sill: number;
  /** Model window picked from the model (mode "model"). */
  model: ModelWindow | null;
  /** The model window's normal was turned round by the user. */
  flip: boolean;
}

export interface DeviceSettings {
  kind: DeviceKind;
  /** Main depth (m): overhang depth, fin depth, blade depth; egg-crate: the overhang depth. */
  depth: number;
  /** Egg-crate: fin depth = depth x finRatio. */
  finRatio: number;
  finSides: FinSides;
  count: number;
  standoff: number;
  openness: number;
  /** Gap above the head (overhang) or beside the jambs (fins), m. */
  gap: number;
  extLeft: number;
  extRight: number;
  extAbove: number;
  extBelow: number;
  /** Overhang drooping / louvre blade tilt (deg). */
  tilt: number;
  /** Fin rotation (deg). */
  angle: number;
  /** Element thickness (m); 0 = the device's default. */
  thickness: number;
  /** Window set back in the wall by this much (m); 0 = none. */
  reveal: number;
}

export interface GoalSettings {
  /** Fully shade the glass in the cut-off period. */
  kind: "cutoff";
  /** Largest sunlit share of the glass allowed (0-1). */
  maxSunlit: number;
}

export interface ThresholdSettings {
  hot: number;
  cool: number;
  cu: number;
  cv: number;
  /** Show where shade helps (shade benefit grid). */
  showBenefit: boolean;
}

export interface ShadingSettings {
  version: 1;
  window: WindowSettings;
  devices: DeviceSettings;
  goal: GoalSettings;
  periods: { cutoff: CutoffPeriod; winter: CutoffPeriod };
  thresholds: ThresholdSettings;
}

export function defaultSettings(): ShadingSettings {
  return {
    version: 1,
    window: { mode: "typed", facing: 180, width: 1.5, height: 1.6, sill: 0.9, model: null, flip: false },
    devices: {
      kind: "overhang", depth: 0.6, finRatio: 0.5, finSides: "both", count: 4, standoff: 0.05, openness: 0.3,
      gap: 0, extLeft: 0.3, extRight: 0.3, extAbove: 0, extBelow: 0, tilt: 0, angle: 0, thickness: 0, reveal: 0,
    },
    goal: { kind: "cutoff", maxSunlit: 0.001 },
    periods: { cutoff: { ...DEFAULT_CUTOFF }, winter: { ...DEFAULT_WINTER } },
    thresholds: { hot: 28, cool: 18, cu: 20, cv: 10, showBenefit: false },
  };
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const num = (x: unknown, d: number) => (isNum(x) ? x : d);
const vec = (x: unknown, d: Vec3): Vec3 => (Array.isArray(x) && x.length === 3 && x.every(isNum) ? [x[0], x[1], x[2]] : d);

function period(x: unknown, d: CutoffPeriod): CutoffPeriod {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  return {
    startMonth: num(o.startMonth, d.startMonth), startDay: num(o.startDay, d.startDay),
    endMonth: num(o.endMonth, d.endMonth), endDay: num(o.endDay, d.endDay),
    startHour: num(o.startHour, d.startHour), endHour: num(o.endHour, d.endHour),
    timeBase: o.timeBase === "clock" || o.timeBase === "solar" ? o.timeBase : d.timeBase,
    stepMinutes: num(o.stepMinutes, d.stepMinutes ?? 10),
  };
}

/** Fill in missing or invalid fields with defaults; the result never aliases the input. */
export function normalizeSettings(input: unknown): ShadingSettings {
  const d = defaultSettings();
  const s = (input && typeof input === "object" ? input : {}) as Record<string, any>;
  const w = (s.window ?? {}) as Record<string, any>, dv = (s.devices ?? {}) as Record<string, any>;
  const g = (s.goal ?? {}) as Record<string, any>, p = (s.periods ?? {}) as Record<string, any>, th = (s.thresholds ?? {}) as Record<string, any>;
  const m = w.model && typeof w.model === "object" ? w.model : null;
  const dd = d.devices;
  return {
    version: 1,
    window: {
      mode: w.mode === "model" && m ? "model" : "typed",
      facing: num(w.facing, d.window.facing), width: num(w.width, d.window.width), height: num(w.height, d.window.height), sill: num(w.sill, d.window.sill),
      model: m ? {
        name: String(m.name ?? ""), origin: vec(m.origin, [0, 0, 0]), u: vec(m.u, [1, 0, 0]), v: vec(m.v, [0, 0, 1]), n: vec(m.n, [0, 1, 0]),
        width: num(m.width, 1), height: num(m.height, 1), fill: num(m.fill, 1),
      } : null,
      flip: w.flip === true,
    },
    devices: {
      kind: DEVICE_KINDS.includes(dv.kind) ? dv.kind : dd.kind,
      depth: num(dv.depth, dd.depth), finRatio: num(dv.finRatio, dd.finRatio),
      finSides: dv.finSides === "left" || dv.finSides === "right" || dv.finSides === "both" ? dv.finSides : dd.finSides,
      count: num(dv.count, dd.count), standoff: num(dv.standoff, dd.standoff), openness: num(dv.openness, dd.openness), gap: num(dv.gap, dd.gap),
      extLeft: num(dv.extLeft, dd.extLeft), extRight: num(dv.extRight, dd.extRight), extAbove: num(dv.extAbove, dd.extAbove), extBelow: num(dv.extBelow, dd.extBelow),
      tilt: num(dv.tilt, dd.tilt), angle: num(dv.angle, dd.angle), thickness: num(dv.thickness, dd.thickness), reveal: num(dv.reveal, dd.reveal),
    },
    goal: { kind: "cutoff", maxSunlit: num(g.maxSunlit, d.goal.maxSunlit) },
    periods: { cutoff: period(p.cutoff, d.periods.cutoff), winter: period(p.winter, d.periods.winter) },
    thresholds: { hot: num(th.hot, 28), cool: num(th.cool, 18), cu: Math.max(1, Math.round(num(th.cu, 20))), cv: Math.max(1, Math.round(num(th.cv, 10))), showBenefit: th.showBenefit === true },
  };
}

export function cloneSettings(s: ShadingSettings): ShadingSettings {
  return normalizeSettings(JSON.parse(JSON.stringify(s)));
}

/** Window frame of the settings (typed-in: true-north axes; model: the model's axes). */
export function frameOf(s: ShadingSettings): WindowFrame {
  const w = s.window;
  if (w.mode === "model" && w.model) {
    const m = w.model;
    if (!w.flip) return { origin: m.origin, u: m.u, v: m.v, n: m.n, width: m.width, height: m.height };
    // Turn the pane round: the normal reverses and the width axis reverses with it, so u x v = n still holds.
    const o: Vec3 = [m.origin[0] + m.u[0] * m.width, m.origin[1] + m.u[1] * m.width, m.origin[2] + m.u[2] * m.width];
    return { origin: o, u: [-m.u[0], -m.u[1], -m.u[2]], v: m.v, n: [-m.n[0], -m.n[1], -m.n[2]], width: m.width, height: m.height };
  }
  return verticalWindow(w.facing, w.width, w.height, w.sill);
}

/** Site for the sun maths: typed-in windows live in true-north axes, model windows use the model's north. */
export function siteOf(s: ShadingSettings, base: Site): Site {
  return { lat: base.lat, lon: base.lon, tz: base.tz, northDeg: s.window.mode === "model" ? base.northDeg ?? 0 : 0 };
}

/** Compass direction the window faces, from true north (deg, 0-360). */
export function trueFacing(s: ShadingSettings, base: Site): number {
  if (s.window.mode === "typed") return ((s.window.facing % 360) + 360) % 360;
  return (facingAzimuth(frameOf(s)) + (base.northDeg ?? 0) + 360) % 360;
}

const opt = (v: number) => (v > 0 ? v : undefined);

/** Device specs for the settings, with an optional override of the main depth (used by sizing). */
export function deviceSpecs(s: ShadingSettings, depth = s.devices.depth): DeviceSpec[] {
  const d = s.devices, th = opt(d.thickness);
  const out: DeviceSpec[] = [];
  const overhang = (dep: number): DeviceSpec => ({ type: "overhang", depth: dep, gap: d.gap, extLeft: d.extLeft, extRight: d.extRight, tilt: d.tilt, thickness: th });
  const fins = (dep: number, sides: FinSides): DeviceSpec => ({ type: "fins", sides, depth: dep, gap: d.gap, extAbove: d.extAbove, extBelow: d.extBelow, angle: d.angle, thickness: th });
  switch (d.kind) {
    case "overhang": out.push(overhang(depth)); break;
    case "fins": out.push(fins(depth, d.finSides)); break;
    case "eggcrate": out.push(overhang(depth), fins(depth * d.finRatio, "both")); break;
    case "louvresH": out.push({ type: "louvres", orientation: "horizontal", count: d.count, depth, standoff: d.standoff, tilt: d.tilt, ext: d.extLeft, thickness: th }); break;
    case "louvresV": out.push({ type: "louvres", orientation: "vertical", count: d.count, depth, standoff: d.standoff, tilt: d.tilt, ext: d.extAbove, thickness: th }); break;
    case "screen": out.push({ type: "screen", standoff: d.standoff, openness: d.openness, extTop: d.extAbove, extBottom: d.extBelow, extSides: d.extLeft, thickness: th }); break;
  }
  if (d.reveal > 0) out.push({ type: "reveal", depth: d.reveal });
  return out;
}

/** Elements (throws RangeError on impossible values). */
export function elementsOf(s: ShadingSettings, depth = s.devices.depth): Element[] {
  const f = frameOf(s);
  return elementsFor(deviceSpecs(s, depth), f.width, f.height);
}

/** True when there is a depth to size. */
export const isSizable = (k: DeviceKind) => k !== "screen";

export interface SizeOutcome {
  settings: ShadingSettings;
  result: SizeResult | null;
}

/**
 * Size the device's main depth for the goal (smallest depth that fully shades the glass in the cut-off period).
 * Egg-crate: overhang depth v and fin depth v x ratio share one scale. Screen: nothing to size (result null).
 * When the goal cannot be met the depth is set to MAX_SIZE and result.met is false.
 */
export function sizeDevice(s: ShadingSettings, base: Site, maxValue = MAX_SIZE): SizeOutcome {
  const next = cloneSettings(s);
  if (!isSizable(s.devices.kind)) return { settings: next, result: null };
  const frame = frameOf(s);
  const samples = cutoffSamples(siteOf(s, base), s.periods.cutoff);
  let sized = s;
  if (s.devices.kind === "overhang" && s.devices.tilt === 0) {
    // Size the side extensions too (exact closed form), capped at the window width each side:
    // past that, fins do the job better (the panel says so when the cut-off is not met).
    const ext = overhangExtensionsClosedForm(frame, samples, s.devices.gap);
    const cap = Math.max(1, frame.width);
    sized = cloneSettings(s);
    sized.devices.extLeft = Math.round(Math.min(cap, ext.left) * 1000 + 0.5) / 1000;
    sized.devices.extRight = Math.round(Math.min(cap, ext.right) * 1000 + 0.5) / 1000;
    next.devices.extLeft = sized.devices.extLeft;
    next.devices.extRight = sized.devices.extRight;
  }
  const result = sizeParameter(frame, (v) => deviceSpecs(sized, v), samples, maxValue, { maxSunlit: s.goal.maxSunlit });
  next.devices.depth = Math.round(result.value * 1000) / 1000;
  // Rounding up to the millimetre keeps the goal met.
  if (result.met && next.devices.depth < result.value) next.devices.depth = Math.round((result.value + 0.0005) * 1000) / 1000;
  return { settings: next, result };
}

/** Candidate shade plane for "where shade helps": the head-level plane out to twice the depth, 0.5 m past each jamb. */
export function benefitQuad(s: ShadingSettings): [Vec3, Vec3, Vec3, Vec3] {
  const f = frameOf(s);
  const d = s.devices;
  const depth = Math.max(d.kind === "screen" ? d.standoff : d.depth, 0.25) * 2;
  const z = f.height + (d.kind === "overhang" || d.kind === "eggcrate" ? d.gap : 0), ext = 0.5;
  return [[-ext, 0, z], [f.width + ext, 0, z], [f.width + ext, depth, z], [-ext, depth, z]];
}

export const finDepthOf = (s: ShadingSettings) => s.devices.depth * s.devices.finRatio;
