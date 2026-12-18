/**
 * Guideline diagrams (src/architect/booklet/guide-diagrams.ts): every guideline id, both
 * languages and three sizes draw on a recording canvas without throwing, stay inside their rect,
 * print the guideline's own numbers, and in Arabic keep every number in a left-to-right isolate.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeBooklet } from "../src/architect/booklet/compute";
import { compassShort, langFor, monthList, nf } from "../src/architect/booklet/format";
import { DIAGRAM_IDS, DIAGRAM_SHOWS, drawGuideDiagram } from "../src/architect/booklet/guide-diagrams";
import type { Guideline, GuidelineId, GVal } from "../src/architect/booklet/guidelines";
import type { PageEnv, Rect } from "../src/architect/booklet/pages";

const root = join(__dirname, "..");
const BAGHDAD = readFileSync(join(root, "data/epw/2026.2d/IRQ_Baghdad_ERA5-Shams_2026.2d.epw"), "utf8");
const { data: B } = computeBooklet(BAGHDAD);

/** Guidelines Baghdad gives, plus hand-made ones for ids and branches it does not produce. */
const EXTRA: Guideline[] = [
  { id: "airMovement", vars: { rec: 6, H1: 4, H2: 0 }, rules: ["mahoney"], recs: [6] },
  { id: "airMovement", vars: { rec: 7, H1: 2, H2: 1 }, rules: ["mahoney"], recs: [7] },
  { id: "openings", vars: { rec: 9, A1: 1, A3: 0 }, rules: ["mahoney"], recs: [9] },
  { id: "openings", vars: { rec: 10, A1: 4, A3: 6 }, rules: ["mahoney"], recs: [10] },
  { id: "winterSun", vars: { A3: 3, solarPct: 21, wS: 422, wE: 187, wW: 196, wN: 75, months: { months: [12, 1, 2] }, sunlit: 100, ratio: 0, decAlt: 33 }, rules: ["mahoney"], extra: ["winterSunNoShade"] },
  { id: "ewScreens", vars: { rE: 2.6, rW: 4.25, vsaE: 18, vsaW: 12, sW: 369, sS: 258, months: { months: [5, 6, 7, 8, 9] } }, rules: ["olgyay57"] },
  { id: "southOverhang", vars: { months: { months: [5, 6, 7, 8, 9] }, hours: 300, ratio: 0.6, depth: 0.9, h: 1.5, vsa: 59, decAlt: 40, sunlit: 62, ratio90: 0.5, depth90: 0.75, sunlit90: 70 }, rules: ["olgyay57"] },
  { id: "mass", vars: { A1: 4, range: 10.5, massPct: 8, wallRec: 12, roofRec: 14 }, rules: ["mahoney"] },
];
const CASES: Guideline[] = [...B.guidelines, ...EXTRA];

interface Rec { texts: { s: string; x: number; y: number; w: number; size: number; align: string; dir: string }[]; pts: [number, number, number][] }

/** A recording canvas (as test/architect-booklet-render.test.ts) that also keeps every coordinate drawn. */
function fakeContext(rec: Rec) {
  const state: Record<string, unknown> = { font: "10px sans-serif", direction: "ltr", textAlign: "start" };
  const size = () => Number(/([\d.]+)px/.exec(String(state.font))?.[1] ?? 10);
  const pt = (x: number, y: number, r = 0) => rec.pts.push([x, y, r]);
  return new Proxy({}, {
    get(_t, k: string) {
      if (k === "measureText") return (s: string) => ({ width: s.length * size() * 0.5 });
      if (k === "fillText") return (s: string, x: number, y: number) => {
        rec.texts.push({ s, x, y, w: s.length * size() * 0.5, size: size(), align: String(state.textAlign), dir: String(state.direction) });
      };
      if (k === "moveTo" || k === "lineTo") return (x: number, y: number) => pt(x, y);
      if (k === "arc") return (x: number, y: number, r: number) => pt(x, y, r);
      if (k === "quadraticCurveTo" || k === "bezierCurveTo") return (...a: number[]) => { for (let i = 0; i < a.length; i += 2) pt(a[i], a[i + 1]); };
      if (k === "rect" || k === "fillRect" || k === "strokeRect") return (x: number, y: number, w: number, h: number) => { pt(x, y); pt(x + w, y + h); };
      if (k === "translate" || k === "scale" || k === "rotate" || k === "setTransform" || k === "transform") return () => { throw new Error(`diagram uses ${k}`); };
      if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} });
      if (k in state) return state[k];
      return () => undefined;
    },
    set(_t, k: string, v) { state[k] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
}

const plain = (s: string) => s.replace(/[\u2066-\u2069]/g, "").replace(/\u00a0/g, " ");
/** A guideline value as plain text (format.ts val, without isolates). */
function expected(code: "en" | "ar", v: GVal): string {
  const L = langFor(code);
  if (typeof v === "number") return nf(v, Number.isInteger(v) ? 0 : Math.abs(v * 10 - Math.round(v * 10)) < 1e-9 ? 1 : 2);
  if ("months" in v) return plain(monthList(L, v.months));
  if ("gt" in v) return `> ${nf(v.gt)}`;
  return compassShort(L, v.deg);
}

function draw(code: "en" | "ar", x: Guideline, side: number, r: Rect = { x: 17, y: 23, w: side, h: side }) {
  const rec: Rec = { texts: [], pts: [] };
  const e = { g: fakeContext(rec), W: 210, H: 297, L: langFor(code) } as unknown as PageEnv;
  drawGuideDiagram(e, x, r);
  return rec;
}

describe("guideline diagrams", () => {
  it("every guideline id has a diagram, and the test cases cover them all", () => {
    const ids: GuidelineId[] = ["orientation", "courtyard", "southOverhang", "ewScreens", "mass", "nightVent", "evap", "windCatcher", "outdoorSleep", "openings", "airMovement", "winterSun"];
    expect([...DIAGRAM_IDS].sort()).toEqual([...ids].sort());
    expect(new Set(CASES.map((x) => x.id))).toEqual(new Set(ids));
  });

  for (const code of ["en", "ar"] as const) for (const side of [26, 40, 60]) {
    it(`${code} ${side} mm: draws inside its rect, with its numbers`, () => {
      for (const x of CASES) {
        const r: Rect = { x: 17, y: 23, w: side, h: side };
        const rec = draw(code, x, side, r);
        const tag = `${x.id} ${JSON.stringify(x.vars)}`;
        expect(rec.texts.length, tag).toBeGreaterThan(0);
        expect(rec.pts.length, tag).toBeGreaterThan(10);
        // Geometry inside r.
        const eps = 0.05;
        for (const [px, py, rad] of rec.pts) {
          expect(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(rad), tag).toBe(true);
          expect(px - rad, tag).toBeGreaterThanOrEqual(r.x - eps);
          expect(px + rad, tag).toBeLessThanOrEqual(r.x + r.w + eps);
          expect(py - rad, tag).toBeGreaterThanOrEqual(r.y - eps);
          expect(py + rad, tag).toBeLessThanOrEqual(r.y + r.h + eps);
        }
        // Text: its box (estimated width, cap height above the baseline) inside r, never below 1.7 mm.
        for (const t of rec.texts) {
          const right = t.align === "right" || (t.align === "end" && t.dir === "ltr") || (t.align === "start" && t.dir === "rtl");
          const left = t.align === "center" ? t.x - t.w / 2 : right ? t.x - t.w : t.x;
          expect(left, `${tag}: ${t.s}`).toBeGreaterThanOrEqual(r.x - 0.3);
          expect(left + t.w, `${tag}: ${t.s}`).toBeLessThanOrEqual(r.x + r.w + 0.3);
          expect(t.y - 0.75 * t.size, `${tag}: ${t.s}`).toBeGreaterThanOrEqual(r.y - 0.3);
          expect(t.y, `${tag}: ${t.s}`).toBeLessThanOrEqual(r.y + r.h + 0.3);
          expect(t.size, `${tag}: ${t.s}`).toBeGreaterThanOrEqual(1.7);
        }
        const all = rec.texts.map((t) => plain(t.s)).join("\n");
        expect(all, tag).not.toMatch(/NaN|undefined|Infinity|\{\w+\}/);
        // The guideline's own numbers.
        for (const k of DIAGRAM_SHOWS[x.id]) {
          if (k === "rec") continue;
          expect(all, `${tag}: ${k}`).toContain(expected(code, x.vars[k]));
        }
        if (x.id === "openings") expect(all).toContain({ 9: "40–80 %", 10: "10–20 %", 11: "20–40 %" }[x.vars.rec as 9 | 10 | 11]);
        if (x.id === "southOverhang") expect(all).toContain(`${langFor(code).A.months[11]}`);
        // Arabic: every Western number inside Arabic text sits in an isolate, units and comparisons with it.
        if (code === "ar") for (const t of rec.texts) {
          if (!/[\u0600-\u06ff]/.test(t.s)) continue;
          const outside = t.s.replace(/[⁦⁧⁨][^⁩]*(⁩|$)/g, "");
          expect(outside, t.s).not.toMatch(/(?<![A-Za-z\d])\d/);
          expect(outside, t.s).not.toMatch(/[<>≤≥°×%]/);
        }
      }
    });
  }

  it("centres the square in a non-square rect", () => {
    const x = B.guidelines.find((g) => g.id === "southOverhang")!;
    const r: Rect = { x: 10, y: 10, w: 60, h: 30 };
    const rec = draw("en", x, 0, r);
    const xs = rec.pts.map((p) => p[0]);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(25 - 0.05);
    expect(Math.max(...xs)).toBeLessThanOrEqual(55 + 0.05);
  });

  it("draws the site's numbers: the overhang depth and summer angle, the winter angle and sunlit share", () => {
    const x = B.guidelines.find((g) => g.id === "southOverhang")!;
    const all = draw("en", x, 40).texts.map((t) => plain(t.s)).join("\n");
    expect(all).toContain(`${expected("en", x.vars.depth)} m`);
    expect(all).toContain(`${expected("en", x.vars.vsa)}°`);
    expect(all).toContain(`${expected("en", x.vars.decAlt)}°`);
    expect(all).toContain(`${expected("en", x.vars.sunlit)} %`);
  });
});
