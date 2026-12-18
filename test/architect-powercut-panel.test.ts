// Power-cut survival panel: strings parity, and the whole study with a fake EnergyPlus
// (rooms from makeRooms, the real Baghdad climate file, the real material library).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// engineInfo for the module's own engine check (B1); everything else from the real runner.
const engineInfoMock = vi.fn(async () => ({ available: true } as unknown));
vi.mock("../src/engines/runner", async (orig) => ({ ...(await orig<typeof import("../src/engines/runner")>()), engineInfo: () => engineInfoMock() }));
import { AR, EN } from "../src/architect/powercut/strings";
import { parseEpw } from "../src/climate/epw";
import { hottestPeriod } from "../src/architect/powercut/scenario";
import { makeRooms, type RoomSourceObject } from "../src/energy/rooms";
import { libraryThermal } from "../src/energy/thermal";
import type { Vec3 } from "../src/energy/model";
import type { EnergyRun, EnergyRunInput } from "../src/energy/run";
import type { PowerCutPanelDeps, EngineState } from "../src/architect/powercut/panel";
import { writeIdf } from "../src/energy/idf";
import { runPeriodDays } from "../src/energy/results";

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
    expect(m).toMatch(/and with it the program's mechanical outdoor air/);
    expect(m).toMatch(/recovers instantly when power returns/);
    expect(m).toMatch(/may come from different years/);
    expect(m).toMatch(/middle of that hour/);
    expect(EN.intro).toMatch(/second simulation/);
    expect(EN.estimate).toMatch(/Simulation estimate/);
  });
});

/** The window start day the default study picks: the hottest 7 days of the file. */
const r0Start = (_c: EnergyRunInput) => hottestPeriod(OUT, 7).startDay;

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
    // Like the engine: hours outside the simulated days (lead-in included) are NaN.
    const p = runPeriodDays(input.options.runPeriod);
    const zones = input.model.rooms.map((r, i) => {
      const k = i === 0 ? 0.08 : 0.2;
      const t = new Float32Array(8760);
      let prev = free ? OUT[0] : 24;
      for (let h = 0; h < 8760; h++) {
        prev = !free && (!av || av[h]) ? 24 : prev + k * (OUT[h] + 4 - prev);
        t[h] = h >= p.first * 24 && h < (p.last + 1) * 24 ? prev : NaN;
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
    const { ANALYSES, ALL_ANALYSES } = await import("../src/ui/analyses/index");
    // Hidden from the app for now (src/ui/analyses/hidden.ts), still registered.
    expect(ALL_ANALYSES).toContain(POWERCUT_MODULE);
    expect(ANALYSES).not.toContain(POWERCUT_MODULE);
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
    // Only the window and 14 days before it are simulated, in both runs.
    const rp = calls[0].options.runPeriod!;
    expect(rp).toEqual({ startDay: r0Start(calls[0]), days: 7, leadInDays: 14 });
    expect(calls[1].options).toEqual({ mode: "ideal-loads", runPeriod: rp });
    expect(av).toHaveLength(8760);
    expect([...av].every((v, i) => v === 1 || (i >= rp.startDay * 24 && i < (rp.startDay + 7) * 24))).toBe(true);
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
    expect(lines.find((l) => !l.startsWith("#"))).toMatch(/^date,hour,hour_of_year,/);
    // Results keep only window slices (S4): no whole-year buffers.
    expect([...r.scenario.values()].every((a) => a.length === 169 && a.buffer.byteLength === 169 * 4)).toBe(true);
    expect(r.outdoor.length).toBe(169);
    expect(r.outdoor.subarray(1).every(Number.isFinite)).toBe(true);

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
    expect(calls[0].options).toEqual({ mode: "free-running", runPeriod: { startDay: expect.any(Number), days: 7, leadInDays: 14 } });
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

    for (const [why, text] of [["noHostRooms", EN.needsRooms], ["noHostSha", EN.needsHash], ["noModel", EN.noModel], ["noSha", EN.noSha]] as const) {
      t = await setup({}, async () => ({ ok: false, why }));
      expect(t.role("blocked")?.textContent).toBe(text);
      t.panel.dispose();
    }

    t = await setup({ engine: async () => { throw new Error("energyplus failed (exit 1): ** Severe ** bad"); } });
    await t.panel.start();
    expect(t.role("failed")?.textContent).toMatch(/The simulation failed: .*Severe/);
    expect(t.panel.isRunning()).toBe(false);
    t.panel.dispose();
    vi.unstubAllGlobals();
  });

  it("a change while running marks the new results out of date (S1)", async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => { release = r; });
    const calls: EnergyRunInput[] = [];
    const { panel, role } = await setup({ engine: fakeEngine(calls, hold) as never });
    const p = panel.start();
    await new Promise((r) => setTimeout(r, 10));
    panel.modelChanged(); // e.g. north or the climate changed during the run
    release();
    await p;
    expect(panel.last).not.toBeNull();
    expect(role("stale")?.textContent).toBe(EN.stale);
    // The next run, without changes, is current.
    await panel.start();
    expect(role("stale")).toBeUndefined();
    panel.dispose();
    vi.unstubAllGlobals();
  });

  it("switching the pattern re-normalises the settings (S5); bad thresholds show a hint (S7)", async () => {
    const { panel, el, role } = await setup();
    panel.applySettings({ pattern: "once", days: 7, startHour: 0, durationH: 100 });
    expect(panel.getSettings().durationH).toBe(100);
    const pattern = el.all().find((e) => e.attrs["data-role"] === "pattern")!;
    pattern.listeners.change[0]({ target: { value: "daily" } });
    expect(panel.getSettings()).toMatchObject({ pattern: "daily", durationH: 24 });
    expect(role("duration")!.attrs.value ?? (role("duration") as any).value).toBe("24");
    role("thresholds")!.listeners.change[0]({ target: { value: "0x20" } });
    expect(role("thresholds-bad")?.textContent).toBe(EN.thresholdsBad);
    expect(panel.getSettings().thresholds).toEqual([32, 35]);
    role("thresholds")!.listeners.change[0]({ target: { value: "٣٣، ٣٦" } });
    expect(role("thresholds-bad")).toBeUndefined();
    expect(panel.getSettings().thresholds).toEqual([33, 36]);
    panel.dispose();
    vi.unstubAllGlobals();
  });

  it("a failed save says so (S6)", async () => {
    const t = await setup();
    await t.panel.start();
    (t.panel as any).deps.save = async () => { throw new Error("disk full"); };
    t.panel.applySettings(t.panel.getSettings()); // redraw with the failing save
    t.role("save-csv")!.listeners.click[0]({});
    await new Promise((res) => setTimeout(res, 50));
    expect(t.el.textContent).toContain("The file was not saved: disk full");
    t.panel.dispose();
    vi.unstubAllGlobals();
  });

  it("a panel waiting for a model checks again when one opens (N5)", async () => {
    let state: EngineState = { ok: false, why: "noModel" };
    const t = await setup({}, async () => state);
    expect(t.role("blocked")?.textContent).toBe(EN.noModel);
    state = { ok: true };
    t.panel.modelChanged();
    await new Promise((r) => setTimeout(r, 0));
    expect(t.role("blocked")).toBeUndefined();
    expect(t.role("idle")).toBeTruthy();
    t.panel.dispose();
    vi.unstubAllGlobals();
  });

  it("the cut reaches the real IDF writer as an hourly Schedule:File on every ideal-loads system (N12)", async () => {
    const { panel, calls } = await setup();
    panel.applySettings({ baseline: false });
    await panel.start();
    const input = calls[0];
    const out = writeIdf(input);
    expect(out.idf).toMatch(/Schedule:File,\s*HVAC_Availability,\s*OnOff,\s*sch-availability\.csv,\s*1,\s*0,\s*8760,\s*Comma,\s*No,\s*60;/);
    const ideal = out.idf.match(/^ZoneHVAC:IdealLoadsAirSystem,\s*[^,]+,\s*([^,]+),/gm)!;
    expect(ideal).toHaveLength(2);
    expect(ideal.every((x) => /,\s*HVAC_Availability,$/.test(x))).toBe(true);
    const rows = out.files.find((f) => f.name === "sch-availability.csv")!.text.trim().split("\n");
    expect(rows).toHaveLength(8760);
    const av = input.options.availability!;
    expect(rows.every((v, i) => v === String(av[i]))).toBe(true);
    // The RunPeriod covers the window and its lead-in.
    const rp = runPeriodDays(input.options.runPeriod);
    expect(rp.last - rp.first + 1).toBe(21);
    expect(out.idf).toMatch(/RunPeriod,/);
    panel.dispose();
    vi.unstubAllGlobals();
  });

  it("the module's engine check names each missing piece (B1)", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const { powerCutDeps } = await import("../src/architect/powercut/module");
    const host = (services: object, model: unknown = {}) => ({ services, model: () => model, site: () => ({ site: { id: "baghdad" }, north: 0 }) }) as never;
    const rooms = { rooms: async () => ROOMS };
    expect(await powerCutDeps(host({})).engine()).toEqual({ ok: false, why: "noHostRooms" });
    expect(await powerCutDeps(host({ rooms })).engine()).toEqual({ ok: false, why: "noHostSha" });
    expect(await powerCutDeps(host({ rooms, modelSha: () => null }, null)).engine()).toEqual({ ok: false, why: "noModel" });
    expect(await powerCutDeps(host({ rooms, modelSha: () => null })).engine()).toEqual({ ok: false, why: "noSha" });
    expect(await powerCutDeps(host({ rooms, modelSha: () => "a".repeat(64) })).engine()).toEqual({ ok: true });
    engineInfoMock.mockResolvedValueOnce(null);
    expect(await powerCutDeps(host({ rooms, modelSha: () => "a".repeat(64) })).engine()).toEqual({ ok: false, why: "noApp" });
    vi.unstubAllGlobals();
  });
});

describe("power-cut progress (time-left estimate)", () => {
  it("reports no fraction during the first run's unmeasured start-up, then measured shares only", async () => {
    const { simulatePowerCut } = await import("../src/architect/powercut/run");
    const { defaultSettings } = await import("../src/architect/powercut/scenario");
    const MONTH0 = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    const md = (d: number) => {
      let m = 11;
      while (MONTH0[m] > d) m--;
      return `${String(m + 1).padStart(2, "0")}/${String(d - MONTH0[m] + 1).padStart(2, "0")}`;
    };
    const inner = fakeEngine([]);
    // Like EnergyPlus: a "Starting" line on the first day, then a line only at each month start.
    const engine = async (input: EnergyRunInput, opts: { signal?: AbortSignal; onProgress?: (l: string) => void }) => {
      const p = runPeriodDays(input.options.runPeriod);
      opts.onProgress?.(`Starting Simulation at ${md(p.first)}/2026 for RUNPERIOD 1`);
      for (let d = p.first + 1; d <= p.last; d++) if (MONTH0.includes(d)) opts.onProgress?.(`Continuing Simulation at ${md(d)}/2026 for RUNPERIOD 1`);
      return inner(input, {});
    };
    const seen: [string, number | null][] = [];
    await simulatePowerCut({ ...defaultSettings(), baseline: true }, {
      rooms: async () => ROOMS, modelSha: () => "a".repeat(64), northDeg: () => 0, weatherText: async () => EPW,
      climateRelease: () => "2026.2b", engine: engine as never, thermal: () => libraryThermal(),
    }, { signal: new AbortController().signal, onStage: (st, f) => seen.push([st, f]) });
    const scen = seen.filter(([st]) => st === "scenario");
    const base = seen.filter(([st]) => st === "baseline");
    // The first run starts with no fraction (no estimate), and its "Starting" line adds none.
    expect(scen[0][1]).toBeNull();
    expect(scen.slice(1).every(([, f]) => f !== null && f > 0.05)).toBe(true);
    // The second run starts at the share the first run measured (half the work done).
    expect(base[0][1]).toBe(0.5);
    // Never backwards.
    const known = seen.map(([, f]) => f).filter((f): f is number => f !== null);
    for (let i = 1; i < known.length; i++) expect(known[i]).toBeGreaterThanOrEqual(known[i - 1]);
  });
});
