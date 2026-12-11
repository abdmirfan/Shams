/**
 * Site-analysis booklet: the multi-page PDF writer, credits, and a render smoke test of every
 * page in both languages and paper sizes on a recording canvas (Node has no canvas; the real
 * browser check is the Playwright run described in the booklet's report).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeBooklet } from "../src/architect/booklet/compute";
import { guidelineText, langFor } from "../src/architect/booklet/format";
import { buildBookChunks } from "../src/architect/booklet/pdf";
import { concatChunks } from "../src/export/pdf";
import { paginateGuidelines, planPages, type PageEnv } from "../src/architect/booklet/pages";
import { creditsFor, bookletFileName } from "../src/architect/booklet/build";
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
      const pages = planPages(paginateGuidelines(g, L, B, W, H));
      expect(pages.length).toBeGreaterThanOrEqual(8);
      pages.forEach((p, i) => {
        const env: PageEnv = { g, W, H, L, data: B, src, meta: { project: "P", author: "A", university: "U", date: "2026-12-11", city: code === "ar" ? "بغداد" : "Baghdad", credits: creditsFor(B, null) }, page: i + 1, total: pages.length };
        for (const step of p.steps) step(env);
      });
      const all = log.join("\n");
      for (const t of [L.S.tempTitle, L.S.windTitle, L.S.radTitle, L.S.psyTitle, L.S.mahTitle, L.S.guideTitle, L.S.creditsTitle]) expect(all).toContain(t);
      expect(all).not.toMatch(/\{\w+\}|NaN|undefined|Infinity/);
      // Every guideline title is printed, and the shamal line on the wind page.
      for (const gl of B.guidelines) expect(all).toContain(guidelineText(L, gl).title);
      expect(all).toContain(L.S.shamalLine.split("{")[0]);
    });
  }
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
