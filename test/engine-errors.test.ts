import { describe, expect, it } from "vitest";
import { engineErrorText } from "../src/engines/errors";
import { defaultSettings, EPLUS_TERRAIN, normalizeSettings } from "../src/architect/powercut/scenario";

describe("engineErrorText", () => {
  it("leaves English as it is", () => {
    expect(engineErrorText("energyplus failed (exit Some(1)): ** Severe **", false)).toBe("energyplus failed (exit Some(1)): ** Severe **");
  });
  it("gives Arabic for known engine failures and keeps the program's own text", () => {
    const t = engineErrorText("energyplus failed (exit Some(1)): ** Severe  ** bad object", true);
    expect(t).toMatch(/توقف البرنامج energyplus/);
    expect(t).toContain("** Severe  ** bad object");
    expect(engineErrorText("Simulation engines need the desktop app", true)).toMatch(/تطبيق نور المكتبي/);
    expect(engineErrorText("The energy model has problems:\nRoom A: no faces.", true)).toBe("في نموذج الطاقة مشكلات (التفاصيل بالإنكليزية):\nRoom A: no faces.");
  });
  it("translates the power-cut and energy-run notes", () => {
    expect(engineErrorText("EnergyPlus simulated day 180 to day 200 of the climate year (the study period and up to 14 days before it, all without AC).", true)).toMatch(/^حسب EnergyPlus من اليوم 180 إلى اليوم 200/);
    expect(engineErrorText("2 window(s) or glass door(s) with unidentified glass use the construction set's glazing.", true)).toMatch(/^2 من النوافذ/);
  });
  it("shows an unknown message unchanged", () => {
    expect(engineErrorText("something new", true)).toBe("something new");
  });
});

describe("power-cut terrain setting", () => {
  it("defaults to suburbs and keeps a valid saved value", () => {
    expect(defaultSettings().terrain).toBe("suburbs");
    expect(normalizeSettings({}).terrain).toBe("suburbs");
    expect(normalizeSettings({ terrain: "city" }).terrain).toBe("city");
    expect(normalizeSettings({ terrain: "Mars" }).terrain).toBe("suburbs");
    expect(EPLUS_TERRAIN.country).toBe("Country");
  });
});
