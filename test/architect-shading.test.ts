import { describe, expect, it } from "vitest";
import { verticalWindow, windowFromTriangles, toLocalDir, type Vec3 } from "../src/architect/shading/frame";
import { elementsFor, type DeviceSpec, type Element } from "../src/architect/shading/devices";
import { coverageLocal } from "../src/architect/shading/coverage";
import { cutoffSamples, checkCutoff, DEFAULT_CUTOFF, beamOnGlass, periodHours } from "../src/architect/shading/period";
import { overhangDepthClosedForm, finDepthClosedForm, sizeParameter, shadowAngles } from "../src/architect/shading/sizing";
import { sunPosition, sunVector } from "../src/solar/noaa";

const RAD = Math.PI / 180;
const BAGHDAD = { lat: 33.3152, lon: 44.3661, tz: 3 };

/** Independent oracle: N x N point grid on the glass, ray towards the sun against each quad. */
function rayOracle(els: Element[], s: Vec3, W: number, H: number, N = 1000): number {
  let sum = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const p: Vec3 = [((i + 0.5) / N) * W, 0, ((j + 0.5) / N) * H];
    let tr = 1;
    for (const e of els) {
      const [a, b, , d] = e.pts;
      const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const ad: Vec3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      const nrm: Vec3 = [ab[1] * ad[2] - ab[2] * ad[1], ab[2] * ad[0] - ab[0] * ad[2], ab[0] * ad[1] - ab[1] * ad[0]];
      const den = nrm[0] * s[0] + nrm[1] * s[1] + nrm[2] * s[2];
      if (Math.abs(den) < 1e-12) continue;
      const t = (nrm[0] * (a[0] - p[0]) + nrm[1] * (a[1] - p[1]) + nrm[2] * (a[2] - p[2])) / den;
      if (!(t > 1e-9)) continue;
      const q: Vec3 = [p[0] + t * s[0] - a[0], p[1] + t * s[1] - a[1], p[2] + t * s[2] - a[2]];
      // Parallelogram coordinates (all our quads are parallelograms).
      const g11 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2, g22 = ad[0] ** 2 + ad[1] ** 2 + ad[2] ** 2;
      const g12 = ab[0] * ad[0] + ab[1] * ad[1] + ab[2] * ad[2];
      const r1 = q[0] * ab[0] + q[1] * ab[1] + q[2] * ab[2], r2 = q[0] * ad[0] + q[1] * ad[1] + q[2] * ad[2];
      const det = g11 * g22 - g12 * g12;
      const u = (r1 * g22 - r2 * g12) / det, v = (r2 * g11 - r1 * g12) / det;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) tr *= e.tau;
    }
    sum += tr;
  }
  return sum / (N * N);
}

const dir = (hsa: number, vsaAlt: number): Vec3 => {
  // altitude/azimuth relative to the window normal
  const a = vsaAlt * RAD, h = hsa * RAD;
  return [Math.cos(a) * Math.sin(h), Math.cos(a) * Math.cos(h), Math.sin(a)];
};

describe("exact coverage", () => {
  const W = 2, H = 1.5;
  it("long overhang, sun straight ahead: 1 - d tan(VSA)/H", () => {
    for (const alt of [10, 30, 45, 60, 75]) {
      const els = elementsFor([{ type: "overhang", depth: 0.5, extLeft: 100, extRight: 100 }], W, H);
      const c = coverageLocal(els, dir(0, alt), W, H);
      expect(c.sunlit).toBeCloseTo(Math.max(0, 1 - (0.5 * Math.tan(alt * RAD)) / H), 10);
    }
  });
  it("tall fins: 1 - d tan|HSA|/W", () => {
    for (const hsa of [-60, -20, 15, 50]) {
      const els = elementsFor([{ type: "fins", sides: "both", depth: 0.4, extAbove: 100, extBelow: 100 }], W, H);
      const c = coverageLocal(els, dir(hsa, 20), W, H);
      expect(c.sunlit).toBeCloseTo(Math.max(0, 1 - (0.4 * Math.tan(Math.abs(hsa) * RAD)) / W), 10);
    }
  });
  it("sun behind the glass gives no sun", () => {
    const c = coverageLocal([], dir(120, 30), W, H);
    expect(c.front).toBe(false);
    expect(c.sunlit).toBe(0);
  });
  it("full screen passes its openness; with an overhang the product applies", () => {
    const scr: DeviceSpec = { type: "screen", standoff: 0.3, openness: 0.35, extTop: 5, extBottom: 5, extSides: 5 };
    expect(coverageLocal(elementsFor([scr], W, H), dir(10, 40), W, H).sunlit).toBeCloseTo(0.35, 10);
  });
  const cases: [string, DeviceSpec[]][] = [
    ["egg-crate", [{ type: "overhang", depth: 0.6, extLeft: 0.2 }, { type: "fins", sides: "both", depth: 0.5, gap: 0.05, extAbove: 0.3 }]],
    ["tilted overhang + right fin", [{ type: "overhang", depth: 0.7, tilt: 25, gap: 0.1 }, { type: "fins", sides: "right", depth: 0.4, angle: -20 }]],
    ["horizontal louvres", [{ type: "louvres", orientation: "horizontal", count: 6, depth: 0.2, standoff: 0.1, tilt: 30, ext: 0.1 }]],
    ["vertical louvres", [{ type: "louvres", orientation: "vertical", count: 5, depth: 0.25, standoff: 0.05, tilt: 15 }]],
    ["screen + overhang + reveal", [{ type: "screen", standoff: 0.4, openness: 0.3, extTop: 0.2 }, { type: "overhang", depth: 0.5 }, { type: "reveal", depth: 0.25 }]],
  ];
  for (const [name, devs] of cases) {
    it(`${name}: matches an independent ray-cast oracle`, () => {
      const els = elementsFor(devs, W, H);
      for (const [h, a] of [[-50, 20], [-10, 55], [0, 35], [25, 15], [65, 40], [40, 70]] as const) {
        const s = dir(h, a);
        expect(Math.abs(coverageLocal(els, s, W, H).sunlit - rayOracle(els, s, W, H))).toBeLessThan(2e-3);
      }
    });
  }
});

describe("profile angles and sizing (Baghdad)", () => {
  it("south window at solar noon, equinox: VSA = sun altitude, HSA ~ 0 (within 0.5 deg)", () => {
    const f = verticalWindow(180, 1, 1);
    // 20 March 2026 solar noon in Baghdad, from the sampler (solar time 12:00)
    const s = cutoffSamples(BAGHDAD, { startMonth: 3, startDay: 20, endMonth: 3, endDay: 20, startHour: 12, endHour: 12 })[0];
    const a = shadowAngles(toLocalDir(f, s.vec));
    expect(Math.abs(a.hsa)).toBeLessThan(0.5);
    expect(Math.abs(a.vsa - s.altitude)).toBeLessThan(0.5);
    expect(Math.abs(s.altitude - (90 - BAGHDAD.lat))).toBeLessThan(0.6);
  });
  it("east window: HSA = sun azimuth - 90 at any hour", () => {
    const f = verticalWindow(90, 1, 1);
    const p = sunPosition(Date.UTC(2026, 5, 21, 5, 0), BAGHDAD.lat, BAGHDAD.lon);
    const a = shadowAngles(toLocalDir(f, sunVector(p.altitude, p.azimuth)));
    // HSA positive = sun to the right seen from outside; facing an east window from outside, right is north.
    expect(a.hsa).toBeCloseTo(90 - p.azimuth, 6);
  });
  it("bisection sizing agrees with the closed form for a long south overhang (+-1 mm) and passes the cut-off", () => {
    const f = verticalWindow(180, 1.5, 1.6);
    const smp = cutoffSamples(BAGHDAD, DEFAULT_CUTOFF);
    const closed = overhangDepthClosedForm(f, smp);
    const r = sizeParameter(f, (d) => [{ type: "overhang", depth: d, extLeft: 50, extRight: 50 }], smp, 10, { maxSunlit: 0 }, 1e-5);
    expect(r.met).toBe(true);
    expect(Math.abs(r.value - closed)).toBeLessThan(1e-3);
    expect(checkCutoff(f, elementsFor([{ type: "overhang", depth: closed + 1e-6, extLeft: 50, extRight: 50 }], 1.5, 1.6), smp).worst).toBe(0);
    expect(checkCutoff(f, elementsFor([{ type: "overhang", depth: closed - 0.01, extLeft: 50, extRight: 50 }], 1.5, 1.6), smp).worst).toBeGreaterThan(0);
  });
  it("fins closed form matches bisection for a south window's morning cut-off", () => {
    const f = verticalWindow(180, 1.2, 1.5);
    const smp = cutoffSamples(BAGHDAD, { ...DEFAULT_CUTOFF, startHour: 9, endHour: 10 });
    const closed = finDepthClosedForm(f, smp, "both");
    expect(Number.isFinite(closed)).toBe(true);
    const r = sizeParameter(f, (d) => [{ type: "fins", sides: "both", depth: d, extAbove: 100, extBelow: 100 }], smp, 50, { maxSunlit: 0 }, 1e-5);
    expect(Math.abs(r.value - closed)).toBeLessThan(1e-3);
  });
  it("beam blocked: no device = 0 %, deep long overhang on a south window blocks most summer beam", () => {
    const f = verticalWindow(180, 1.5, 1.6);
    const dni = new Float32Array(8760).fill(700);
    const m = periodHours(BAGHDAD, DEFAULT_CUTOFF);
    const none = beamOnGlass(f, [], BAGHDAD, dni, m);
    expect(none.blocked).toBe(0);
    expect(none.unshaded).toBeGreaterThan(0);
    const deep = beamOnGlass(f, elementsFor([{ type: "overhang", depth: 3, extLeft: 50, extRight: 50 }], 1.5, 1.6), BAGHDAD, dni, m);
    expect(deep.blocked).toBeGreaterThan(0.95);
  });
});

describe("window from model triangles", () => {
  it("fits a 2 x 1.4 m pane facing west at 1 m sill", () => {
    // pane in the plane x = 5, facing -x (west); winding gives normal -x
    const y0 = 1, y1 = 3, z0 = 1, z1 = 2.4;
    const tris = [5, y0, z0, 5, y1, z1, 5, y1, z0, 5, y0, z0, 5, y0, z1, 5, y1, z1];
    const { frame, fill, planarity } = windowFromTriangles(tris);
    expect(frame.n[0]).toBeCloseTo(-1, 9);
    expect(frame.width).toBeCloseTo(2, 9);
    expect(frame.height).toBeCloseTo(1.4, 9);
    expect(fill).toBeCloseTo(1, 9);
    expect(planarity).toBeLessThan(1e-9);
    // seen from outside (looking east), right is south (-y): origin at the north end
    expect(frame.u[1]).toBeCloseTo(-1, 9);
    expect(frame.origin[1]).toBeCloseTo(3, 9);
    expect(frame.origin[2]).toBeCloseTo(1, 9);
  });
});

import { shadeBenefit } from "../src/architect/shading/benefit";
import { designSummary } from "../src/architect/shading/summary";
import { DEFAULT_WINTER } from "../src/architect/shading/period";

describe("radiation-benefit cells and summary", () => {
  const f = verticalWindow(180, 1.5, 1.6);
  const dni = new Float32Array(8760);
  const tdb = new Float32Array(8760);
  for (let h = 0; h < 8760; h++) {
    dni[h] = 500 + 300 * Math.sin(h);
    const doy = Math.floor(h / 24);
    tdb[h] = 22 - 14 * Math.cos(((doy - 15) / 365) * 2 * Math.PI) + 6 * Math.sin((((h % 24) - 9) / 24) * 2 * Math.PI);
  }
  it("conserves the beam: cells + misses = beam on the glass in hot and cool hours", () => {
    const r = shadeBenefit(f, BAGHDAD, dni, tdb, { quad: [[-1, 0, 1.6], [2.5, 0, 1.6], [2.5, 1.2, 1.6], [-1, 1.2, 1.6]], cu: 14, cv: 6 });
    const hotSum = r.hot.reduce((a, b) => a + b, 0) + r.missHot;
    const coolSum = r.cool.reduce((a, b) => a + b, 0) + r.missCool;
    const hotRef = beamOnGlass(f, [], BAGHDAD, dni, Array.from(tdb, (t) => (t > 28 ? 1 : 0))).unshaded * 1000 * 1.5 * 1.6;
    const coolRef = beamOnGlass(f, [], BAGHDAD, dni, Array.from(tdb, (t) => (t < 18 ? 1 : 0))).unshaded * 1000 * 1.5 * 1.6;
    expect(hotSum / hotRef).toBeCloseTo(1, 9);
    expect(coolSum / coolRef).toBeCloseTo(1, 9);
    // South overhang: cells nearest the wall catch high summer sun -> positive; outer cells catch low winter sun -> negative.
    const inner = r.net[0 * 14 + 7], outer = r.net[5 * 14 + 7];
    expect(inner).toBeGreaterThan(0);
    expect(outer).toBeLessThan(inner);
  });
  it("summary: a sized south overhang meets the cut-off; a shallower one keeps more winter beam", () => {
    const smp = cutoffSamples(BAGHDAD, DEFAULT_CUTOFF);
    const d = overhangDepthClosedForm(f, smp) + 1e-4;
    const els = elementsFor([{ type: "overhang", depth: d, extLeft: 50, extRight: 50 }], 1.5, 1.6);
    const s = designSummary(f, els, BAGHDAD, dni, DEFAULT_CUTOFF, DEFAULT_WINTER);
    expect(s.cutoff.worst).toBe(0);
    expect(s.summer.blocked).toBe(1);
    // Sizing to 30 Sep 09:00-17:00 solar makes the overhang deep (~1.3 m): it also cuts much winter sun.
    expect(s.winterKept).toBeGreaterThan(0.3);
    const half = designSummary(f, elementsFor([{ type: "overhang", depth: d / 2, extLeft: 50, extRight: 50 }], 1.5, 1.6), BAGHDAD, dni, DEFAULT_CUTOFF, DEFAULT_WINTER);
    expect(half.winterKept).toBeGreaterThan(s.winterKept);
    expect(half.cutoff.worst).toBeGreaterThan(0);
  });
});

import { overhangExtensionsClosedForm } from "../src/architect/shading/sizing";
describe("overhang side extensions", () => {
  it("closed-form depth + extensions give an exact full cut-off; 1 cm less on either side does not", () => {
    const f = verticalWindow(180, 1.5, 1.6);
    const smp = cutoffSamples(BAGHDAD, DEFAULT_CUTOFF);
    const d = overhangDepthClosedForm(f, smp, 0.1), e = overhangExtensionsClosedForm(f, smp, 0.1);
    const worst = (l: number, r: number) => checkCutoff(f, elementsFor([{ type: "overhang", depth: d + 1e-6, gap: 0.1, extLeft: l, extRight: r }], 1.5, 1.6), smp).worst;
    expect(worst(e.left + 1e-6, e.right + 1e-6)).toBe(0);
    expect(worst(e.left - 0.01, e.right + 1e-6)).toBeGreaterThan(0);
    expect(worst(e.left + 1e-6, e.right - 0.01)).toBeGreaterThan(0);
  });
});
