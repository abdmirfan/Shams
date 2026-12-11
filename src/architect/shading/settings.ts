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
import { elementsFor, MAX_BLADES, type DeviceSpec, type Element } from "./devices";
import { cutoffSamples, DEFAULT_CUTOFF, DEFAULT_WINTER, type CutoffPeriod, type Site } from "./period";
import { sizeParameter, type SizeResult, overhangExtensionsClosedForm } from "./sizing";

export type DeviceKind = "overhang" | "fins" | "eggcrate" | "louvresH" | "louvresV" | "screen";
export const DEVICE_KINDS: DeviceKind[] = ["overhang", "fins", "eggcrate", "louvresH", "louvresV", "screen"];
export type FinSides = "left" | "right" | "both";

/** Largest depth (and overhang side extension) tried when sizing (m). */
export const MAX_SIZE = 5;
/** Sized dimensions above this (m) meet the goal but get a "check it is practical" note. */
export const PRACTICAL_SIZE = 1.5;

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
  /** Gap above the head (overhang; egg-crate: its overhang), m. */
  gap: number;
  /** Gap beside the jambs (fins; egg-crate: its fins), m. Older files had one gap for both. */
  gapFins: number;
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
      gap: 0, gapFins: 0, extLeft: 0.3, extRight: 0.3, extAbove: 0, extBelow: 0, tilt: 0, angle: 0, thickness: 0, reveal: 0,
    },
    goal: { kind: "cutoff", maxSunlit: 0.001 },
    periods: { cutoff: { ...DEFAULT_CUTOFF }, winter: { ...DEFAULT_WINTER } },
    thresholds: { hot: 28, cool: 18, cu: 20, cv: 10, showBenefit: false },
  };
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const num = (x: unknown, d: number) => (isNum(x) ? x : d);
/** A number clamped to [lo, hi]; the default when missing or not finite. */
const clampNum = (x: unknown, d: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, num(x, d)));
const intIn = (x: unknown, d: number, lo: number, hi: number) => Math.round(clampNum(x, d, lo, hi));
const vec = (x: unknown, d: Vec3): Vec3 => (Array.isArray(x) && x.length === 3 && x.every(isNum) ? [x[0], x[1], x[2]] : d);
/** Days per month in the non-leap reference year the sun maths uses. */
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function period(x: unknown, d: CutoffPeriod): CutoffPeriod {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const sm = intIn(o.startMonth, d.startMonth, 1, 12), em = intIn(o.endMonth, d.endMonth, 1, 12);
  const sh = clampNum(o.startHour, d.startHour, 0, 24);
  return {
    startMonth: sm, startDay: intIn(o.startDay, d.startDay, 1, MONTH_DAYS[sm - 1]),
    endMonth: em, endDay: intIn(o.endDay, d.endDay, 1, MONTH_DAYS[em - 1]),
    startHour: sh, endHour: clampNum(o.endHour, d.endHour, sh, 24),
    timeBase: o.timeBase === "clock" || o.timeBase === "solar" ? o.timeBase : d.timeBase,
    // 10 min matches 1 min to 0.00 mm on the closed forms (the extremes fall at the window ends,
    // which are always sampled); below 5 min only costs time.
    stepMinutes: clampNum(o.stepMinutes, d.stepMinutes ?? 10, 5, 60),
  };
}

/**
 * Fill in missing or invalid fields with defaults and bound every number to a range the maths
 * and the UI can handle (a hand-edited or old project file cannot freeze or break the panel);
 * the result never aliases the input.
 */
export function normalizeSettings(input: unknown): ShadingSettings {
  const d = defaultSettings();
  const s = (input && typeof input === "object" ? input : {}) as Record<string, any>;
  const w = (s.window ?? {}) as Record<string, any>, dv = (s.devices ?? {}) as Record<string, any>;
  const g = (s.goal ?? {}) as Record<string, any>, p = (s.periods ?? {}) as Record<string, any>, th = (s.thresholds ?? {}) as Record<string, any>;
  const m = w.model && typeof w.model === "object" ? w.model : null;
  const dd = d.devices;
  const len = (x: unknown, def: number, hi = 20) => clampNum(x, def, 0, hi);
  const hot = clampNum(th.hot, 28, -50, 60);
  return {
    version: 1,
    window: {
      mode: w.mode === "model" && m ? "model" : "typed",
      facing: ((num(w.facing, d.window.facing) % 360) + 360) % 360,
      width: clampNum(w.width, d.window.width, 0.05, 100), height: clampNum(w.height, d.window.height, 0.05, 100), sill: clampNum(w.sill, d.window.sill, -1000, 1000),
      model: m ? {
        name: String(m.name ?? ""), origin: vec(m.origin, [0, 0, 0]), u: vec(m.u, [1, 0, 0]), v: vec(m.v, [0, 0, 1]), n: vec(m.n, [0, 1, 0]),
        width: clampNum(m.width, 1, 0.01, 1000), height: clampNum(m.height, 1, 0.01, 1000), fill: clampNum(m.fill, 1, 0, 1),
      } : null,
      flip: w.flip === true,
    },
    devices: {
      kind: DEVICE_KINDS.includes(dv.kind) ? dv.kind : dd.kind,
      depth: len(dv.depth, dd.depth), finRatio: clampNum(dv.finRatio, dd.finRatio, 0.01, 10),
      finSides: dv.finSides === "left" || dv.finSides === "right" || dv.finSides === "both" ? dv.finSides : dd.finSides,
      count: intIn(dv.count, dd.count, 1, MAX_BLADES), standoff: len(dv.standoff, dd.standoff, 5), openness: clampNum(dv.openness, dd.openness, 0, 1),
      gap: len(dv.gap, dd.gap, 5), gapFins: len(dv.gapFins ?? dv.gap, dd.gapFins, 5),
      extLeft: len(dv.extLeft, dd.extLeft), extRight: len(dv.extRight, dd.extRight), extAbove: len(dv.extAbove, dd.extAbove), extBelow: len(dv.extBelow, dd.extBelow),
      tilt: clampNum(dv.tilt, dd.tilt, -80, 80), angle: clampNum(dv.angle, dd.angle, -80, 80), thickness: len(dv.thickness, dd.thickness, 1), reveal: len(dv.reveal, dd.reveal, 3),
    },
    goal: { kind: "cutoff", maxSunlit: clampNum(g.maxSunlit, d.goal.maxSunlit, 0, 0.5) },
    periods: { cutoff: period(p.cutoff, d.periods.cutoff), winter: period(p.winter, d.periods.winter) },
    thresholds: {
      hot, cool: clampNum(th.cool, 18, -50, hot), cu: intIn(th.cu, 20, 1, 60), cv: intIn(th.cv, 10, 1, 60), showBenefit: th.showBenefit === true,
    },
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
  const fins = (dep: number, sides: FinSides): DeviceSpec => ({ type: "fins", sides, depth: dep, gap: d.gapFins, extAbove: d.extAbove, extBelow: d.extBelow, angle: d.angle, thickness: th });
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
  /** Overhang: side extensions (m, left / right as seen from outside) the cut-off needs, from the exact closed form, before any cap. */
  needExt?: { left: number; right: number };
  /** Why the goal is not met: an overhang would need side extensions longer than MAX_SIZE, or no depth up to MAX_SIZE does it. */
  reason?: "extensions" | "depth";
  /** Met, but a sized dimension is larger than PRACTICAL_SIZE. */
  large?: boolean;
}

/** Rounds a sized length UP to the millimetre (so the goal stays met), ignoring float noise below 1e-9 m. */
export const ceilMm = (v: number) => Math.ceil(v * 1000 - 1e-6) / 1000;

/**
 * Size the device's main depth for a full cut-off in the cut-off period (exact: the sizing goal is
 * 0 % sunlit, whatever display tolerance the settings use, so the result is within +1 mm of the
 * exact size, rounded up). Egg-crate: overhang depth v and fin depth v x ratio share one scale.
 * Horizontal overhang: the side extensions come first, from the exact closed form; a side needing
 * more than MAX_SIZE is reported (reason "extensions") instead of capped silently.
 * Screen: nothing to size (result null).
 */
export function sizeDevice(s: ShadingSettings, base: Site, maxValue = MAX_SIZE): SizeOutcome {
  const next = cloneSettings(s);
  if (!isSizable(s.devices.kind)) return { settings: next, result: null };
  const frame = frameOf(s);
  const samples = cutoffSamples(siteOf(s, base), s.periods.cutoff);
  let sized = s, needExt: SizeOutcome["needExt"], extTooLong = false;
  if (s.devices.kind === "overhang" && s.devices.tilt === 0) {
    needExt = overhangExtensionsClosedForm(frame, samples, s.devices.gap);
    extTooLong = needExt.left > maxValue || needExt.right > maxValue;
    sized = cloneSettings(s);
    sized.devices.extLeft = ceilMm(Math.min(maxValue, needExt.left));
    sized.devices.extRight = ceilMm(Math.min(maxValue, needExt.right));
    next.devices.extLeft = sized.devices.extLeft;
    next.devices.extRight = sized.devices.extRight;
  }
  const result = sizeParameter(frame, (v) => deviceSpecs(sized, v), samples, maxValue, { maxSunlit: 0 });
  next.devices.depth = result.met ? ceilMm(result.value) : Math.round(result.value * 1000) / 1000;
  const out: SizeOutcome = { settings: next, result, needExt };
  if (!result.met) out.reason = extTooLong ? "extensions" : "depth";
  else {
    const dims = [next.devices.depth, next.devices.kind === "eggcrate" ? next.devices.depth * next.devices.finRatio : 0];
    if (needExt) dims.push(next.devices.extLeft, next.devices.extRight);
    out.large = dims.some((v) => v > PRACTICAL_SIZE);
  }
  return out;
}

export interface BenefitPlane {
  /** Which plane: above the head, at a jamb, or parallel to the glass. */
  where: "head" | "left" | "right" | "front";
  /**
   * Corners a, b, c, d (window-local). Cells split a->b in cu columns and a->d in cv rows.
   * head: a at the wall, left end (as seen from outside); a->b along +x, a->d outward.
   * left / right: a at the wall, bottom; a->b outward, a->d up.
   * front: a bottom-left (as seen from outside); a->b along +x, a->d up.
   */
  quad: [Vec3, Vec3, Vec3, Vec3];
}

/**
 * Candidate shade planes for "where shade helps", matched to the device (review should-fix 5):
 * overhang, egg-crate and horizontal louvres: the plane above the head; fins and vertical
 * louvres: vertical planes at the jambs (the side(s) with fins); screen: a plane parallel to
 * the glass at the screen's distance. Each reaches twice the current depth (at least 0.5 m)
 * and 0.5 m past the window's edges; sun that passes outside every plane is reported as a miss.
 */
export function benefitPlanes(s: ShadingSettings): BenefitPlane[] {
  const f = frameOf(s), W = f.width, H = f.height;
  const d = s.devices, ext = 0.5;
  const depth = Math.max(d.kind === "screen" ? d.standoff : d.depth, 0.25) * 2;
  switch (d.kind) {
    case "fins":
    case "louvresV": {
      const out: BenefitPlane[] = [];
      const g = d.kind === "fins" ? d.gapFins : 0;
      const sides = d.kind === "fins" ? d.finSides : "both";
      if (sides !== "right") out.push({ where: "left", quad: [[-g, 0, -ext], [-g, depth, -ext], [-g, depth, H + ext], [-g, 0, H + ext]] });
      if (sides !== "left") out.push({ where: "right", quad: [[W + g, 0, -ext], [W + g, depth, -ext], [W + g, depth, H + ext], [W + g, 0, H + ext]] });
      return out;
    }
    case "screen": {
      const y = d.standoff;
      return [{ where: "front", quad: [[-ext, y, -ext], [W + ext, y, -ext], [W + ext, y, H + ext], [-ext, y, H + ext]] }];
    }
    default: {
      const z = H + (d.kind === "overhang" || d.kind === "eggcrate" ? d.gap : 0);
      return [{ where: "head", quad: [[-ext, 0, z], [W + ext, 0, z], [W + ext, depth, z], [-ext, depth, z]] }];
    }
  }
}

/** The first candidate plane's corners (kept for callers that need one quad). */
export function benefitQuad(s: ShadingSettings): [Vec3, Vec3, Vec3, Vec3] {
  return benefitPlanes(s)[0].quad;
}

export const finDepthOf = (s: ShadingSettings) => s.devices.depth * s.devices.finRatio;
