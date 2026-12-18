/**
 * PNG and JPEG export of the current view at any size, with the legend,
 * a header line and the north arrow drawn into the image.
 *
 * PNG is streamed strip by strip (png.ts), so its size is limited by time,
 * not by canvas limits. JPEG is assembled on one canvas and encoded by the
 * browser.
 */
import * as THREE from "three";
import { drawHeaderLine, drawLegend, drawNorthArrow, legendSize, type GradientStops, type LegendSpec } from "./draw2d";
import { PngSink } from "./encoder";
import { abortError, nextTask, renderView, type RenderEnv } from "./render";

export interface ImageJob {
  format: "png" | "jpeg";
  width: number;
  height: number;
  /** PNG: keep the background transparent. */
  transparent: boolean;
  /** Background when not transparent (JPEG always): the viewport gradient or white. */
  background: GradientStops | "white";
  showGrid: boolean;
  showSunPath: boolean;
  /** Leave out the context buildings and site. */
  hideContext?: boolean;
  results?: { root: THREE.Object3D; visible: boolean } | null;
  /** Drawn bottom corner when set. */
  legend?: LegendSpec | null;
  header: string;
  /** North angle (degrees) and the point the arrow is measured at. */
  northDir: THREE.Vector3;
  target: THREE.Vector3;
  arrowLength: number;
  rtl: boolean;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/** Overlay scale: 1 = on-screen size for an ~800 px tall view. */
export function overlayScale(W: number, H: number) {
  return Math.max(0.75, Math.min(W, H) / 800);
}

export function imageOverlay(job: Pick<ImageJob, "width" | "height" | "legend" | "header" | "northDir" | "target" | "arrowLength" | "rtl">) {
  const W = job.width, H = job.height;
  const s = overlayScale(W, H);
  const m = 14 * s;
  return (ctx: CanvasRenderingContext2D, project: (p: THREE.Vector3) => { x: number; y: number }) => {
    const rtl = job.rtl;
    // Header line: top start corner.
    if (job.header) drawHeaderLine(ctx, job.header, rtl ? W - m : m, m, s, rtl, W - 2 * m - 60 * s);
    // North arrow: top end corner, pointing at true north on screen.
    const a = project(job.target);
    const b = project(job.target.clone().addScaledVector(job.northDir, job.arrowLength));
    const dx = b.x - a.x, dy = b.y - a.y;
    const size = 40 * s;
    const cx = rtl ? m + size / 2 : W - m - size / 2;
    if (Math.hypot(dx, dy) > 1e-6 * Math.max(W, H)) drawNorthArrow(ctx, cx, m + size / 2, size, Math.atan2(dx, -dy));
    // Legend: bottom end corner (as on screen: inline-end).
    if (job.legend) {
      const ls = legendSize(ctx, job.legend, s);
      drawLegend(ctx, job.legend, rtl ? m : W - m - ls.w, H - m - ls.h, s, rtl);
    }
  };
}

export async function exportImage(env: RenderEnv, job: ImageJob): Promise<Blob> {
  const W = job.width, H = job.height;
  const transparent = job.format === "png" && job.transparent;
  const overlay = imageOverlay(job);
  const progress = (f: number) => job.onProgress?.(Math.min(1, f));

  if (job.format === "png") {
    // Rows are compressed in a worker (encoder.ts) while the next tiles render.
    const png = new PngSink(W, H, transparent);
    let rows = 0;
    try {
    await renderView(env, {
      width: W, height: H, showGrid: job.showGrid, showSunPath: job.showSunPath, hideContext: job.hideContext, results: job.results,
      background: transparent ? "none" : job.background, overlay, signal: job.signal,
      onProgress: (d, n) => progress((d / n) * 0.85),
      onStrip: async (canvas, _y, h) => {
        const ctx = canvas.getContext("2d")!;
        const slice = Math.max(1, Math.floor(2e6 / W));
        for (let y = 0; y < h; y += slice) {
          if (job.signal?.aborted) throw abortError();
          const sh = Math.min(slice, h - y);
          await png.addRows(ctx.getImageData(0, y, W, sh).data, sh);
          rows += sh;
          progress(0.85 * (rows / H) + 0.1 * (rows / H));
          await nextTask();
        }
      },
    });
    } catch (e) {
      png.drop();
      throw e;
    }
    const chunks = await png.finish();
    progress(1);
    return new Blob(chunks as BlobPart[], { type: "image/png" });
  }

  // JPEG: one canvas, then the browser's encoder.
  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const octx = out.getContext("2d")!;
  await renderView(env, {
    width: W, height: H, showGrid: job.showGrid, showSunPath: job.showSunPath, hideContext: job.hideContext, results: job.results,
    background: job.background, overlay, signal: job.signal,
    onProgress: (d, n) => progress((d / n) * 0.9),
    onStrip: (canvas, y) => { octx.drawImage(canvas, 0, y); },
  });
  const blob = await new Promise<Blob | null>((res) => out.toBlob(res, "image/jpeg", 0.92));
  out.width = out.height = 0;
  if (!blob) throw new Error("JPEG encoding failed (image too large for this graphics memory).");
  progress(1);
  return blob;
}
