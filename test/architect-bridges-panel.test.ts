/** Thermal-bridge tool: settings, strings, formatting, the panel (fake DOM) and the module entry. */
import { describe, expect, it, vi } from "vitest";
import { AR, EN } from "../src/architect/bridges/strings";
import { BOUNDS, defaultSettings, FLOORS, GROUND_FLOORS, junctionInput, normalizeSettings, ROOFS, WALLS } from "../src/architect/bridges/settings";
import { runBridge, type BridgeResult } from "../src/architect/bridges/compute";
import { errorText, flankRows, fRsiLines, htbLines, meshLine, num, psiLines, sectionSvg, tempColor } from "../src/architect/bridges/format";
import { JUNCTION_TYPES } from "../src/architect/bridges/junctions";

const LRI = "⁦", PDI = "⁩";
const fillAR = (t: string, month: string) => t.replace("{month}", month);

describe("bridge settings", () => {
  it("defaults use library constructions of the right kind", () => {
    const d = defaultSettings();
    expect(d).toMatchObject({ v: 1, junction: "slab", wall: "wall-brick-240", dims: "external" });
    expect(WALLS().some((c) => c.id === d.wall)).toBe(true);
    expect(ROOFS().some((c) => c.id === d.roof)).toBe(true);
    expect(FLOORS().some((c) => c.id === d.floor)).toBe(true);
    expect(GROUND_FLOORS().some((c) => c.id === d.groundFloor)).toBe(true);
    expect(WALLS().some((c) => c.door || c.exposure === "interior")).toBe(false);
  });
  it("normalises bad input field by field", () => {
    expect(normalizeSettings(null)).toEqual(defaultSettings());
    expect(normalizeSettings("x")).toEqual(defaultSettings());
    const bad = normalizeSettings({ junction: "bridge", wall: "roof-slab", roof: "wall-brick-240", floor: "nope", lintel: "wood", dims: "both", insulation: "glass", wallInsulation: -1, parapet: 9, length: Infinity, thermalBreak: "yes", humidityClass: 7, cooled: 1 });
    expect(bad).toEqual(defaultSettings());
    const ok = normalizeSettings({ junction: "window", wall: "wall-block-200", lintel: "steel", dims: "internal", wallInsulation: "0.05", parapet: 0, humidityClass: "3", cooled: false, thermalBreak: true, floorWidth: 12 });
    expect(ok).toMatchObject({ junction: "window", wall: "wall-block-200", lintel: "steel", dims: "internal", wallInsulation: 0.05, parapet: 0, humidityClass: 3, cooled: false, thermalBreak: true, floorWidth: 12 });
    for (const [k, [lo, hi]] of Object.entries(BOUNDS)) {
      expect(normalizeSettings({ [k]: lo - 1 })[k as keyof typeof BOUNDS], k).toBe(defaultSettings()[k as keyof typeof BOUNDS]);
      expect(normalizeSettings({ [k]: hi })[k as keyof typeof BOUNDS], k).toBe(hi);
    }
  });
  it("every junction type builds a solver input from the defaults", () => {
    for (const t of JUNCTION_TYPES) expect(junctionInput({ ...defaultSettings(), junction: t }).wall.length).toBeGreaterThan(0);
    const ins = junctionInput({ ...defaultSettings(), wallInsulation: 0.05 }).wall;
    expect(ins[1].material).toBe("eps"); // behind the outer render
  });
});

describe("bridge strings", () => {
  const shape = (o: unknown): unknown => (Array.isArray(o) ? o.map(shape) : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).sort().map(([k, v]) => [k, shape(v)])) : typeof o);
  it("EN and AR have the same keys (nested) and no empty text", () => {
    expect(shape(AR)).toEqual(shape(EN));
    const walk = (o: unknown, path: string) => {
      if (typeof o === "string") expect(o.length, path).toBeGreaterThan(0);
      else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`);
    };
    walk(AR, "AR");
    walk(EN, "EN");
    for (const t of JUNCTION_TYPES) expect(AR.junctions[t]).toMatch(/[؀-ۿ]/);
  });
  it("the same {placeholders} in both languages", () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of Object.keys(EN) as (keyof typeof EN)[]) if (typeof EN[k] === "string") expect(ph(AR[k] as string), k).toEqual(ph(EN[k] as string));
  });
});

describe("bridge formatting", () => {
  const r: BridgeResult = runBridge({ input: junctionInput(defaultSettings()), meshCheck: true });
  it("isolates the numbers only; unit words stay outside", () => {
    const ar = psiLines(r, AR).map((l) => l.text);
    expect(ar[0]).toMatch(new RegExp(`${LRI}0\\.3\\d\\d${PDI} واط/\\(م·ك\\)`));
    expect(ar[0]).not.toMatch(new RegExp(`${LRI}[^${PDI}]*واط`));
    const en = psiLines(r, EN).map((l) => l.text);
    expect(en[1]).toContain(`${LRI}${num(r.psiInt, 3)}${PDI} W/(m·K)`);
    expect(num(-0.5, 2)).toBe("−0.50");
    expect(num(-0.0001, 2)).toBe("0.00");
  });
  it("flank rows, f_Rsi verdicts, H_tb and the mesh line", () => {
    expect(flankRows(r, EN)).toHaveLength(1);
    expect(flankRows(r, AR)[0].name).toBe("الجدار");
    const ok = fRsiLines(r, { fMin: 0.3, month: 11, fCond: 0.1 }, EN);
    expect(ok.some((l) => l.kind === "ok" && l.text.includes("December"))).toBe(true);
    const bad = fRsiLines(r, { fMin: 0.9, month: 0, fCond: 0.8 }, AR);
    expect(bad.some((l) => l.kind === "warn" && l.text.includes("كانون الثاني"))).toBe(true);
    expect(fRsiLines(r, null, EN).some((l) => l.text === EN.fRsiNoHeating)).toBe(true);
    expect(fRsiLines(r, new Error("offline"), EN).some((l) => l.text.includes("offline"))).toBe(true);
    const h = htbLines(r, "external", 10, 30, EN);
    expect(h[0].text).toContain(`${LRI}${num(r.psiExt * 10, 2)}${PDI} W/K`);
    expect(h.some((l) => /adds .* % to/.test(l.text))).toBe(true);
    const hi = htbLines(r, "internal", 10, 30, EN);
    expect(hi[0].text).toContain(num(r.psiInt * 10, 2));
    expect(meshLine(r, EN)[0].text).toMatch(/nodes/);
  });
  it("draws the section without NaN", () => {
    const svg = sectionSvg(r.plot, r.fRsiAt, EN);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).not.toContain("NaN");
    expect(svg).toContain("<circle");
    expect(r.plot.isotherms.length).toBeGreaterThan(3);
    expect(r.plot.edges.length % 4).toBe(0);
    expect(tempColor(-5)).toBe(tempColor(0));
    expect(tempColor(25)).toBe("#d7191c");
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

describe("bridge panel", () => {
  const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms));
  it("solves (in place without Web Workers), compares with the site's requirement and saves settings", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t) });
    const { BridgePanel } = await import("../src/architect/bridges/panel");
    const reads: string[] = [];
    let site = "baghdad";
    const panel = new BridgePanel({
      climateKey: () => site,
      climate: async () => { reads.push(site); return { dryBulb: new Array(8760).fill(site === "baghdad" ? 8 : 2), rh: new Array(8760).fill(70), label: `${site} test` }; },
    });
    panel.applySettings({ junction: "corner" });
    const root = new FakeEl("div");
    panel.renderPanel(root as never);
    expect(panel.isRunning()).toBe(true);
    for (let k = 0; k < 100 && panel.isRunning(); k++) await settle(20);
    expect(panel.isRunning()).toBe(false);
    const text = root.textContent;
    expect(text).toContain("ψ, external dimensions");
    expect(text).toMatch(/Mould (criterion met|risk)/);
    expect(root.all().some((e) => e.innerHTML.startsWith("<svg"))).toBe(true);
    expect(root.all().find((e) => e.attrs["data-role"] === "weather-file")?.textContent).toContain("baghdad test");
    expect(panel.getSettings().junction).toBe("corner");
    site = "erbil";
    panel.setActive(true);
    for (let k = 0; k < 100 && (panel.isRunning() || reads.length < 2); k++) await settle(20);
    expect(reads).toEqual(["baghdad", "erbil"]);
    panel.dispose();
    vi.unstubAllGlobals();
  });
  it("shows a solver error and keeps psi when the climate fails", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t) });
    const { BridgePanel } = await import("../src/architect/bridges/panel");
    const p1 = new BridgePanel({ compute: async () => { throw new RangeError("bad dimension"); }, climate: async () => ({ dryBulb: [], rh: [] }) });
    const r1 = new FakeEl("div");
    p1.renderPanel(r1 as never);
    await settle(10);
    expect(r1.textContent).toContain("bad dimension");
    p1.dispose();
    const p2 = new BridgePanel({ compute: async (j) => runBridge({ ...j, meshCheck: false }), climate: async () => { throw new Error("no weather file"); } });
    const r2 = new FakeEl("div");
    p2.renderPanel(r2 as never);
    for (let k = 0; k < 100 && p2.isRunning(); k++) await settle(20);
    expect(r2.textContent).toContain("ψ, external dimensions");
    expect(r2.textContent).toContain("no weather file");
    p2.dispose();
    vi.unstubAllGlobals();
  });
});

describe("bridge panel: review fixes", () => {
  const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms));
  const stubs = () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t) });
  };
  it("S3: psi is shown before the requirement is known and stays when the requirement cannot be worked out", async () => {
    stubs();
    const { BridgePanel } = await import("../src/architect/bridges/panel");
    // The climate never arrives: psi is shown with a pending note.
    const p1 = new BridgePanel({ compute: async (j) => runBridge({ ...j, meshCheck: false }), climate: () => new Promise(() => {}) });
    const r1 = new FakeEl("div");
    p1.renderPanel(r1 as never);
    for (let k = 0; k < 100 && !r1.textContent.includes("ψ, external"); k++) await settle(20);
    expect(r1.textContent).toContain("ψ, external dimensions");
    expect(r1.textContent).toContain(EN.fRsiPending);
    p1.dispose();
    // A weather file with an empty month: monthlyClimate throws inside the requirement, psi stays, the reason is in the UI language.
    const empty = { dryBulb: new Array(8760).fill(5).map((v, h) => (h < 744 ? NaN : v)), rh: new Array(8760).fill(70), label: "gap" };
    const p2 = new BridgePanel({ compute: async (j) => runBridge({ ...j, meshCheck: false }), climate: async () => empty });
    const r2 = new FakeEl("div");
    p2.renderPanel(r2 as never);
    for (let k = 0; k < 100 && p2.isRunning(); k++) await settle(20);
    expect(r2.textContent).toContain("ψ, external dimensions");
    expect(r2.textContent).toContain("Mould check unavailable: the site's weather file has no data for January.");
    p2.dispose();
    vi.unstubAllGlobals();
  });
  it("S4: a model edit solves nothing again; a new site only works out the requirement again", async () => {
    stubs();
    const { BridgePanel } = await import("../src/architect/bridges/panel");
    let solves = 0, reads = 0, site = "a";
    const panel = new BridgePanel({
      compute: async (j) => { solves++; return runBridge({ ...j, meshCheck: false }); },
      climateKey: () => site,
      climate: async () => { reads++; return { dryBulb: new Array(8760).fill(5), rh: new Array(8760).fill(70), label: site }; },
    });
    const root = new FakeEl("div");
    panel.renderPanel(root as never);
    for (let k = 0; k < 100 && panel.isRunning(); k++) await settle(20);
    expect([solves, reads]).toEqual([1, 1]);
    for (let k = 0; k < 5; k++) panel.refresh(); // model edits, same site
    await settle(20);
    expect([solves, reads]).toEqual([1, 1]);
    site = "b";
    panel.refresh();
    for (let k = 0; k < 100 && panel.isRunning(); k++) await settle(20);
    expect([solves, reads]).toEqual([1, 2]);
    expect(root.all().find((e) => e.attrs["data-role"] === "weather-file")?.textContent).toContain("b");
    expect(root.textContent).toContain("ψ, external dimensions");
    panel.dispose();
    vi.unstubAllGlobals();
  });
  it("N8/N9: Arabic colour bar unit and Arabic error sentences", () => {
    const r = runBridge({ input: junctionInput(defaultSettings()), meshCheck: false });
    expect(sectionSvg(r.plot, r.fRsiAt, AR)).toContain("20 °م");
    expect(sectionSvg(r.plot, r.fRsiAt, EN)).toContain("20 °C");
    expect(errorText(new RangeError("no weather data in month 2"), AR)).toBe(fillAR(AR.errors.weatherMonth, "شباط"));
    expect(errorText(new Error("solver did not converge (residual 1e-3 after 20000 iterations)"), AR)).toBe(AR.errors.converge);
    expect(errorText(new RangeError("wall thickness must be > 0"), AR)).toBe(AR.errors.dimension);
    expect(errorText(new RangeError('no conductivity for material "x"'), AR)).toContain(`${LRI}x${PDI}`);
    expect(errorText(new Error("offline"), AR)).toBe(`${LRI}offline${PDI}`);
    expect(AR.errors.worker).toMatch(/[؀-ۿ]/);
  });
  it("N12: a message the worker's reply cannot be read from fails the run instead of hanging", async () => {
    class FakeWorker {
      onmessage: ((ev: unknown) => void) | null = null;
      onmessageerror: ((ev: unknown) => void) | null = null;
      onerror: ((ev: unknown) => void) | null = null;
      postMessage() { setTimeout(() => this.onmessageerror?.({}), 0); }
      terminate() {}
    }
    vi.stubGlobal("Worker", FakeWorker);
    const { BridgeClient, BridgeWorkerError } = await import("../src/architect/bridges/client");
    const c = new BridgeClient();
    await expect(c.run({ input: junctionInput(defaultSettings()) })).rejects.toBeInstanceOf(BridgeWorkerError);
    c.dispose();
    vi.unstubAllGlobals();
  });
});

describe("module registration", () => {
  it("is listed under reports with a stable id", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const { BRIDGES_MODULE } = await import("../src/architect/bridges/module");
    const { ANALYSES } = await import("../src/ui/analyses");
    expect(BRIDGES_MODULE.id).toBe("thermalBridges");
    expect(BRIDGES_MODULE.tab).toBe("reports");
    expect(BRIDGES_MODULE.title()).toBe("Thermal bridges");
    expect(ANALYSES).toContain(BRIDGES_MODULE);
    expect(new Set(ANALYSES.map((m) => m.id)).size).toBe(ANALYSES.length);
    vi.unstubAllGlobals();
  });
});
