/**
 * Operable blinds (IES LM-83) in annual daylight: window groups, the closed blind, the trigger and the
 * schedule (pure), and a room with a south and an east window through Radiance (NOOR_RADIANCE_BIN/_LIB).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { closedBlind, groupModifierText, groupOfNormal, groupsPresent, groupedGlassText, sensorZones, sideRays, SIDE_DIRS, windowGroups } from "../../src/daylight/blinds";
import { LM83_OCCUPANCY, occupiedHours, DEFAULT_METRICS } from "../../src/daylight/metrics";
import { localReducer, reduceSchedule, reduceTrigger, type ReduceState } from "../../src/daylight/reduce";
import { sceneChunks, type RadModifier } from "../../src/daylight/radscene";
import { runStudy } from "../../src/daylight/study";
import type { RadModel } from "../../src/daylight/model";
import { haveRadiance, nodeRadExec, RAD_BIN, RAD_LIB } from "./radexec";

function quad(...p: number[][]): number[] { return [...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]]; }

describe("window groups (pure)", () => {
  it("outward normal to group: compass sectors and the roof", () => {
    expect(groupOfNormal([0, 1, 0])).toBe(1); // N
    expect(groupOfNormal([Math.SQRT1_2, Math.SQRT1_2, 0])).toBe(2); // NE
    expect(groupOfNormal([1, 0, 0])).toBe(3); // E
    expect(groupOfNormal([0, -1, 0])).toBe(5); // S
    expect(groupOfNormal([-1, 0, 0])).toBe(7); // W
    expect(groupOfNormal([0.3, 0, 0.95])).toBe(9); // skylight
    expect(groupOfNormal([Math.sin(0.35), -Math.cos(0.35), 0])).toBe(5); // 20° east of south is still S
  });
  it("sides: more escaping rays = outside; none or equal = base glass", () => {
    const g = { positions: Float64Array.from([...[0, 0, 0, 1, 0, 0, 1, 0, 1], ...[0, 0, 0, 1, 0, 0, 1, 0, 1], ...[0, 0, 0, 1, 0, 0, 1, 0, 1]]), modifier: Uint16Array.from([0, 0, 0]), count: 3 };
    // Normal of (0,0,0),(1,0,0),(1,0,1) is (0,-1,0): south as drawn.
    const M = 1e10, d: number[] = [];
    d.push(...Array(SIDE_DIRS).fill(M), ...Array(SIDE_DIRS).fill(2)); // front escapes: S
    d.push(...Array(SIDE_DIRS).fill(2), ...Array(SIDE_DIRS - 3).fill(M), 1, 1, 1); // back escapes: N (drawn inward)
    d.push(...Array(SIDE_DIRS).fill(2), ...Array(SIDE_DIRS).fill(3)); // interior
    expect(Array.from(windowGroups(g, d))).toEqual([5, 1, 0]);
    expect(sideRays(g).trim().split("\n")).toHaveLength(2 * SIDE_DIRS * 3);
    expect(groupsPresent(Uint8Array.from([0, 5, 1, 5]))).toEqual([1, 5]);
    expect(groupedGlassText(g, Uint8Array.from([5, 1, 0]))).toMatch(/m0_g5 polygon q0[\s\S]*m0_g1 polygon q1[\s\S]*m0_g0 polygon q2/);
  });
  it("materials per state: the open group clear, the closed one a diffuser of Tn × shade, the rest black; base glass always clear", () => {
    const mods: RadModifier[] = [{ kind: "plastic", reflectance: 0.5 }, { kind: "glass", transmittance: 0.6 }];
    const open = groupModifierText(mods, [3, 5], { open: 5 });
    expect(open).toMatch(/void glass m1_g0 /); expect(open).toMatch(/void glass m1_g5 /); expect(open).toMatch(/void plastic m1_g3 0 0 5 0 0 0 0 0/);
    const shut = groupModifierText(mods, [3, 5], { open: 5, closedShade: 0.05 });
    expect(shut).toMatch(/void trans m1_g5 0 0 7 /);
    const base = groupModifierText(mods, [3, 5], { open: -1 });
    expect(base).toMatch(/void plastic m1_g5 /); expect(base).toMatch(/void plastic m1_g3 /); expect(base).toMatch(/void glass m1_g0 /);
    // trans: transmitted C·trans = T, reflected C·(1 − trans) = 0.08.
    const f = closedBlind("x", 0.03).split(/\s+/).slice(-7).map(Number);
    expect(f[0] * f[5]).toBeCloseTo(0.03, 9);
    expect(f[0] * (1 - f[5])).toBeCloseTo(0.08, 9);
    expect(f[3]).toBe(0); expect(f[6]).toBe(0);
  });
  it("zones, trigger and schedule: more than 2 % of a group's area above 1000 lx closes it in that hour only", () => {
    // Two groups: S glass near sensors 0..99, E glass near sensors 100..149.
    const n = 150, sensors = new Float64Array(3 * n);
    for (let s = 0; s < n; s++) { sensors[3 * s] = s < 100 ? 0 : 20; sensors[3 * s + 1] = s < 100 ? 1 : 0; }
    const glass = { positions: Float64Array.from([...[0, 0, 1, 1, 0, 1, 1, 0, 2], ...[21, 0, 1, 21, 1, 1, 21, 1, 2]]), modifier: Uint16Array.from([0, 0]), count: 2 };
    const zone = sensorZones(sensors, glass, Uint8Array.from([5, 3]));
    expect(zone[0]).toBe(5); expect(zone[120]).toBe(3);
    const occ = occupiedHours(LM83_OCCUPANCY);
    const st: ReduceState = {
      skyTables: { patches: 1, total: new Float32Array(0), direct: new Float32Array(0), lit: new Int32Array(0) }, lum: { total: new Float64Array(0), direct: new Float64Array(0) },
      sunHour: Int32Array.from([10, 11]), sunRad: Float32Array.from([1, 1, 1, 1, 1, 1]), occ, metrics: DEFAULT_METRICS,
      blinds: { groups: [3, 5], zone, zoneSize: [50, 100], count: [new Int32Array(8760), new Int32Array(8760)], closed: null },
    };
    // Coefficient giving 2000 lx (179 × c × 1 with photopic weights summing to 1): c = 2000/179.
    const c = 2000 / 179;
    const sunE = new Float32Array(n * 2 * 3), sunS = new Float32Array(n * 2 * 3);
    for (let s = 100; s < 102; s++) sunE.fill(c, s * 6, s * 6 + 3); // 2 of 50 E sensors at hour 10: 4 % > 2 %
    for (let s = 0; s < 2; s++) sunS.fill(c, s * 6 + 3, s * 6 + 6); // 2 of 100 S sensors at hour 11: 2 %, not more
    for (let s = 120; s < 140; s++) sunS.fill(c, s * 6 + 3, s * 6 + 6); // E-area sensors lit through S: not S's area
    reduceTrigger(st, 0, n, [sunE, sunS]);
    const sum = reduceSchedule(st);
    expect(st.blinds!.closed![0][10]).toBe(1);
    expect(st.blinds!.closed![0][11]).toBe(0);
    expect(st.blinds!.closed![1][11]).toBe(0);
    expect(sum.map((x) => x.zoneSensors)).toEqual([50, 100]);
    expect(sum[0].closedHours).toBe(1); // hour 10 is occupied (8-18)
  });
});

describe.skipIf(!haveRadiance)("blinds with Radiance (Baghdad 2026.2)", () => {
  it("the closed blind lets through exactly T of a uniform sky, all of it diffuse", () => {
    // Unbounded horizontal blind under a uniform glow of radiance 1: below it the irradiance is π·T
    // (one diffuse transmission); nothing arrives with no ambient bounce (no direct part).
    const dir = mkdtempSync(join(tmpdir(), "noor-blind-"));
    try {
      const env = { ...process.env, RAYPATH: RAD_LIB };
      for (const T of [0.05 * 0.64, 0.2 * 0.64, 0.3]) {
        writeFileSync(join(dir, "s.rad"), `void glow skyglow 0 0 4 1 1 1 0\nskyglow source sky 0 0 4 0 0 1 180\n${closedBlind("b", T)}\nb polygon p 0 0 12 -1e3 -1e3 0 1e3 -1e3 0 1e3 1e3 0 -1e3 1e3 0\n`);
        const oct = execFileSync(join(RAD_BIN, "oconv"), [join(dir, "s.rad")], { env });
        writeFileSync(join(dir, "s.oct"), oct);
        const trace = (ab: number) => Number(execFileSync(join(RAD_BIN, "rtrace"), ["-h", "-I", "-ab", String(ab), "-ad", "8192", "-as", "0", "-aa", "0", "-lw", "1e-5", join(dir, "s.oct")], { env, input: "0 0 -0.01 0 0 1\n" }).toString().trim().split(/\s+/)[0]);
        expect(trace(0)).toBe(0);
        expect(Math.abs(trace(2) / (Math.PI * T) - 1)).toBeLessThan(0.001);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("room with a south and an east window: groups found; never-closing blinds equal the plain run; closing lowers DA, not ASE", async () => {
    const dir = "data/epw/2026.2";
    const epw = readFileSync(`${dir}/${readdirSync(dir).find((f) => /Baghdad.*\.epw$/.test(f))}`, "utf8");
    const W = 6, D = 5, H = 3;
    const wall = 0, floor = 1, ceil = 2, glass = 3;
    const geo: number[] = [], mod: number[] = [];
    const add = (m: number, q: number[]) => { geo.push(...q); mod.push(m, m); };
    add(floor, quad([0, 0, 0], [0, D, 0], [W, D, 0], [W, 0, 0]));
    add(ceil, quad([0, 0, H], [W, 0, H], [W, D, H], [0, D, H]));
    add(wall, quad([0, D, 0], [0, D, H], [W, D, H], [W, D, 0])); // north
    add(wall, quad([0, 0, 0], [0, 0, H], [0, D, H], [0, D, 0])); // west
    // East wall (x = W) with a 2 × 1.5 m window, y 1.5..3.5, z 0.9..2.4.
    add(wall, quad([W, 0, 0], [W, D, 0], [W, D, 0.9], [W, 0, 0.9]));
    add(wall, quad([W, 0, 2.4], [W, D, 2.4], [W, D, H], [W, 0, H]));
    add(wall, quad([W, 0, 0.9], [W, 1.5, 0.9], [W, 1.5, 2.4], [W, 0, 2.4]));
    add(wall, quad([W, 3.5, 0.9], [W, D, 0.9], [W, D, 2.4], [W, 3.5, 2.4]));
    add(glass, quad([W, 1.5, 0.9], [W, 1.5, 2.4], [W, 3.5, 2.4], [W, 3.5, 0.9])); // drawn facing inward (−x)
    // South wall (y = 0) with a 4 × 1.5 m window.
    add(wall, quad([0, 0, 0], [W, 0, 0], [W, 0, 0.9], [0, 0, 0.9]));
    add(wall, quad([0, 0, 2.4], [W, 0, 2.4], [W, 0, H], [0, 0, H]));
    add(wall, quad([0, 0, 0.9], [1, 0, 0.9], [1, 0, 2.4], [0, 0, 2.4]));
    add(wall, quad([5, 0, 0.9], [W, 0, 0.9], [W, 0, 2.4], [5, 0, 2.4]));
    add(glass, quad([1, 0, 0.9], [5, 0, 0.9], [5, 0, 2.4], [1, 0, 2.4]));
    const mods: RadModifier[] = [{ kind: "plastic", reflectance: 0.5 }, { kind: "plastic", reflectance: 0.2 }, { kind: "plastic", reflectance: 0.8 }, { kind: "glass", transmittance: 0.64 }];
    const positions = Float32Array.from(geo), modifier = Uint16Array.from(mod), count = geo.length / 9;
    const isGlass = (t: number) => modifier[t] === glass;
    const opaqueSkip = Uint8Array.from({ length: count }, (_, t) => (isGlass(t) ? 1 : 0)), glassSkip = opaqueSkip.map((x) => 1 - x);
    const scene = [...sceneChunks({ positions, modifier, count, skip: opaqueSkip }, 0), ...sceneChunks({ positions, modifier, count, skip: glassSkip }, 0)];
    const gi = [...Array(count).keys()].filter(isGlass);
    const model: RadModel = {
      modifiers: mods, scene, glassFrom: 1, triangles: count, skipped: 0, defaulted: [], glass: { solids: 0, dropped: 0, droppedArea: 0, ambiguousArea: 0, layeredArea: 0 },
      glassTris: { positions: Float64Array.from(gi.flatMap((t) => Array.from(positions.subarray(9 * t, 9 * t + 9)))), modifier: Uint16Array.from(gi.map(() => glass)), count: gi.length },
    };
    // Sensors: 4 × 3 cells over the floor.
    const cells: number[] = [];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) cells.push(0.75 + 1.5 * i, 0.8 + 1.7 * j, 0);
    const n = cells.length / 3;
    const occupancy = LM83_OCCUPANCY;
    const run = async (blinds: { shade: number } | undefined, forceOpen = false) => {
      let red: ReturnType<typeof localReducer> | null = null;
      const out = await runStudy({
        exec: nodeRadExec, jobId: `bl${Date.now()}${Math.random().toString(36).slice(2, 6)}`, model, cells, count: n, height: 0.8, northDeg: 0,
        mode: "annual", quality: "standard", ground: 0.2, epwText: epw, blinds,
        reducer: (sensors, b) => (red = localReducer({ sensors, occupancy, metrics: DEFAULT_METRICS, blinds: b, forceOpen })),
      });
      return { out, m: red!.metrics };
    };
    const t0 = Date.now();
    const plain = await run(undefined);
    const t1 = Date.now();
    const open = await run({ shade: 0.05 }, true);
    const t2 = Date.now();
    const shut = await run({ shade: 0.05 });
    process.stderr.write(`blinds: plain ${((t1 - t0) / 1000).toFixed(1)} s, never-closing ${((t2 - t1) / 1000).toFixed(1)} s, blinds ${((Date.now() - t2) / 1000).toFixed(1)} s; groups ${JSON.stringify(shut.out.blinds?.groups)}; schedule ${JSON.stringify(shut.out.blinds?.summary)}\n`);
    expect(shut.out.blinds?.groups?.groups).toEqual([3, 5]);
    expect(shut.out.blinds?.groups?.exterior).toBe(4);
    for (let s = 0; s < n; s++) {
      process.stderr.write(`sensor ${s}: DA plain ${plain.m.da[s].toFixed(3)} never-closed ${open.m.da[s].toFixed(3)} blinds ${shut.m.da[s].toFixed(3)}; ASE h ${plain.m.aseHours[s]} / ${open.m.aseHours[s]} / ${shut.m.aseHours[s]}\n`);
      // Group decomposition: base + Σ groups equals the plain run within the Monte Carlo spread of DA (≤ 0.6 points over repeats; margin).
      expect(Math.abs(open.m.da[s] - plain.m.da[s])).toBeLessThan(0.01);
      // Direct sun is exact (no ambient sampling): ASE hours agree to the hour, blinds or not.
      expect(Math.abs(open.m.aseHours[s] - plain.m.aseHours[s])).toBeLessThanOrEqual(1);
      expect(shut.m.aseHours[s]).toBe(open.m.aseHours[s]);
      expect(shut.m.da[s]).toBeLessThanOrEqual(open.m.da[s] + 0.01);
    }
    const south = shut.out.blinds!.summary.find((x) => x.group === 5)!;
    expect(south.closedHours).toBeGreaterThan(100);
  }, 1_800_000);
});
