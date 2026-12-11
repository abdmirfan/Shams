/**
 * Shared drawing helpers for the climate charts (plain canvas 2D, our own code).
 *
 * Charts are drawn in logical units (≈ CSS pixels) on a canvas whose
 * backing store is `scale` times larger, so they stay crisp at any DPI and
 * can be exported at any pixel size.
 *
 * Colours: sequential ramps come from src/analysis/colors.ts (our OKLab
 * palettes). Categorical colours (months, Givoni zones) use the same OKLCh
 * model at fixed lightness, turning the hue; the OKLab -> sRGB matrices are
 * Ottosson's published ones, as in colors.ts.
 */
import { linearToSrgb, paletteFor, paletteRgb, rgbToHex, type RGB } from "../../analysis/colors";

export type ChartTheme = "light" | "dark";

export interface Ink {
  bg: string;
  ink: string;
  muted: string;
  grid: string;
  gridStrong: string;
  frame: string;
  accent: string;
  /** Translucent card behind legends drawn over data. */
  card: string;
  dark: boolean;
}

const LIGHT: Ink = { bg: "#ffffff", ink: "#1d2430", muted: "#5f6876", grid: "#e4e7eb", gridStrong: "#c5cbd3", frame: "#9aa3ae", accent: "#d9822b", card: "rgba(255,255,255,0.9)", dark: false };
const DARK: Ink = { bg: "#20242b", ink: "#e4e7ec", muted: "#a2abb8", grid: "#30363f", gridStrong: "#4a525f", frame: "#6d7684", accent: "#e8913a", card: "rgba(32,36,43,0.9)", dark: true };
export const inkFor = (t: ChartTheme): Ink => (t === "dark" ? DARK : LIGHT);

export const FONT = `"Segoe UI", "Noto Sans Arabic", "Noto Sans", "DejaVu Sans", system-ui, sans-serif`;

export interface DrawCtx {
  g: CanvasRenderingContext2D;
  /** Logical width and height. */
  W: number;
  H: number;
  c: Ink;
  rtl: boolean;
  /** Transparent export: legends and tables get a light backing card. */
  transparent?: boolean;
}

export interface TextOpts {
  size?: number;
  weight?: number;
  color?: string;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  /** Numbers and Latin codes: always left-to-right. */
  ltr?: boolean;
}

export function text(d: DrawCtx, s: string, x: number, y: number, o: TextOpts = {}) {
  const g = d.g;
  g.font = `${o.weight ?? 400} ${o.size ?? 12}px ${FONT}`;
  g.fillStyle = o.color ?? d.c.ink;
  g.textAlign = o.align ?? "left";
  g.textBaseline = o.baseline ?? "alphabetic";
  g.direction = !o.ltr && d.rtl ? "rtl" : "ltr";
  if (d.transparent && !d.c.dark) {
    // Transparent export: a thin light halo keeps labels outside the cards (compass letters,
    // axis and ring labels) readable on a dark board; on a light board it does not show.
    g.save();
    g.strokeStyle = "rgba(255,255,255,0.85)";
    g.lineWidth = Math.max(2, (o.size ?? 12) * 0.3);
    g.lineJoin = "round";
    g.strokeText(s, x, y);
    g.restore();
  }
  g.fillText(s, x, y);
}

export function measure(d: DrawCtx, s: string, size = 12, weight = 400): number {
  d.g.font = `${weight} ${size}px ${FONT}`;
  return d.g.measureText(s).width;
}

/** Number with a fixed count of decimals, Western digits (spec: default). */
export function nf(v: number, decimals = 0): string {
  if (!Number.isFinite(v)) return "–";
  return v.toFixed(decimals).replace(/^-/, "−");
}

export function line(d: DrawCtx, pts: [number, number][], color: string, width = 1, dash: number[] = []) {
  if (pts.length < 2) return;
  const g = d.g;
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.strokeStyle = color;
  g.lineWidth = width;
  g.setLineDash(dash);
  g.stroke();
  g.setLineDash([]);
}

/** OKLCh colour (L 0..1, C, h degrees) to sRGB, chroma reduced until it fits the gamut. */
export function oklch(L: number, C: number, h: number): RGB {
  const toLin = (c: number) => {
    const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.291485548 * b;
    const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  };
  let c = C;
  let lin = toLin(c);
  for (let i = 0; i < 40 && lin.some((v) => v < -1e-6 || v > 1 + 1e-6); i++) lin = toLin((c *= 0.92));
  return lin.map((v) => linearToSrgb(Math.min(1, Math.max(0, v)))) as RGB;
}
export const hex = (rgb: RGB) => rgbToHex(rgb);
export function rgba(rgb: RGB, a: number): string {
  return `rgba(${Math.round(rgb[0] * 255)},${Math.round(rgb[1] * 255)},${Math.round(rgb[2] * 255)},${a})`;
}

/**
 * Month colours: a closed hue circle (cool blues in winter, greens in
 * spring, warm in summer, violet in autumn) at equal lightness, so no month
 * looks more important than another.
 */
export function monthColor(m: number, dark: boolean): RGB {
  // January at hue 250 (blue); hue turns backwards through green to orange in July.
  const h = 250 - ((m - 1) / 12) * 360 * 0.94;
  return oklch(dark ? 0.74 : 0.62, 0.15, h);
}

/** Diverging cold -> neutral -> hot ramp for PMV (t: -1..1): Ladybug's "thermal_comfort" set. */
export function divergingRgb(t: number, _dark: boolean): RGB {
  const x = Math.max(-1, Math.min(1, t));
  return paletteRgb((x + 1) / 2, paletteFor("comfortMap"));
}

/** Chart frame: background, title block and footer with the source line. Returns the free area. */
export function frame(d: DrawCtx, title: string, subtitle: string, source: string, credit: string, transparent: boolean): { x: number; y: number; w: number; h: number } {
  const { g, W, H, c } = d;
  if (!transparent) {
    g.fillStyle = c.bg;
    g.fillRect(0, 0, W, H);
  }
  const pad = 18;
  const tx = d.rtl ? W - pad : pad;
  const al: CanvasTextAlign = d.rtl ? "right" : "left";
  // Transparent export: light cards behind the header and the credit (as behind the legend),
  // so the title and the required data credit stay readable on a dark board too.
  const card = (wText: number, y0: number, y1: number) => {
    if (!transparent || wText <= 0) return;
    const m = 8, w = Math.min(wText, W - 2 * pad) + 2 * m;
    g.fillStyle = c.dark ? c.card : "rgba(255,255,255,0.9)";
    g.beginPath();
    g.roundRect(d.rtl ? W - pad - w + m : pad - m, y0 - m, w, y1 - y0 + 2 * m, 8);
    g.fill();
  };
  card(Math.max(measure(d, title, 17, 600), subtitle ? measure(d, subtitle, 12) : 0), pad, pad + (subtitle ? 40 : 20));
  text(d, title, tx, pad + 16, { size: 17, weight: 600, align: al });
  if (subtitle) text(d, subtitle, tx, pad + 36, { size: 12, color: c.muted, align: al });
  // Footer: release name, then the CC-BY credit in small text (wrapped, at most 8 lines: an
  // export's full ERA5 credit, plus the CMIP6 credit with a future weather file, is ~900 characters).
  const maxW = W - 2 * pad;
  const MAX_LINES = 8;
  let lines = credit ? wrap(d, credit, maxW, 9.5) : [];
  if (lines.length > MAX_LINES) {
    lines = lines.slice(0, MAX_LINES);
    let last = lines[MAX_LINES - 1];
    while (last.length > 20 && measure(d, last + "…", 9.5) > maxW) last = last.slice(0, -2);
    lines[MAX_LINES - 1] = last.trimEnd() + "…";
  }
  const lh = 12;
  const creditH = lines.length ? (lines.length - 1) * lh : 0;
  card(
    Math.max(measure(d, source, 11, 600), ...lines.map((l) => measure(d, l, 9.5))),
    H - pad - creditH - (lines.length ? 13 : 0) - 11,
    H - pad + 3,
  );
  lines.forEach((l, i) => text(d, l, tx, H - pad - (lines.length - 1 - i) * lh, { size: 9.5, color: c.muted, align: al, ltr: true }));
  text(d, source, tx, H - pad - creditH - (lines.length ? 13 : 0), { size: 11, weight: 600, color: c.muted, align: al, ltr: true });
  const top = pad + (subtitle ? 50 : 30);
  return { x: pad, y: top, w: W - 2 * pad, h: H - top - pad - 32 - creditH };
}

/** Small coloured square for legends. */
export function swatch(d: DrawCtx, x: number, y: number, s: number, fill: string, stroke?: string, dash: number[] = []) {
  d.g.fillStyle = fill;
  d.g.fillRect(x, y, s, s);
  if (stroke) {
    d.g.strokeStyle = stroke;
    d.g.lineWidth = 1.2;
    d.g.setLineDash(dash);
    d.g.strokeRect(x + 0.5, y + 0.5, s - 1, s - 1);
    d.g.setLineDash([]);
  }
}

/** Split text into lines no wider than maxW. */
export function wrap(d: DrawCtx, s: string, maxW: number, size = 11): string[] {
  const words = s.split(/\s+/);
  const out: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && measure(d, next, size) > maxW) { out.push(cur); cur = w; } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

/** Side panel next to a plot: in RTL it sits on the left. */
export function splitArea(d: DrawCtx, a: { x: number; y: number; w: number; h: number }, sideW: number, gap = 20) {
  const side = Math.min(sideW, a.w * 0.42);
  const plotW = a.w - side - gap;
  if (d.transparent) {
    // Transparent export: a light card behind the legend so it reads on any board.
    const sx = d.rtl ? a.x : a.x + plotW + gap;
    const m = 8;
    d.g.fillStyle = d.c.dark ? d.c.card : "rgba(255,255,255,0.9)";
    d.g.beginPath();
    d.g.roundRect(sx - m, a.y - m, side + 2 * m, a.h + 2 * m, 8);
    d.g.fill();
    d.g.strokeStyle = d.c.grid;
    d.g.lineWidth = 1;
    d.g.stroke();
  }
  return d.rtl
    ? { plot: { x: a.x + side + gap, y: a.y, w: plotW, h: a.h }, side: { x: a.x, y: a.y, w: side, h: a.h } }
    : { plot: { x: a.x, y: a.y, w: plotW, h: a.h }, side: { x: a.x + plotW + gap, y: a.y, w: side, h: a.h } };
}

/** Writes rows in a side panel, mirrored for RTL. */
export class Column {
  y: number;
  constructor(private d: DrawCtx, private a: { x: number; y: number; w: number }, y?: number) {
    this.y = y ?? a.y + 4;
  }
  get start() { return this.d.rtl ? this.a.x + this.a.w : this.a.x; }
  get end() { return this.d.rtl ? this.a.x : this.a.x + this.a.w; }
  /** x offset from the start edge, mirrored in RTL. */
  at(dx: number) { return this.d.rtl ? this.a.x + this.a.w - dx : this.a.x + dx; }
  get alStart(): CanvasTextAlign { return this.d.rtl ? "right" : "left"; }
  get alEnd(): CanvasTextAlign { return this.d.rtl ? "left" : "right"; }
  heading(s: string, size = 12.5) {
    this.y += size + 4;
    text(this.d, s, this.start, this.y, { size, weight: 600, align: this.alStart });
    this.y += 6;
  }
  para(s: string, size = 10.5, color?: string) {
    for (const l of wrap(this.d, s, this.a.w, size)) {
      this.y += size + 3;
      text(this.d, l, this.start, this.y, { size, color: color ?? this.d.c.muted, align: this.alStart });
    }
    this.y += 4;
  }
  /** Row: optional swatch, label, right-aligned value (LTR number). */
  row(label: string, value: string, sw?: { fill: string; stroke?: string; dash?: number[] }, o: { size?: number; weight?: number; color?: string; ltrLabel?: boolean } = {}) {
    const size = o.size ?? 11.5;
    this.y += size + 5;
    let dx = 0;
    if (sw) {
      const s = size;
      swatch(this.d, this.d.rtl ? this.at(0) - s : this.at(0), this.y - s + 1, s, sw.fill, sw.stroke, sw.dash);
      dx = s + 7;
    }
    const valW = value ? measure(this.d, value, size, o.weight) + 8 : 0;
    let lab = label;
    while (lab.length > 4 && measure(this.d, lab, size, o.weight) > this.a.w - dx - valW) lab = lab.slice(0, -2);
    if (lab !== label) lab = lab.trimEnd() + "…";
    text(this.d, lab, this.at(dx), this.y, { size, weight: o.weight, color: o.color, align: this.alStart, ltr: o.ltrLabel });
    if (value) text(this.d, value, this.end, this.y, { size, weight: o.weight, color: o.color, align: this.alEnd, ltr: true });
  }
  gap(h = 8) { this.y += h; }
}

/** Month name under a column: one line if it fits, else split at the space (Arabic "تشرين الثاني"), else shortened. */
export function monthLabel(d: DrawCtx, name: string, x: number, y: number, maxW: number, size = 10.5, color?: string) {
  if (measure(d, name, size) <= maxW) return text(d, name, x, y, { size, color, align: "center" });
  const parts = name.split(" ");
  if (parts.length === 2 && Math.max(measure(d, parts[0], size), measure(d, parts[1], size)) <= maxW) {
    text(d, parts[0], x, y, { size, color, align: "center" });
    text(d, parts[1], x, y + size + 2, { size, color, align: "center" });
    return;
  }
  let s = name;
  while (s.length > 2 && measure(d, s, size) > maxW) s = s.slice(0, -1);
  text(d, s, x, y, { size, color, align: "center" });
}
