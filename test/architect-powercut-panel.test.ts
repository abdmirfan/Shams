// Power-cut survival panel: strings parity, and the whole study with a fake EnergyPlus
// (rooms from makeRooms, the real Baghdad climate file, the real material library).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AR, EN } from "../src/architect/powercut/strings";
import { parseEpw } from "../src/climate/epw";
import { makeRooms, type RoomSourceObject } from "../src/energy/rooms";
import { libraryThermal } from "../src/energy/thermal";
import type { Vec3 } from "../src/energy/model";
import type { EnergyRun, EnergyRunInput } from "../src/energy/run";
import type { PowerCutPanelDeps, EngineState } from "../src/architect/powercut/panel";

const EPW = readFileSync(join(__dirname, "..", "data/epw/2026.2b/IRQ_Baghdad_ERA5-Shams_2026.2b.epw"), "utf8");
const OUT = parseEpw(EPW).dryBulb;

describe("power-cut strings", () => {
  it("EN and AR have the same keys (nested too), the same list lengths and no empty text", () => {
    const keys = (o: object, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
    expect(keys(AR).sort()).toEqual(keys(EN).sort());
    expect(AR.method).toHaveLength(EN.method.length);
    expect(AR.months).toHaveLength(12);
    const walk = (o: object) => Object.values(o).forEach((v) => (typeof v === "string" ? expect(v.trim().length).toBeGreaterThan(0) : walk(v)));
    walk(AR);
    walk(EN);
    // Placeholders match between the languages.
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const k of Object.keys(EN) as (keyof typeof EN)[]) if (typeof EN[k] === "string") expect(ph(AR[k] as string), k).toBe(ph(EN[k] as string));
  });
  it("the method states the assumptions and does not overclaim", () => {
    const m = EN.method.join(" ");
    expect(m).toMatch(/lights and equipment follow the program's schedules during the cut/);
    expect(m).toMatch(/Windows stay closed/);
    expect(m).toMatch(/not limits from a health standard/);
    expect(m).toMatch(/mechanical outdoor air is not simulated/);
    expect(EN.estimate).toMatch(/Simulation estimate/);
  });
});

function box(id: string, a: Vec3, b: Vec3): RoomSourceObject {
  const [x0, y0, z0] = a, [x1, y1, z1] = b;
  const v: Vec3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const positions = new Float32Array(quads.flatMap(([p, q, r, s]) => [p, q, r, p, r, s]).flatMap((i) => v[i]));
  return { id, name: id, layer: id, positions, index: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i), kind: "room" };
}
const ROOMS = makeRooms({ objects: [box("Living", [0, 0, 0], [5, 4, 3]), box("Bedroom", [5, 0, 0], [10, 4, 3])], northDeg: 0 });

/**
 * A fake EnergyPlus: each room is held at 24 °C while the AC may run and otherwise drifts towards
 * outdoors + 4 K (Bedroom faster than Living). Not physics: only to drive the panel.
 */
function fakeEngine(calls: EnergyRunInput[], hold?: Promise<void>) {
  return async (input: EnergyRunInput, opts: { signal?: AbortSignal; onProgress?: (l: string) => void }): Promise<EnergyRun> => {
    calls.push(input);
    opts.onProgress?.("Continuing Simulation at 07/01/2026 for RUNPERIOD 1");
    if (hold) await new Promise<void>((res, rej) => { hold.then(res); opts.signal?.addEventListener("abort", () => rej(new DOMException("Cancelled.", "AbortError"))); });
    const free = input.options.mode === "free-running";
    const av = input.options.availability;
    const zones = input.model.rooms.map((r, i) => {
      const k = i === 0 ? 0.08 : 0.2;
      const t = new Float32Array(8760);
      let prev = free ? OUT[0] : 24;
      for (let h = 0; h < 8760; h++) {
        prev = !free && (!av || av[h]) ? 24 : prev + k * (OUT[h] + 4 - prev);
        t[h] = prev;
      }
      return { roomId: r.id, airTemp: t, operativeTemp: t, relativeHumidity: new Float32Array(8760).fill(30) };
    });
    return {
      result: { stamp: { engineVersion: "25.2.0" }, zones, outdoor: { dryBulb: OUT, runningMean: OUT }, warnings: [] } as never,
      notes: [], cached: false, seconds: 1,
    };
  };
}

/** Just enough DOM for ui/dom's h() and the panel. */
class FakeEl {
  children: (FakeEl | string)[] = [];
  attrs: Record<string, string> = {};
  className = "";
  innerHTML = "";
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  constructor(public tag: string) {}
  get firstChild() { return this.children[0] ?? null; }
  append(...c: (FakeEl | string)[]) { this.children.push(...c); }
  removeChild(c: FakeEl | string) { this.children.splice(this.children.indexOf(c), 1); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener(k: string, f: (e: unknown) => void) { (this.listeners[k] ??= []).push(f); }
  get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  set textContent(v: string) { this.children = [v]; }
  all(): FakeEl[] { return [this, ...this.children.flatMap((c) => (typeof c === "string" ? [] : c.all()))]; }
}

async function setup(over: Partial<PowerCutPanelDeps["run"]> = {}, engine: () => Promise<EngineState> = async () => ({ ok: true })) {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("document", { createElement: (t: string) => new FakeEl(t), documentElement: {} });
  const { PowerCutPanel } = await import("../src/architect/powercut/panel");
  const calls: EnergyRunInput[] = [];
  const stages: string[] = [];
  let saved: string | null = null;
  const deps: PowerCutPanelDeps = {
    run: {
      rooms: async () => ({ ...ROOMS, version: 1 }),
      modelSha: () => "a".repeat(64),
      northDeg: () => 0,
      weatherText: async () => EPW,
      climateRelease: () => "2026.2b",
      engine: fakeEngine(calls) as never,
      thermal: () => libraryThermal(),
      ...over,
    },
    engine,
    startTask: () => ({ update: (s) => stages.push(s), done: () => stages.push("done") }),
    save: async (_n, text) => { saved = text; return "power-cut-hourly.csv"; },
  };
  const panel = new PowerCutPanel(deps);
  const el = new FakeEl("div");
  panel.renderPanel(el as never);
  await new Promise((r) => setTimeout(r, 0));
  const role = (r: string) => el.all().find((e) => e.attrs["data-role"] === r);
  return { panel, el, calls, stages, role, saved: () => saved };
}

describe("power-cut panel", () => {
  it("is registered in the analyses (tab energy) and keeps its settings", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const { POWERCUT_MODULE } = await import("../src/architect/powercut/module");
    const { ANALYSES } = await import("../src/ui/analyses/index");
    expect(ANALYSES).toContain(POWERCUT_MODULE);
    expect(POWERCUT_MODULE.id).toBe("powerCut");
    expect(POWERCUT_MODULE.tab).toBe("energy");
    const { panel } = await setup();
    panel.applySettings({ pattern: "rotation", offH: 3, onH: 5, thresholds: [33] });
    expect(panel.getSettings()).toMatchObject({ pattern: "rotation", offH: 3, onH: 5, thresholds: [33] });
    panel.applySettings(undefined);
    expect(panel.getSettings().pattern).toBe("daily");
    panel.dispose();
    vi.unstubAllGlobals();
  });

  it("runs the default study: scenario + baseline, table, worst room, chart, CSV, in EN and AR", async () => {
    const { panel, el, calls, stages, role, saved } = await setup();
    expect(role("idle")?.textContent).toMatch(/Run simulation/);
    const p = panel.start();
    expect(panel.isRunning()).toBe(true); // true while reading the rooms already
    await p;
    expect(panel.isRunning()).toBe(false);
    // Two engine runs: the cut (availability) and the baseline (none).
    expect(calls).toHaveLength(2);
    const av = calls[0].options.availability!;
    expect(calls[0].options.mode).toBe("ideal-loads");
    expect(av.reduce((s, v) => s + (v ? 0 : 1), 0)).toBe(7 * 6);
    expect(calls[1].options).toEqual({ mode: "ideal-loads" });
    expect(calls[0].model.source.modelSha).toBe("a".repeat(64));
    expect(calls[0].model.programs.map((x) => x.id)).toEqual(["apartment"]);
    expect(calls[0].site.name).toMatch(/Baghdad/i);
    expect(stages).toContain(EN.stages.scenario);
    expect(stages).toContain(EN.stages.baseline);
    expect(stages.at(-1)).toBe("done");

    const r = panel.last!;
    expect(r.metrics).toHaveLength(2);
    expect(r.metrics[r.worst].name).toBe("Bedroom"); // drifts faster in the fake engine
    const dateOk = r.window.start / 24 >= 151 && r.window.start / 24 < 243; // June-August
    expect(dateOk).toBe(true);
    // Baseline: held at 24 °C, never above 32.
    expect(r.baseMetrics!.get(r.metrics[0].roomId)!.peak).toBe(24);
    expect(r.baseMetrics!.get(r.metrics[0].roomId)!.byThreshold[0].hoursAbove).toBe(0);
    const text = el.textContent;
    expect(text).toContain("Most at risk");
    expect(text).toContain("Simulation estimate");
    expect(role("powercut-table")!.textContent).toContain("Bedroom");
    expect(el.all().filter((e) => e.tag === "tr" && e.attrs["data-worst"] === "true")).toHaveLength(1);
    expect(role("powercut-chart")!.innerHTML).toMatch(/^<svg/);
    expect(role("powercut-chart")!.innerHTML.match(/<rect /g)).toHaveLength(7);

    // CSV via the Save button.
    role("save-csv")!.listeners.click[0]({});
    await new Promise((res) => setTimeout(res, 50));
    const lines = saved()!.trim().split("\r\n");
    expect(lines.filter((l) => l.startsWith("#"))).toHaveLength(5);
    expect(lines.filter((l) => !l.startsWith("#"))).toHaveLength(1 + 168);

    const { setLang } = await import("../src/i18n");
    setLang("ar");
    expect(el.textContent).toContain(AR.title);
    expect(el.textContent).toContain("الأكثر عرضة للخطر");
    expect(role("period")!.textContent).toMatch(/⁦\d+⁩/);
    setLang("en");

    // The model changes: results are kept but marked out of date.
    panel.modelChanged();
    expect(role("stale")?.textContent).toBe(EN.stale);
    panel.dispose();
    vi.unstubAllGlobals();
  });

  it("free-running and no baseline: one run, no availability", async () => {
    const { panel, calls } = await setup();
    panel.applySettings({ pattern: "freeRunning", baseline: false });
    await panel.start();
    expect(calls).toHaveLength(1);
    expect(calls[0].options).toEqual({ mode: "free-running" });
    expect(panel.last!.baseline).toBeNull();
    panel.dispose();
    vi.unstubAllGlobals();
  });

  it("cancel: a clear message, not running, no results", async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => { release = r; });
    const calls: EnergyRunInput[] = [];
    const { panel, role } = await setup({ engine: fakeEngine(calls, hold) as never });
    const p = panel.start();
    await new Promise((r) => setTimeout(r, 10));
    expect(panel.isRunning()).toBe(true);
    expect(role("cancel")).toBeTruthy();
    panel.cancel();
    await p;
    release();
    expect(panel.isRunning()).toBe(false);
    expect(role("cancelled")?.textContent).toBe(EN.cancelled);
    expect(panel.last).toBeNull();
    panel.dispose();
    vi.unstubAllGlobals();
  });

  it("no rooms, engine missing, browser, failure: each has its message", async () => {
    let t = await setup({ rooms: async () => ({ rooms: [], shades: [] }) });
    await t.panel.start();
    expect(t.role("no-rooms")?.textContent).toBe(EN.noRooms);
    t.panel.dispose();

    t = await setup({}, async () => ({ ok: false, why: "missing", detail: "No EnergyPlus pack." }));
    expect(t.role("blocked")?.textContent).toMatch(/EnergyPlus is not installed.*No EnergyPlus pack/);
    await t.panel.start();
    expect(t.calls).toHaveLength(0);
    t.panel.dispose();

    t = await setup({}, async () => ({ ok: false, why: "noApp" }));
    expect(t.role("blocked")?.textContent).toBe(EN.needsApp);
    t.panel.dispose();

    t = await setup({}, async () => ({ ok: false, why: "noHost" }));
    expect(t.role("blocked")?.textContent).toBe(EN.needsHost);
    t.panel.dispose();

    t = await setup({ engine: async () => { throw new Error("energyplus failed (exit 1): ** Severe ** bad"); } });
    await t.panel.start();
    expect(t.role("failed")?.textContent).toMatch(/The simulation failed: .*Severe/);
    expect(t.panel.isRunning()).toBe(false);
    t.panel.dispose();
    vi.unstubAllGlobals();
  });
});
