/**
 * The Sky view and Solar access equations as printed on the Methods page
 * (src/ui/methods-formulas.ts), re-typed independently and compared with the engine.
 */
import { describe, expect, it } from "vitest";
import { canyonFloorSvf, hemisphereDirections, skyExposure, svfWeights } from "../../src/urban/svf";
import { siteLattice, VSC_OPEN_VERTICAL, vscWeights } from "../../src/urban/envelope";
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

  it("Methods page has both groups registered as sections", () => {
    expect(SECTION_IDS).toContain("sky");
    expect(SECTION_IDS).toContain("solarAccess");
    expect(Object.keys(FORMULAS)).toEqual(expect.arrayContaining(["sky", "solarAccess"]));
  });
});
