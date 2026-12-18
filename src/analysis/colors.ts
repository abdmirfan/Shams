/**
 * Legend colours for result maps (sun hours now, radiation later).
 *
 * The palettes are the Ladybug Tools colour sets (see colorsets.ts for the
 * source), so maps match what designers see in Ladybug. Stops are spread
 * evenly over the legend range and blended linearly in sRGB.
 *
 * - Every map defaults to Ladybug's "original" (see paletteFor()).
 * A mid grey can mark exactly 0 h ("never sunlit"), so it does not look like
 * merely "a little sun".
 *
 * Colours are returned as [r, g, b] in 0..1, sRGB (as on screen) unless
 * stated. three.js vertex colours expect LINEAR values; gridVertexColors()
 * converts for you.
 */
import { colorsetLut, DEFAULT_COLORSET, paletteFor, type ColorSetName } from "./colorsets";
export { paletteFor, COLORSET_NAMES, USER_COLORSETS, DEFAULT_COLORSET, LADYBUG_COLORSETS, LADYBUG_VERSION, isColorSetName } from "./colorsets";
export type { ColorSetName, AnalysisKind } from "./colorsets";

export type RGB = [number, number, number];
export type PaletteName = ColorSetName;

/** Mid grey used for 0 h when Legend.zeroColor is not set to something else. */
export const ZERO_GREY: RGB = [0.5, 0.5, 0.5];
/** Colour for missing values (NaN). */
export const NO_DATA: RGB = [0.85, 0.85, 0.85];

export interface Legend {
  min: number;
  max: number;
  palette?: PaletteName;
  /**
   * Colour for values of (about) 0, i.e. "0 h" or "not used", whatever the
   * legend range (a fixed range from 50 still shows 0 h grey, as its legend
   * says). null = use the ramp. Default ZERO_GREY for sun hours via sunHoursLegend().
   */
  zeroColor?: RGB | null;
  /** Number of discrete colour bands; 0 or undefined = continuous. */
  steps?: number;
}

const LUT_SIZE = 256;
const LUTS = new Map<PaletteName, Float32Array>();

/** The palette as 256 sRGB colours (rgb interleaved, 0..1), for GPU lookup textures. */
export function paletteLut(palette: PaletteName = DEFAULT_COLORSET): Float32Array {
  let l = LUTS.get(palette);
  if (!l) LUTS.set(palette, (l = colorsetLut(palette, LUT_SIZE)));
  return l;
}

/** OKLab lightness of an sRGB colour (used by tests to check the ramp is monotonic). */
export function oklabLightness(rgb: RGB): number {
  const [r, g, b] = rgb.map(srgbToLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
}

export function linearToSrgb(v: number): number {
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}
export function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

// ------------------------------------------------------------------ value -> colour

/** Palette colour at position t (0..1, clamped), sRGB. */
export function paletteRgb(t: number, palette: PaletteName = DEFAULT_COLORSET): RGB {
  const lut = paletteLut(palette);
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (LUT_SIZE - 1);
  const i = Math.min(LUT_SIZE - 2, Math.floor(x));
  const f = x - i;
  return [
    lut[3 * i] + (lut[3 * i + 3] - lut[3 * i]) * f,
    lut[3 * i + 1] + (lut[3 * i + 4] - lut[3 * i + 1]) * f,
    lut[3 * i + 2] + (lut[3 * i + 5] - lut[3 * i + 2]) * f,
  ];
}

/** Colour of a value under a legend, sRGB. */
export function valueToRgb(value: number, legend: Legend): RGB {
  if (Number.isNaN(value)) return [...NO_DATA];
  if (legend.zeroColor && Math.abs(value) <= 1e-6) return [...legend.zeroColor];
  const span = legend.max - legend.min;
  let t = span > 0 ? (value - legend.min) / span : 0;
  t = Math.min(1, Math.max(0, t));
  const steps = legend.steps ?? 0;
  if (steps > 1) t = Math.min(steps - 1, Math.floor(t * steps)) / (steps - 1);
  return paletteRgb(t, legend.palette);
}

/**
 * Per-vertex colours for a grid's flat drawing (gridGeometry(grid, false)),
 * 9 floats per triangle. Linear by default, as three.js vertex colours expect.
 */
export function gridVertexColors(triangleCell: Uint32Array, values: ArrayLike<number>, legend: Legend, linear = true): Float32Array {
  const out = new Float32Array(triangleCell.length * 9);
  for (let t = 0; t < triangleCell.length; t++) {
    let [r, g, b] = valueToRgb(values[triangleCell[t]], legend);
    if (linear) { r = srgbToLinear(r); g = srgbToLinear(g); b = srgbToLinear(b); }
    for (let v = 0; v < 3; v++) { out[9 * t + 3 * v] = r; out[9 * t + 3 * v + 1] = g; out[9 * t + 3 * v + 2] = b; }
  }
  return out;
}

export function rgbToHex(rgb: RGB): string {
  return "#" + rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
}

/** CSS gradient for a legend bar (bottom = min, top = max by default). */
export function paletteCss(palette: PaletteName = DEFAULT_COLORSET, direction = "to top", stops = 64): string {
  const parts: string[] = [];
  for (let i = 0; i < stops; i++) {
    const t = i / (stops - 1);
    parts.push(`${rgbToHex(paletteRgb(t, palette))} ${(t * 100).toFixed(1)}%`);
  }
  return `linear-gradient(${direction}, ${parts.join(", ")})`;
}

/** Palette colour of band `k` of `steps` bands (same mapping as valueToRgb). */
export function bandRgb(k: number, steps: number, palette: PaletteName = DEFAULT_COLORSET): RGB {
  return paletteRgb(steps > 1 ? k / (steps - 1) : 0, palette);
}

/** CSS for a legend bar of a Legend: the smooth ramp, or hard colour bands when it has `steps`. */
export function legendRampCss(legend: Legend, direction = "to top"): string {
  const steps = legend.steps ?? 0;
  if (steps < 2) return paletteCss(legend.palette, direction);
  const parts: string[] = [];
  for (let k = 0; k < steps; k++) {
    const c = rgbToHex(bandRgb(k, steps, legend.palette));
    parts.push(`${c} ${((100 * k) / steps).toFixed(3)}%`, `${c} ${((100 * (k + 1)) / steps).toFixed(3)}%`);
  }
  return `linear-gradient(${direction}, ${parts.join(", ")})`;
}

// ------------------------------------------------------------------ ticks

/**
 * "Nice" legend ticks covering [min, max]: steps of 1, 2, 2.5 or 5 times a
 * power of ten, at most `maxTicks` of them (default 6, at least 2).
 * The first tick is <= min and the last >= max, so use the ends as the
 * legend's range (see niceRange).
 */
export function niceTicks(min: number, max: number, maxTicks = 6): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (max < min) [min, max] = [max, min];
  if (max === min) return [min];
  const n = Math.max(2, Math.floor(maxTicks));
  const raw = (max - min) / (n - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  let step = mag * 10;
  for (const m of [1, 2, 2.5, 5, 10]) {
    const s = m * mag;
    if (Math.ceil(max / s - 1e-9) - Math.floor(min / s + 1e-9) + 1 <= n) { step = s; break; }
  }
  const first = Math.floor(min / step + 1e-9) * step;
  const last = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = first; v <= last + step * 1e-6; v += step) ticks.push(roundTo(v, step));
  return ticks;
}

/** Legend range rounded out to nice ticks. */
export function niceRange(min: number, max: number, maxTicks = 6): { min: number; max: number; ticks: number[] } {
  const ticks = niceTicks(min, max, maxTicks);
  if (ticks.length === 0) return { min, max, ticks };
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
}

/**
 * Default legend for sun hours: 0 to a nice maximum above the largest value,
 * grey for 0 h, continuous palette (Ladybug "original" unless chosen).
 */
export function sunHoursLegend(values: ArrayLike<number>, maxTicks = 6, palette: PaletteName = paletteFor("sunHours")): Legend & { ticks: number[] } {
  let max = 0;
  for (let i = 0; i < values.length; i++) if (values[i] > max) max = values[i];
  const r = niceRange(0, max > 0 ? max : 1, maxTicks);
  return { min: 0, max: r.max, ticks: r.ticks, palette: palette, zeroColor: ZERO_GREY };
}

function roundTo(v: number, step: number): number {
  // Remove floating-point dust (0.30000000000000004) using the step's decimals.
  const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 2);
  return Number(v.toFixed(Math.min(12, decimals)));
}
