/**
 * Legend colours for result maps (sun hours now, radiation later).
 *
 * The palettes are our own, designed in the OKLab colour space (Ottosson
 * 2020, a published perceptual colour model): lightness rises in equal
 * steps from dark to light while the hue turns. Because lightness alone
 * already orders the colours, the ramps stay readable for the common forms
 * of colour blindness and in greyscale prints. Chroma is pulled in where a
 * colour would fall outside the sRGB screen gamut.
 *
 * - "sun" (default): deep indigo -> magenta -> orange -> pale yellow.
 *   Few hours read as dark and cool, many hours as bright and warm.
 * - "cool": violet-blue -> teal -> green -> yellow (a viridis-like ramp,
 *   derived here from our own control points).
 * A mid grey can mark exactly 0 h ("never sunlit"), so it does not look like
 * merely "a little sun".
 *
 * Colours are returned as [r, g, b] in 0..1, sRGB (as on screen) unless
 * stated. three.js vertex colours expect LINEAR values; gridVertexColors()
 * converts for you.
 */

export type RGB = [number, number, number];
export type PaletteName = "sun" | "cool";

/** Mid grey used for 0 h when Legend.zeroColor is not set to something else. */
export const ZERO_GREY: RGB = [0.5, 0.5, 0.5];
/** Colour for missing values (NaN). */
export const NO_DATA: RGB = [0.85, 0.85, 0.85];

export interface Legend {
  min: number;
  max: number;
  palette?: PaletteName;
  /**
   * Colour for values <= min + 1e-6 when min is 0, i.e. "0 h". null = use
   * the ramp. Default ZERO_GREY for sun hours via sunHoursLegend().
   */
  zeroColor?: RGB | null;
  /** Number of discrete colour bands; 0 or undefined = continuous. */
  steps?: number;
}

// ------------------------------------------------------------------ palette design

/**
 * Each ramp: lightness goes linearly from L0 to L1 over the whole ramp
 * (equal perceptual steps); chroma C and hue h (degrees, unwrapped so the
 * hue keeps turning the same way) follow the control points [t, C, h].
 */
interface Design { L0: number; L1: number; points: [number, number, number][] }
const DESIGN: Record<PaletteName, Design> = {
  sun: {
    L0: 0.27, L1: 0.95,
    points: [[0.0, 0.11, 285], [0.35, 0.19, 335], [0.68, 0.17, 400 /* = 40 */], [1.0, 0.13, 460 /* = 100 */]],
  },
  cool: {
    L0: 0.3, L1: 0.92,
    points: [[0.0, 0.1, 290], [0.33, 0.1, 225], [0.67, 0.15, 150], [1.0, 0.17, 105]],
  },
};

const LUT_SIZE = 256;
const LUTS: Record<PaletteName, Float32Array> = { sun: buildLut(DESIGN.sun), cool: buildLut(DESIGN.cool) };

/** The palette as 256 sRGB colours (rgb interleaved, 0..1), for GPU lookup textures. */
export function paletteLut(palette: PaletteName = "sun"): Float32Array {
  return LUTS[palette];
}

function buildLut(d: Design): Float32Array {
  const lut = new Float32Array(LUT_SIZE * 3);
  const pts = d.points;
  for (let i = 0; i < LUT_SIZE; i++) {
    const t = i / (LUT_SIZE - 1);
    let k = 0;
    while (k < pts.length - 2 && t > pts[k + 1][0]) k++;
    const [t0, c0, h0] = pts[k];
    const [t1, c1, h1] = pts[k + 1];
    const f = (t - t0) / (t1 - t0);
    const L = d.L0 + (d.L1 - d.L0) * t;
    lut.set(oklchToSrgbInGamut(L, c0 + (c1 - c0) * f, h0 + (h1 - h0) * f), 3 * i);
  }
  return lut;
}

/** OKLCh -> sRGB, reducing chroma (keeping L and h) until the colour fits the sRGB gamut. */
function oklchToSrgbInGamut(L: number, C: number, hDeg: number): RGB {
  const fits = (c: number) => {
    const lin = oklabToLinear(L, c * Math.cos((hDeg * Math.PI) / 180), c * Math.sin((hDeg * Math.PI) / 180));
    return lin.every((v) => v >= -1e-6 && v <= 1 + 1e-6) ? lin : null;
  };
  let lin = fits(C);
  if (!lin) {
    let lo = 0, hi = C;
    for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
    lin = fits(lo)!;
  }
  return lin.map((v) => linearToSrgb(Math.min(1, Math.max(0, v)))) as RGB;
}

/** OKLab -> linear sRGB (matrices from Ottosson's published definition of OKLab). */
function oklabToLinear(L: number, a: number, b: number): RGB {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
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
export function paletteRgb(t: number, palette: PaletteName = "sun"): RGB {
  const lut = LUTS[palette];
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
  if (legend.zeroColor && legend.min === 0 && value <= 1e-6) return [...legend.zeroColor];
  const span = legend.max - legend.min;
  let t = span > 0 ? (value - legend.min) / span : 0;
  t = Math.min(1, Math.max(0, t));
  const steps = legend.steps ?? 0;
  if (steps > 1) t = Math.min(steps - 1, Math.floor(t * steps)) / (steps - 1);
  return paletteRgb(t, legend.palette);
}

/**
 * Per-vertex colours for a grid's drawing triangles (AnalysisGrid.triangles),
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
export function paletteCss(palette: PaletteName = "sun", direction = "to top", stops = 64): string {
  const parts: string[] = [];
  for (let i = 0; i < stops; i++) {
    const t = i / (stops - 1);
    parts.push(`${rgbToHex(paletteRgb(t, palette))} ${(t * 100).toFixed(1)}%`);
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
 * grey for 0 h, continuous "sun" palette.
 */
export function sunHoursLegend(values: ArrayLike<number>, maxTicks = 6): Legend & { ticks: number[] } {
  let max = 0;
  for (let i = 0; i < values.length; i++) if (values[i] > max) max = values[i];
  const r = niceRange(0, max > 0 ? max : 1, maxTicks);
  return { min: 0, max: r.max, ticks: r.ticks, palette: "sun", zeroColor: ZERO_GREY };
}

function roundTo(v: number, step: number): number {
  // Remove floating-point dust (0.30000000000000004) using the step's decimals.
  const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 2);
  return Number(v.toFixed(Math.min(12, decimals)));
}
