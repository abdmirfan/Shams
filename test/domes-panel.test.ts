import { describe, expect, it } from "vitest";
import { cleanDomesSettings, compassWord, defaultDomesSettings, domeResolution, domesModule } from "../src/ui/analyses/domes";
import { DOMES_AR, DOMES_EN } from "../src/ui/analyses/domes-strings";
import { cleanPeriodChoice, periodOf } from "../src/ui/period";
import { ALL_ANALYSES } from "../src/ui/analyses/index";
import { MODULE_ICONS } from "../src/ui/ribbon";

describe("sky & radiation domes panel: settings", () => {
  it("junk gives the defaults; valid values survive a round trip through JSON", () => {
    expect(cleanDomesSettings(null)).toEqual(defaultDomesSettings());
    expect(cleanDomesSettings("x")).toEqual(defaultDomesSettings());
    const s = { ...defaultDomesSettings(), showRose: true, part: "direct", unit: "w", centre: "point", point: [3.5, -2], pointHeight: 12, obstruction: false, scale: 1.5, reflectance: 0.35, ground: "ladybug", azimuths: 36, roseCount: 16, roseTilt: 30, density: 2 };
    expect(cleanDomesSettings(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it("bad values are clamped or replaced field by field", () => {
    const c = cleanDomesSettings({
      showSky: false, showDome: false, showRose: false, part: "x", unit: 3, centre: "point", point: [1, "a"], pointHeight: -5,
      scale: 99, reflectance: 7, ground: "moon", azimuths: 50, roseCount: 7, roseTilt: 120, density: 3, period: { preset: "bogus", month: 14, custom: { startDay: 0, endHour: 30 } },
    });
    expect(c.showDome).toBe(true); // at least one drawing
    expect(c.part).toBe("total");
    expect(c.unit).toBe("kwh");
    expect(c.centre).toBe("ground"); // a point centre without a point
    expect(c.point).toBeNull();
    expect(c.pointHeight).toBe(0);
    expect(c.scale).toBe(3);
    expect(c.reflectance).toBe(1);
    expect(c.ground).toBe("isotropic");
    expect([c.azimuths, c.roseCount, c.roseTilt, c.density]).toEqual([72, 36, 90, 1]);
    expect(c.period.preset).toBe("year");
    expect(c.period.month).toBe(12);
    expect(c.period.custom.startDay).toBe(1);
    expect(c.period.custom.endHour).toBe(23);
  });
  it("period choice: presets and clamped custom days", () => {
    expect(periodOf(cleanPeriodChoice({ preset: "month", month: 2 }))).toMatchObject({ startMonth: 2, startDay: 1, endMonth: 2, endDay: 28 });
    expect(periodOf(cleanPeriodChoice({ preset: "custom", custom: { startMonth: 4, startDay: 31, endMonth: 6, endDay: 31, startHour: 6, endHour: 18 } }))).toEqual({ startMonth: 4, startDay: 30, endMonth: 6, endDay: 30, startHour: 6, endHour: 18 });
  });
  it("dome resolutions, compass words, registry and strings", () => {
    expect(domeResolution(72)).toEqual([72, 18]);
    expect(domeResolution(24)).toEqual([24, 6]);
    expect(domeResolution(5)).toEqual([72, 18]);
    expect(compassWord(180)).toBe("S");
    expect(compassWord(359)).toBe("N");
    expect(compassWord(112.5)).toBe("ESE");
    expect(ALL_ANALYSES).toContain(domesModule);
    expect(domesModule.tab).toBe("sun");
    expect(MODULE_ICONS[domesModule.id]).toBe("dome");
    // Arabic has every key of the English strings, translated (not left empty).
    const keys = (o: Record<string, unknown>, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`]));
    expect(keys(DOMES_AR)).toEqual(keys(DOMES_EN));
    expect(DOMES_AR.title).not.toBe(DOMES_EN.title);
  });
});
