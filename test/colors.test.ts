import { describe, expect, it } from "vitest";
import {
  gridVertexColors, niceRange, niceTicks, oklabLightness, paletteCss, paletteRgb,
  sunHoursLegend, valueToRgb, ZERO_GREY, type PaletteName,
} from "../src/analysis/colors";

describe("legend colours", () => {
  for (const name of ["sun", "cool"] as PaletteName[]) {
    it(`"${name}" ramp: lightness rises steadily, colours stay in gamut`, () => {
      let prev = -1;
      const steps: number[] = [];
      for (let i = 0; i <= 100; i++) {
        const c = paletteRgb(i / 100, name);
        for (const v of c) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
        const L = oklabLightness(c);
        expect(L).toBeGreaterThan(prev);
        if (prev >= 0) steps.push(L - prev);
        prev = L;
      }
      // Near-equal perceptual steps (perceptual uniformity in lightness).
      expect(Math.max(...steps) / Math.min(...steps)).toBeLessThan(1.5);
      expect(oklabLightness(paletteRgb(1, name)) - oklabLightness(paletteRgb(0, name))).toBeGreaterThan(0.6);
    });
  }

  it("maps values, zero grey, NaN and bands", () => {
    const legend = { min: 0, max: 10, zeroColor: ZERO_GREY };
    expect(valueToRgb(0, legend)).toEqual(ZERO_GREY);
    expect(valueToRgb(10, legend)).toEqual(paletteRgb(1));
    expect(valueToRgb(99, legend)).toEqual(paletteRgb(1));
    expect(valueToRgb(5, { min: 0, max: 10 })).toEqual(paletteRgb(0.5));
    expect(valueToRgb(NaN, legend)).not.toEqual(valueToRgb(5, legend));
    const banded = { min: 0, max: 10, steps: 5 };
    expect(valueToRgb(1, banded)).toEqual(valueToRgb(1.9, banded));
    expect(valueToRgb(1, banded)).not.toEqual(valueToRgb(2.1, banded));
  });

  it("vertex colours: one colour per cell, repeated on its triangles' vertices", () => {
    const cols = gridVertexColors(new Uint32Array([0, 0, 1]), [0, 10], { min: 0, max: 10 }, false);
    expect(cols.length).toBe(27);
    expect(Array.from(cols.subarray(0, 3))).toEqual(Array.from(cols.subarray(9, 12)));
    expect(cols[18]).toBeCloseTo(paletteRgb(1)[0], 5);
    expect(paletteCss("sun")).toMatch(/^linear-gradient\(to top, #/);
  });

  it("nice ticks", () => {
    expect(niceTicks(0, 14.2)).toEqual([0, 5, 10, 15]);
    expect(niceTicks(0, 10)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(niceTicks(0, 4435)).toEqual([0, 1000, 2000, 3000, 4000, 5000]);
    expect(niceTicks(0.1, 0.7)).toEqual([0, 0.2, 0.4, 0.6, 0.8]);
    for (const [a, b] of [[0, 1], [3, 97], [0, 0.37], [12, 13], [-5, 5]]) {
      const t = niceTicks(a, b);
      expect(t.length).toBeLessThanOrEqual(6);
      expect(t.length).toBeGreaterThanOrEqual(2);
      expect(t[0]).toBeLessThanOrEqual(a);
      expect(t[t.length - 1]).toBeGreaterThanOrEqual(b);
    }
    expect(niceRange(0, 299)).toMatchObject({ min: 0, max: 300 });
    const lg = sunHoursLegend(new Float32Array([0, 3.25, 14.25]));
    expect(lg.min).toBe(0);
    expect(lg.max).toBe(15);
    expect(lg.zeroColor).toEqual(ZERO_GREY);
  });
});
