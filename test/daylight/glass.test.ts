/**
 * Thin glass solids (src/daylight/glass.ts): a window modelled as a solid is written as one pane, and
 * glass that cannot be decided is kept and reported. Radiance parts (the daylight factor under such a
 * solid against the single-pane analytic value) need NOOR_RADIANCE_BIN / _LIB.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GLASS_GAP, thinGlass } from "../../src/daylight/glass";
import { radModelFromTriangles } from "../../src/daylight/model";
import { glassTransmissivity, sceneChunks, type RadModifier } from "../../src/daylight/radscene";
import { runPointInTime } from "../../src/daylight/run";
import { materialTrianglesSliced } from "../../src/materials/scene";
import { importObj } from "../../src/import/importer";
import { haveRadiance, nodeRadExec } from "./radexec";

type V = [number, number, number];
/** A quad as two triangles; `alt` splits it along the other diagonal. */
const quad = (a: V, b: V, c: V, d: V, alt = false): number[] => (alt ? [...a, ...b, ...d, ...b, ...c, ...d] : [...a, ...b, ...c, ...a, ...c, ...d]);
/** An axis box x0..x1, y0..y1, z0..z1 as 12 triangles (faces split along alternating diagonals). */
function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): number[] {
  return [
    ...quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], true), ...quad([x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1]),
    ...quad([x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0]), ...quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], true),
    ...quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], true), ...quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]),
  ];
}
/** Rotates xyz triples about Z by `deg` and tilts them about X by `tilt`. */
function turn(p: number[], deg: number, tilt = 0): number[] {
  const a = (deg * Math.PI) / 180, b = (tilt * Math.PI) / 180, out: number[] = [];
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1] * Math.cos(b) - p[i + 2] * Math.sin(b), z = p[i + 1] * Math.sin(b) + p[i + 2] * Math.cos(b);
    out.push(x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z);
  }
  return out;
}
async function check(parts: { pos: number[]; mod: number }[], glassMods = [1, 2]) {
  const pos = parts.flatMap((p) => p.pos), mod = parts.flatMap((p) => new Array(p.pos.length / 9).fill(p.mod));
  const isGlass = [0, 1, 2].map((k) => glassMods.includes(k));
  const r = await thinGlass(Float32Array.from(pos), mod.length, Uint16Array.from(mod), isGlass);
  const kept = mod.map((_, t) => !r.skip?.[t]);
  return { ...r, kept, pos };
}
const area = (pos: number[], kept: boolean[]) => {
  let a = 0;
  kept.forEach((k, t) => {
    if (!k) return;
    const o = 9 * t, u = [0, 1, 2].map((i) => pos[o + 3 + i] - pos[o + i]), v = [0, 1, 2].map((i) => pos[o + 6 + i] - pos[o + i]);
    a += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  });
  return a;
};

describe("thin glass solids (pure)", () => {
  it("a 20 mm glass box is written as one 1.5 m² face: second face and edges left out", async () => {
    // Window 1.5 x 1 m in the plane y = 0, 20 mm thick; both big faces split along different diagonals.
    const r = await check([{ pos: box(0, 1.5, 0, 0.02, 1, 2), mod: 1 }]);
    expect(r.kept.filter(Boolean)).toHaveLength(2);
    expect(area(r.pos, r.kept)).toBeCloseTo(1.5, 6);
    expect(r.report).toMatchObject({ solids: 1, dropped: 10, ambiguousArea: 0, layeredArea: 0 });
    expect(r.report.droppedArea).toBeCloseTo(1.5 + 2 * 0.02 * 2.5, 6);
  });

  it("works at any orientation (45° in plan, tilted 30°, 8 cm thick) and leaves opaque triangles alone", async () => {
    const r = await check([{ pos: turn(box(0, 2, 0, 0.08, 0, 1), 45, 30), mod: 1 }, { pos: box(5, 6, 5, 6, 0, 1), mod: 0 }]);
    expect(r.kept.slice(0, 12).filter(Boolean)).toHaveLength(2);
    expect(r.kept.slice(12).every(Boolean)).toBe(true);
    expect(area(r.pos, r.kept.map((k, t) => k && t < 12))).toBeCloseTo(2, 5);
  });

  it("a coincident double-sided copy (reversed winding) leaves one copy", async () => {
    const face = quad([0, 0, 0], [2, 0, 0], [2, 0, 1], [0, 0, 1]);
    const back = quad([0, 0, 0], [0, 0, 1], [2, 0, 1], [2, 0, 0], true);
    const r = await check([{ pos: face, mod: 1 }, { pos: back, mod: 1 }]);
    expect(r.kept.filter(Boolean)).toHaveLength(2);
    expect(r.report.solids).toBe(1);
    expect(r.report.ambiguousArea).toBe(0);
  });

  it("a solid whose back face is inset (slanted edges): the larger face is kept", async () => {
    const f: V[] = [[0, 0, 0], [2, 0, 0], [2, 0, 1], [0, 0, 1]], b: V[] = [[0.01, 0.03, 0.01], [1.99, 0.03, 0.01], [1.99, 0.03, 0.99], [0.01, 0.03, 0.99]];
    const edges = [0, 1, 2, 3].flatMap((k) => quad(f[k], b[k], b[(k + 1) % 4], f[(k + 1) % 4]));
    const r = await check([{ pos: quad(b[0], b[3], b[2], b[1]), mod: 1 }, { pos: quad(f[0], f[1], f[2], f[3]), mod: 1 }, { pos: edges, mod: 1 }]);
    expect(r.kept).toEqual([false, false, true, true, ...new Array(8).fill(false)]);
  });

  it("two solids side by side, 5 cm apart: each is one pane, the facing edges are no matter", async () => {
    const r = await check([{ pos: box(0, 1.5, 0, 0.02, 0, 1), mod: 1 }, { pos: box(1.55, 3, 0, 0.02, 0, 1), mod: 1 }]);
    expect(r.kept.filter(Boolean)).toHaveLength(4);
    expect(r.report).toMatchObject({ solids: 2, dropped: 20, ambiguousArea: 0, layeredArea: 0 });
  });

  it("two panes farther apart than the gap are separate panes, reported as layers", async () => {
    const a = quad([0, 0, 0], [2, 0, 0], [2, 0, 1], [0, 0, 1]), b = quad([0, 0.2, 0], [2, 0.2, 0], [2, 0.2, 1], [0, 0.2, 1]);
    const r = await check([{ pos: a, mod: 1 }, { pos: b, mod: 1 }]);
    expect(r.skip).toBeNull();
    expect(r.report.layeredArea).toBeCloseTo(4, 6);
    expect(GLASS_GAP).toBe(0.1);
  });

  it("ambiguous glass is kept and reported: partial overlap, or another transmittance", async () => {
    const a = quad([0, 0, 0], [2, 0, 0], [2, 0, 1], [0, 0, 1]);
    const shifted = quad([1, 0.02, 0], [3, 0.02, 0], [3, 0.02, 1], [1, 0.02, 1]);
    const r = await check([{ pos: a, mod: 1 }, { pos: shifted, mod: 1 }]);
    expect(r.skip).toBeNull();
    expect(r.report.ambiguousArea).toBeGreaterThan(0.5);
    const other = quad([0, 0.02, 0], [2, 0.02, 0], [2, 0.02, 1], [0, 0.02, 1]);
    const r2 = await check([{ pos: a, mod: 1 }, { pos: other, mod: 2 }]);
    expect(r2.skip).toBeNull();
    expect(r2.report.ambiguousArea).toBeCloseTo(4, 6);
  });

  it("separate panes closer than the gap (double glazing drawn as two surfaces) are kept and reported, not guessed", async () => {
    const f = (y: number) => quad([0, y, 0], [2, y, 0], [2, y, 1], [0, y, 1]);
    const r = await check([{ pos: f(0), mod: 1 }, { pos: f(0.012), mod: 1 }]);
    expect(r.skip).toBeNull();
    expect(r.report.ambiguousArea).toBeCloseTo(4, 6);
  });

  it("the shipped example villa: its 24 glazing solids become 24 panes, nothing ambiguous", async () => {
    const model = importObj(readFileSync("examples/01_baghdad_detached_villa.obj", "utf8"), "villa.obj");
    const tris = await materialTrianglesSliced(model.root, async () => {});
    const rad = await radModelFromTriangles(tris, 0);
    console.log(`VILLA glass: ${JSON.stringify(rad.glass)}`);
    expect(rad.glass.solids).toBe(24);
    expect(rad.glass.dropped).toBe(24 * 10);
    expect(rad.glass.ambiguousArea).toBe(0);
    expect(rad.triangles).toBe(tris.count - rad.skipped - 240);
  });
});

/**
 * Radiance glass at incidence cos θ (glass.c, n = 1.52): the transmittance of one pane of
 * transmissivity tn, averaged over the two polarisations.
 */
function paneT(tn: number, c: number): number {
  const n = 1.52, c2 = Math.sqrt(1 - 1 / (n * n) + (c * c) / (n * n));
  const d = Math.pow(tn, 1 / c2);
  const r1e = ((c - n * c2) / (c + n * c2)) ** 2, r1m = ((1 / c - n / c2) / (1 / c + n / c2)) ** 2;
  return 0.5 * ((1 - r1e) ** 2 * d) / (1 - r1e * r1e * d * d) + 0.5 * ((1 - r1m) ** 2 * d) / (1 - r1m * r1m * d * d);
}

describe.skipIf(!haveRadiance)("thin glass solid with Radiance", () => {
  it("daylight factor under a horizontal glass solid equals one pane of Tn 0.64 (analytic)", async () => {
    // Unbounded horizontal glazing 20 mm thick at z = 0.8 m over a sensor at the origin, black ground, CIE overcast sky.
    const tn = glassTransmissivity(0.64);
    let ref = 0;
    const steps = 4000;
    for (let i = 0; i < steps; i++) {
      const c = (i + 0.5) / steps; // cos of zenith angle; dω = 2π d(cos)
      ref += (paneT(tn, c) * ((1 + 2 * c) / 3) * c * 2 * Math.PI) / steps;
    }
    ref = (100 * ref) / ((7 * Math.PI) / 9);
    const L = 2000;
    const solid = box(-L, L, -L, L, 0.8, 0.82);
    const single = quad([-L, -L, 0.8], [L, -L, 0.8], [L, L, 0.8], [-L, L, 0.8]);
    const mods: RadModifier[] = [{ kind: "plastic", reflectance: 0 }, { kind: "glass", transmittance: 0.64 }];
    const df = async (pos: number[], collapse: boolean) => {
      const positions = Float32Array.from(pos), modifier = new Uint16Array(pos.length / 9).fill(1);
      const skip = collapse ? (await thinGlass(positions, modifier.length, modifier, [false, true])).skip : null;
      const r = await runPointInTime({
        exec: nodeRadExec, jobId: `glass${Math.random().toString(36).slice(2)}`, modifiers: mods,
        scene: [...sceneChunks({ positions, modifier, count: modifier.length, skip }, 0)],
        points: [0, 0, 0, 0.3, -0.2, 0], normals: [0, 0, 1, 0, 0, 1], northDeg: 0, sky: { kind: "df", groundReflectance: 0 },
      });
      return (r.df![0] + r.df![1]) / 2;
    };
    const one = await df(single, false), solidRaw = await df(solid, false), solidFixed = await df(solid, true);
    console.log(`GLASS-SOLID: analytic ${ref.toFixed(2)} %, one face ${one.toFixed(2)} %, solid as modelled ${solidRaw.toFixed(2)} %, solid as one pane ${solidFixed.toFixed(2)} %`);
    expect(Math.abs(one - ref)).toBeLessThan(0.5);
    expect(Math.abs(solidFixed - ref)).toBeLessThan(0.5);
    expect(solidRaw).toBeLessThan(0.7 * ref); // what the solid gave before: about Tn² instead of Tn
  }, 120_000);
});
