/**
 * The analysis board (src/architect/booklet/board.ts): its layout on every paper, orientation and
 * language, with and without a building study (inside the sheet, no overlaps, no tiny panels), the
 * title block and its opt-out, the credits, and a render of every panel on a recording canvas that
 * follows the context's transforms, so each text is checked to stay inside its own panel.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { computeBooklet } from "../src/architect/booklet/compute";
import { langFor } from "../src/architect/booklet/format";
import { creditsFor } from "../src/architect/booklet/build";
import {
  boardFileName, boardImageMm, boardLayout, boardSize, drawBoard, justify, panelList, planBoard, portraitOrder, titleBlockRows,
  type BoardContent, type BoardOrientation, type BoardPaper,
} from "../src/architect/booklet/board";
import { AR as BAR, EN as BEN } from "../src/architect/booklet/board-strings";
import type { BookMeta, PageEnv, Rect } from "../src/architect/booklet/pages";
import { IMAGE_ASPECT } from "../src/architect/booklet/views";
import { bs } from "../src/architect/booklet/building-text";
import { runBuildingStudy, type BuildingStudy } from "../src/architect/booklet/building";
import { parseEpw } from "../src/climate/epw";
import type { ClimateSource } from "../src/climate/builtin";
import { fakePool } from "./urban/fakes";

const root = join(__dirname, "..");
const TEXT = readFileSync(join(root, "data/epw/2026.2d/IRQ_Baghdad_ERA5-Shams_2026.2d.epw"), "utf8");
const { data: D, epw: E } = computeBooklet(TEXT);
const PAPERS: BoardPaper[] = ["A2", "A1", "B1"];
const ORIENTS: BoardOrientation[] = ["portrait", "landscape"];

const meta = (code: "en" | "ar", o: Partial<BookMeta> = {}): BookMeta => ({
  project: "Courtyard house", author: "Sara Ali", university: "University of Technology", supervisors: "Dr. A. Karim", stage: "Concept",
  date: "2026-12-18", city: code === "ar" ? "بغداد" : "Baghdad", titleBlock: true, credits: creditsFor(D, null), ...o,
});

const inside = (a: Rect, b: Rect, tol = 1e-6) => a.x >= b.x - tol && a.y >= b.y - tol && a.x + a.w <= b.x + b.w + tol && a.y + a.h <= b.y + b.h + tol;
const overlap = (a: Rect, b: Rect) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-6;

describe("board layout", () => {
  const contents: [string, BoardContent][] = [
    ["climate", { model: false, pv: false, energy: false, guides: D.guidelines.length }],
    ["model", { model: true, pv: true, energy: false, guides: D.guidelines.length }],
    ["model + energy, no pv", { model: true, pv: false, energy: true, guides: D.guidelines.length }],
    ["model, no guidelines", { model: true, pv: true, energy: true, guides: 0 }],
  ];
  for (const paper of PAPERS) for (const orientation of ORIENTS) for (const rtl of [false, true]) for (const [name, c] of contents) {
    it(`${paper} ${orientation} ${rtl ? "ar" : "en"} ${name}: every panel inside the sheet, no overlaps, none tiny`, () => {
      const { mm } = boardSize(paper, orientation);
      const lay = boardLayout(mm.w, mm.h, c, { rtl });
      const sheet: Rect = { x: 0, y: 0, w: mm.w, h: mm.h };
      const inner: Rect = { x: lay.m, y: lay.m, w: mm.w - 2 * lay.m, h: mm.h - 2 * lay.m };
      expect(lay.panels.map((p) => p.id)).toEqual(portraitOrder(panelList(c), mm.w > mm.h));
      expect(inside(lay.header, inner)).toBe(true);
      expect(inside(lay.footer, inner)).toBe(true);
      expect(overlap(lay.header, lay.area) || overlap(lay.footer, lay.area)).toBe(false);
      for (const p of lay.panels) {
        expect(inside(p.rect, lay.area, 1e-6), `${p.id} ${JSON.stringify(p.rect)}`).toBe(true);
        expect(inside(p.rect, sheet)).toBe(true);
        // A panel is at least a tenth of the sheet's short side in both directions (60 mm on A1).
        expect(Math.min(p.rect.w, p.rect.h), p.id).toBeGreaterThan(0.1 * Math.min(mm.w, mm.h));
      }
      for (let i = 0; i < lay.panels.length; i++) for (let j = i + 1; j < lay.panels.length; j++) {
        expect(overlap(lay.panels[i].rect, lay.panels[j].rect), `${lay.panels[i].id} × ${lay.panels[j].id}`).toBe(false);
      }
      // No big hole: the panels and their gaps cover the panel area (rows are justified edge to edge).
      const area = lay.panels.reduce((a, p) => a + p.rect.w * p.rect.h, 0);
      expect(area / (lay.area.w * lay.area.h)).toBeGreaterThan(0.85);
      // Arabic mirrors the order: the first panel touches the right edge.
      const first = lay.panels[0].rect;
      if (rtl) expect(first.x + first.w).toBeCloseTo(lay.area.x + lay.area.w, 6); else expect(first.x).toBeCloseTo(lay.area.x, 6);
      // Sizes follow the sheet: about 4 mm labels on A1 (the booklet's 2.2 mm × s).
      if (paper === "A1") expect(2.2 * lay.s).toBeGreaterThanOrEqual(4);
      expect(lay.title * 0.7).toBeGreaterThanOrEqual(paper === "A2" ? 8 : 12); // cap height of the title
    });
  }

  it("justify: rows fill the width, a fixed-height item gets its own full-width row", () => {
    const A = { x: 10, y: 20, w: 300, h: 200 };
    const r = justify([{ aspect: 1.5 }, { aspect: 1 }, { aspect: 1 }, { aspect: 2 }, { aspect: 5, h: 40 }], A, 5, 3);
    expect(r[4]).toEqual({ x: 10, y: expect.any(Number), w: 300, h: 40 });
    expect(r[4].y + r[4].h).toBeCloseTo(220, 6);
    for (const x of r) expect(inside(x, A)).toBe(true);
  });

  it("picture sizes: maps at IMAGE_ASPECT, the hero at its own, larger on larger sheets", { timeout: 30_000 }, () => {
    const c = { pv: true, energy: false, guides: 11 };
    const a1 = boardImageMm(841, 594, "landscape", c), b1 = boardImageMm(1000, 707, "landscape", c), a2 = boardImageMm(594, 420, "landscape", c);
    expect(a1.map.w / a1.map.h).toBeCloseTo(IMAGE_ASPECT, 6);
    expect(a1.cover.w / a1.cover.h).toBeCloseTo(1.5, 6);
    expect(b1.map.w).toBeGreaterThan(a1.map.w);
    expect(a1.map.w).toBeGreaterThan(a2.map.w);
    expect(a2.map.w).toBeGreaterThan(25);
    // The orientation wins over the order of W and H.
    expect(boardImageMm(594, 841, "landscape", c)).toEqual(a1);
    // Left open, what the board holds is taken at its every likely value: never smaller.
    const any = boardImageMm(841, 594, "landscape");
    expect(any.map.w).toBeGreaterThanOrEqual(a1.map.w);
    expect(any.cover.w).toBeGreaterThanOrEqual(a1.cover.w);
  });

  it("file name", () => {
    expect(boardFileName("baghdad", "A1", "en")).toBe("Noor-analysis-board-baghdad-A1-en.pdf");
    expect(boardFileName("baghdad", "B1", "ar", " بيت الفناء ")).toBe("Noor-analysis-board-بيت-الفناء-baghdad-B1-ar.pdf");
  });
});

describe("title block", () => {
  it("every filled field, in order; empty ones left out; none when opted out", () => {
    const L = langFor("en");
    expect(titleBlockRows(L, meta("en"))).toEqual([
      ["Student", "Sara Ali"], ["Project", "Courtyard house"], ["University", "University of Technology"],
      ["Supervisors", "Dr. A. Karim"], ["Stage", "Concept"], ["Date", "2026-12-18"],
    ]);
    expect(titleBlockRows(L, meta("en", { supervisors: "", stage: "  ", university: "" })).map((r) => r[0])).toEqual(["Student", "Project", "Date"]);
    expect(titleBlockRows(L, meta("en", { titleBlock: false }))).toEqual([]);
    // titleBlock absent = shown (older settings).
    expect(titleBlockRows(L, meta("en", { titleBlock: undefined })).length).toBe(6);
    expect(titleBlockRows(langFor("ar"), meta("ar")).map((r) => r[0])).toEqual(Object.values(BAR.block));
  });
});

// ------------------------------------------------------------------ render

/** A recording context that follows translate/scale/rotate/setTransform and save/restore: text is logged at its sheet position (mm). */
function trackingContext(onText: (s: string, x: number, y: number, size: number) => void, pxPerMm = 1, onImage?: (img: unknown, w: number, h: number) => void) {
  const state: Record<string, unknown> = { font: "10px sans-serif", direction: "ltr", textAlign: "start" };
  let m = [1, 0, 0, 1, 0, 0];
  const stack: { m: number[]; font: unknown }[] = [];
  const mul = (a: number[], b: number[]) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const size = () => Number(/([\d.]+)px/.exec(String(state.font))?.[1] ?? 10);
  return new Proxy({}, {
    get(_t, k: string) {
      if (k === "measureText") return (s: string) => ({ width: s.length * size() * 0.5 });
      if (k === "fillText") return (s: string, x: number, y: number) => onText(s, (m[0] * x + m[2] * y + m[4]) / pxPerMm, (m[1] * x + m[3] * y + m[5]) / pxPerMm, size() * Math.hypot(m[0], m[1]) / pxPerMm);
      if (k === "drawImage") return (img: unknown, ...a: number[]) => {
        const [w, h] = a.length === 8 ? [a[6], a[7]] : a.length === 4 ? [a[2], a[3]] : [NaN, NaN];
        onImage?.(img, (w * Math.hypot(m[0], m[1])) / pxPerMm, (h * Math.hypot(m[2], m[3])) / pxPerMm);
      };
      if (k === "save") return () => stack.push({ m: [...m], font: state.font });
      if (k === "restore") return () => { const s = stack.pop(); if (s) { m = s.m; state.font = s.font; } };
      if (k === "translate") return (x: number, y: number) => { m = mul(m, [1, 0, 0, 1, x, y]); };
      if (k === "scale") return (x: number, y: number) => { m = mul(m, [x, 0, 0, y, 0, 0]); };
      if (k === "rotate") return (a: number) => { m = mul(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); };
      if (k === "setTransform") return (a: number, b: number, c: number, d: number, e: number, f: number) => { m = [a, b, c, d, e, f]; };
      if (k === "getImageData") return (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) });
      if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} });
      if (k in state) return state[k];
      return () => undefined;
    },
    set(_t, k: string, v) { state[k] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
}

describe("board render: every panel, both languages, every paper, with and without a model", () => {
  let box: BuildingStudy;
  it("runs the building study of a 10 m box", async () => {
    const g = new THREE.BoxGeometry(10, 10, 10).translate(0, 0, 5).toNonIndexed();
    const model = new THREE.Group();
    model.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial()));
    const epw = parseEpw(TEXT);
    box = await runBuildingStudy({ model, site: { lat: epw.location.lat, lon: epw.location.lon, tz: epw.location.tz }, north: 0, weather: epw, sceneRadius: 40, pool: fakePool(2) });
    expect(box.pv).toBeTruthy();
  }, 180_000);

  const src: ClimateSource = { data: E, label: D.label, credit: "" };
  for (const withModel of [true, false]) for (const code of ["en", "ar"] as const) for (const paper of PAPERS) for (const orientation of ORIENTS) {
    it(`${withModel ? "model" : "climate"} ${code} ${paper} ${orientation}`, () => {
      const L = langFor(code), Bd = code === "ar" ? BAR : BEN;
      const { mm } = boardSize(paper, orientation);
      const log: { s: string; x: number; y: number; size: number; step: number }[] = [];
      let step = -1;
      // Every picture drawn, by kind: map pictures, the hero (cover) picture.
      const mapImg = { kind: "map" } as unknown as HTMLCanvasElement, coverImg = { kind: "cover" } as unknown as HTMLCanvasElement, planImg = { kind: "plan" } as unknown as HTMLCanvasElement;
      const drawn: { kind: string; w: number; h: number }[] = [];
      const g = trackingContext((s, x, y, size) => log.push({ s, x, y, size, step }), 1, (img, w, h) => drawn.push({ kind: (img as { kind?: string }).kind ?? "?", w, h }));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const images = { maps: Object.fromEntries(["sunJun", "sunMar", "sunDec", "radSummer", "radWinter", "svf", "pv"].map((k) => [k, { sw: mapImg, ne: mapImg }])), cover: coverImg, plan: planImg, ghosted: true, north: { sw: 0.3, ne: -2 } } as never;
      const bld = withModel ? { study: box, images } : undefined;
      const M = meta(code);
      const { lay, steps } = planBoard(mm.w, mm.h, L, D, bld, null);
      const offscreen = (w: number, h: number) => ({ canvas: { width: w, height: h } as unknown as HTMLCanvasElement, g: trackingContext(() => {}) });
      const env: PageEnv = { g, W: mm.w, H: mm.h, L, data: D, src, meta: M, page: 1, total: 1, pxPerMm: 4, offscreen, cache: new Map(), bld };
      steps.forEach((st, i) => { step = i; g.setTransform(1, 0, 0, 1, 0, 0); g.save(); st(env); g.restore(); });
      expect(warn, JSON.stringify(warn.mock.calls)).not.toHaveBeenCalled();
      warn.mockRestore();
      if (withModel) {
        // No picture is drawn larger than the renderer was asked for (else it is upscaled and soft in print).
        const im = boardImageMm(mm.w, mm.h, orientation, { pv: !!box.pv, energy: false, guides: D.guidelines.length });
        const maps = drawn.filter((d) => d.kind === "map"), covers = drawn.filter((d) => d.kind === "cover");
        expect(maps.length).toBe(2 * 6); // sun ×2, radiation ×2, sky view, PV: two views each
        expect(covers.length).toBe(1);
        for (const d of maps) {
          expect(d.w, "map picture").toBeLessThanOrEqual(im.map.w + 1e-6);
          expect(d.h, "map picture").toBeLessThanOrEqual(im.map.h + 1e-6);
        }
        // The largest picture is the one asked for (no larger render than needed).
        expect(Math.max(...maps.map((d) => d.w))).toBeCloseTo(im.map.w, 6);
        expect(covers[0].w).toBeLessThanOrEqual(im.cover.w + 1e-6);
        expect(covers[0].h).toBeLessThanOrEqual(im.cover.h + 1e-6);
        // Pictures fill the sheet better than before (A1 portrait: 83 mm wide maps, A1 landscape: 47 mm).
        if (paper === "A1") expect(Math.min(...maps.map((d) => d.w))).toBeGreaterThan(orientation === "portrait" ? 75 : 60);
      }
      const all = log.map((l) => l.s).join("\n");
      expect(all).not.toMatch(/\{\w+\}|NaN|undefined|Infinity/);
      // Every panel heading, the title block, the ERA5 credit and Noor's version.
      for (const p of lay.panels) expect(all, p.id).toContain(Bd.panels[p.id]);
      for (const [, v] of titleBlockRows(L, M)) expect(all).toContain(v);
      expect(all).toMatch(/Copernicus Climate Change Service/);
      expect(all).toMatch(/Noor|نور/);
      // Each panel's text is drawn inside that panel (the step of a panel draws only that panel).
      const panelOfStep = new Map<number, Rect>(), idOfStep = new Map<number, string>();
      let k = 1; // step 0 is the header
      for (const p of lay.panels) { idOfStep.set(k, p.id); panelOfStep.set(k++, p.rect); }
      // Text stays on the sheet, inside the margins.
      for (const l of log) {
        const at = `${idOfStep.get(l.step) ?? l.step}: ${l.s}`;
        expect(l.x, at).toBeGreaterThanOrEqual(lay.m - 0.5);
        expect(l.x, at).toBeLessThanOrEqual(mm.w - lay.m + 0.5);
        expect(l.y, at).toBeGreaterThanOrEqual(lay.m - 0.5);
        expect(l.y, at).toBeLessThanOrEqual(mm.h - lay.m + 0.5);
      }
      for (const l of log) {
        const r = panelOfStep.get(l.step);
        if (!r) continue;
        const tol = 1.5 * lay.s;
        expect(l.x >= r.x - tol && l.x <= r.x + r.w + tol && l.y >= r.y - tol && l.y <= r.y + r.h + tol, `${l.s} @ ${l.x.toFixed(1)},${l.y.toFixed(1)} not in ${JSON.stringify(r)}`).toBe(true);
      }
      // The panel headings are about 3.6 × s mm; no text on the board below 3 mm on A1 and B1 (2.2 mm on A2; credits apart).
      const credits = new Set(M.credits.map((c) => c.text));
      const minSize = paper === "A2" ? 2.2 : 3;
      // (The façade rose's small "roof" word under its centre value is the booklet's; the tiles repeat the roof's figure.)
      const roof = bs(L).rose.roof;
      for (const l of log) if (l.step > 0 && l.step < steps.length - 1 && l.s.trim() && !credits.has(l.s) && l.s !== roof) expect(l.size, `${idOfStep.get(l.step)}: ${l.s}`).toBeGreaterThanOrEqual(minSize * 0.6);
      if (code === "ar") for (const { s } of log) {
        if (!/[\u0600-\u06ff]/.test(s)) continue;
        const outside = s.replace(/[\u2066\u2067\u2068][^\u2069]*(\u2069|$)/g, "");
        expect(outside, s).not.toMatch(/(?<![A-Za-z\d])\d/);
      }
    });
  }

  it("opting out of the title block leaves only the title and the site", () => {
    const L = langFor("en");
    const log: string[] = [];
    const g = trackingContext((s) => log.push(s));
    const M = meta("en", { titleBlock: false });
    const { steps } = planBoard(841, 594, L, D);
    const env = { g, W: 841, H: 594, L, data: D, src: { data: E, label: D.label, credit: "" }, meta: M, page: 1, total: 1 } as PageEnv;
    steps[0](env);
    const head = log.join("\n");
    expect(head).toContain(BEN.titleClimate);
    expect(head).toContain("Baghdad");
    for (const v of ["Sara Ali", "Courtyard house", "University of Technology", "Dr. A. Karim", "Concept", BEN.block.student]) expect(head).not.toContain(v);
  });
});

describe("drawBoard: one page in bands of at most 3 Mpx, no large offscreen canvas", () => {
  it("A1 landscape at 300 DPI", async () => {
    const plain: { w: number; h: number }[] = [];
    const doc = {
      createElement: () => {
        const c = { width: 0, height: 0, getContext: (_k: string, o?: { willReadFrequently?: boolean }) => {
          if (!o?.willReadFrequently) plain.push({ w: c.width, h: c.height });
          return trackingContext(() => {});
        } };
        return c;
      },
    };
    vi.stubGlobal("document", doc);
    try {
      const pxPerMm = 300 / 25.4;
      const bands: { top: number; w: number; h: number; page: number; total: number }[] = [];
      const n = await drawBoard({ data: D, epw: E }, {
        paper: "A1", orientation: "landscape", lang: "en", meta: meta("en"), pxPerMm,
        onBand: async (canvas, top, page, total) => { bands.push({ top, w: canvas.width, h: canvas.height, page, total }); },
      });
      expect(n).toBe(1);
      const Wpx = Math.round(841 * pxPerMm), Hpx = Math.round(594 * pxPerMm);
      let bottom = 0;
      for (const b of bands) {
        expect(b.w).toBe(Wpx);
        expect(b.w * b.h).toBeLessThanOrEqual(3e6 + Wpx);
        expect(b.top).toBeLessThanOrEqual(bottom);
        expect([b.page, b.total]).toEqual([0, 1]);
        bottom = b.top + b.h;
      }
      expect(bottom).toBe(Hpx);
      // Offscreen drawings (if any) stay below 8 Mpx.
      for (const c of plain) expect(c.w * c.h).toBeLessThanOrEqual(8e6 + 1e4);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

import { contentBounds, fillCrop, fitMaps } from "../src/architect/booklet/board";
describe("board helpers", () => {
  const img = (w: number, h: number, dots: [number, number][]) => {
    const d = new Uint8ClampedArray(w * h * 4).fill(255);
    for (const [x, y] of dots) { const i = (y * w + x) * 4; d[i] = 10; d[i + 1] = 20; d[i + 2] = 30; }
    return d;
  };
  it("contentBounds finds the non-background box with a margin, clamped", () => {
    const b = contentBounds(img(100, 50, [[40, 20], [59, 29]]), 100, 50, 0.1)!;
    expect(b).toEqual({ x: 40 - 2, y: 20 - 2, w: 20 + 4, h: 10 + 4 });
    expect(contentBounds(img(10, 10, [[0, 0]]), 10, 10, 0.5)).toEqual({ x: 0, y: 0, w: 10, h: 10 });
  });
  it("contentBounds is null for a blank or empty image", () => {
    expect(contentBounds(img(10, 10, []), 10, 10)).toBeNull();
    expect(contentBounds(new Uint8ClampedArray(0), 0, 0)).toBeNull();
  });
  it("fillCrop grows the content box to the frame's shape around its centre, inside the picture", () => {
    expect(fillCrop({ x: 40, y: 40, w: 20, h: 20 }, 100, 100, 2)).toEqual({ x: 30, y: 40, w: 40, h: 20 });
    // Against an edge: shifted inside.
    expect(fillCrop({ x: 0, y: 10, w: 20, h: 20 }, 100, 100, 2)).toEqual({ x: 0, y: 10, w: 40, h: 20 });
    // Too wide for the picture: as much as it has, the content never cut.
    expect(fillCrop({ x: 10, y: 10, w: 80, h: 80 }, 100, 100, 3)).toEqual({ x: 0, y: 10, w: 100, h: 80 });
    expect(fillCrop({ x: 10, y: 30, w: 80, h: 40 }, 100, 60, 0.5)).toEqual({ x: 10, y: 0, w: 80, h: 60 });
  });
  it("fitMaps puts the legend under the pictures when that leaves larger pictures, and fills the box", () => {
    const wide = fitMaps(2, 220, 70), tall = fitMaps(2, 90, 160);
    expect(wide.leg).toBe("below");
    expect(wide.gc * (wide.horiz ? 2 : 1)).toBe(4); // one row of four
    expect(tall.leg).toBe("side");
    for (const [n, w, h] of [[2, 300, 60], [2, 90, 160], [1, 120, 50], [1, 60, 120]] as const) {
      const f = fitMaps(n, w, h);
      expect(f.pw).toBeGreaterThan(0);
      expect(f.pw / f.ph).toBeCloseTo(IMAGE_ASPECT, 6);
    }
  });
});
