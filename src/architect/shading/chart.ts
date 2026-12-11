/**
 * Sun-path chart with a shading mask (stereographic, plan view: north up,
 * east right, as Ladybug's 2D sun path and most textbooks). Pure string
 * output (SVG), so it works in the panel, in PDF sheets and in tests.
 * Charts are never mirrored for Arabic (RTL rule): only their labels change.
 */
import { sunPosition } from "../../solar/noaa";
import { REF_YEAR, solarOffsetMinutes } from "../../solar/time";
import type { ShadingMask } from "./mask";
import type { Site, SunSample } from "./period";
import { zlibSync } from "fflate";
import { crc32 } from "../../export/png";

const RAD = Math.PI / 180;

export interface ChartLabels {
  /** N, E, S, W. */
  compass: [string, string, string, string];
  title?: string;
  legendShaded: string;
  legendSunlit: string;
  legendBehind: string;
  /** Month names for the date arcs, Jan..Dec (only 21 Jun, 21 Mar/Sep and 21 Dec are labelled). */
  months: string[];
}

export interface ChartOptions {
  size?: number;
  /** Sun positions of the cut-off period: drawn as dots coloured by sunlit share of the glass. */
  samples?: { sample: SunSample; sunlit: number }[];
  /** Facing azimuth of the window (deg from true north), drawn as an arrow. */
  facing?: number;
  /** Fixed light or dark colours (for PDF sheets and images). Ignored with `neutral`. */
  dark?: boolean;
  /**
   * Theme-neutral output for the panel: text and lines in currentColor (the panel's own text
   * colour), no background, the "behind the glass" shade semi-transparent grey. A theme change
   * then needs no recalculation (review nit).
   */
  neutral?: boolean;
}

let chartSeq = 0;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Stereographic radius for an altitude (deg), horizon = R. */
export function stereoRadius(alt: number, R: number): number {
  return R * Math.tan(((90 - alt) * RAD) / 2);
}

export function chartXY(alt: number, az: number, R: number, cx: number, cy: number): [number, number] {
  const r = stereoRadius(alt, R);
  return [cx + r * Math.sin(az * RAD), cy - r * Math.cos(az * RAD)];
}

export function shadingChartSvg(site: Site, mask: ShadingMask | null, labels: ChartLabels, opt: ChartOptions = {}): string {
  const S = opt.size ?? 520, pad = 40, R = S / 2 - pad, cx = S / 2, cy = S / 2 + (labels.title ? 10 : 0);
  const H = S + (labels.title ? 20 : 0) + 34;
  const nt = opt.neutral === true;
  const ink = nt ? "currentColor" : opt.dark ? "#e8e8e8" : "#222", faint = nt ? "currentColor" : opt.dark ? "#666" : "#bbb", bg = opt.dark ? "#1b1d21" : "#fff";
  // Faint strokes and text: a lighter tint of the ink when neutral.
  const fs = nt ? ' stroke-opacity="0.3"' : "", ft = nt ? ' fill-opacity="0.6"' : "";
  // Unique per chart (two charts in one page must not share marker ids), also across worker restarts.
  const markerId = `sd-arr-${(++chartSeq).toString(36)}-${Math.floor(Math.random() * 2 ** 31).toString(36)}`;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${H}" width="${S}" height="${H}" font-family="Inter, 'Noto Kufi Arabic', sans-serif" font-size="11">`);
  if (!nt) out.push(`<rect width="${S}" height="${H}" fill="${bg}"/>`);
  if (labels.title) out.push(`<text x="${cx}" y="18" text-anchor="middle" font-size="14" font-weight="600" fill="${ink}">${esc(labels.title)}</text>`);
  // Mask as one raster image (exact cell lookup per pixel, no seams between cells).
  if (mask) {
    const scale = 2, n = Math.ceil(2 * R * scale);
    const png = maskPng(mask, n, nt ? "neutral" : opt.dark ?? false);
    out.push(`<image x="${(cx - R).toFixed(2)}" y="${(cy - R).toFixed(2)}" width="${(2 * R).toFixed(2)}" height="${(2 * R).toFixed(2)}" href="data:image/png;base64,${png}"/>`);
  }
  // Altitude rings and azimuth spokes.
  for (let a = 0; a < 90; a += 10) {
    out.push(`<circle cx="${cx}" cy="${cy}" r="${stereoRadius(a, R).toFixed(2)}" fill="none" stroke="${a === 0 ? ink : faint}"${a === 0 ? "" : fs} stroke-width="${a === 0 ? 1.2 : 0.5}"/>`);
    if (a > 0) out.push(`<text x="${(cx + 3).toFixed(1)}" y="${(cy - stereoRadius(a, R) + 10).toFixed(1)}" fill="${faint}"${ft} font-size="9">${a}°</text>`);
  }
  for (let az = 0; az < 360; az += 30) {
    const [x, y] = chartXY(0, az, R, cx, cy);
    out.push(`<line x1="${cx}" y1="${cy}" x2="${x.toFixed(2)}" y2="${y.toFixed(2)}" stroke="${faint}"${fs} stroke-width="0.5"/>`);
    const [lx, ly] = chartXY(0, az, R + 14, cx, cy);
    const k = az / 90;
    const text = Number.isInteger(k) ? labels.compass[k] : `${az}°`;
    out.push(`<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="middle" fill="${ink}" font-weight="${Number.isInteger(k) ? 600 : 400}">${esc(text)}</text>`);
  }
  // Date arcs (21st of each month, Jun..Dec, one per declination) and solar-hour lines.
  const arcs: { month: number; pts: [number, number][] }[] = [];
  for (const month of [6, 5, 4, 3, 2, 1, 12]) {
    const pts: [number, number][] = [];
    const midnight = Date.UTC(REF_YEAR, month - 1, 21) - site.tz * 3_600_000;
    for (let m = 0; m <= 1440; m += 5) {
      const p = sunPosition(midnight + m * 60_000, site.lat, site.lon);
      if (p.altitude >= 0) pts.push(chartXY(p.altitude, p.azimuth, R, cx, cy));
    }
    arcs.push({ month, pts });
    if (pts.length > 1) out.push(`<polyline points="${pts.map((q) => q.map((v) => v.toFixed(2)).join(",")).join(" ")}" fill="none" stroke="#d08b16" stroke-width="${month === 6 || month === 12 ? 1.4 : 0.8}"/>`);
  }
  for (let hr = 4; hr <= 20; hr++) {
    const pts: [number, number][] = [];
    for (const month of [6, 5, 4, 3, 2, 1, 12]) {
      const shift = solarOffsetMinutes({ month, day: 21 }, site.lon, site.tz);
      const p = sunPosition(Date.UTC(REF_YEAR, month - 1, 21) - site.tz * 3_600_000 + (hr * 60 - shift) * 60_000, site.lat, site.lon);
      if (p.altitude >= 0) pts.push(chartXY(p.altitude, p.azimuth, R, cx, cy));
    }
    if (pts.length < 2) continue;
    out.push(`<polyline points="${pts.map((q) => q.map((v) => v.toFixed(2)).join(",")).join(" ")}" fill="none" stroke="#d08b16" stroke-width="0.5" stroke-dasharray="2 2"/>`);
    const [tx, ty] = pts[0];
    out.push(`<text x="${tx.toFixed(1)}" y="${(ty - 4).toFixed(1)}" text-anchor="middle" fill="#a86c08" font-size="9">${hr}</text>`);
  }
  for (const a of arcs) {
    if (![6, 3, 12].includes(a.month) || a.pts.length === 0) continue;
    const mid = a.pts[Math.floor(a.pts.length * 0.2)];
    const name = a.month === 3 ? `${labels.months[2]} / ${labels.months[8]}` : labels.months[a.month - 1];
    out.push(`<text x="${mid[0].toFixed(1)}" y="${(mid[1] - 5).toFixed(1)}" text-anchor="middle" fill="#a86c08" font-size="9">21 ${esc(name)}</text>`);
  }
  // Cut-off period sun positions.
  for (const { sample, sunlit } of opt.samples ?? []) {
    const [x, y] = chartXY(sample.altitude, sample.azimuth, R, cx, cy);
    const lit = sunlit > 0.001;
    const col = lit ? "#d62828" : nt ? "currentColor" : opt.dark ? "#9aa" : "#556";
    out.push(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${lit ? 1.6 : 0.9}" fill="${col}"${!lit && nt ? ' fill-opacity="0.6"' : ""}/>`);
  }
  if (opt.facing != null) {
    const [x, y] = chartXY(0, opt.facing, R * 0.25, cx, cy);
    out.push(`<line x1="${cx}" y1="${cy}" x2="${x.toFixed(2)}" y2="${y.toFixed(2)}" stroke="${ink}" stroke-width="1.2" stroke-opacity="0.7" marker-end="url(#${markerId})"/>`);
  }
  // Legend (two rows so long Arabic labels fit).
  const ly = H - 26;
  out.push(`<rect x="${pad}" y="${ly - 9}" width="12" height="12" fill="#2b6cb0" fill-opacity="0.55"/><text x="${pad + 16}" y="${ly + 1}" fill="${ink}">${esc(labels.legendShaded)}</text>`);
  out.push(`<rect x="${S / 2}" y="${ly - 9}" width="12" height="12" fill="${nt ? "#808080" : opt.dark ? "#3a3d44" : "#e4e4e4"}"${nt ? ' fill-opacity="0.35"' : ""}/><text x="${S / 2 + 16}" y="${ly + 1}" fill="${ink}">${esc(labels.legendBehind)}</text>`);
  out.push(`<circle cx="${pad + 6}" cy="${ly + 14}" r="3" fill="#d62828"/><text x="${pad + 16}" y="${ly + 18}" fill="${ink}">${esc(labels.legendSunlit)}</text>`);
  out.push(`<defs><marker id="${markerId}" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="${ink}"/></marker></defs>`);
  out.push(`</svg>`);
  return out.join("");
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return out;
}

/** n x n RGBA PNG (base64) of the mask inside the horizon circle, by inverse stereographic lookup. */
export function maskPng(mask: ShadingMask, n: number, dark: boolean | "neutral"): string {
  const row = 1 + n * 4, raw = new Uint8Array(row * n);
  const behind = dark === "neutral" ? [128, 128, 128, 90] : dark ? [58, 61, 68, 255] : [228, 228, 228, 255];
  const R = n / 2;
  for (let y = 0; y < n; y++) {
    raw[y * row] = 0;
    for (let x = 0; x < n; x++) {
      const dx = x + 0.5 - R, dy = R - (y + 0.5);
      const r = Math.hypot(dx, dy) / R;
      if (r > 1) continue;
      const alt = 90 - 2 * Math.atan(r) / RAD;
      const az = ((Math.atan2(dx, dy) / RAD) + 360) % 360;
      const ri = Math.min(mask.rows - 1, Math.floor(alt / mask.step));
      const ci = Math.min(mask.cols - 1, Math.floor(az / mask.step));
      const v = mask.shaded[ri * mask.cols + ci];
      const o = y * row + 1 + x * 4;
      if (Number.isNaN(v)) raw.set(behind, o);
      else if (v > 0.0005) { raw[o] = 43; raw[o + 1] = 108; raw[o + 2] = 176; raw[o + 3] = Math.round(Math.min(1, v) * 0.55 * 255); }
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, n); dv.setUint32(4, n);
  ihdr[8] = 8; ihdr[9] = 6;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlibSync(raw, { level: 6 })), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((a, p) => a + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { png.set(p, off); off += p.length; }
  return b64(png);
}
