import { describe, expect, it } from "vitest";
import {
  gridVertexColors, LADYBUG_COLORSETS, niceRange, niceTicks, paletteCss, paletteFor, paletteLut, paletteRgb,
  sunHoursLegend, valueToRgb, ZERO_GREY, type ColorSetName,
} from "../src/analysis/colors";

describe("legend colours", () => {
  it("palette endpoints and stop counts match the re-entered Ladybug data", () => {
    const expected: Record<string, number> = {
      original: 10, nuanced: 11, multi_colored: 10, ecotect: 11, view_study: 10, shadow_study: 2, glare_study: 5,
      annual_comfort: 5, thermal_comfort: 5, peak_load_balance: 7, heat_sensation: 3, cold_sensation: 3, benefit_harm: 3,
      harm: 2, benefit: 2, shade_benefit_harm: 11, shade_harm: 6, shade_benefit: 6, energy_balance: 10,
      energy_balance_storage: 11, therm: 16, cloud_cover: 4, black_to_white: 2, blue_green_red: 3, openstudio_palette: 14,
      viridis: 5, cividis: 5, parula: 8,
    };
    for (const [name, n] of Object.entries(expected)) {
      const stops = LADYBUG_COLORSETS[name as ColorSetName];
      expect(stops.length, name).toBe(n);
      const lut = paletteLut(name as ColorSetName);
      expect(lut.length).toBe(256 * 3);
      for (let c = 0; c < 3; c++) {
        expect(lut[c] * 255).toBeCloseTo(stops[0][c], 4);
        expect(lut[255 * 3 + c] * 255).toBeCloseTo(stops[n - 1][c], 4);
      }
    }
    expect(LADYBUG_COLORSETS.original[0]).toEqual([75, 107, 169]);
    expect(LADYBUG_COLORSETS.original[9]).toEqual([234, 38, 0]);
    expect(LADYBUG_COLORSETS.ecotect[0]).toEqual([0, 0, 255]);
    expect(LADYBUG_COLORSETS.ecotect[10]).toEqual([255, 255, 0]);
  });

  it("blends linearly between evenly spaced stops, in sRGB", () => {
    // black_to_white has two stops: the middle is mid grey.
    const m = paletteRgb(0.5, "black_to_white");
    for (const v of m) expect(v).toBeCloseTo(0.5, 2);
    // ecotect has 11 stops: t = 0.05 is half way from stop 0 to stop 1.
    const e = paletteRgb(0.05, "ecotect");
    expect(e[0] * 255).toBeCloseTo(26.5, 0);
    expect(e[2] * 255).toBeCloseTo(228.5, 0);
  });

  it("every map defaults to Ladybug's original set (signed maps keep a neutral-centred set)", () => {
    expect(paletteFor("sunHours")).toBe("original");
    expect(paletteFor("radiation")).toBe("original");
    expect(paletteFor("windRose")).toBe("original");
    expect(paletteFor("viewPercent")).toBe("original");
    expect(sunHoursLegend([1, 2]).palette).toBe("original");
  });

  it("clears the tools' remembered colour picks once when the defaults change", async () => {
    const { resetColourPicksOnce, COLOUR_DEFAULTS_VERSION } = await import("../src/analysis/colorsets");
    const m = new Map<string, string>([["shams.sunColours", "ecotect"], ["shams.radColours", "viridis"], ["shams.north", "12"]]);
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    expect(resetColourPicksOnce(store)).toBe(true);
    expect(m.has("shams.sunColours") || m.has("shams.radColours")).toBe(false);
    expect(m.get("shams.north")).toBe("12");
    expect(m.get("shams.colourDefaults")).toBe(COLOUR_DEFAULTS_VERSION);
    m.set("shams.sunColours", "ecotect");
    expect(resetColourPicksOnce(store)).toBe(false);
    expect(m.get("shams.sunColours")).toBe("ecotect");
  });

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
    expect(paletteCss("ecotect")).toMatch(/^linear-gradient\(to top, #/);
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
