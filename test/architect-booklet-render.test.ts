/**
 * Site-analysis booklet: the multi-page PDF writer, credits, and a render smoke test of every
 * page in both languages and paper sizes on a recording canvas (Node has no canvas; the real
 * browser check is the Playwright run described in the booklet's report).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { computeBooklet } from "../src/architect/booklet/compute";
import { guidelineText, langFor } from "../src/architect/booklet/format";
import { buildBookChunks } from "../src/architect/booklet/pdf";
import { concatChunks } from "../src/export/pdf";
import { paginateGuidelines, placeBlocks, planPages, type PageEnv } from "../src/architect/booklet/pages";
import { creditsFor, bookletFileName, drawBook } from "../src/architect/booklet/build";
import { BookletClient } from "../src/architect/booklet/client";
import { parseEpw } from "../src/climate/epw";
import type { ClimateSource } from "../src/climate/builtin";

const root = join(__dirname, "..");
const BAGHDAD = readFileSync(join(root, "data/epw/2026.2d/IRQ_Baghdad_ERA5-Shams_2026.2d.epw"), "utf8");
const { data: B, epw: E } = computeBooklet(BAGHDAD);

describe("credits and file name", () => {
  it("credits: ERA5 always, SARAH for the satellite release, CMIP6 with a future file", () => {
    expect(B.era5).toBe(true);
    expect(B.satellite).toBe(true);
    const c = creditsFor(B, null).map((x) => x.text).join(" ");
    expect(c).toMatch(/Copernicus/);
    expect(c).toMatch(/EUMETSAT/);
    expect(c).not.toMatch(/CMIP6/);
    expect(creditsFor(B, "SSP2-4.5 2050s").map((x) => x.text).join(" ")).toMatch(/CMIP6/);
    expect(creditsFor(B, null).every((x) => x.rtl === false)).toBe(true);
  });
  it("file name", () => {
    expect(bookletFileName("baghdad", "A4", "ar")).toBe("Noor-site-booklet-baghdad-A4-ar.pdf");
    // Audit BK-10: the project's name keeps the booklets of several schemes apart (any script).
    expect(bookletFileName("baghdad", "A3", "en", "02_baghdad courtyard/row house")).toBe("Noor-site-booklet-02_baghdad-courtyard-row-house-baghdad-A3-en.pdf");
    expect(bookletFileName("baghdad", "A4", "ar", "  بيت الفناء ")).toBe("Noor-site-booklet-بيت-الفناء-baghdad-A4-ar.pdf");
    expect(bookletFileName("baghdad", "A4", "en", "///")).toBe("Noor-site-booklet-baghdad-A4-en.pdf");
  });
});

// ------------------------------------------------------------------ PDF writer

describe("multi-page PDF", () => {
  it("writes a page tree, one content stream per page and a correct xref", () => {
    const img = { x: 0, y: 0, w: 100, h: 50, width: 2, height: 1, kind: "rgb-flate" as const, data: new Uint8Array([120, 156, 99, 0, 0, 0, 1, 0, 1]) };
    const bytes = concatChunks(buildBookChunks({ pages: [{ width: 595, height: 842, images: [img] }, { width: 595, height: 842, images: [img, img] }], title: "كرّاسة", lang: "ar", date: new Date(0) }));
    const text = new TextDecoder("latin1").decode(bytes);
    expect(text.startsWith("%PDF-1.7")).toBe(true);
    expect(text).toMatch(/\/Type \/Pages \/Kids \[4 0 R 7 0 R\] \/Count 2/);
    expect((text.match(/\/Type \/Page /g) ?? []).length).toBe(2);
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe("xref");
    const entries = text.slice(xref).split("\n").slice(3).filter((l) => / n $/.test(l)).map((l) => Number(l.slice(0, 10)));
    entries.forEach((off, i) => expect(text.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    expect(text).toMatch(/\/Title <FEFF/);
  });
});

// ------------------------------------------------------------------ render smoke test

/** A canvas context that records text and accepts every call (Node has no canvas). */
function fakeContext(log: string[]) {
  const state: Record<string, unknown> = { font: "10px sans-serif", direction: "ltr", textAlign: "start" };
  const size = () => Number(/([\d.]+)px/.exec(String(state.font))?.[1] ?? 10);
  return new Proxy({}, {
    get(_t, k: string) {
      if (k === "measureText") return (s: string) => ({ width: s.length * size() * 0.5 });
      if (k === "fillText") return (s: string) => { log.push(s); };
      if (k === "getImageData") return (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) });
      if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} });
      if (k in state) return state[k];
      return () => undefined;
    },
    set(_t, k: string, v) { state[k] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
}

describe("render smoke test: every page, both languages, A4 and A3", () => {
  const src: ClimateSource = { data: E, label: B.label, credit: "" };
  for (const code of ["en", "ar"] as const) for (const [paper, W, H] of [["A4", 210, 297], ["A3", 420, 297]] as const) {
    it(`${code} ${paper}`, () => {
      const L = langFor(code);
      const log: string[] = [];
      const g = fakeContext(log);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const pages = planPages(paginateGuidelines(g, L, B, W, H));
      expect(pages.length).toBeGreaterThanOrEqual(8);
      // The psychrometric chart is the app's shared chart (src/climate/charts), drawn offscreen: its own labels go to another log.
      const chartLog: string[] = [];
      const offscreen = (w: number, h: number) => ({ canvas: { width: w, height: h } as unknown as HTMLCanvasElement, g: fakeContext(chartLog) });
      pages.forEach((p, i) => {
        const env: PageEnv = { g, W, H, L, data: B, src, meta: { project: "P", author: "A", university: "U", date: "2026-12-11", city: code === "ar" ? "بغداد" : "Baghdad", credits: creditsFor(B, null) }, page: i + 1, total: pages.length, pxPerMm: 4, offscreen, cache: new Map() };
        for (const step of p.steps) step(env);
      });
      const all = log.join("\n");
      for (const t of [L.S.tempTitle, L.S.windTitle, L.S.radTitle, L.S.psyTitle, L.S.mahTitle, L.S.guideTitle, L.S.creditsTitle]) expect(all).toContain(t);
      expect(all).not.toMatch(/\{\w+\}|NaN|undefined|Infinity/);
      expect(warn).not.toHaveBeenCalled(); // the credits page fits (N7)
      warn.mockRestore();
      // Every guideline title is printed, and the shamal line on the wind page.
      for (const gl of B.guidelines) expect(all).toContain(guidelineText(L, gl).title);
      expect(all).toContain(L.S.shamalLine.split("{")[0]);
      // The credits page says the pages are images (no text layer).
      expect(all).toContain(L.S.rasterNote.split(" ").slice(0, 3).join(" "));
      // S4: in Arabic, every Western number drawn inside Arabic text sits in an isolate
      // (indicator codes such as A1 are a left-to-right run already; a line holding only a number needs none).
      if (code === "ar") for (const s of log) {
        if (!/[\u0600-\u06ff]/.test(s)) continue;
        const outside = s.replace(/[⁦⁧⁨][^⁩]*(⁩|$)/g, "");
        expect(outside, s).not.toMatch(/(?<![A-Za-z\d])\d/);
        // Units and comparisons stay in the number's run ("° 44م", mirrored "<" before).
        expect(outside.replace(/°م/g, ""), s).not.toMatch(/[<>≤≥°×]/); // a bare unit (column header) is fine
      }
    });
  }
});

describe("guideline pages use the page's own two-column placement (N6)", () => {
  it("placeBlocks: overflowing the last column means the page holds too many blocks", () => {
    expect(placeBlocks([0.3, 0.3, 0.9, 0.4], 1, 2)).toBeNull(); // fits a 2 × column cap, but not the columns
    expect(placeBlocks([0.3, 0.3, 0.9], 1, 2)).toEqual([0, 0, 1]);
    expect(placeBlocks([0.5, 0.5], 1, 1)).toEqual([0, 0]);
    expect(placeBlocks([1.4], 1, 1)).toEqual([0]); // a lone over-tall block still gets a page
  });
  it("every guideline appears once, in order, on A4 and A3", () => {
    for (const [W, H] of [[210, 297], [420, 297]] as const) for (const code of ["en", "ar"] as const) {
      const pages = paginateGuidelines(fakeContext([]), langFor(code), B, W, H);
      expect(pages.flat().map((b) => b.title)).toEqual(B.guidelines.map((g) => guidelineText(langFor(code), g).title));
    }
  });
});

describe("A3 at 300 DPI: bands, sizes and the chart cache (S10, S11)", () => {
  it("every page in bands of ≤ 3 Mpx, the psychrometric chart drawn once per page", async () => {
    const plain: { w: number; h: number }[] = [];
    let bandCanvases = 0;
    const doc = {
      createElement: () => {
        const c = { width: 0, height: 0, getContext: (_k: string, o?: { willReadFrequently?: boolean }) => {
          if (o?.willReadFrequently) bandCanvases++; else plain.push({ w: c.width, h: c.height });
          return fakeContext([]);
        } };
        return c;
      },
    };
    const had = "document" in globalThis;
    const old = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = doc;
    try {
      const pxPerMm = 300 / 25.4;
      const Wpx = Math.round(420 * pxPerMm), Hpx = Math.round(297 * pxPerMm);
      const bands: { page: number; top: number; w: number; h: number }[] = [];
      const meta = { project: "P", author: "A", university: "U", date: "2026-12-11", city: "Baghdad", credits: creditsFor(B, null) };
      const n = await drawBook({ data: B, epw: E }, {
        paper: "A3", lang: "ar", meta, pxPerMm,
        onBand: async (canvas, top, page) => { bands.push({ page, top, w: canvas.width, h: canvas.height }); },
      });
      expect(n).toBeGreaterThanOrEqual(8);
      expect([Wpx, Hpx]).toEqual([4961, 3508]);
      const bandH = Math.floor(3e6 / Wpx);
      const perPage = Math.ceil(Hpx / bandH);
      expect(bands.length).toBe(n * perPage);
      expect(bandCanvases).toBe(bands.length);
      for (const b of bands) {
        expect(b.w).toBe(Wpx);
        expect(b.w * b.h).toBeLessThanOrEqual(3e6 + Wpx); // one row of overlap
      }
      // Each page's bands cover it with no gap.
      for (let p = 0; p < n; p++) {
        const mine = bands.filter((b) => b.page === p);
        let bottom = 0;
        for (const b of mine) { expect(b.top).toBeLessThanOrEqual(bottom); bottom = b.top + b.h; }
        expect(bottom).toBe(Hpx);
      }
      // One measuring context, then one offscreen chart for the psychrometric page (not one per band).
      const charts = plain.slice(1);
      expect(charts.length).toBe(1);
      expect(charts[0].w * charts[0].h).toBeLessThanOrEqual(8e6 + 1e4);
    } finally {
      if (had) (globalThis as { document?: unknown }).document = old; else delete (globalThis as { document?: unknown }).document;
    }
  });
});

describe("worker client and the UI-thread rule", () => {
  it("in Node (no Worker) the client computes in place, same numbers", async () => {
    const r = await new BookletClient().compute(BAGHDAD);
    expect(r.data.mahoney.totals).toEqual(B.mahoney.totals);
    expect(r.epw.dryBulb.length).toBe(8760);
  });
  it("cancel rejects the pending job", async () => {
    const c = new BookletClient();
    const p = c.compute(BAGHDAD);
    c.cancel();
    await expect(p).rejects.toThrow("cancelled");
  });
  it("the UI-thread modules never call the heavy compute", () => {
    for (const f of ["panel.ts", "build.ts", "pages.ts", "module.ts", "client.ts"]) {
      const src = readFileSync(join(root, "src/architect/booklet", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      for (const fn of ["computeBooklet", "computeFromData", "cumulativeSky", "givoniHours", "givoniZoneMask", "parseEpw", "facadeRadiation", "shadingDesign"]) {
        const calls = [...src.matchAll(new RegExp(`(?<![\\w.])${fn}\\s*\\(`, "g"))];
        // client.ts calls computeBooklet only in its no-Worker (Node) branch, through a dynamic import.
        if (f === "client.ts" && fn === "computeBooklet") { expect(src).toMatch(/typeof Worker === "undefined"/); continue; }
        expect(calls.length, `${f}: ${fn}`).toBe(0);
      }
    }
  });
  it("another city: Sulaymaniyah (cooler, wetter) gives a different, consistent booklet", () => {
    const { data } = computeBooklet(readFileSync(join(root, "data/epw/2026.2d/IRQ_Sulaymaniyah_ERA5-Shams_2026.2d.epw"), "utf8"));
    expect(data.mahoney.recs).not.toContain(2); // A3 = 6 → east-west orientation, not courtyard
    expect(data.extremes.h45).toBe(0);
    expect(data.guidelines.map((g) => g.id)).not.toContain("courtyard");
    expect(parseEpw).toBeTypeOf("function");
  });
});

// Audit 2026-12-18 BK-4 / BK-10: the contents list named the hidden energy page; the intro said
// "needs no 3D model" with a model open.
describe("booklet panel text", () => {
  class FakeEl {
    children: (FakeEl | string)[] = [];
    attrs: Record<string, string> = {};
    className = "";
    constructor(public tag: string) {}
    get firstChild() { return this.children[0] ?? null; }
    append(...c: (FakeEl | string)[]) { this.children.push(...c); }
    removeChild(c: FakeEl | string) { this.children.splice(this.children.indexOf(c), 1); }
    setAttribute(k: string, v: string) { this.attrs[k] = v; }
    addEventListener() {}
    get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  }
  it("lists the energy page only when the app gives one; the intro follows the model", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t), documentElement: { lang: "en", dir: "ltr" } });
    const { BookletPanel } = await import("../src/architect/booklet/panel");
    const { EN } = await import("../src/architect/booklet/strings");
    const { EN: EEN } = await import("../src/architect/booklet/energy-strings");
    const base = {
      climateText: async () => null, site: () => ({ id: "baghdad", name: { en: "Baghdad", ar: "بغداد" } }), climateKey: () => "k",
      future: () => null, save: async () => null,
    };
    const building = { hasModel: () => true, run: async () => { throw new Error("x"); }, render: async () => null };
    const text = (deps: object) => { const p = new BookletPanel(deps as never); const r = new FakeEl("div"); p.renderPanel(r as never); const t = r.textContent; p.dispose(); return t; };
    const hidden = text({ ...base, building });
    expect(hidden).not.toContain(EEN.title);
    expect(hidden).toContain(EN.introModel);
    expect(text({ ...base, building: { ...building, energy: async () => ({}) } })).toContain(EEN.title);
    const none = text(base);
    expect(none).toContain(EN.intro);
    expect(none).not.toMatch(/needs no 3D model/);
    expect(EN.contents).not.toMatch(/8/);
    vi.unstubAllGlobals();
  });
});
