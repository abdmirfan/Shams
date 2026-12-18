/**
 * 2D canvas drawing shared by image exports and the PDF sheet: legend,
 * header line, north arrow and wrapped text. Text is drawn by the browser,
 * so Arabic is shaped and runs right-to-left exactly as in the UI.
 * Everything keeps a light backing so it reads on any background.
 */
import { bandRgb, DEFAULT_COLORSET, paletteRgb, rgbToHex, ZERO_GREY, type Legend } from "../analysis/colors";

export const FONT_FAMILY = `"Segoe UI", "Noto Sans Arabic", "Noto Sans", "DejaVu Sans", system-ui, sans-serif`;
export const INK = "#1d2430";
export const MUTED = "#5a6270";
export const LINE = "#c3c9d2";
export const BACKING = "rgba(255,255,255,0.9)";

export type Ctx = CanvasRenderingContext2D;

/**
 * Wraps a value (file name, coordinates, "21 Dec · 4 per hour") in a Unicode
 * first-strong isolate, so inside Arabic text it keeps its own order
 * ("02_house" does not become "house_02").
 */
export const iso = (s: string) => `\u2068${s}\u2069`;

/**
 * "Saved: <file> (<time>, <size>)" for either direction: the file name and the bracketed timing are each
 * an isolated run, so in Arabic the Latin name, dot and extension, and "49.1 s, 15.4 MB" stay together and in order.
 */
export function savedLine(template: string, fileLabel: string, timing: string): string {
  return `${template.replace("{name}", iso(fileLabel))} ${iso(`(${timing})`)}`;
}

export function font(px: number, weight: 400 | 600 | 700 = 400) {
  return `${weight} ${px}px ${FONT_FAMILY}`;
}

export function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Sets direction and alignment for a text run that starts at x (start edge = left in LTR, right in RTL). */
export function textSetup(ctx: Ctx, rtl: boolean, align: "start" | "end" | "center" = "start") {
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
}

/** Splits text into lines no wider than maxW (breaks at spaces; works for Arabic too). */
export function wrapLines(ctx: Ctx, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (line && ctx.measureText(next).width > maxW) {
        out.push(line);
        line = w;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

/**
 * A title-block value that must fit one cell: on one line at `size`, else wrapped on two lines at
 * 0.85 x `size`, and only if it still does not fit, cut with "…" (the long Site line used to be cut at once).
 */
export function fitCellText(ctx: Ctx, text: string, maxW: number, size: number, weight: 400 | 600 | 700 = 400): { size: number; lines: string[] } {
  ctx.font = font(size, weight);
  if (ctx.measureText(text).width <= maxW) return { size, lines: [text] };
  const small = size * 0.85;
  ctx.font = font(small, weight);
  let lines = wrapLines(ctx, text, maxW);
  if (lines.length > 2) {
    let last = `${lines.slice(1).join(" ")}`;
    while (last.length > 4 && ctx.measureText(`${last}…`).width > maxW) last = last.slice(0, -2);
    lines = [lines[0], `${last}…`];
  }
  // A single unbreakable word wider than the cell: cut it.
  lines = lines.map((l) => {
    let x = l;
    while (x.length > 4 && ctx.measureText(x).width > maxW) x = x.slice(0, -2);
    return x === l ? l : `${x}…`;
  });
  return { size: small, lines };
}

/**
 * Draws wrapped text in a box. x0/x1 are the box's left and right edges; the
 * text starts at the right edge in RTL. Returns the y below the last line.
 */
export function drawParagraph(ctx: Ctx, text: string, x0: number, x1: number, y: number, size: number, opts: { rtl: boolean; color?: string; weight?: 400 | 600 | 700; lineHeight?: number; maxLines?: number } ) {
  ctx.font = font(size, opts.weight ?? 400);
  ctx.fillStyle = opts.color ?? INK;
  textSetup(ctx, opts.rtl, "start");
  const lh = size * (opts.lineHeight ?? 1.35);
  let lines = wrapLines(ctx, text, x1 - x0);
  if (opts.maxLines && lines.length > opts.maxLines) lines = [...lines.slice(0, opts.maxLines - 1), `${lines[opts.maxLines - 1]}…`];
  const x = opts.rtl ? x1 : x0;
  for (const l of lines) {
    y += lh;
    ctx.fillText(l, x, y - lh * 0.25);
  }
  return y;
}

// ------------------------------------------------------------------ legend

export interface LegendSpec {
  legend: Legend & { ticks: number[] };
  title: string;
  sub?: string;
  zeroLabel?: string;
  /** A second scale stacked under this one in the same box (sky dome + radiation dome); both ramps are drawn shorter. */
  also?: LegendSpec;
}

function fmtTick(v: number) {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** Size of the legend box at a scale (1 = the on-screen legend's size in CSS px). */
export function legendSize(ctx: Ctx, spec: LegendSpec, s: number) {
  const rampH = (spec.also ? 90 : 160) * s;
  const a = legendPartSize(ctx, spec, s, rampH);
  if (!spec.also) return a;
  const b = legendPartSize(ctx, spec.also, s, rampH);
  return { w: Math.max(a.w, b.w), h: a.h + b.h - 10 * s };
}

function legendPartSize(ctx: Ctx, spec: LegendSpec, s: number, rampH: number) {
  ctx.font = font(11.5 * s, 600);
  let w = ctx.measureText(spec.title).width;
  ctx.font = font(11.5 * s);
  if (spec.sub) w = Math.max(w, Math.min(ctx.measureText(spec.sub).width, 200 * s));
  if (spec.zeroLabel) w = Math.max(w, 20 * s + ctx.measureText(spec.zeroLabel).width);
  const tickW = Math.max(...spec.legend.ticks.map((t) => ctx.measureText(fmtTick(t)).width), 10 * s);
  w = Math.max(w, 14 * s + 8 * s + tickW);
  const h = 10 * s + 16 * s + (spec.sub ? 18 * s : 0) + rampH + (spec.zeroLabel ? 22 * s : 0) + 10 * s;
  return { w: w + 20 * s, h };
}

/**
 * Vertical legend, same palette, ticks and zero swatch as the on-screen
 * legend (src/ui/sunhours.ts). (x, y) is the top-left corner of the box.
 */
export function drawLegend(ctx: Ctx, spec: LegendSpec, x: number, y: number, s: number, rtl: boolean, backing = true) {
  const { w, h } = legendSize(ctx, spec, s);
  const rampH = (spec.also ? 90 : 160) * s;
  if (backing) {
    ctx.fillStyle = BACKING;
    roundRect(ctx, x, y, w, h, 8 * s);
    ctx.fill();
    ctx.strokeStyle = LINE;
    ctx.lineWidth = Math.max(1, s);
    ctx.stroke();
  }
  const first = drawLegendPart(ctx, spec, x, y, w, s, rtl, rampH);
  if (spec.also) drawLegendPart(ctx, spec.also, x, y + first - 10 * s, w, s, rtl, rampH);
  return { w, h };
}

/** One scale inside the legend box; returns its height. */
function drawLegendPart(ctx: Ctx, spec: LegendSpec, x: number, y: number, w: number, s: number, rtl: boolean, rampH: number): number {
  const pad = 10 * s;
  const x0 = x + pad, x1 = x + w - pad;
  let cy = y + pad;
  ctx.fillStyle = INK;
  ctx.font = font(11.5 * s, 600);
  textSetup(ctx, rtl);
  ctx.fillText(spec.title, rtl ? x1 : x0, cy + 12 * s);
  cy += 16 * s;
  if (spec.sub) {
    ctx.font = font(11 * s);
    ctx.fillStyle = MUTED;
    let sub = spec.sub;
    while (sub.length > 4 && ctx.measureText(sub).width > x1 - x0) sub = sub.slice(0, -2);
    if (sub !== spec.sub) sub += "…";
    ctx.fillText(sub, rtl ? x1 : x0, cy + 13 * s);
    cy += 18 * s;
  }
  // The ramp and ticks stay left-to-right in both languages, as on screen.
  const rampW = 14 * s;
  const L = spec.legend;
  const steps = Math.max(2, Math.round(rampH));
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const bands = L.steps ?? 0;
    ctx.fillStyle = rgbToHex(bands > 1 ? bandRgb(Math.min(bands - 1, Math.floor(t * bands)), bands, L.palette ?? DEFAULT_COLORSET) : paletteRgb(t, L.palette ?? DEFAULT_COLORSET));
    const yy = cy + rampH - ((i + 1) / steps) * rampH;
    ctx.fillRect(x0, yy, rampW, rampH / steps + 1);
  }
  ctx.strokeStyle = "rgba(0,0,0,0.15)";
  ctx.lineWidth = Math.max(1, s);
  ctx.strokeRect(x0, cy, rampW, rampH);
  ctx.font = font(11.5 * s);
  ctx.fillStyle = INK;
  ctx.direction = "ltr";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const ticks = L.ticks;
  ticks.forEach((v) => {
    const f = L.max > L.min ? (v - L.min) / (L.max - L.min) : 0;
    const ty = cy + rampH - f * rampH;
    ctx.fillText(fmtTick(v), x0 + rampW + 6 * s, Math.min(Math.max(ty, cy + 6 * s), cy + rampH - 6 * s));
  });
  ctx.textBaseline = "alphabetic";
  cy += rampH + 6 * s;
  if (spec.zeroLabel) {
    const zc = L.zeroColor ?? ZERO_GREY;
    ctx.fillStyle = rgbToHex(zc);
    const sx = rtl ? x1 - 14 * s : x0;
    ctx.fillRect(sx, cy + 4 * s, 14 * s, 10 * s);
    ctx.fillStyle = MUTED;
    ctx.font = font(11.5 * s);
    textSetup(ctx, rtl);
    ctx.fillText(spec.zeroLabel, rtl ? sx - 6 * s : sx + 20 * s, cy + 13 * s);
  }
  return legendPartSize(ctx, spec, s, rampH).h;
}

// ------------------------------------------------------------------ header and north arrow

/** One line of text on a light pill, e.g. "Noor · Baghdad · 21 Dec". (x, y) = top start corner. */
export function drawHeaderLine(ctx: Ctx, text: string, x: number, y: number, s: number, rtl: boolean, maxW: number) {
  ctx.font = font(12 * s);
  let t = text;
  while (t.length > 4 && ctx.measureText(t).width > maxW - 20 * s) t = t.slice(0, -2);
  if (t !== text) t += "…";
  const w = ctx.measureText(t).width + 20 * s;
  const h = 24 * s;
  const bx = rtl ? x - w : x;
  ctx.fillStyle = BACKING;
  roundRect(ctx, bx, y, w, h, 6 * s);
  ctx.fill();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = Math.max(1, s);
  ctx.stroke();
  ctx.fillStyle = INK;
  textSetup(ctx, rtl);
  ctx.fillText(t, rtl ? bx + w - 10 * s : bx + 10 * s, y + 16.5 * s);
  return { w, h };
}

/** North arrow like the viewport's: ring, arrow head pointing at `angle` (radians, 0 = up, clockwise), "N". */
export function drawNorthArrow(ctx: Ctx, cx: number, cy: number, size: number, angle: number, label = "N") {
  const k = size / 40;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  ctx.strokeStyle = "#3b4250";
  ctx.lineWidth = Math.max(1, k);
  ctx.beginPath();
  ctx.arc(0, 0, 18 * k, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.rotate(angle);
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.moveTo(0, -15 * k);
  ctx.lineTo(6 * k, 4 * k);
  ctx.lineTo(0, 0);
  ctx.lineTo(-6 * k, 4 * k);
  ctx.closePath();
  ctx.fill();
  ctx.font = font(9 * k, 700);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.direction = "ltr";
  ctx.fillText(label, 0, 15 * k);
  ctx.restore();
}

// ------------------------------------------------------------------ backgrounds

export type GradientStops = [number, string][];

/** The light viewport gradients (exports always use the light look). */
export const LIGHT_GRADIENT: GradientStops = [[0, "#c9ced6"], [0.55, "#e9ebee"], [1, "#f4f5f6"]];
export const ARCTIC_GRADIENT: GradientStops = [[0, "#e9ecf0"], [1, "#ffffff"]];

/** Stops of a CSS "linear-gradient(#aaa 0%, #bbb 50%)" (top to bottom), or null. */
export function parseCssGradient(css: string): GradientStops | null {
  const m = css.match(/linear-gradient\(([^)]*(?:\([^)]*\)[^)]*)*)\)/);
  if (!m) return null;
  const parts = m[1].split(/,(?![^(]*\))/).map((p) => p.trim()).filter((p) => !/^to\s/.test(p));
  const stops: GradientStops = [];
  parts.forEach((p, i) => {
    const mm = p.match(/^(#[0-9a-f]{3,8}|rgba?\([^)]*\))\s*(-?[\d.]+%)?$/i);
    if (!mm) return;
    const pos = mm[2] ? parseFloat(mm[2]) / 100 : parts.length > 1 ? i / (parts.length - 1) : 0;
    stops.push([pos, mm[1]]);
  });
  return stops.length >= 2 ? stops : null;
}

/**
 * Fills a strip (rows y0..y0+h of a W x H image) with a vertical gradient
 * over the whole image, plus +-1 step of noise so it shows no 8-bit bands.
 */
/** Triangular dither noise, -1..1 levels, reused in a cycle of a prime length (no visible repeat). */
let NOISE: Int8Array | null = null;
function noise(): Int8Array {
  if (!NOISE) {
    NOISE = new Int8Array(1_000_003);
    for (let i = 0; i < NOISE.length; i++) NOISE[i] = Math.round(Math.random() + Math.random() - 1);
  }
  return NOISE;
}

/**
 * Background of an export strip: white or the viewport gradient, dithered.
 * The dither runs in slices of about 1M pixels with a turn for the browser
 * between them (a whole A3 strip in one go blocked the UI for ~0.3 s).
 */
export async function paintBackground(ctx: Ctx, W: number, H: number, y0: number, h: number, bg: "white" | GradientStops, dither = true, between: () => Promise<void> = () => Promise.resolve()) {
  if (bg === "white") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, h);
    return;
  }
  const g = ctx.createLinearGradient(0, -y0, 0, H - y0);
  for (const [p, c] of bg) g.addColorStop(Math.min(1, Math.max(0, p)), c);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, h);
  if (!dither) return;
  const N = noise();
  let k = (y0 * W) % N.length;
  const slice = Math.max(1, Math.floor(1e6 / W));
  for (let y = 0; y < h; y += slice) {
    const sh = Math.min(slice, h - y);
    const img = ctx.getImageData(0, y, W, sh);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = N[k];
      if (++k === N.length) k = 0;
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    ctx.putImageData(img, 0, y);
    await between();
  }
}
