/**
 * The floor screen (src/daylight/screen.ts): which floor cells get a sensor. Pure parts, then the
 * whole screen against real Radiance (skipped unless NOOR_RADIANCE_BIN and NOOR_RADIANCE_LIB are set).
 */
import { describe, expect, it } from "vitest";
import { classifyFloor, MIN_HEADROOM, parseDistances, rayLift, screenFloor, screenRays } from "../../src/daylight/screen";
import { sceneChunks, type RadModifier } from "../../src/daylight/radscene";
import { writeScene } from "../../src/daylight/run";
import { haveRadiance, nodeRadExec } from "./radexec";

describe("pure parts", () => {
  it("classifies: sky = open, a hit under the headroom = low, the rest kept; open kept on request", () => {
    const dist = [1e10, 0.1, 1.98, 1.99, 2.5, 1e10];
    const areas = [1, 2, 3, 4, 5, 6];
    const a = classifyFloor(dist, areas, { lift: 0.01, height: 0.75, keepOpen: false });
    expect(Array.from(a.keep)).toEqual([0, 0, 0, 1, 1, 0]);
    expect(a).toMatchObject({ kept: 2, open: 2, openArea: 7, low: 2, lowArea: 5, headroom: MIN_HEADROOM, openKept: false });
    const b = classifyFloor(dist, areas, { lift: 0.01, height: 0.75, keepOpen: true });
    expect(Array.from(b.keep)).toEqual([1, 0, 0, 1, 1, 1]);
    expect(b).toMatchObject({ kept: 4, open: 2, low: 2, openKept: true });
    // A work plane above 2 m raises the headroom to it.
    expect(classifyFloor([2.5], null, { lift: 0.01, height: 3, keepOpen: false })).toMatchObject({ kept: 0, low: 1, headroom: 3 });
  });

  it("rays start 1 cm up near the origin, more far from it (float32 cells), and are turned north-up", () => {
    expect(rayLift(10)).toBeCloseTo(0.01, 5);
    expect(rayLift(500_000)).toBeCloseTo(0.01 + 4 / 32, 6);
    const t = screenRays(Float32Array.from([1, 0, 2, 0, 1, 0]), 2, 90, 0.01).trim().split("\n").map((l) => l.split(" ").map(Number));
    expect(t[0][0]).toBeCloseTo(0, 9); expect(t[0][1]).toBeCloseTo(-1, 9); expect(t[0][2]).toBeCloseTo(2.01, 9);
    expect(t[1][0]).toBeCloseTo(1, 9); expect(t[1][1]).toBeCloseTo(0, 9);
    expect(t.every((l) => l[3] === 0 && l[4] === 0 && l[5] === 1)).toBe(true);
  });

  it("parses one distance per line and refuses a short or bad answer", () => {
    expect(Array.from(parseDistances("2.99\t\n1.000000e+10\n", 2))).toEqual([2.99, 1e10]);
    expect(() => parseDistances("2.99\n", 2)).toThrow(/1 of 2/);
    expect(() => parseDistances("x\n", 1)).toThrow(/bad rtrace line/);
  });
});

type V = [number, number, number];

describe.skipIf(!haveRadiance)("against real Radiance", () => {
  it("a room under a roof slab with a terrace, a window sill, a bench and a glass-roofed atrium", async () => {
    const pos: number[] = [], mod: number[] = [];
    const quad = (m: number, a: V, b: V, c: V, d: V) => { pos.push(...a, ...b, ...c, ...a, ...c, ...d); mod.push(m, m); };
    const box = (m: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => {
      quad(m, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); // top (up)
      quad(m, [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]); // bottom (down)
      quad(m, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
      quad(m, [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]);
      quad(m, [x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]);
      quad(m, [x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]);
    };
    box(0, 0, 10, 0, 10, -0.2, 0); // floor slab: its top is the room floor
    box(0, 0, 10, 0, 10, 3, 3.3); // roof slab over x 0..10 (no hole yet: the atrium has glass below a hole, see below)
    box(0, 2, 3, 2, 3, 0, 1.2); // a bench 1.2 m high inside the room
    box(0, 12, 20, 0, 10, -0.2, 0); // a terrace outside, open to the sky
    box(0, 10, 10.3, 0, 10, 0.9, 1.0); // a window sill 0.3 m deep, 1.4 m under the lintel
    box(0, 10, 10.3, 0, 10, 2.4, 3); // the lintel
    quad(1, [20, 0, 4], [28, 0, 4], [28, 10, 4], [20, 10, 4]); // a glass roof 4 m over ...
    box(0, 20, 28, 0, 10, -0.2, 0); // ... the atrium floor
    const mods: RadModifier[] = [{ kind: "plastic", reflectance: 0.5 }, { kind: "glass", transmittance: 0.7 }];
    const scene = [...sceneChunks({ positions: Float32Array.from(pos), modifier: Uint16Array.from(mod), count: mod.length }, 30)]; // the cells are turned by the same north
    // One cell per square metre on each upward face, as the floor grid gives.
    const cells: number[] = [], kind: string[] = [];
    const grid = (x0: number, x1: number, y0: number, y1: number, z: number, k: string) => {
      for (let x = x0 + 0.5; x < x1; x += 1) for (let y = y0 + 0.5; y < y1; y += 1) { cells.push(x, y, z); kind.push(k); }
    };
    grid(0, 10, 0, 10, 0, "room"); // includes the 1 m² under the bench
    grid(2, 3, 2, 3, 1.2, "bench");
    grid(0, 10, 0, 10, 3.3, "roof");
    grid(12, 20, 0, 10, 0, "terrace");
    for (let y = 0.5; y < 10; y += 1) { cells.push(10.15, y, 1.0); kind.push("sill"); }
    grid(20, 28, 0, 10, 0, "atrium");
    const exec = nodeRadExec, jobId = `scr${Date.now().toString(36)}`;
    try {
      const sceneFiles = await writeScene({ exec, jobId }, scene);
      const f = await screenFloor({
        exec, jobId, modifiers: mods, sceneFiles, cells: Float32Array.from(cells), count: kind.length, northDeg: 30, height: 0.75, keepOpen: false,
      }, []);
      const by = (k: string, v: number) => kind.filter((x, i) => x === k && f.keep[i] === v).length;
      expect(by("room", 1)).toBe(99); // the room floor, less the cell under the bench
      expect(by("room", 0)).toBe(1);
      expect(by("bench", 0)).toBe(1);
      expect(by("roof", 0)).toBe(100);
      expect(by("terrace", 0)).toBe(80);
      expect(by("sill", 0)).toBe(10);
      expect(by("atrium", 1)).toBe(80); // glass overhead counts as a ceiling
      expect(f).toMatchObject({ open: 180, low: 12, kept: 179 });
    } finally {
      await nodeRadExec.cleanup(jobId);
    }
  }, 60_000);
});
