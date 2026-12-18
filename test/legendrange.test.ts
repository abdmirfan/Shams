import { describe, expect, it } from "vitest";
import { applyLegendRange, cleanLegendRange, legendRampCss, valueToRgb, sunHoursLegend } from "../src/analysis";
import { cleanSettings } from "../src/ui/analyses/pv";

describe("legend range", () => {
  const auto = sunHoursLegend(new Float32Array([0, 3, 7.2]), 6, "ecotect");
  it("automatic leaves the legend as made", () => {
    const l = applyLegendRange(auto, cleanLegendRange(undefined));
    expect(l).toMatchObject({ min: 0, max: auto.max, ticks: auto.ticks });
    expect(l.steps).toBeUndefined();
  });
  it("fixed uses the range and band edges as ticks", () => {
    const l = applyLegendRange(auto, { mode: "fixed", min: 0, max: 12, steps: 4 });
    expect(l).toMatchObject({ min: 0, max: 12, steps: 4, ticks: [0, 3, 6, 9, 12] });
    const c = applyLegendRange(auto, { mode: "fixed", min: 100, max: 500, steps: 0 });
    expect(c.ticks[0]).toBe(100);
    expect(c.ticks[c.ticks.length - 1]).toBe(500);
    expect(valueToRgb(9000, c)).toEqual(valueToRgb(500, c));
  });
  it("bands quantise colours and the legend ramp", () => {
    const l = applyLegendRange(auto, { mode: "fixed", min: 0, max: 10, steps: 5 });
    expect(valueToRgb(4.1, l)).toEqual(valueToRgb(5.9, l));
    expect(valueToRgb(1, l)).not.toEqual(valueToRgb(9, l));
    expect(legendRampCss(l)).toContain("20.000%");
  });
  it("validates saved settings", () => {
    expect(cleanLegendRange({ mode: "fixed", min: 5, max: 2, steps: 99 })).toEqual({ mode: "auto", min: 0, max: 1, steps: 20 });
    expect(cleanLegendRange({ mode: "fixed", min: 1, max: 2, steps: 1 })).toEqual({ mode: "fixed", min: 1, max: 2, steps: 0 });
    expect(cleanLegendRange("x").mode).toBe("auto");
    expect(cleanSettings({ legendRange: { mode: "fixed", min: "a", max: 3 } }).legendRange.mode).toBe("fixed");
    expect(cleanSettings({}).legendRange.mode).toBe("auto");
  });
});
