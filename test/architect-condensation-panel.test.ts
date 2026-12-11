import { describe, expect, it, vi } from "vitest";
import { AR, EN } from "../src/architect/condensation/strings";
import { defaultSettings, normalizeSettings } from "../src/architect/condensation/settings";
import { checkConstruction, monthlyClimate } from "../src/architect/condensation/construction";
import { chartSvg, criticalMonth, interfaceLabels, monthRows, verdictLines } from "../src/architect/condensation/format";
import { CONSTRUCTIONS, getConstruction, getMaterial, prop } from "../src/materials/library";

const vt = (id: string) => getMaterial(id)?.category === "metal";
const name = (id: string) => getMaterial(id)?.names.en ?? id;
// A cold, humid synthetic year so the check has something to say.
const hot = monthlyClimate(Array.from({ length: 8760 }, () => 5), Array.from({ length: 8760 }, () => 85));

describe("condensation settings", () => {
  it("defaults", () => {
    expect(defaultSettings()).toEqual({ v: 1, construction: "wall-brick-240", humidityClass: 2, cooled: true });
  });
  it("normalises bad input", () => {
    expect(normalizeSettings(null)).toEqual(defaultSettings());
    expect(normalizeSettings({ construction: "nope", humidityClass: 9, cooled: "yes" })).toEqual(defaultSettings());
    expect(normalizeSettings({ humidityClass: 3.5 }).humidityClass).toBe(2);
    expect(normalizeSettings({ humidityClass: "4", cooled: false })).toMatchObject({ humidityClass: 4, cooled: false });
    const id = CONSTRUCTIONS[CONSTRUCTIONS.length - 1].id;
    expect(normalizeSettings({ construction: id }).construction).toBe(id);
  });
});

describe("condensation strings", () => {
  it("EN and AR have the same keys and no empty text", () => {
    expect(Object.keys(AR).sort()).toEqual(Object.keys(EN).sort());
    expect(AR.months).toHaveLength(12);
    expect(AR.humidityClasses).toHaveLength(5);
    for (const [k, v] of Object.entries(AR)) if (typeof v === "string") expect(v.length, k).toBeGreaterThan(0);
    expect(AR.months[0]).toBe("كانون الثاني");
  });
});

describe("result formatting", () => {
  const c = getConstruction("wall-brick-240")!;
  it("gives verdicts, table rows and a chart for a full check", () => {
    const check = checkConstruction(c, prop, hot, { humidityClass: 2, coolTo: null }, vt);
    expect(check.result).not.toBeNull();
    const lines = verdictLines(check, interfaceLabels(c, name, EN), name, EN);
    expect(lines[lines.length - 1].text).toContain("W/m");
    expect(lines.some((l) => /Interstitial/.test(l.text))).toBe(true);
    expect(lines.some((l) => /Surface mould/.test(l.text))).toBe(true);
    expect(monthRows(check.result!, AR)).toHaveLength(12);
    expect(criticalMonth(check.result!)).toBeGreaterThanOrEqual(0);
    const labels = interfaceLabels(c, name, EN);
    expect(labels).toHaveLength(c.layers.length + 1);
    expect(labels[0]).toBe("inside surface");
  });
  it("reports accumulation in a cold climate", () => {
    const cold = monthlyClimate(Array.from({ length: 8760 }, () => -5), Array.from({ length: 8760 }, () => 90));
    const check = checkConstruction(c, prop, cold, { humidityClass: 5, coolTo: null }, vt);
    expect(check.result!.maxAccum).toBeGreaterThan(0);
    const text = verdictLines(check, interfaceLabels(c, name, EN), name, EN).map((l) => l.text).join("\n");
    expect(text).toMatch(/water accumulates, at most .* at .* in /);
    expect(text).toMatch(/not dry out|dries out/);
  });
  it("reports missing mu and skipped constructions without a result", () => {
    const missing = verdictLines({ result: null, missingMu: ["x-mat"], uValue: 1.2 }, [], (i) => i, EN);
    expect(missing.map((l) => l.text).join(" ")).toContain("Not checked");
    expect(missing.map((l) => l.text).join(" ")).toContain("x-mat");
    expect(verdictLines({ result: null, missingMu: [], uValue: 1, skipped: "interior" }, [], name, EN).some((l) => l.text.includes("Not applicable"))).toBe(true);
    expect(verdictLines({ result: null, missingMu: [], uValue: 1, skipped: "ground" }, [], name, AR).some((l) => l.text.includes("لا ينطبق"))).toBe(true);
  });
  it("draws an svg of the critical month", () => {
    const check = checkConstruction(c, prop, hot, { humidityClass: 2, coolTo: null }, vt);
    const r = check.result!;
    const layers = [...c.layers].reverse().map((l) => ({ name: l.material, R: 0.1, sd: 0.5 }));
    const ch = chartSvg(r.months[criticalMonth(r)], layers, name, EN, criticalMonth(r));
    expect(ch.svg.startsWith("<svg")).toBe(true);
    expect(ch.svg).not.toContain("NaN");
    expect(ch.legend).toHaveLength(layers.length);
  });
});

describe("module registration", () => {
  it("has the expected shape", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const { CONDENSATION_MODULE } = await import("../src/architect/condensation/module");
    expect(CONDENSATION_MODULE.id).toBe("condensationCheck");
    expect(CONDENSATION_MODULE.tab).toBe("reports");
    expect(CONDENSATION_MODULE.title()).toBe("Condensation check");
    expect(typeof CONDENSATION_MODULE.create).toBe("function");
    vi.unstubAllGlobals();
  });
});

/** Just enough DOM for ui/dom's h() and the panel (no DOM library in this project's tests). */
class FakeEl {
  children: (FakeEl | string)[] = [];
  attrs: Record<string, string> = {};
  className = "";
  innerHTML = "";
  constructor(public tag: string) {}
  get firstChild() { return this.children[0] ?? null; }
  append(...c: (FakeEl | string)[]) { this.children.push(...c); }
  removeChild(c: FakeEl | string) { this.children.splice(this.children.indexOf(c), 1); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener() {}
  get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  all(): FakeEl[] { return [this, ...this.children.flatMap((c) => (typeof c === "string" ? [] : c.all()))]; }
}

describe("panel climate follows the site", () => {
  it("reads the climate again after a change of site and names the weather file", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t) });
    const { CondensationPanel } = await import("../src/architect/condensation/panel");
    let site = "baghdad";
    const reads: string[] = [];
    const panel = new CondensationPanel({
      climateKey: () => `${site}@2026.2`,
      climate: async () => {
        reads.push(site);
        const t = site === "baghdad" ? 12 : 2;
        return { dryBulb: new Array(8760).fill(t), rh: new Array(8760).fill(70), label: `${site} ERA5 2026.2` };
      },
    });
    const root = new FakeEl("div");
    const settle = () => new Promise((r) => setTimeout(r, 0));
    panel.renderPanel(root as never);
    await settle();
    const fileLine = () => root.all().find((e) => e.attrs["data-role"] === "weather-file")?.textContent ?? "";
    expect(fileLine()).toContain("baghdad ERA5 2026.2");
    site = "erbil";
    panel.setActive(true);
    await settle();
    expect(reads).toEqual(["baghdad", "erbil"]);
    expect(fileLine()).toContain("erbil ERA5 2026.2");
    expect(fileLine()).not.toContain("baghdad");
    // shown again on the same site: no new read
    panel.setActive(true);
    await settle();
    expect(reads).toEqual(["baghdad", "erbil"]);
    panel.dispose();
    vi.unstubAllGlobals();
  });
});
