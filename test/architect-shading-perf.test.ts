/**
 * Review B1: the faster coverage (families of blades merged exactly, sorted sweep per slab)
 * must give the same integral as the earlier all-pairs implementation, kept below verbatim
 * as the reference, and every step of a 40-blade design must finish within a time budget.
 */
import { describe, expect, it } from "vitest";
import type { Vec3 } from "../src/architect/shading/frame";
import { verticalWindow, toLocalDir } from "../src/architect/shading/frame";
import { elementsFor, type DeviceSpec, type Element } from "../src/architect/shading/devices";
import { coverageLocal, familyPieces } from "../src/architect/shading/coverage";

type P2 = [number, number];

// ---- reference: coverage.ts before the review (O(P^2) crossings, O(P^2) per slab) ----
const EPS = 1e-12;

/** Sutherland-Hodgman clip of a convex polygon to [0,W] x [0,H]. */
function clipRect(poly: P2[], W: number, H: number): P2[] {
  const planes: [(p: P2) => number][] = [[(p) => p[0]], [(p) => W - p[0]], [(p) => p[1]], [(p) => H - p[1]]];
  let out = poly;
  for (const [f] of planes) {
    if (out.length === 0) break;
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i], b = inp[(i + 1) % inp.length];
      const fa = f(a), fb = f(b);
      if (fa >= 0) out.push(a);
      if ((fa >= 0) !== (fb >= 0)) {
        const t = fa / (fa - fb);
        out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
    }
  }
  return out;
}

function area2(p: P2[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s;
}

interface OldPoly { pts: P2[]; tau: number; xmin: number; xmax: number }

/** Vertical extent of a convex polygon at x (assumes xmin < x < xmax). */
function spanAt(p: P2[], x: number): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]);
    if (x < x0 || x > x1 || x1 - x0 < EPS) continue;
    const z = a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
    if (z < lo) lo = z;
    if (z > hi) hi = z;
  }
  return [lo, hi];
}

/** Projected, clipped polygons for a local sun direction s (s[1] > 0). */
function oldProject(elements: Element[], s: Vec3, W: number, H: number): OldPoly[] {
  const polys: OldPoly[] = [];
  for (const e of elements) {
    if (e.tau >= 1) continue;
    const pts: P2[] = e.pts.map((p) => {
      const t = p[1] / s[1];
      return [p[0] - t * s[0], p[2] - t * s[2]];
    });
    const c = clipRect(pts, W, H);
    if (c.length < 3 || Math.abs(area2(c)) < EPS * Math.max(1, W * H)) continue;
    let xmin = Infinity, xmax = -Infinity;
    for (const q of c) { xmin = Math.min(xmin, q[0]); xmax = Math.max(xmax, q[0]); }
    polys.push({ pts: c, tau: e.tau, xmin, xmax });
  }
  return polys;
}

/** Glass-area integral of the product of transmittances, divided by the glass area. */
function oldFraction(polys: OldPoly[], W: number, H: number): number {
  if (polys.length === 0) return 1;
  const xs: number[] = [0, W];
  for (const p of polys) for (const q of p.pts) xs.push(q[0]);
  // Crossings of edges of different polygons.
  for (let i = 0; i < polys.length; i++) {
    for (let j = i + 1; j < polys.length; j++) {
      const A = polys[i], B = polys[j];
      if (A.xmax < B.xmin || B.xmax < A.xmin) continue;
      for (let a = 0; a < A.pts.length; a++) {
        const p = A.pts[a], r: P2 = [A.pts[(a + 1) % A.pts.length][0] - p[0], A.pts[(a + 1) % A.pts.length][1] - p[1]];
        for (let b = 0; b < B.pts.length; b++) {
          const q = B.pts[b], sv: P2 = [B.pts[(b + 1) % B.pts.length][0] - q[0], B.pts[(b + 1) % B.pts.length][1] - q[1]];
          const den = r[0] * sv[1] - r[1] * sv[0];
          if (Math.abs(den) < EPS) continue;
          const qp: P2 = [q[0] - p[0], q[1] - p[1]];
          const t = (qp[0] * sv[1] - qp[1] * sv[0]) / den;
          const u = (qp[0] * r[1] - qp[1] * r[0]) / den;
          if (t > 0 && t < 1 && u > 0 && u < 1) xs.push(p[0] + t * r[0]);
        }
      }
    }
  }
  xs.sort((a, b) => a - b);
  let total = 0;
  const lo: number[] = [], hi: number[] = [], tau: number[] = [], cuts: number[] = [];
  for (let k = 0; k + 1 < xs.length; k++) {
    const x0 = Math.max(0, xs[k]), x1 = Math.min(W, xs[k + 1]);
    const w = x1 - x0;
    if (!(w > EPS)) continue;
    const xm = (x0 + x1) / 2;
    lo.length = hi.length = tau.length = cuts.length = 0;
    for (const p of polys) {
      if (p.xmin >= xm || p.xmax <= xm) continue;
      const [a, b] = spanAt(p.pts, xm);
      if (!(b > a)) continue;
      lo.push(Math.max(0, a)); hi.push(Math.min(H, b)); tau.push(p.tau);
      cuts.push(lo[lo.length - 1], hi[hi.length - 1]);
    }
    if (lo.length === 0) { total += w * H; continue; }
    cuts.push(0, H);
    cuts.sort((a, b) => a - b);
    let line = 0;
    for (let c = 0; c + 1 < cuts.length; c++) {
      const z0 = cuts[c], z1 = cuts[c + 1];
      if (!(z1 - z0 > 0)) continue;
      const zm = (z0 + z1) / 2;
      let prod = 1;
      for (let i = 0; i < lo.length && prod > 0; i++) if (lo[i] < zm && zm < hi[i]) prod *= tau[i];
      line += prod * (z1 - z0);
    }
    total += line * w;
  }
  const f = total / (W * H);
  // Rounding residue of the slab sums (~1e-15) is not sun on the glass.
  return f < 1e-10 ? 0 : f > 1 - 1e-10 ? 1 : f;
}


function oldSunlit(els: Element[], s: Vec3, W: number, H: number): number {
  if (!(s[1] > 1e-9)) return 0;
  return oldFraction(oldProject(els, s, W, H), W, H);
}
// ---- end of reference ----

const RAD = Math.PI / 180;
function rng(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function randomCase(r: () => number) {
  const W = 0.4 + 2.5 * r(), H = 0.4 + 2.5 * r();
  const devs: DeviceSpec[] = [];
  const pick = r();
  if (r() < 0.5) devs.push({ type: "overhang", depth: 2 * r(), gap: r() < 0.5 ? 0 : 0.3 * r(), extLeft: r(), extRight: r(), tilt: r() < 0.5 ? 0 : -40 + 80 * r() });
  if (r() < 0.4) devs.push({ type: "fins", sides: (["left", "right", "both"] as const)[Math.floor(3 * r())], depth: r(), gap: r() < 0.5 ? 0 : 0.2 * r(), extAbove: 0.5 * r(), extBelow: 0.5 * r(), angle: r() < 0.5 ? 0 : -60 + 120 * r() });
  if (pick < 0.7) {
    const vertical = r() < 0.5;
    devs.push({ type: "louvres", orientation: vertical ? "vertical" : "horizontal", count: 2 + Math.floor((r() < 0.5 ? 6 : 40) * r()), depth: 0.02 + (r() < 0.5 ? 0.3 : 1.5) * r(), standoff: r() < 0.4 ? 0 : 0.3 * r(), tilt: r() < 0.3 ? 0 : -60 + 120 * r(), ext: r() < 0.5 ? 0 : 0.3 * r() });
  }
  if (r() < 0.25) devs.push({ type: "screen", standoff: 0.05 + 0.5 * r(), openness: r(), extTop: 0.2 * r(), extSides: 0.2 * r() });
  if (r() < 0.25) devs.push({ type: "reveal", depth: 0.3 * r() });
  return { W, H, els: elementsFor(devs, W, H) };
}

describe("fast coverage equals the reference implementation", () => {
  it("random devices and sun directions, |difference| < 1e-9", () => {
    const r = rng(20261211);
    let worst = 0, n = 0;
    for (let c = 0; c < 400; c++) {
      const { W, H, els } = randomCase(r);
      for (let k = 0; k < 12; k++) {
        const alt = 1 + 88 * r(), hsa = -89 + 178 * r();
        // Include exact profile-angle cases that close the blades (adjacent shadows touching).
        const s: Vec3 = [Math.cos(alt * RAD) * Math.sin(hsa * RAD), Math.cos(alt * RAD) * Math.cos(hsa * RAD), Math.sin(alt * RAD)];
        const a = coverageLocal(els, s, W, H).sunlit, b = oldSunlit(els, s, W, H);
        worst = Math.max(worst, Math.abs(a - b));
        n++;
      }
    }
    expect(n).toBe(4800);
    expect(worst).toBeLessThan(1e-9);
  }, 60000);
  it("blades whose shadows exactly touch (closed louvres) and straight-ahead sun", () => {
    const W = 1.5, H = 1.6;
    for (const count of [2, 4, 10, 40]) {
      const sp = H / count;
      for (const vsa of [10, 30, 45, 60]) {
        const depth = sp / Math.tan(vsa * RAD); // shadow of each blade ends exactly at the next blade
        const els = elementsFor([{ type: "louvres", orientation: "horizontal", count, depth }], W, H);
        for (const hsa of [0, 20, -50]) {
          // Direction with this profile angle (VSA) and horizontal angle.
          const sx = Math.tan(hsa * RAD), sz = Math.tan(vsa * RAD), l = Math.hypot(sx, 1, sz);
          const s: Vec3 = [sx / l, 1 / l, sz / l];
          const a = coverageLocal(els, s, W, H).sunlit, b = oldSunlit(els, s, W, H);
          expect(Math.abs(a - b), `${count} ${vsa} ${hsa}`).toBeLessThan(1e-9);
          if (hsa === 0) expect(a).toBeCloseTo(0, 9); // closed: each shadow reaches the next blade, the top blade is at the head
        }
      }
    }
  });
  it("family union pieces cover the same area as the copies' union", () => {
    // Q = unit square, t = (0, 0.5): copies overlap, union = 1 x (1 + 0.5 (n - 1)).
    const Q: P2[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const area = (ps: P2[][]) => ps.reduce((s, p) => s + Math.abs(p.reduce((a, q, i) => a + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1], 0)) / 2, 0);
    expect(area(familyPieces(Q, [0, 0.5], 5))).toBeCloseTo(3, 12);
    expect(area(familyPieces(Q, [0, 2], 5))).toBeCloseTo(5, 12);
    // A triangle: the chord passes the step part-way, so both kinds of pieces appear.
    const T: P2[] = [[0, 0], [2, 0], [0, 2]];
    const pieces = familyPieces(T, [0, 1], 3);
    expect(pieces.length).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------- sizing (review B1, should-fix 1)

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sizeParameter, sizeParameterBisect, overhangDepthClosedForm, finDepthClosedForm } from "../src/architect/shading/sizing";
import { cutoffSamples, DEFAULT_CUTOFF } from "../src/architect/shading/period";
import { runSize, runUpdate } from "../src/architect/shading/compute";
import { defaultSettings, sizeDevice } from "../src/architect/shading/settings";

const BAGHDAD = { lat: 33.3152, lon: 44.3661, tz: 3 };

describe("sizing: per-sample search equals plain bisection", () => {
  it("random devices, facings and periods: same size to the tolerance", () => {
    const r = rng(77);
    let cases = 0;
    for (let c = 0; c < 24; c++) {
      const f = verticalWindow(Math.floor(360 * r()), 0.6 + 2 * r(), 0.6 + 2 * r());
      const kind = Math.floor(4 * r());
      const build = (v: number): DeviceSpec[] =>
        kind === 0 ? [{ type: "overhang", depth: v, extLeft: 3 * r0, extRight: 3 * r1, tilt: tilt }]
        : kind === 1 ? [{ type: "overhang", depth: v, extLeft: 0.3 }, { type: "fins", sides: "both", depth: v * 0.6 }]
        : kind === 2 ? [{ type: "louvres", orientation: "horizontal", count: 3 + Math.floor(10 * r0), depth: Math.max(v, 1e-9), standoff: 0.05 * r1 }]
        : [{ type: "fins", sides: "both", depth: v, angle: tilt }];
      const r0 = r(), r1 = r(), tilt = r() < 0.5 ? 0 : 30 * r();
      const p = { ...DEFAULT_CUTOFF, startDay: 1, endDay: 28, startMonth: 1 + Math.floor(12 * r()), endMonth: 1 + Math.floor(12 * r()), startHour: 6 + 4 * r(), endHour: 13 + 5 * r(), stepMinutes: 30 };
      const smp = cutoffSamples(BAGHDAD, p);
      const a = sizeParameter(f, build, smp, 5, { maxSunlit: 0 }, 1e-6);
      const b = sizeParameterBisect(f, build, smp, 5, { maxSunlit: 0 }, 1e-6);
      if (b === null) expect(a.met, `case ${c}`).toBe(false);
      else {
        expect(a.met, `case ${c}`).toBe(true);
        expect(Math.abs(a.value - b), `case ${c}`).toBeLessThanOrEqual(1e-6);
        cases++;
      }
    }
    expect(cases).toBeGreaterThan(5);
  }, 120000);
  it("at the app's goal the size is within +1 mm of the analytic depth (overhang and fins)", () => {
    // South window, overhang long enough to act as infinite: closed form (H + gap) / tan(VSA).
    const f = verticalWindow(180, 1.5, 1.6);
    const smp = cutoffSamples(BAGHDAD, DEFAULT_CUTOFF);
    const exact = overhangDepthClosedForm(f, smp);
    const s = defaultSettings();
    s.periods.cutoff = { ...DEFAULT_CUTOFF, startHour: 10, endHour: 16 }; // extensions small enough to size
    const smp2 = cutoffSamples(BAGHDAD, s.periods.cutoff);
    const exact2 = overhangDepthClosedForm(f, smp2);
    const out = sizeDevice(s, BAGHDAD);
    expect(out.result?.met).toBe(true);
    const err = out.settings.devices.depth - exact2;
    expect(err).toBeGreaterThanOrEqual(-1e-9);
    expect(err).toBeLessThanOrEqual(1e-3 + 1e-9);
    // Same with the review's case: long overhang, full default period.
    const long = sizeParameter(f, (v) => [{ type: "overhang", depth: v, extLeft: 50, extRight: 50 }], smp, 5);
    expect(long.value - exact).toBeGreaterThanOrEqual(-1e-9);
    expect(long.value - exact).toBeLessThan(1e-5);
    // Fins at the jambs: south window, 06:00-09:00 solar (sun always on the east side): W / tan|HSA|.
    const pe = { ...DEFAULT_CUTOFF, startHour: 6, endHour: 9 };
    const se = cutoffSamples(BAGHDAD, pe);
    const fin = finDepthClosedForm(f, se, "both");
    expect(fin).toBeGreaterThan(0.5);
    expect(fin).toBeLessThan(5);
    const got = sizeParameter(f, (v) => [{ type: "fins", sides: "both", depth: v, extAbove: 100, extBelow: 100 }], se, 5);
    expect(got.value - fin).toBeGreaterThanOrEqual(-1e-9);
    expect(got.value - fin).toBeLessThan(1e-5);
    const sf = defaultSettings();
    sf.devices.kind = "fins";
    sf.devices.extAbove = 20;
    sf.devices.extBelow = 20;
    sf.periods.cutoff = pe;
    const of = sizeDevice(sf, BAGHDAD);
    expect(of.settings.devices.depth - fin).toBeGreaterThanOrEqual(-1e-9);
    expect(of.settings.devices.depth - fin).toBeLessThanOrEqual(1e-3 + 1e-9);
  }, 60000);
});

// ---------------------------------------------------------------- time budget (review B1)

describe("40 louvres: every step stays within its budget (worker time, so the UI never waits on it)", () => {
  const dni = new Float32Array(8760).fill(600);
  const dryBulb = new Float32Array(8760).map((_, h) => 22 - 14 * Math.cos(((h / 24 - 15) / 365) * 2 * Math.PI));
  const labels = { compass: ["N", "E", "S", "W"] as [string, string, string, string], legendShaded: "", legendSunlit: "", legendBehind: "", months: Array(12).fill("m") };
  // Before the review: 9.1 s (summary) and 5.8 s (sizing) for 40 horizontal blades; 107 s for a whole-year 1-min period.
  const BUDGET_MS = 4000;
  for (const kind of ["louvresH", "louvresV"] as const) {
    it(`${kind}: update (summary, chart, mask, benefit) and sizing each under ${BUDGET_MS} ms`, () => {
      const s = defaultSettings();
      s.devices.kind = kind;
      s.devices.count = 40;
      s.devices.depth = 0.3;
      s.thresholds.showBenefit = true;
      let t = performance.now();
      runUpdate({ op: "update", settings: s, base: BAGHDAD, climate: { dni, dryBulb }, labels, chartSize: 420 });
      const update = performance.now() - t;
      t = performance.now();
      const out = runSize({ op: "size", settings: s, base: BAGHDAD });
      const size = performance.now() - t;
      expect(update).toBeLessThan(BUDGET_MS);
      expect(size).toBeLessThan(BUDGET_MS);
      expect(out.result?.met).toBe(true);
    }, 30000);
  }
  it("a whole-year, 1-minute period from a hand-edited file is clamped to 5 minutes and stays within budget", () => {
    const s = defaultSettings();
    s.devices.kind = "louvresV";
    s.devices.count = 40;
    s.periods.cutoff = { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, startHour: 0, endHour: 24, timeBase: "solar", stepMinutes: 1 };
    const t = performance.now();
    runUpdate({ op: "update", settings: s, base: BAGHDAD, climate: { dni, dryBulb }, labels, chartSize: 420 });
    expect(performance.now() - t).toBeLessThan(3 * BUDGET_MS);
  }, 60000);
});

describe("the panel leaves the heavy work to the worker (standing rule: the app never freezes)", () => {
  it("panel.ts calls none of the heavy functions directly", () => {
    const src = readFileSync(join(__dirname, "..", "src", "architect", "shading", "panel.ts"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    const heavy = ["designSummary", "checkCutoff", "beamOnGlass", "shadingMask", "shadeBenefit", "sizeDevice", "sizeParameter", "maskPng", "shadingChartSvg", "coverageLocal", "transmittedFraction", "cutoffSamples", "runJob", "runUpdate", "runSize"];
    const bad = heavy.filter((fn) => new RegExp(`(?<![\\w.$])${fn}\\s*\\(`).test(src));
    expect(bad).toEqual([]);
  });
});

// ---------------------------------------------------------------- chart housekeeping (review nits)

import { shadingChartSvg } from "../src/architect/shading/chart";
import { shadingMask } from "../src/architect/shading/mask";

describe("sun-path chart", () => {
  it("theme-neutral output (currentColor, no background) and unique marker ids per chart", () => {
    const f = verticalWindow(180, 1.5, 1.6);
    const mask = shadingMask(f, elementsFor([{ type: "overhang", depth: 0.5 }], 1.5, 1.6), 6);
    const labels = { compass: ["N", "E", "S", "W"] as [string, string, string, string], legendShaded: "a", legendSunlit: "b", legendBehind: "c", months: Array(12).fill("m") };
    const a = shadingChartSvg(BAGHDAD, mask, labels, { facing: 180, neutral: true, size: 200 });
    const b = shadingChartSvg(BAGHDAD, mask, labels, { facing: 180, neutral: true, size: 200 });
    const id = (svg: string) => svg.match(/<marker id="([^"]+)"/)![1];
    expect(id(a)).not.toBe(id(b));
    expect(a).toContain(`marker-end="url(#${id(a)})"`);
    expect(a).toContain("currentColor");
    expect(a).not.toMatch(/fill="#fff"|fill="#1b1d21"/);
  });
});
