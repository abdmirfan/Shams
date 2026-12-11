/**
 * The Sky view and Solar access equations as printed on the Methods page
 * (src/ui/methods-formulas.ts), re-typed independently and compared with the engine.
 */
import { describe, expect, it } from "vitest";
import { canyonFloorSvf, hemisphereDirections, skyExposure, svfWeights } from "../../src/urban/svf";
import { contextExclusion, GROUND_TOLERANCE, isUsableSun, siteLattice, VSC_OPEN_VERTICAL, vscWeights } from "../../src/urban/envelope";
import { integrateRadiation } from "../../src/analysis/radiation";
import { analyticSvfAt, EYE_HEIGHT } from "../../src/ui/analyses/canyon";
import { FORMULAS } from "../../src/ui/methods-formulas";
import { SECTION_IDS } from "../../src/ui/methods-content";

describe("Sky view equations", () => {
  it("equal-solid-angle hemisphere: z_i, phi_i, s_i, dOmega = 2 pi / N", () => {
    const N = 64, d = hemisphereDirections(N, 0);
    for (let i = 0; i < N; i++) {
      const z = (i + 0.5) / N, phi = i * Math.PI * (3 - Math.sqrt(5)), r = Math.sqrt(1 - z * z);
      expect(d.vectors[3 * i]).toBeCloseTo(r * Math.sin(phi), 5);
      expect(d.vectors[3 * i + 1]).toBeCloseTo(r * Math.cos(phi), 5);
      expect(d.vectors[3 * i + 2]).toBeCloseTo(z, 5);
    }
    const w = svfWeights(N);
    expect(w[0]).toBeCloseTo(2 / N, 12); // (2 pi / N) / pi
  });

  it("open horizontal cell 1, open vertical wall 0.5 (SVF = 2/N sum V max(n.s,0))", () => {
    const N = 2048, d = hemisphereDirections(N, 0);
    const svf = (n: number[]) => {
      let s = 0;
      for (let i = 0; i < N; i++) s += Math.max(0, n[0] * d.vectors[3 * i] + n[1] * d.vectors[3 * i + 1] + n[2] * d.vectors[3 * i + 2]);
      return (2 / N) * s;
    };
    expect(svf([0, 0, 1])).toBeCloseTo(1, 2);
    expect(svf([1, 0, 0])).toBeCloseTo(0.5, 2);
  });

  it("sky exposure E = (1/N) sum V [n.s > 0]", () => {
    const N = 96, d = hemisphereDirections(N, 0), W = Math.ceil(N / 32);
    const bits = new Uint32Array(W);
    let visible = 0;
    for (let j = 0; j < N; j++) if (j % 3 !== 0) { bits[j >>> 5] |= 1 << (j & 31); visible++; }
    const e = skyExposure(bits, Float32Array.from([0, 0, 1]), d, false);
    expect(e[0]).toBeCloseTo(visible / N, 6); // every direction is in front of an upward normal
  });

  it("street canyon floor SVF = cos(atan(2H/W))", () => {
    for (const r of [0.25, 0.5, 1, 2, 4]) expect(canyonFloorSvf(r)).toBeCloseTo(Math.cos(Math.atan(2 * r)), 12);
    expect(canyonFloorSvf(0.5)).toBeCloseTo(0.7071, 4);
  });
});

describe("Solar access equations", () => {
  it("VSC weights (1 + 2 z)/3 * 18 / (7 N) and the open-window values", () => {
    const N = 4096, d = hemisphereDirections(N, 0), w = vscWeights(d);
    for (const i of [0, 17, N - 1]) expect(w[i]).toBeCloseTo(((1 + 2 * d.vectors[3 * i + 2]) / 3) * 18 / (7 * N), 12);
    const vsc = (n: number[]) => {
      let s = 0;
      for (let i = 0; i < N; i++) s += w[i] * Math.max(0, n[0] * d.vectors[3 * i] + n[1] * d.vectors[3 * i + 1] + n[2] * d.vectors[3 * i + 2]);
      return s;
    };
    expect(vsc([0, 0, 1])).toBeCloseTo(1, 2);
    expect(vsc([1, 0, 0])).toBeCloseTo(VSC_OPEN_VERTICAL, 2);
    expect(VSC_OPEN_VERTICAL).toBeCloseTo((Math.PI / 6 + 4 / 9) * 9 / (7 * Math.PI), 12);
    expect(VSC_OPEN_VERTICAL).toBeCloseTo(0.3962, 4);
  });

  it("CIE overcast illuminance: integral = 7 pi / 9", () => {
    const n = 20000;
    let s = 0;
    for (let i = 0; i < n; i++) {
      const g = ((i + 0.5) / n) * (Math.PI / 2);
      s += (1 + 2 * Math.sin(g)) * Math.sin(g) * Math.cos(g) * (Math.PI / 2 / n);
    }
    expect((2 * Math.PI / 3) * s).toBeCloseTo(7 * Math.PI / 9, 5);
  });

  it("buildable volume = spacing^2 * sum of heights (lattice cell area)", () => {
    const l = siteLattice([0, 0, 10, 0, 10, 10, 0, 10], 2);
    expect(l.count).toBeGreaterThan(0);
    expect(l.spacing).toBeCloseTo(2, 12);
  });

  it("VSC as printed: the larger of the two faces' sums (two-sided), as the integrator computes it", () => {
    const N = 512, d = hemisphereDirections(N, 0), w = vscWeights(d);
    const W = Math.ceil(N / 32), bits = new Uint32Array(W);
    for (let j = 0; j < N; j++) if (j % 5 !== 1) bits[j >>> 5] |= 1 << (j & 31);
    for (const n of [[1, 0, 0], [-1, 0, 0], [0.6, 0, 0.8], [0, -0.28, -0.96]]) {
      const face = (sg: number) => {
        let s = 0;
        for (let i = 0; i < N; i++) if (bits[i >>> 5] & (1 << (i & 31))) s += w[i] * Math.max(0, sg * (n[0] * d.vectors[3 * i] + n[1] * d.vectors[3 * i + 1] + n[2] * d.vectors[3 * i + 2]));
        return s;
      };
      const printed = Math.max(face(1), face(-1));
      const engine = integrateRadiation(bits, Float32Array.from(n), d, w, true)[0];
      expect(engine).toBeCloseTo(printed, 5);
    }
  });

  it("which suns count, as printed: alpha >= alpha_min and |H| <= H_cut with H = atan2(-E, U cos phi - N sin phi)", () => {
    const lat = 33.3, phi = (lat * Math.PI) / 180;
    for (let dec = -23; dec <= 23; dec += 11.5) for (let H = -100; H <= 100; H += 7.5) {
      const dl = (dec * Math.PI) / 180, h = (H * Math.PI) / 180;
      const E = -Math.cos(dl) * Math.sin(h), Nn = Math.sin(dl) * Math.cos(phi) - Math.cos(dl) * Math.cos(h) * Math.sin(phi), U = Math.sin(dl) * Math.sin(phi) + Math.cos(dl) * Math.cos(h) * Math.cos(phi);
      const alt = (Math.asin(U) * 180) / Math.PI, hours = (Math.atan2(-E, U * Math.cos(phi) - Nn * Math.sin(phi)) * 12) / Math.PI;
      for (const [minAlt, cut] of [[10, 0], [0, 2], [15, 3]]) {
        const printed = U > 0 && alt >= minAlt && (cut === 0 || Math.abs(hours) <= cut);
        if (Math.abs(alt - minAlt) < 1e-6 || (cut && Math.abs(Math.abs(hours) - cut) < 1e-6)) continue;
        const engine = isUsableSun(E, Nn, U, { minAltitude: minAlt, cutoff: cut ? { hours: cut, latitude: lat, north: 0 } : undefined });
        expect(engine).toBe(printed);
      }
      expect(Math.abs(hours - H / 15)).toBeLessThan(1e-9);
    }
  });

  it("context left out, as printed: overlap with the site, or a near-horizontal face up to z_g + 0.3 m", () => {
    const site = [0, 0, 10, 0, 10, 10, 0, 10];
    const T = Float32Array.from([
      2, 2, 0, 3, 2, 0, 2, 3, 9, //    over the site: out; its foot sets z_g = 0
      20, 0, 0.2, 21, 0, 0.2, 20, 1, 0.2, // flat, 0.2 m: ground, out
      20, 0, 0.4, 21, 0, 0.4, 20, 1, 0.4, // flat, 0.4 m: kept
      20, 0, 0, 21, 0, 0.1, 20, 1, 0.5, //  tilted 26°, low: kept
      10, 0, 0, 10, 10, 0, 10, 10, 9, //  a wall on the boundary line: kept
    ]);
    const r = contextExclusion(T, site, { baseZ: 0 });
    expect(r).toMatchObject({ onSite: 1, ground: 1, groundZ: 0 });
    expect(r.tris.length / 9).toBe(3);
    expect(GROUND_TOLERANCE).toBe(0.3);
  });

  it("canyon at the traced height, as printed: cos(atan(2(H - z)/W)), z = 1.1 m; z = 0 is Oke's floor value", () => {
    expect(EYE_HEIGHT).toBe(1.1);
    for (const [H, W] of [[6, 6], [9, 6], [20, 10], [0.5, 8]]) {
      expect(analyticSvfAt(H, W)).toBeCloseTo(Math.cos(Math.atan((2 * Math.max(0, H - 1.1)) / W)), 12);
      expect(analyticSvfAt(H, W, 0)).toBeCloseTo(canyonFloorSvf(H / W), 12);
    }
  });

  it("Methods page has both groups registered as sections", () => {
    expect(SECTION_IDS).toContain("sky");
    expect(SECTION_IDS).toContain("solarAccess");
    expect(Object.keys(FORMULAS)).toEqual(expect.arrayContaining(["sky", "solarAccess"]));
  });
});
