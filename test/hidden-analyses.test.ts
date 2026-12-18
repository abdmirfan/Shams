import { describe, expect, it, vi } from "vitest";
import { HIDDEN_ANALYSES, isMethodsSectionHidden } from "../src/ui/analyses/hidden";

describe("analyses hidden for now", () => {
  it("are left out of the app's list but stay registered", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const { ANALYSES, ALL_ANALYSES } = await import("../src/ui/analyses/index");
    const all = ALL_ANALYSES.map((m) => m.id);
    for (const id of HIDDEN_ANALYSES) expect(all).toContain(id); // a typo here would hide nothing
    expect(ANALYSES.some((m) => HIDDEN_ANALYSES.has(m.id))).toBe(false);
    expect(ANALYSES.length).toBe(ALL_ANALYSES.length - HIDDEN_ANALYSES.size);
    vi.unstubAllGlobals();
  });
  it("keep a project's settings for a hidden panel", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const { AnalysisPanels } = await import("../src/ui/analyses/panels");
    const p = new AnalysisPanels({} as never, []);
    p.apply({ energyYear: { system: "split" }, shadingDesigner: { a: 1 } });
    expect(p.settings()).toEqual({ energyYear: { system: "split" }, shadingDesigner: { a: 1 } });
    vi.unstubAllGlobals();
  });
  it("hide their Methods sections, and only theirs", () => {
    expect(isMethodsSectionHidden("energy")).toBe(true);
    expect(isMethodsSectionHidden("daylight")).toBe(true);
    expect(isMethodsSectionHidden("crossVent")).toBe(true);
    expect(isMethodsSectionHidden("trees")).toBe(true);
    expect(isMethodsSectionHidden("sunHours")).toBe(false);
    expect(isMethodsSectionHidden("condensation")).toBe(false);
  });
});

describe("export grid toggle", () => {
  it("a transparent PNG has its own grid setting", async () => {
    const { gridKey } = await import("../src/export/grid-setting");
    expect(gridKey({ format: "png", transparent: true })).toBe("gridTransparent");
    expect(gridKey({ format: "png", transparent: false })).toBe("grid");
    expect(gridKey({ format: "jpeg", transparent: true })).toBe("grid");
  });
});
