/**
 * Makes the booklet PDF: numbers in the worker (client.ts), then each page drawn on a canvas in
 * short steps with a yield between them, read back in bands and compressed in the export
 * encoder's worker (flateRgb), and written as a multi-page PDF (pdf.ts). Cancel with the signal.
 *
 * UI-thread budget: the longest steps are one page's drawing (the psychrometric chart with its
 * 8760 points is the heaviest, measured in the browser check) and one band read-back
 * (getImageData of ≤ 3 Mpx). The Givoni zone mask (~50 ms, cached per file) gets its own step.
 */
import type { ClimateSource } from "../../climate/builtin";
import { flateRgb } from "../../export/encoder";
import { paperMm, paperPt } from "../../export/paper";
import type { PdfImage } from "../../export/pdf";
import { CMIP6_ACKNOWLEDGEMENT, CMIP6_CREDIT, ERA5_CITATION, ERA5_CREDIT, SARAH_CREDIT, APP_VERSION } from "../../export/credits";
import { BookletClient, type BookletResult } from "./client";
import type { BookletData } from "./compute";
import { langFor } from "./format";
import { buildBookChunks, type PdfPage } from "./pdf";
import { buildingGuideNote, paginateGuidelines, planPages, type BookMeta, type PageEnv } from "./pages";
import { buildingCover, radPage, skyPage, solarPage, sunPage, windPage, type BuildingPageData } from "./building-pages";
import { energyPage } from "./energy-page";
import type { BookletEnergy } from "./energy";

export interface BuildOptions {
  text: string;
  paper: "A4" | "A3";
  dpi: number;
  lang: "en" | "ar";
  meta: Omit<BookMeta, "credits">;
  signal?: AbortSignal;
  /** Stage text and fraction 0..1. */
  onProgress?: (stage: string, fraction: number) => void;
  client?: BookletClient;
  /** The building study and its pictures (none: the climate booklet without a model). */
  bld?: BuildingPageData;
  /** The booklet's numbers when already computed (client.compute of the same text). */
  result?: BookletResult;
  /** The energy study for the energy page (absent: no energy page). */
  energy?: BookletEnergy | null;
}

export const nextTask = () => new Promise<void>((r) => setTimeout(r, 0));
export class AbortedError extends Error {
  constructor() { super("cancelled"); this.name = "AbortError"; }
}

/** The data credits printed on the last page (licence texts stay in English in both languages). */
export function creditsFor(data: BookletData, future: string | null | undefined): BookMeta["credits"] {
  const out: BookMeta["credits"] = [];
  if (data.era5) out.push({ text: `${ERA5_CREDIT} ${ERA5_CITATION}`, rtl: false });
  if (data.satellite) out.push({ text: SARAH_CREDIT, rtl: false });
  if (future) out.push({ text: CMIP6_CREDIT, rtl: false }, { text: CMIP6_ACKNOWLEDGEMENT, rtl: false });
  return out;
}

export function pageSize(paper: "A4" | "A3") {
  const orientation = paper === "A4" ? "portrait" : "landscape";
  return { mm: paperMm(paper, orientation), pt: paperPt(paper, orientation) };
}

/**
 * File name of a booklet: the project's name (letters and digits of any script, other runs as one
 * "-", at most 60 characters) when it has one, so the booklets of several schemes do not overwrite
 * each other, then the site, paper and language.
 */
export function bookletFileName(city: string, paper: string, lang: string, project = ""): string {
  const safe = city.normalize("NFKD").replace(/[^\w-]+/g, "") || "site";
  const proj = project.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}_]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return `Noor-site-booklet-${proj ? `${proj}-` : ""}${safe}-${paper}-${lang}.pdf`;
}

/**
 * Draws every page, band by band: each band is a canvas of at most `bandPx` pixels (default
 * 3 Mpx) on which all of the page's steps are drawn with that band's offset, a yield after each
 * step. A whole A3 page at 300 DPI (17 Mpx) is never one canvas, so neither its fills nor its
 * read-back block the UI thread. `onBand` gets each band (canvas, top row, page index, page count).
 */
export async function drawBook(res: BookletResult, o: {
  paper: "A4" | "A3"; lang: "en" | "ar"; meta: BookMeta; pxPerMm: number; signal?: AbortSignal; bandPx?: number;
  bld?: BuildingPageData; energy?: BookletEnergy | null;
  onBand: (canvas: HTMLCanvasElement, top: number, page: number, total: number, pageHeightPx: number) => Promise<void>;
}): Promise<number> {
  const L = langFor(o.lang);
  const { mm } = pageSize(o.paper);
  const src: ClimateSource = { data: res.epw, label: res.data.label, credit: "" };
  const measure = document.createElement("canvas").getContext("2d")!;
  const pages = planPages(paginateGuidelines(measure, L, res.data, mm.w, mm.h, buildingGuideNote(L, res.data, o.bld)), {
    building: o.bld ? [buildingCover(), sunPage(), radPage(), skyPage(), windPage(), solarPage(o.energy)] : undefined,
    energy: o.bld && o.energy ? energyPage(o.energy) : null,
  });
  const Wpx = Math.round(mm.w * o.pxPerMm), Hpx = Math.round(mm.h * o.pxPerMm);
  const bandH = Math.max(32, Math.min(Hpx, Math.floor((o.bandPx ?? 3e6) / Wpx)));
  const offscreen = (w: number, h: number) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return { canvas: c, g: c.getContext("2d")! };
  };
  for (let i = 0; i < pages.length; i++) {
    const cache = new Map<string, unknown>();
    for (let y0 = 0; y0 < Hpx; y0 += bandH) {
      // One row of overlap with the band above: no hairline between bands in PDF viewers.
      const top = y0 > 0 ? y0 - 1 : 0;
      const h = Math.min(bandH, Hpx - y0) + (y0 - top);
      const canvas = document.createElement("canvas");
      canvas.width = Wpx;
      canvas.height = h;
      const g = canvas.getContext("2d", { willReadFrequently: true })!;
      const env: PageEnv = { g, W: mm.w, H: mm.h, L, data: res.data, src, meta: o.meta, page: i + 1, total: pages.length, pxPerMm: o.pxPerMm, offscreen, cache, bld: o.bld };
      for (const step of pages[i].steps) {
        if (o.signal?.aborted) throw new AbortedError();
        g.setTransform(o.pxPerMm, 0, 0, o.pxPerMm, 0, -top);
        g.save();
        step(env);
        g.restore();
        await nextTask();
      }
      await o.onBand(canvas, top, i, pages.length, Hpx);
    }
    // Free the cached canvases' pixels now (duck-typed: no DOM classes in tests).
    for (const v of cache.values()) if (v && typeof v === "object" && "width" in v && "height" in v) (v as HTMLCanvasElement).width = (v as HTMLCanvasElement).height = 0;
  }
  return pages.length;
}

export async function buildBooklet(o: BuildOptions): Promise<{ blob: Blob; data: BookletData; pages: number }> {
  const L = langFor(o.lang);
  const P = (stage: string, f: number) => o.onProgress?.(stage, Math.min(1, f));
  const client = o.client ?? new BookletClient();
  const abort = () => client.cancel();
  o.signal?.addEventListener("abort", abort);
  try {
    P(L.S.stages.compute, 0.02);
    const res = o.result ?? await client.compute(o.text);
    if (o.signal?.aborted) throw new AbortedError();
    P(L.S.stages.compute, 0.15);
    const meta: BookMeta = { ...o.meta, credits: creditsFor(res.data, o.meta.future) };
    const { pt } = pageSize(o.paper);
    const k = o.dpi / 25.4;
    const pdfPages: PdfPage[] = [];
    let images: PdfImage[] = [];
    const n = await drawBook(res, {
      paper: o.paper, lang: o.lang, meta, pxPerMm: k, signal: o.signal, bld: o.bld, energy: o.energy,
      onBand: async (canvas, top, i, total, Hpx) => {
        P(L.S.stages.page.replace("{n}", String(i + 1)).replace("{total}", String(total)), 0.15 + (0.8 * (i + top / Hpx)) / total);
        const Wpx = canvas.width, h = canvas.height;
        const data = await flateRgb(canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, Wpx, h).data);
        canvas.width = canvas.height = 0;
        images.push({ x: 0, y: (top / Hpx) * pt.h, w: pt.w, h: (h / Hpx) * pt.h, width: Wpx, height: h, kind: "rgb-flate", data });
        if (top + h >= Hpx) { pdfPages.push({ width: pt.w, height: pt.h, images }); images = []; }
        await nextTask();
      },
    });
    P(L.S.stages.pdf, 0.97);
    const title = `${L.S.title} – ${o.meta.project || o.meta.city}`.replace(/[⁦-⁩]/g, "");
    const chunks = buildBookChunks({ pages: pdfPages, title, lang: o.lang, producer: `Noor ${APP_VERSION}` });
    P(L.S.stages.pdf, 1);
    return { blob: new Blob(chunks as BlobPart[], { type: "application/pdf" }), data: res.data, pages: n };
  } finally {
    o.signal?.removeEventListener("abort", abort);
    if (!o.client) client.dispose();
  }
}
