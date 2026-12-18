import { describe, expect, it, vi } from "vitest";
import { normalizeComplianceSettings } from "../src/architect/compliance/panel";

class FakeEl {
  children: (FakeEl | string)[] = [];
  attrs: Record<string, string> = {};
  className = "";
  constructor(public tag: string) {}
  get firstChild() { return this.children[0] ?? null; }
  append(...c: (FakeEl | string)[]) { this.children.push(...c); }
  removeChild(c: FakeEl | string) { this.children.splice(this.children.indexOf(c), 1); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener() {}
  set textContent(v: string) { this.children = [v]; }
  get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  all(): FakeEl[] { return [this, ...this.children.flatMap((c) => (typeof c === "string" ? [] : c.all()))]; }
}

describe("compliance settings", () => {
  it("normalises", () => {
    expect(normalizeComplianceSettings(null)).toEqual({ v: 1, projectType: "newConstruction", glareChecked: false });
    expect(normalizeComplianceSettings({ projectType: "healthcare" })).toEqual({ v: 1, projectType: "healthcare", glareChecked: false });
    expect(normalizeComplianceSettings({ glareChecked: "yes" }).glareChecked).toBe(false);
    expect(normalizeComplianceSettings({ glareChecked: true }).glareChecked).toBe(true);
  });
});

describe("compliance panel", () => {
  it("shows five cards, says what is needed, then verdicts from an injected source", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t) });
    const { CompliancePanel } = await import("../src/architect/compliance/panel");
    const dhi = new Float32Array(8760);
    for (let i = 0; i < 4380; i++) dhi[i] = 150;
    let src: unknown = null;
    const saved: string[] = [];
    const panel = new CompliancePanel({
      climate: async () => ({ lat: 33.31, label: "Baghdad ERA5 2026.2", dhi, dhIllum: null }),
      source: () => src as never,
      place: () => ({ country: "Iraq", city: "Baghdad" }),
      save: async (name, text) => { saved.push(name, text); return name; },
    });
    const root = new FakeEl("div");
    panel.renderPanel(root as never);
    await new Promise((r) => setTimeout(r, 0));
    const cards = () => root.all().filter((e) => e.attrs["data-card"]);
    expect(cards().map((c) => `${c.attrs["data-card"]}:${c.attrs["data-status"]}`)).toEqual(["leed:needsInput", "en17037:needsInput", "breeam:notAvailable", "edge:export", "iraq501:notAvailable"]);
    expect(root.textContent).toContain("Needs: an annual daylight run");
    expect(root.textContent).toContain("Not a certification review");
    expect(root.textContent).toContain("Nicosia");
    src = {
      annual: { spaces: [{ id: "o", name: "Office", area: 30, regularlyOccupied: true, sda: 0.7, ase: 0.2 }, { id: "m", name: "Meeting", area: 10, regularlyOccupied: true, sda: 0.1, ase: 0 }], gridSize: 0.5, workPlaneHeight: 0.75, occupancy: { start: 8, end: 18 }, blindsRuleApplied: false, source: "Radiance annual (synthetic)" },
      edge: { envelope: [{ kind: "window", boundary: "outdoors", area: 10, azimuth: 180, tilt: 90, uValue: 2.8, shgc: 0.4 }, { kind: "wall", boundary: "outdoors", area: 90, azimuth: 180, tilt: 90, uValue: 0.6 }] },
    };
    await panel.compute();
    const leed = cards()[0];
    expect(leed.attrs["data-status"]).toBe("compliantPending");
    expect(leed.textContent).toContain("Compliant pending glare control (this credit only): LEED v4.1 Daylight, Option 1: sDA criterion met, 2 points; compliant pending the glare-control requirement, which Noor does not check (provisional: the LM-83 operable-blind rule was not applied");
    expect(leed.all().some((e) => e.attrs["data-role"] === "leed-glare")).toBe(true);
    panel.applySettings({ glareChecked: true });
    await panel.compute();
    expect(cards()[0].attrs["data-status"]).toBe("compliant");
    expect(cards()[0].textContent).toContain("LEED v4.1 Daylight, Option 1: compliant, 2 points (provisional:");
    expect(leed.textContent).toContain("work plane 0.750 m");
    expect(leed.textContent).toContain("ASE1000,250 above 10 % in: Office");
    const edge = cards()[3];
    expect(edge.textContent).toContain("Baghdad");
    const btn = edge.all().find((e) => e.tag === "button")!;
    expect(btn.textContent).toBe("Save input sheet (CSV)");
    panel.dispose();
    vi.unstubAllGlobals();
  });
  it("registers under reports and in the analyses list", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const { COMPLIANCE_MODULE } = await import("../src/architect/compliance/module");
    expect(COMPLIANCE_MODULE).toMatchObject({ id: "greenPrechecks", tab: "reports" });
    expect(COMPLIANCE_MODULE.title()).toBe("Green-building pre-checks");
    const { ANALYSES, ALL_ANALYSES } = await import("../src/ui/analyses/index");
    // Hidden from the app for now (src/ui/analyses/hidden.ts), still registered.
    expect(ALL_ANALYSES.map((m) => m.id)).toEqual(expect.arrayContaining(["overheatingCheck", "greenPrechecks"]));
    expect(ANALYSES.map((m) => m.id)).not.toEqual(expect.arrayContaining(["overheatingCheck"]));
    vi.unstubAllGlobals();
  });
});
