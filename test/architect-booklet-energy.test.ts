// Booklet energy section: the full-year study run through runBookletEnergy with a fake EnergyPlus
// (as test/architect-annual.test.ts), the skipped cases (no rooms, no engine, a failed run, cancel),
// the facts it reduces the result to, the EN/AR strings, and a render smoke test of the energy
// page in both languages and papers on a recording canvas.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { makeRooms, type RoomSourceObject } from "../src/energy/rooms";
import { libraryThermal } from "../src/energy/thermal";
import type { Vec3 } from "../src/energy/model";
import type { EnergyRun, EnergyRunInput } from "../src/energy/run";
import type { PowerCutDeps } from "../src/architect/powercut/run";
import type { EngineState } from "../src/architect/powercut/panel";
import { runBookletEnergy, TOP_ROOMS, type BookletEnergy, type BookletEnergyDeps } from "../src/architect/booklet/energy";
import { energyPage, energySentences, energySkipText } from "../src/architect/booklet/energy-page";
import { AR as EAR, EN as EEN } from "../src/architect/booklet/energy-strings";
import { computeBooklet } from "../src/architect/booklet/compute";
import { langFor } from "../src/architect/booklet/format";
import { content, type PageEnv } from "../src/architect/booklet/pages";
import { creditsFor } from "../src/architect/booklet/build";
import type { ClimateSource } from "../src/climate/builtin";

const root = join(__dirname, "..");
const EPW = readFileSync(join(root, "data/epw/2026.2d/IRQ_Baghdad_ERA5-Shams_2026.2d.epw"), "utf8");

function box(id: string, a: Vec3, b: Vec3): RoomSourceObject {
  const [x0, y0, z0] = a, [x1, y1, z1] = b;
  const v: Vec3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const positions = new Float32Array(quads.flatMap(([p, q, r, s]) => [p, q, r, p, r, s]).flatMap((i) => v[i]));
  return { id, name: id, layer: id, positions, index: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i), kind: "room" };
}
const ROOMS = makeRooms({ objects: [box("Living", [0, 0, 0], [5, 4, 3]), box("Bedroom", [5, 0, 0], [10, 4, 3])], northDeg: 0 });
const MANY = makeRooms({ objects: Array.from({ length: 8 }, (_, i) => box(`Room with a rather long name number ${i + 1}`, [i * 5, 0, 0], [i * 5 + 5, 4, 3])), northDeg: 0 });

/** Fake EnergyPlus (as in test/architect-annual.test.ts): fixed loads per room, two rows of the same use to merge. */
function fakeEngine(calls: EnergyRunInput[], opts: { fail?: string; waitFor?: AbortSignal } = {}) {
  return async (input: EnergyRunInput, o: { onProgress?: (l: string) => void; signal?: AbortSignal }): Promise<EnergyRun> => {
    calls.push(input);
    if (opts.fail) throw new Error(opts.fail);
    o.onProgress?.("Continuing Simulation at 07/01/2026 for RUNPERIOD 1");
    if (opts.waitFor) await new Promise((r) => setTimeout(r, 5));
    const free = input.options.mode === "free-running";
    const zones = input.model.rooms.map((r, i) => {
      const t = new Float32Array(8760).fill(free ? 30 + i : 24);
      t[5000] = 40 + i;
      const rh = new Float32Array(8760).fill(35); rh[10] = 60;
      return { roomId: r.id, airTemp: t, operativeTemp: t, relativeHumidity: rh,
        ...(free ? {} : { heatingLoad: new Float32Array(8760).fill(0.1), coolingLoad: new Float32Array(8760).fill(0.2 * (i + 1)) }) };
    });
    const ideal = input.options.mode === "ideal-loads";
    return {
      result: {
        stamp: { engine: "energyplus", engineVersion: "25.2.0", climateRelease: "2026.2d", modelSha: "a".repeat(64) },
        options: input.options, conditionedArea: free ? 0 : 40, floorArea: 40, zones,
        outdoor: { dryBulb: new Float32Array(8760), runningMean: new Float32Array(8760) },
        endUses: free
          ? [{ endUse: "interiorLighting", carrier: "electricity", annual: 300 }]
          : ideal
            ? [{ endUse: "cooling", carrier: "districtCooling", annual: 4000 }, { endUse: "heating", carrier: "districtHeating", annual: 500 }, { endUse: "interiorLighting", carrier: "electricity", annual: 300 }]
            : [{ endUse: "cooling", carrier: "electricity", annual: 1000 }, { endUse: "cooling", carrier: "electricity", annual: 500 }, { endUse: "interiorLighting", carrier: "electricity", annual: 300 }, { endUse: "heating", carrier: "electricity", annual: 200 }, { endUse: "fans", carrier: "electricity", annual: 0.01 }],
        eui: 50, peaks: { heating: 1.5, cooling: 3.2, ...(ideal ? {} : { hvacElectricity: 1.1 }) }, water: undefined,
        unmetHours: { heating: 3, cooling: 7 }, warnings: [],
      } as never,
      notes: ["engine note"], cached: false, seconds: 1,
    };
  };
}

function runDeps(calls: EnergyRunInput[] = [], o: { rooms?: typeof ROOMS; fail?: string } = {}): PowerCutDeps {
  return {
    rooms: async () => ({ ...(o.rooms ?? ROOMS), version: 1 }), modelSha: () => "a".repeat(64), northDeg: () => 0,
    weatherText: async () => EPW, climateRelease: () => "2026.2d", engine: fakeEngine(calls, { fail: o.fail }) as never, thermal: () => libraryThermal(),
  };
}
const deps = (o: { calls?: EnergyRunInput[]; rooms?: typeof ROOMS; fail?: string; engine?: () => Promise<EngineState>; settings?: () => unknown } = {}): BookletEnergyDeps => ({
  run: runDeps(o.calls, o), engine: o.engine ?? (async () => ({ ok: true })), ...(o.settings ? { settings: o.settings } : {}),
});
const facts = (x: BookletEnergy) => { if (!x.ok) throw new Error(`skipped: ${x.reason}`); return x.facts; };

describe("runBookletEnergy", () => {
  it("runs the study once with the default settings and reduces its result to facts", async () => {
    const calls: EnergyRunInput[] = [];
    const stages: string[] = [];
    const f = facts(await runBookletEnergy(deps({ calls }), { onProgress: (s) => stages.push(s) }));
    expect(calls).toHaveLength(1);
    expect(calls[0].options.mode).toBe("hvac");
    expect(stages).toEqual(expect.arrayContaining(["rooms", "climate", "model", "simulation", "results"]));
    expect(f.settingsSource).toBe("default");
    expect(f.system.id).toBe("split-901-2019");
    expect(f.system.en).toMatch(/split/i);
    expect(f.system.ar).toMatch(/سبلت/);
    expect(f.program.id).toBe("apartment");
    expect(f.construction.id).toBe("iraq-typical");
    expect(f.totalKWh).toBe(2000); // 1500 cooling + 300 lighting + 200 heating; the 0.01 kWh fans row is dropped by the study
    expect(f.electricityKWh).toBe(2000);
    expect(f.eui).toBe(50);
    expect(f.electricityPerM2).toBe(50);
    expect(f.endUses.map((u) => u.endUse)).toEqual(["cooling", "interiorLighting", "heating"]);
    expect(f.endUses[0].sharePct).toBeCloseTo(75, 6);
    expect(f.cooling).toEqual({ kWh: 1500, electricityKWh: 1500, shareOfElectricityPct: 75 });
    expect(f.heating.shareOfElectricityPct).toBeCloseTo(10, 6);
    expect(f.deliveredCoolingKWh).toBeCloseTo(0.2 * 8760 + 0.4 * 8760, 0);
    expect(f.rankBy).toBe("cooling");
    expect(f.topRooms.map((r) => r.name)).toEqual(["Bedroom", "Living"]);
    expect(f.topRooms[0].coolingSharePct).toBeCloseTo(200 / 3, 4);
    expect(f.peaks.hvacElectricityKW).toBe(1.1);
    expect(f.unmetHours.cooling).toBe(7);
    expect(f.climateLabel).toBeTruthy();
    expect(f.engineVersion).toBe("25.2.0");
  });
  it("uses the project's settings when given (normalised)", async () => {
    const calls: EnergyRunInput[] = [];
    const f = facts(await runBookletEnergy(deps({ calls, settings: () => ({ system: "ideal", programId: "office", terrain: "city", bogus: 1 }) })));
    expect(calls[0].options.mode).toBe("ideal-loads");
    expect(f.settingsSource).toBe("project");
    expect(f.program.id).toBe("office");
    expect(f.terrain).toBe("city");
    expect(f.mode).toBe("ideal-loads");
    expect(f.cooling.kWh).toBe(4000);
    expect(f.cooling.electricityKWh).toBe(0);
  });
  it("no air conditioning: rooms ranked by their highest temperature, no delivered energy", async () => {
    const f = facts(await runBookletEnergy(deps({ settings: () => ({ system: "none" }) })));
    expect(f.mode).toBe("free-running");
    expect(f.eui).toBeNull();
    expect(f.rankBy).toBe("temperature");
    expect(f.topRooms[0].name).toBe("Bedroom");
    expect(f.topRooms[0].maxOperativeC).toBe(41);
    expect(f.deliveredCoolingKWh).toBeNull();
    expect(f.topRooms.every((r) => r.coolingKWh === null)).toBe(true);
  });
  it("keeps the first rooms only", async () => {
    const f = facts(await runBookletEnergy(deps({ rooms: MANY })));
    expect(f.roomCount).toBe(8);
    expect(f.topRooms).toHaveLength(TOP_ROOMS);
    const c = f.topRooms.map((r) => r.coolingKWh!);
    expect([...c].sort((a, b) => b - a)).toEqual(c);
  });
  it("skips without failing: no rooms, engine missing or not available, a failed run", async () => {
    const empty = makeRooms({ objects: [], northDeg: 0 });
    expect(await runBookletEnergy(deps({ rooms: empty }))).toEqual({ ok: false, reason: "noRooms" });
    expect(await runBookletEnergy(deps({ engine: async () => ({ ok: false, why: "missing", detail: "No EnergyPlus programs in C:/x" }) }))).toEqual({ ok: false, reason: "missing", detail: "No EnergyPlus programs in C:/x" });
    expect(await runBookletEnergy(deps({ engine: async () => ({ ok: false, why: "noApp" }) }))).toEqual({ ok: false, reason: "noApp" });
    expect(await runBookletEnergy(deps({ engine: async () => { throw new Error("boom"); } }))).toEqual({ ok: false, reason: "missing", detail: "boom" });
    const calls: EnergyRunInput[] = [];
    expect(await runBookletEnergy(deps({ calls, engine: async () => ({ ok: false, why: "noSha" }) }))).toEqual({ ok: false, reason: "noSha" });
    expect(calls).toHaveLength(0); // never runs without an engine
    expect(await runBookletEnergy(deps({ fail: "Writing the EnergyPlus input failed." }))).toEqual({ ok: false, reason: "failed", detail: "Writing the EnergyPlus input failed." });
  });
  it("cancel throws an AbortError (before, and during the run)", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(runBookletEnergy(deps(), { signal: ctrl.signal })).rejects.toMatchObject({ name: "AbortError" });
    const c2 = new AbortController();
    const p = runBookletEnergy(deps(), { signal: c2.signal, onProgress: (s) => { if (s === "model") c2.abort(); } });
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });
});

// ------------------------------------------------------------------ strings

describe("energy page strings", () => {
  it("EN and AR have the same keys and placeholders, and no empty text", () => {
    expect(Object.keys(EAR).sort()).toEqual(Object.keys(EEN).sort());
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const k of Object.keys(EEN) as (keyof typeof EEN)[]) {
      expect(EAR[k].trim().length, k).toBeGreaterThan(0);
      expect(ph(EAR[k]), k).toBe(ph(EEN[k]));
    }
    expect(EEN.indicative).toMatch(/Indicative.*EnergyPlus.*Windows/);
    expect(EAR.indicative).toMatch(/EnergyPlus.*Windows/);
  });
  it("skip reasons read in plain words, in Arabic with the engine's Arabic messages", () => {
    const x = { ok: false as const, reason: "missing" as const, detail: "No EnergyPlus programs in C:/x" };
    expect(energySkipText(x, false)).toMatch(/EnergyPlus is not installed/);
    expect(energySkipText(x, true)).toMatch(/لا توجد برامج EnergyPlus/);
    for (const reason of ["noRooms", "noApp", "noHostRooms", "noHostSha", "noModel", "noSha", "failed"] as const) {
      expect(energySkipText({ ok: false, reason, detail: "x" }, false).length).toBeGreaterThan(5);
      expect(energySkipText({ ok: false, reason, detail: "x" }, true)).toMatch(/[\u0600-\u06ff]/);
    }
  });
  it("the reading states shares the numbers give", async () => {
    const f = facts(await runBookletEnergy(deps()));
    const s = energySentences(langFor("en"), f).join("\n");
    expect(s).toContain("Cooling uses 75\u00a0% of the building's electricity (1500 kWh).");
    expect(s).toContain("Bedroom needs the most cooling: 67\u00a0% of the cooling delivered");
    expect(s).toMatch(/The largest use is Cooling: 75\u00a0%/);
    expect(s).toMatch(/For 7 hours/);
    const ideal = facts(await runBookletEnergy(deps({ settings: () => ({ system: "ideal" }) })));
    const si = energySentences(langFor("en"), ideal).join("\n");
    expect(si).not.toMatch(/of the building's electricity/); // the ideal system's cooling is heat, not electricity
    expect(si).toMatch(/ideal system/);
  });
});

// ------------------------------------------------------------------ render smoke test

/** A canvas context that records text with its position, and accepts every call (Node has no canvas). */
function fakeContext(log: { s: string; x: number; y: number; font: string }[]) {
  const state: Record<string, unknown> = { font: "10px sans-serif", direction: "ltr", textAlign: "start" };
  const size = () => Number(/([\d.]+)px/.exec(String(state.font))?.[1] ?? 10);
  return new Proxy({}, {
    get(_t, k: string) {
      if (k === "measureText") return (s: string) => ({ width: s.length * size() * 0.5 });
      if (k === "fillText") return (s: string, x: number, y: number) => { log.push({ s, x, y, font: String(state.font) }); };
      if (k in state) return state[k];
      return () => undefined;
    },
    set(_t, k: string, v) { state[k] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
}

const { data: B, epw: E } = computeBooklet(EPW);

async function cases(): Promise<[string, BookletEnergy][]> {
  return [
    ["hvac", await runBookletEnergy(deps())],
    ["many rooms", await runBookletEnergy(deps({ rooms: MANY, settings: () => ({ system: "evaporative-wood-wool", coolerShutOffRh: 70 }) }))],
    ["ideal", await runBookletEnergy(deps({ settings: () => ({ system: "ideal" }) }))],
    ["free", await runBookletEnergy(deps({ settings: () => ({ system: "none" }) }))],
    ["no rooms", await runBookletEnergy(deps({ rooms: makeRooms({ objects: [], northDeg: 0 }) }))],
    ["no engine", { ok: false, reason: "missing", detail: "No EnergyPlus programs in C:/x" }],
    ["failed", { ok: false, reason: "failed", detail: "EnergyPlus failed (exit 1): ** Severe ** something" }],
  ];
}

describe("render smoke test: the energy page, both languages, A4 and A3", () => {
  const src: ClimateSource = { data: E, label: B.label, credit: "" };
  for (const code of ["en", "ar"] as const) for (const [paper, W, H] of [["A4", 210, 297], ["A3", 420, 297]] as const) {
    it(`${code} ${paper}`, async () => {
      const L = langFor(code);
      const S = code === "ar" ? EAR : EEN;
      for (const [label, x] of await cases()) {
        const log: { s: string; x: number; y: number; font: string }[] = [];
        const g = fakeContext(log);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const env: PageEnv = { g, W, H, L, data: B, src, meta: { project: "P", author: "A", university: "U", date: "2026-12-16", city: code === "ar" ? "بغداد" : "Baghdad", credits: creditsFor(B, null) }, page: 7, total: 12 };
        const page = energyPage(x);
        expect(page.id).toBe("energy");
        for (const step of page.steps) step(env);
        expect(warn, label).not.toHaveBeenCalled(); // fits without overflow
        warn.mockRestore();
        const all = log.map((l) => l.s).join("\n");
        expect(all, label).toContain(S.title);
        // The indicative note is always drawn (wrapped over lines: check its first words and its last).
        const words = S.indicative.split(" ");
        expect(all, label).toContain(words.slice(0, 2).join(" "));
        expect(all, label).toContain(words[words.length - 1]);
        expect(all, label).not.toMatch(/\{\w+\}|NaN|undefined|Infinity/);
        if (!x.ok) expect(all, label).toContain(S.skippedLead);
        else {
          expect(all, label).toContain(x.facts.rankBy === "cooling" ? S.roomsCoolTitle : S.roomsHotTitle);
          expect(all, label).toContain(x.facts.topRooms[0].name.split(" ")[0]);
        }
        // Text stays inside the page's content box (the footer line is the chrome's).
        const c = content(env);
        for (const l of log) {
          const px = Number(/([\d.]+)px/.exec(l.font)?.[1] ?? 0);
          if (Math.abs(l.y - (H - 12)) < 0.01) continue; // footer
          expect(l.y, `${label}: ${l.s}`).toBeLessThanOrEqual(c.y + c.h + 0.01);
          expect(l.y - px, `${label}: ${l.s}`).toBeGreaterThanOrEqual(0);
        }
        // In Arabic every Western number inside Arabic text sits in an isolate (as the other pages).
        if (code === "ar") for (const { s } of log) {
          if (!/[\u0600-\u06ff]/.test(s)) continue;
          const outside = s.replace(/[⁦⁧⁨][^⁩]*(⁩|$)/g, "");
          expect(outside, s).not.toMatch(/(?<![A-Za-z\d])\d/);
          expect(outside.replace(/°م/g, ""), s).not.toMatch(/[<>≤≥°×]/);
        }
      }
    });
  }
});
