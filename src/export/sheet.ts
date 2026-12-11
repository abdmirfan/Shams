/**
 * PDF studio sheet (default A3 landscape).
 *
 * Approach: the page is composed by the browser on canvases at the chosen
 * DPI and embedded in a PDF as images. The browser's text engine shapes
 * Arabic and lays it out right-to-left exactly as in the UI, with no font
 * embedding or shaping code of our own; vector Arabic text would need a
 * bundled font plus an OpenType shaper (HarfBuzz) to build glyph runs.
 *
 * - Text, frames, legend and title block: drawn in page bands (a few
 *   million pixels each), stored as zlib-compressed RGB (lossless, sharp).
 * - The main 3D view and the sun-hours map: rendered offscreen at the DPI
 *   (tiled, see render.ts) and stored as JPEG strips placed on top.
 * Adjacent bands overlap by one pixel row so no hairline gap shows in viewers.
 */
import * as THREE from "three";
import { flateRgb } from "./encoder";
import { drawLegend, drawNorthArrow, drawParagraph, font, wrapLines, INK, LINE, legendSize, MUTED, roundRect, textSetup, type GradientStops, type LegendSpec } from "./draw2d";
import { sheetLayout, type Rect } from "./layout";
import { paperMm, paperPt, type Orientation, type Paper } from "./paper";
import { buildPdfChunks, type PdfImage } from "./pdf";
import { abortError, nextTask, renderView, type ExportCamera, type RenderEnv } from "./render";

export interface SheetText {
  sheetTitle: string;
  projectName: string;
  /** Top bar, end side: e.g. "Baghdad · 6 Dec 2026". */
  topRight: string;
  viewCaption: string;
  mapCaption: string;
  titleBlock: [string, string][];
  statsTitle: string;
  stats: [string, string][];
  methodTitle: string;
  method: string;
  creditsTitle: string;
  /** Credit paragraphs; ERA5's licence text stays in English (rtl false) in both languages. */
  credits: { text: string; rtl: boolean }[];
  north: string;
}

export interface SheetJob {
  paper: Paper;
  orientation: Orientation;
  dpi: number;
  rtl: boolean;
  lang: string;
  producer: string;
  /** Noor's app icon (the dark icon) for the title bar; a plain mark if missing. */
  brandIcon?: CanvasImageSource | null;
  text: SheetText;
  main: {
    showGrid: boolean;
    showSunPath: boolean;
    results?: { root: THREE.Object3D; visible: boolean } | null;
    background: GradientStops | "white";
    northDir: THREE.Vector3;
    target: THREE.Vector3;
    arrowLength: number;
  };
  map?: {
    camera: THREE.OrthographicCamera;
    results: { root: THREE.Object3D; visible: boolean };
    legend: LegendSpec;
    northDir: THREE.Vector3;
    target: THREE.Vector3;
    arrowLength: number;
  } | null;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

const PT_PER_MM = 72 / 25.4;

/** Top-down orthographic camera, true north up, fitted around a box with a small margin. */
export function mapCamera(box: THREE.Box3, northDir: THREE.Vector3, aspect: number, reserveEnd = 0, rtl = false): THREE.OrthographicCamera {
  const c = box.getCenter(new THREE.Vector3());
  const n = new THREE.Vector3(northDir.x, northDir.y, 0).normalize();
  const e = new THREE.Vector3(n.y, -n.x, 0); // east = north turned 90 deg clockwise (seen from above)
  let hw = 0, hh = 0;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) {
    const d = new THREE.Vector3(x - c.x, y - c.y, 0);
    hw = Math.max(hw, Math.abs(d.dot(e)));
    hh = Math.max(hh, Math.abs(d.dot(n)));
  }
  // reserveEnd: share of the width kept free at the end side for the legend.
  const half = Math.max(hh, hw / (aspect * (1 - reserveEnd)), 1) * 1.06;
  const shift = e.clone().multiplyScalar(reserveEnd * half * aspect * (rtl ? -1 : 1));
  c.add(shift);
  const depth = Math.max(box.max.z - box.min.z, 1);
  const span = Math.max(half * aspect, half, depth) * 20;
  const cam = new THREE.OrthographicCamera(-half * aspect, half * aspect, half, -half, 0.01, span * 2);
  cam.up.copy(n);
  cam.position.set(c.x, c.y, box.max.z + span);
  cam.lookAt(c.x, c.y, c.z);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
}

function toBlob(c: HTMLCanvasElement, type: string, q?: number) {
  return new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Image encoding failed."))), type, q));
}


/** Draws everything except the two rendered images, in millimetre units. */
function drawChrome(ctx: CanvasRenderingContext2D, job: SheetJob, L: ReturnType<typeof sheetLayout>) {
  const { u } = L;
  const rtl = job.rtl;
  const T = job.text;
  const startX = (r: Rect) => (rtl ? r.x + r.w : r.x);
  const endX = (r: Rect) => (rtl ? r.x : r.x + r.w);
  const thin = 0.25;

  // Title bar: brand mark, "Noor", sheet title and project; site and date at the end.
  const tb = L.title;
  const base = tb.y + tb.h * 0.62;
  const sx = startX(tb);
  const dir = rtl ? -1 : 1;
  const icon = 6.8 * u;
  if (job.brandIcon) {
    ctx.drawImage(job.brandIcon, rtl ? sx - icon : sx, base - 2.2 * u - icon / 2, icon, icon);
  } else {
    ctx.fillStyle = "#131A22";
    roundRect(ctx, rtl ? sx - icon : sx, base - 2.2 * u - icon / 2, icon, icon, icon * 0.22);
    ctx.fill();
  }
  ctx.fillStyle = INK;
  ctx.font = font(7 * u, 700);
  textSetup(ctx, rtl);
  const brand = rtl ? "نور" : "Noor";
  ctx.fillText(brand, sx + dir * 9.2 * u, base);
  const bw = ctx.measureText(brand).width;
  ctx.font = font(5 * u, 400);
  ctx.fillText(`${T.sheetTitle} · ${T.projectName}`, sx + dir * (9.2 * u + bw + 4 * u), base);
  ctx.fillStyle = MUTED;
  ctx.font = font(3.4 * u);
  textSetup(ctx, rtl, "end");
  ctx.fillText(T.topRight, endX(tb), base);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.35;
  ctx.beginPath();
  ctx.moveTo(tb.x, tb.y + tb.h);
  ctx.lineTo(tb.x + tb.w, tb.y + tb.h);
  ctx.stroke();

  // Frames and captions of the images.
  const frame = (r: Rect, caption: string) => {
    ctx.strokeStyle = LINE;
    ctx.lineWidth = thin;
    ctx.strokeRect(r.x - thin, r.y - thin, r.w + 2 * thin, r.h + 2 * thin);
    ctx.fillStyle = MUTED;
    ctx.font = font(2.8 * u, 600);
    textSetup(ctx, rtl);
    ctx.fillText(caption, startX(r), r.y - 1.8 * u);
  };
  frame(L.view, T.viewCaption);
  if (L.map) frame(L.map, T.mapCaption);

  // Statistics under the map.
  if (L.stats && T.stats.length) {
    const r = L.stats;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    let y = r.y + 3.4 * u;
    ctx.fillStyle = INK;
    ctx.font = font(3 * u, 600);
    textSetup(ctx, rtl);
    ctx.fillText(T.statsTitle, startX(r), y);
    y += 1.2 * u;
    for (const [k, v] of T.stats) {
      y += 3.6 * u;
      ctx.font = font(2.6 * u);
      ctx.fillStyle = MUTED;
      textSetup(ctx, rtl);
      ctx.fillText(k, startX(r), y);
      ctx.fillStyle = INK;
      // Value at the end edge; in Arabic the unit word ("ساعة", "م") follows the number right to left.
      ctx.direction = rtl ? "rtl" : "ltr";
      ctx.textAlign = rtl ? "left" : "right";
      ctx.fillText(v, endX(r), y);
      ctx.strokeStyle = "#e3e6ea";
      ctx.lineWidth = 0.15;
      ctx.beginPath();
      ctx.moveTo(r.x, y + 1.1 * u);
      ctx.lineTo(r.x + r.w, y + 1.1 * u);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Method note and credits.
  {
    const r = L.notes;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    // Credits are licence terms (ERA5 and CMIP6 are CC BY): they must never be cut by the clip.
    // First the whole block shrinks (to 75 %), then the method note gives up lines (down to 2,
    // ending in "…"; the full method is on the Methods page), then everything shrinks to 55 %.
    const lines = (text: string, size: number, weight: 400 | 600, k: number) => {
      ctx.font = font(size * k, weight);
      return wrapLines(ctx, text, r.w).length;
    };
    const height = (k: number, methodMax: number) => {
      const lh = (size: number) => size * k * 1.35;
      let hh = lines(T.methodTitle, 3 * u, 600, k) * lh(3 * u) + Math.min(methodMax, lines(T.method, 2.45 * u, 400, k)) * lh(2.45 * u);
      hh += 2.5 * u * k + lines(T.creditsTitle, 3 * u, 600, k) * lh(3 * u);
      for (const c of T.credits) hh += lines(c.text, 2.2 * u, 400, k) * lh(2.2 * u) + 0.8 * u * k;
      return hh;
    };
    let k = 1, methodMax = Infinity;
    while (k > 0.75 && height(k, methodMax) > r.h) k -= 0.05;
    if (height(k, methodMax) > r.h) {
      methodMax = lines(T.method, 2.45 * u, 400, k);
      while (methodMax > 2 && height(k, methodMax) > r.h) methodMax--;
    }
    while (k > 0.55 && height(k, methodMax) > r.h) k -= 0.05;
    if (height(k, methodMax) > r.h) console.warn("sheet: credits do not fit the notes box");
    let y = r.y;
    const para = (text: string, size: number, opts: { rtl: boolean; color?: string; weight?: 400 | 600 | 700; maxLines?: number }) => {
      y = drawParagraph(ctx, text, r.x, r.x + r.w, y, size * k, opts);
    };
    para(T.methodTitle, 3 * u, { rtl, weight: 600 });
    para(T.method, 2.45 * u, { rtl, color: "#2f3744", ...(Number.isFinite(methodMax) ? { maxLines: methodMax } : {}) });
    y += 2.5 * u * k;
    para(T.creditsTitle, 3 * u, { rtl, weight: 600 });
    for (const c of T.credits) {
      para(c.text, 2.2 * u, { rtl: c.rtl, color: MUTED });
      y += 0.8 * u * k;
    }
    ctx.restore();
  }

  // Title block.
  {
    const r = L.titleBlock;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.35;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    const rows = T.titleBlock;
    const rh = r.h / Math.max(rows.length, 1);
    const labelW = r.w * 0.28;
    rows.forEach(([k, v], i) => {
      const y = r.y + i * rh;
      if (i > 0) {
        ctx.strokeStyle = LINE;
        ctx.lineWidth = 0.2;
        ctx.beginPath();
        ctx.moveTo(r.x, y);
        ctx.lineTo(r.x + r.w, y);
        ctx.stroke();
      }
      const pad = 2 * u;
      ctx.fillStyle = MUTED;
      ctx.font = font(2.3 * u);
      textSetup(ctx, rtl);
      ctx.fillText(k, rtl ? r.x + r.w - pad : r.x + pad, y + rh * 0.64);
      ctx.fillStyle = INK;
      ctx.font = font(2.9 * u, i === 0 ? 600 : 400);
      let val = v;
      const maxW = r.w - labelW - 2 * pad;
      while (val.length > 4 && ctx.measureText(val).width > maxW) val = val.slice(0, -2);
      if (val !== v) val += "…";
      ctx.fillText(val, rtl ? r.x + r.w - labelW : r.x + labelW, y + rh * 0.64);
    });
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 0.2;
    const lx = rtl ? r.x + r.w - labelW + 1.5 * u : r.x + labelW - 1.5 * u;
    ctx.beginPath();
    ctx.moveTo(lx, r.y);
    ctx.lineTo(lx, r.y + r.h);
    ctx.stroke();
  }
}

export async function exportSheet(env: RenderEnv, job: SheetJob): Promise<Blob> {
  const mm = paperMm(job.paper, job.orientation);
  const pt = paperPt(job.paper, job.orientation);
  const k = job.dpi / 25.4; // px per mm
  const Wpx = Math.round(mm.w * k), Hpx = Math.round(mm.h * k);
  const L = sheetLayout(mm.w, mm.h, !!job.map, job.rtl);
  const images: PdfImage[] = [];
  const progress = (f: number) => job.onProgress?.(Math.min(1, f));
  const W_CHROME = 0.1, W_VIEW = job.map ? 0.55 : 0.85, W_MAP = job.map ? 0.3 : 0;

  // 1) Page bands: text, frames, title block.
  const bandH = Math.max(32, Math.floor(3e6 / Wpx));
  for (let y0 = 0; y0 < Hpx; y0 += bandH) {
    if (job.signal?.aborted) throw abortError();
    const extra = y0 > 0 ? 1 : 0;
    const h = Math.min(bandH, Hpx - y0) + extra;
    const top = y0 - extra;
    const c = document.createElement("canvas");
    c.width = Wpx;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, Wpx, h);
    ctx.setTransform(k, 0, 0, k, 0, -top);
    drawChrome(ctx, job, L);
    const data = await flateRgb(ctx.getImageData(0, 0, Wpx, h).data); // compressed in a worker
    c.width = c.height = 0;
    images.push({ x: 0, y: (top / Hpx) * pt.h, w: pt.w, h: (h / Hpx) * pt.h, width: Wpx, height: h, kind: "rgb-flate", data });
    progress(W_CHROME * Math.min(1, (y0 + bandH) / Hpx));
    await nextTask();
  }

  // 2) The rendered images, as JPEG strips on top of the page.
  const place = async (rect: Rect, render: (w: number, h: number, onStrip: (c: HTMLCanvasElement, y: number, h: number) => Promise<void>, onProgress: (d: number, n: number) => void) => Promise<void>, p0: number, pw: number) => {
    const w = Math.max(16, Math.round(rect.w * k)), hpx = Math.max(16, Math.round(rect.h * k));
    let prevRow: ImageData | null = null;
    await render(w, hpx, async (canvas, y, h) => {
      let src = canvas, top = y;
      if (prevRow) {
        // One row of overlap with the strip above: no hairline between strips.
        src = document.createElement("canvas");
        src.width = w;
        src.height = h + 1;
        const sctx = src.getContext("2d")!;
        sctx.putImageData(prevRow, 0, 0);
        sctx.drawImage(canvas, 0, 1);
        top = y - 1;
      }
      prevRow = canvas.getContext("2d")!.getImageData(0, h - 1, w, 1);
      const bytes = new Uint8Array(await (await toBlob(src, "image/jpeg", 0.9)).arrayBuffer());
      images.push({
        x: rect.x * PT_PER_MM, y: (rect.y + (top / hpx) * rect.h) * PT_PER_MM,
        w: rect.w * PT_PER_MM, h: ((src.height / hpx) * rect.h) * PT_PER_MM,
        width: w, height: src.height, kind: "jpeg", data: bytes,
      });
      if (src !== canvas) src.width = src.height = 0;
    }, (d, n) => progress(p0 + pw * (d / n)));
  };

  // Overlay scale on paper: legend text about 2.4 mm tall at A3.
  const s = (2.4 * L.u * k) / 11.5;
  const arrow = (cam: { northDir: THREE.Vector3; target: THREE.Vector3; arrowLength: number }, w: number) =>
    (ctx: CanvasRenderingContext2D, project: (p: THREE.Vector3) => { x: number; y: number }) => {
      const a = project(cam.target), b = project(cam.target.clone().addScaledVector(cam.northDir, cam.arrowLength));
      const size = 9 * L.u * k;
      const m = 3 * L.u * k;
      if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-6) drawNorthArrow(ctx, job.rtl ? m + size / 2 : w - m - size / 2, m + size / 2, size, Math.atan2(b.x - a.x, -(b.y - a.y)), job.text.north);
    };

  const main = job.main;
  await place(L.view, (w, h, onStrip, onProgress) => renderView(env, {
    width: w, height: h, showGrid: main.showGrid, showSunPath: main.showSunPath, results: main.results,
    background: main.background, overlay: arrow(main, w), signal: job.signal, onProgress, onStrip,
  }), W_CHROME, W_VIEW);

  if (job.map && L.map) {
    const map = job.map;
    const rect = L.map;
    const cam: ExportCamera = map.camera;
    await place(rect, (w, h, onStrip, onProgress) => renderView(env, {
      width: w, height: h, camera: cam, showGrid: false, showSunPath: false, results: map.results, background: "white",
      overlay: (ctx, project) => {
        arrow(map, w)(ctx, project);
        const ls = legendSize(ctx, map.legend, s);
        const m = 3 * L.u * k;
        drawLegend(ctx, map.legend, job.rtl ? m : w - m - ls.w, h - m - ls.h, s, job.rtl);
      },
      signal: job.signal, onProgress, onStrip,
    }), W_CHROME + W_VIEW, W_MAP);
  }

  // 3) The PDF file.
  const chunks = buildPdfChunks({
    width: pt.w, height: pt.h, images, lang: job.lang, producer: job.producer,
    title: `${job.text.projectName} – ${job.text.sheetTitle}`.replace(/[\u2066-\u2069]/g, ""),
  });
  progress(1);
  return new Blob(chunks as BlobPart[], { type: "application/pdf" });
}
