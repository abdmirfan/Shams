/**
 * Climate charts: one entry point for the screen and for Export.
 *
 *   renderChart(kind, options, widthPx, heightPx, theme = "light") => HTMLCanvasElement
 *
 * The canvas is exactly widthPx × heightPx device pixels. The layout is
 * drawn in logical units scaled so text and lines keep the proportions of
 * a ~1100 × 760 chart at any size (a 4400 × 3040 export is the same chart
 * at 4×). `options.source` defaults to the loaded built-in climate file
 * (await loadBuiltinClimate() first); `options.transparent` leaves the
 * background clear for PNG export.
 */
import { currentClimate } from "../builtin";
import { drawComfort } from "./comfort";
import { stringsFor } from "./common";
import { drawMonthly } from "./monthly";
import type { ChartKind, ChartOptions } from "./options";
import { drawPsychro } from "./psychro";
import { inkFor, type ChartTheme, type DrawCtx } from "./style";
import { drawWindRose } from "./windrose";

export * from "./options";
export { ZONE_STYLE, zoneRgb, psychroHours, PSY_BELOW_TH } from "./psychro";
export type { ChartTheme } from "./style";

const DRAW: Record<ChartKind, (d: DrawCtx, src: NonNullable<ChartOptions["source"]>, o: ChartOptions) => void> = {
  windrose: drawWindRose,
  psychro: drawPsychro,
  monthly: drawMonthly,
  comfort: drawComfort,
};

/** Draw a chart onto an existing canvas context, in logical units W × H (the caller sets any scale). */
export function drawChart(g: CanvasRenderingContext2D, kind: ChartKind, o: ChartOptions, W: number, H: number, theme: ChartTheme) {
  const src = o.source ?? currentClimate();
  if (!src) throw new Error("Climate data is not loaded yet: await loadBuiltinClimate() first.");
  const { rtl } = stringsFor(o);
  g.save();
  g.lineCap = "butt";
  g.lineJoin = "round";
  const credited = o.credit != null ? { ...src, credit: o.credit } : src;
  DRAW[kind]({ g, W, H, c: inkFor(theme), rtl, transparent: !!o.transparent }, credited, o);
  g.restore();
}

/** Scale used for an export of w × h pixels. */
export function exportScale(w: number, h: number): number {
  return Math.max(0.5, Math.min(w / 1100, h / 760));
}

/**
 * Draws rows [top, top + canvas.height) of a widthPx × heightPx chart onto
 * `canvas` (a horizontal band): large exports are made band by band, so no
 * canvas ever holds the whole page.
 */
export function drawChartBand(canvas: HTMLCanvasElement, top: number, kind: ChartKind, options: ChartOptions, widthPx: number, heightPx: number, theme: ChartTheme = "light") {
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("Canvas 2D is not available.");
  const k = exportScale(widthPx, heightPx);
  g.setTransform(k, 0, 0, k, 0, -top);
  drawChart(g, kind, options, widthPx / k, heightPx / k, theme);
  g.setTransform(1, 0, 0, 1, 0, 0);
}

export function renderChart(kind: ChartKind, options: ChartOptions, widthPx: number, heightPx: number, theme: ChartTheme = "light"): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(widthPx));
  canvas.height = Math.max(1, Math.round(heightPx));
  const g = canvas.getContext("2d");
  if (!g) throw new Error("Canvas 2D is not available.");
  const k = exportScale(canvas.width, canvas.height);
  g.setTransform(k, 0, 0, k, 0, 0);
  drawChart(g, kind, options, canvas.width / k, canvas.height / k, theme);
  return canvas;
}
