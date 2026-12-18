// Full-year energy panel: strings parity, settings, occupied hours, the year run with a fake
// EnergyPlus in each mode (what it asks the engine for, how it reduces the result), the CSV, and
// the hand-over of room temperatures to the overheating check.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const engineInfoMock = vi.fn(async () => ({ available: true } as unknown));
vi.mock("../src/engines/runner", async (orig) => ({ ...(await orig<typeof import("../src/engines/runner")>()), engineInfo: () => engineInfoMock() }));
import { AR, EN } from "../src/architect/annual/strings";
import { defaultAnnualSettings, normalizeAnnualSettings, occupiedHours, simulateYear, SYSTEM_CHOICES, type AnnualSettings } from "../src/architect/annual/run";
import { parseEpw } from "../src/climate/epw";
import { makeRooms, type RoomSourceObject } from "../src/energy/rooms";
import { buildEnergyModel } from "../src/energy/assemble";
import { libraryThermal } from "../src/energy/thermal";
import type { Vec3 } from "../src/energy/model";
import type { EnergyRun, EnergyRunInput } from "../src/energy/run";
import type { PowerCutDeps } from "../src/architect/powercut/run";

const EPW = readFileSync(join(__dirname, "..", "data/epw/2026.2b/IRQ_Baghdad_ERA5-Shams_2026.2b.epw"), "utf8");
const OUT = parseEpw(EPW).dryBulb;

function box(id: string, a: Vec3, b: Vec3): RoomSourceObject {
  const [x0, y0, z0] = a, [x1, y1, z1] = b;
  const v: Vec3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const positions = new Float32Array(quads.flatMap(([p, q, r, s]) => [p, q, r, p, r, s]).flatMap((i) => v[i]));
  return { id, name: id, layer: id, positions, index: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i), kind: "room" };
}
const ROOMS = makeRooms({ objects: [box("Living", [0, 0, 0], [5, 4, 3]), box("Bedroom", [5, 0, 0], [10, 4, 3])], northDeg: 0 });

/** Fake EnergyPlus: fixed loads and temperatures per room, two end-use rows for the same use to check merging. */
function fakeEngine(calls: EnergyRunInput[]) {
  return async (input: EnergyRunInput, opts: { onProgress?: (l: string) => void }): Promise<EnergyRun> => {
    calls.push(input);
    opts.onProgress?.("Continuing Simulation at 07/01/2026 for RUNPERIOD 1");
    const free = input.options.mode === "free-running";
    const zones = input.model.rooms.map((r, i) => {
      const t = new Float32Array(8760).fill(free ? 30 + i : 24);
      t[5000] = 40 + i;
      const rh = new Float32Array(8760).fill(35); rh[10] = 60;
      return { roomId: r.id, airTemp: t, operativeTemp: t, relativeHumidity: rh,
        ...(free ? {} : { heatingLoad: new Float32Array(8760).fill(0.1), coolingLoad: new Float32Array(8760).fill(0.2 * (i + 1)) }) };
    });
    return {
      result: {
        stamp: { engine: "energyplus", engineVersion: "25.2.0", climateRelease: "2026.2b", modelSha: "a".repeat(64) },
        options: input.options, conditionedArea: free ? 0 : 40, floorArea: 40, zones,
        outdoor: { dryBulb: OUT, runningMean: OUT },
        endUses: [{ endUse: "cooling", carrier: "electricity", annual: 1000 }, { endUse: "cooling", carrier: "electricity", annual: 500 }, { endUse: "interiorLighting", carrier: "electricity", annual: 300 }, { endUse: "fans", carrier: "electricity", annual: 0.01 }],
        eui: 45, peaks: { heating: 1.5, cooling: 3.2, hvacElectricity: 1.1 }, water: input.options.mode === "hvac" ? { evaporativeCoolers: 12.5 } : undefined,
        unmetHours: { heating: 3, cooling: 7 }, warnings: [],
      } as never,
      notes: ["engine note"], cached: false, seconds: 1,
    };
  };
}

function deps(calls: EnergyRunInput[]): PowerCutDeps {
  return {
    rooms: async () => ({ ...ROOMS, version: 1 }), modelSha: () => "a".repeat(64), northDeg: () => 0,
    weatherText: async () => EPW, climateRelease: () => "2026.2b", engine: fakeEngine(calls) as never, thermal: () => libraryThermal(),
  };
}
const run = (s: Partial<AnnualSettings>, calls: EnergyRunInput[] = []) => simulateYear({ ...defaultAnnualSettings(), ...s }, deps(calls), { signal: new AbortController().signal });

describe("annual strings", () => {
  it("EN and AR have the same keys, list lengths and placeholders, and no empty text", () => {
    const keys = (o: object, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
    expect(keys(AR).sort()).toEqual(keys(EN).sort());
    expect(AR.method).toHaveLength(EN.method.length);
    const walk = (o: object) => Object.values(o).forEach((v) => (typeof v === "string" ? expect(v.trim().length).toBeGreaterThan(0) : walk(v)));
    walk(AR); walk(EN);
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const k of Object.keys(EN) as (keyof typeof EN)[]) if (typeof EN[k] === "string") expect(ph(AR[k] as string), k).toBe(ph(EN[k] as string));
    for (const c of SYSTEM_CHOICES) expect(EN.systemHints[c]).toBeTruthy();
  });
});

describe("annual settings", () => {
  it("defaults to the split unit and repairs damaged values", () => {
    expect(defaultAnnualSettings().system).toBe("split-901-2019");
    expect(normalizeAnnualSettings({ system: "bogus", programId: "nope", terrain: "city" })).toEqual({ ...defaultAnnualSettings(), terrain: "city" });
    expect(normalizeAnnualSettings(null)).toEqual(defaultAnnualSettings());
    expect(normalizeAnnualSettings({ system: "evaporative-honeycomb" }).system).toBe("evaporative-honeycomb");
    expect(normalizeAnnualSettings({ coolerShutOffRh: 70.4 }).coolerShutOffRh).toBe(70);
    expect(normalizeAnnualSettings({ coolerShutOffRh: 0 }).coolerShutOffRh).toBeNull();
    expect(normalizeAnnualSettings({ coolerShutOffRh: 120 }).coolerShutOffRh).toBeNull();
  });
  it("occupied hours follow the program's people schedule", () => {
    const m = buildEnergyModel(ROOMS, { northDeg: 0, modelSha: "a".repeat(64), programId: "office" }).model;
    const occ = occupiedHours(m, m.rooms[0].id)!;
    expect(occ).toHaveLength(8760);
    const n = occ.reduce((a, b) => a + b, 0);
    expect(n).toBeGreaterThan(1000);
    expect(n).toBeLessThan(8760); // offices are empty some hours at night
    expect(occ[2]).toBe(0); // 02:00 on 1 January: office occupancy 0
  });
});

describe("annual run", () => {
  it("a real system runs mode hvac with design days, the chosen unit in every conditioned room, and reduces the result", async () => {
    const calls: EnergyRunInput[] = [];
    const r = await run({ system: "evaporative-wood-wool", terrain: "city" }, calls);
    expect(calls).toHaveLength(1);
    const c = calls[0];
    expect(c.options.mode).toBe("hvac");
    expect(c.designDays).toBeTruthy();
    expect(c.terrain).toBe("City");
    for (const room of c.model.rooms) if (room.conditioned) expect(room.hvacSystemId).toBe("evaporative-wood-wool");
    expect(r.mode).toBe("hvac");
    expect(r.endUses).toEqual([{ endUse: "cooling", carrier: "electricity", kWh: 1500 }, { endUse: "interiorLighting", carrier: "electricity", kWh: 300 }]); // merged, sorted, tiny rows dropped
    expect(r.eui).toBe(45);
    expect(r.waterM3).toBe(12.5);
    expect(r.rooms).toHaveLength(2);
    expect(r.rooms[0].heatingKWh).toBeCloseTo(876, 0);
    expect(r.rooms[1].coolingKWh).toBeCloseTo(3504, 0);
    expect(r.rooms[1].maxOperativeC).toBe(41);
    expect(r.rooms[0].maxRh).toBe(60);
    expect(r.design.coolingC).toBeGreaterThan(40); // Baghdad 0.4 % dry-bulb
    expect(r.notes).toContain("engine note");
    expect(r.overheating.zones).toHaveLength(2);
    expect(r.overheating.zones[0].occupied).toHaveLength(8760);
    expect(r.overheating.freeRunning).toBe(false);
    expect(r.overheating.source).toBe("EnergyPlus 25.2.0, evaporative-wood-wool, full year");
    expect(c.model.hvacSystems?.find((x) => x.id === "evaporative-wood-wool")).not.toHaveProperty("shutOffRh", 70); // no cut-off by default
  });
  it("a cooler humidity limit reaches the model; it is ignored for other systems", async () => {
    const calls: EnergyRunInput[] = [];
    await run({ system: "evaporative-honeycomb", coolerShutOffRh: 70 }, calls);
    expect(calls[0].model.hvacSystems?.find((x) => x.id === "evaporative-honeycomb")).toMatchObject({ shutOffRh: 70, effectiveness: 0.8 });
    await run({ system: "split-901-2019", coolerShutOffRh: 70 }, calls);
    expect(calls[1].model.hvacSystems?.map((x) => x.id)).toEqual(["split-901-2019"]);
  });
  it("the ideal system has no design days (no capacity limit); no AC runs free-running", async () => {
    const calls: EnergyRunInput[] = [];
    const ideal = await run({ system: "ideal" }, calls);
    expect(calls[0].options.mode).toBe("ideal-loads");
    expect(calls[0].designDays).toBeUndefined();
    expect(ideal.waterM3).toBeNull();
    const none = await run({ system: "none" }, calls);
    expect(calls[1].options.mode).toBe("free-running");
    expect(none.eui).toBeNaN();
    expect(none.rooms.every((x) => !x.conditioned && x.heatingKWh === null)).toBe(true);
    expect(none.overheating.freeRunning).toBe(true);
  });
  it("cancelling before the run stops at once", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(simulateYear(defaultAnnualSettings(), deps([]), { signal: ctrl.signal })).rejects.toThrow();
  });
});

describe("annual CSV and overheating hand-over", () => {
  it("the CSV has the settings, the end uses and the rooms", async () => {
    const { annualCsv } = await import("../src/architect/annual/panel");
    const csv = annualCsv(await run({}));
    expect(csv).toMatch(/^# Noor full-year energy study/);
    expect(csv).toMatch(/Air conditioning: split-901-2019 \(run mode hvac\)/);
    expect(csv).toMatch(/\ncooling,electricity,1500,37\.5\n/);
    expect(csv).toMatch(/\nroom,conditioned,heating_delivered_kWh/);
    expect(csv.split("\n").filter((l) => /^(Living|Bedroom),yes,/.test(l))).toHaveLength(2);
  });
  it("a finished run feeds the overheating check; a model change takes it back", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    const { ANNUAL_MODULE } = await import("../src/architect/annual/module");
    const { ANALYSES, ALL_ANALYSES } = await import("../src/ui/analyses/index");
    // Hidden from the app for now (src/ui/analyses/hidden.ts), still registered.
    expect(ALL_ANALYSES).toContain(ANNUAL_MODULE);
    expect(ANALYSES).not.toContain(ANNUAL_MODULE);
    expect(ANNUAL_MODULE.tab).toBe("energy");
    const { AnnualPanel } = await import("../src/architect/annual/panel");
    const got: unknown[] = [];
    const p = new AnnualPanel({ run: deps([]), engine: async () => ({ ok: true }), onResult: (r) => got.push(r ? r.overheating.source : null) });
    await p.start();
    expect(got).toEqual(["EnergyPlus 25.2.0, split-901-2019, full year"]);
    p.modelChanged();
    p.modelChanged(); // only once
    expect(got).toEqual(["EnergyPlus 25.2.0, split-901-2019, full year", null]);
  });
});
