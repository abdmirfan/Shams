/**
 * Export sizes: paper sizes, DPI -> pixels and points, resolution presets,
 * size limits and a rough file-size estimate shown before exporting.
 * Pure functions (no DOM), unit-tested in test/export.test.ts.
 */

export type Paper = "A4" | "A3" | "A2" | "A1" | "B1";
export type Orientation = "portrait" | "landscape";
export type ExportFormat = "png" | "jpeg" | "pdf" | "csv";

export const PAPERS: Paper[] = ["A4", "A3", "A2", "A1"];
export const DPIS = [150, 300, 600] as const;
export type Dpi = (typeof DPIS)[number];

/** ISO 216 sizes in millimetres, portrait (width, height). */
export const PAPER_MM: Record<Paper, [number, number]> = {
  A4: [210, 297],
  A3: [297, 420],
  A2: [420, 594],
  A1: [594, 841],
  /** ISO 216 B1 (common for architecture boards). */
  B1: [707, 1000],
};

export const MM_PER_INCH = 25.4;
export const PT_PER_INCH = 72;

/** Paper size in mm for an orientation. */
export function paperMm(paper: Paper, orientation: Orientation): { w: number; h: number } {
  const [a, b] = PAPER_MM[paper];
  return orientation === "portrait" ? { w: a, h: b } : { w: b, h: a };
}

/** Millimetres to whole pixels at a DPI (rounded to the nearest pixel, as print drivers do). */
export const mmToPx = (mm: number, dpi: number) => Math.round((mm / MM_PER_INCH) * dpi);
/** Millimetres to PDF points (1/72 inch). */
export const mmToPt = (mm: number) => (mm / MM_PER_INCH) * PT_PER_INCH;

/** Paper size in pixels at a DPI, e.g. A3 landscape at 300 DPI = 4961 x 3508. */
export function paperPx(paper: Paper, dpi: number, orientation: Orientation): { w: number; h: number } {
  const mm = paperMm(paper, orientation);
  return { w: mmToPx(mm.w, dpi), h: mmToPx(mm.h, dpi) };
}

/** Pixels above which a saved size choice is not carried into the next session (about 100 megapixels). */
export const REMEMBER_MAX_PIXELS = 100e6;

interface RememberedSize {
  preset: string; paper: Paper; dpi: number; orientation: Orientation; customW: number; customH: number;
  pdfPaper: Paper; pdfDpi: number; pdfOrientation: Orientation;
}
/**
 * Saved export sizes come back as they were, except a huge one: an A1 at 600 DPI left selected would make
 * the next click on Export start a 280-megapixel render. Such a choice returns to the default (Screen 2x;
 * sheet A3 at 300 DPI) when the app starts.
 */
export function limitRememberedSize<T extends RememberedSize>(s: T, defaults: RememberedSize): T {
  const out = { ...s };
  const px = (w: number, h: number) => w * h;
  const print = paperPx(s.paper, s.dpi, s.orientation);
  if (px(print.w, print.h) > REMEMBER_MAX_PIXELS) {
    out.paper = defaults.paper; out.dpi = defaults.dpi; out.orientation = defaults.orientation;
    if (s.preset === "print") out.preset = defaults.preset;
  }
  if (px(s.customW, s.customH) > REMEMBER_MAX_PIXELS) {
    out.customW = defaults.customW; out.customH = defaults.customH;
    if (s.preset === "custom") out.preset = defaults.preset;
  }
  const sheet = paperPx(s.pdfPaper, s.pdfDpi, s.pdfOrientation);
  if (px(sheet.w, sheet.h) > REMEMBER_MAX_PIXELS) { out.pdfPaper = defaults.pdfPaper; out.pdfDpi = defaults.pdfDpi; out.pdfOrientation = defaults.pdfOrientation; }
  return out;
}

/** Paper size in PDF points, e.g. A3 landscape = 1190.55 x 841.89 pt. */
export function paperPt(paper: Paper, orientation: Orientation): { w: number; h: number } {
  const mm = paperMm(paper, orientation);
  return { w: mmToPt(mm.w), h: mmToPt(mm.h) };
}

export type SizePreset =
  | { kind: "screen"; factor: 1 | 2 | 4 }
  | { kind: "print"; paper: Paper; dpi: number; orientation: Orientation }
  | { kind: "custom"; w: number; h: number };

/**
 * Output pixel size for a preset. Screen = what the viewport draws now
 * (CSS size x device pixel ratio, capped at 2 like the renderer); 2x and 4x
 * are multiples of the viewport's CSS size.
 */
export function resolveSize(p: SizePreset, screenCss: { w: number; h: number }, dpr = 1): { w: number; h: number } {
  if (p.kind === "screen") {
    const f = p.factor === 1 ? Math.min(Math.max(dpr, 1), 2) : p.factor;
    return { w: Math.max(1, Math.round(screenCss.w * f)), h: Math.max(1, Math.round(screenCss.h * f)) };
  }
  if (p.kind === "print") return paperPx(p.paper, p.dpi, p.orientation);
  return { w: Math.max(1, Math.round(p.w)), h: Math.max(1, Math.round(p.h)) };
}

/**
 * Size limits. PNG and PDF are written in strips, so only time limits them;
 * JPEG is encoded by the browser from one canvas, which WebView2/Chromium
 * caps at 32,767 px a side and 268 million pixels.
 */
export const LIMITS = {
  png: { side: 32_000, area: 300e6 },
  jpeg: { side: 16_384, area: 150e6 },
  pdf: { side: 32_000, area: 300e6 },
  csv: { side: Infinity, area: Infinity },
} as const;

export function sizeProblem(format: ExportFormat, w: number, h: number): "tooSmall" | "tooLarge" | null {
  if (!(w >= 16 && h >= 16)) return "tooSmall";
  const L = LIMITS[format];
  if (w > L.side || h > L.side || w * h > L.area) return "tooLarge";
  return null;
}

/**
 * Rough file size in bytes, shown as "about 12 MB" before exporting.
 * Rendered views carry +-1 step of dither noise, which PNG cannot compress
 * well; transparent PNGs are mostly empty pixels. Calibrated on test exports.
 */
export function estimateBytes(
  format: ExportFormat,
  w: number,
  h: number,
  opts: { transparent?: boolean; cells?: number } = {},
): number {
  const px = w * h;
  switch (format) {
    case "png":
      return Math.round(px * (opts.transparent ? 0.15 : 2.2));
    case "jpeg":
      return Math.round(px * 0.3);
    case "pdf":
      // Page text bands compress to almost nothing; the 3D views (about 60 %
      // of the page) are JPEG strips. Measured: A3 at 300 DPI about 0.9 MB.
      return Math.round(px * 0.06);
    case "csv":
      return Math.round((opts.cells ?? 0) * 95 + 800);
  }
}

/** "1.2 MB", "850 KB". */
export function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`;
  return `${n} B`;
}
