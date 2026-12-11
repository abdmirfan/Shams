/**
 * Review S5 and S6: what lies behind a surface cell (a room, or outdoor air: free-standing elements
 * and single sheets) and below an upward cell (ground a person stands on, or a roof), from rays
 * through small models; the outdoor inside boundary of free-standing elements against a hand-solved
 * network.
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildContext } from "../../src/analysis/context";
import { parseEpw } from "../../src/climate/epw";
import { packOccluder } from "../../src/analysis/sunhours";
import { buildingProfile, OUTSIDE_RSE } from "../../src/urban/groundprofiles";
import { groundSurfaceTemperature, SIGMA } from "../../src/urban/groundtemp";
import { makeClosestHit } from "../../src/urban/mrtrays";
import { classifySurfaces, groundColumns, runSurfaceClasses, SURFACE_ENCLOSED, SURFACE_FREE, SURFACE_SHEET } from "../../src/urban/surfaceclass";
import { fakePool } from "./fakes";

/** A closed box (outward normals) from its min corner and size. */
const solid = (x: number, y: number, z: number, w: number, d: number, h: number) => new THREE.BoxGeometry(w, d, h).translate(x + w / 2, y + d / 2, z + h / 2);
/** A single quad (two triangles), normal along +x at x = x0 or +z at z = z0. */
const sheetX = (x0: number, y0: number, y1: number, z1: number) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(Float32Array.of(x0, y0, 0, x0, y1, 0, x0, y1, z1, x0, y0, 0, x0, y1, z1, x0, y0, z1), 3));
  return g;
};
const sheetZ = (x0: number, y0: number, x1: number, y1: number, z0: number) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(Float32Array.of(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y0, z0, x1, y1, z0, x0, y1, z0), 3));
  return g;
};
const hitOf = (gs: THREE.BufferGeometry[]) => makeClosestHit(packOccluder(buildContext(gs)));

describe("behind a face (S5)", () => {
  // A 10 m block; a 0.2 m garden wall; a garden wall drawn as one sheet; a room of 0.25 m wall solids
  // with floor and roof slabs; a 0.2 m canopy slab on two thin posts; a canopy sheet; a parapet on the block.
  const geo = [
    solid(0, 0, 0, 10, 10, 10),
    solid(20, 0, 0, 0.2, 10, 2),
    sheetX(30, 0, 10, 2),
    // room 5 x 5 x 3 at x 40..45: four walls, floor slab, roof slab
    solid(40, 0, 0, 0.25, 5, 3), solid(44.75, 0, 0, 0.25, 5, 3), solid(40.25, 0, 0, 4.5, 0.25, 3), solid(40.25, 4.75, 0, 4.5, 0.25, 3),
    solid(40, 0, -0.3, 5, 5, 0.3), solid(40, 0, 3, 5, 5, 0.3),
    solid(60, 0, 3, 6, 4, 0.2), solid(60, 0, 0, 0.1, 0.1, 3), solid(65.9, 0, 0, 0.1, 0.1, 3),
    sheetZ(80, 0, 86, 4, 3),
    solid(0, 0, 10, 0.2, 10, 1.1),
  ];
  const hit = hitOf(geo);
  const cells: [string, number[], number[], number][] = [
    ["block wall", [10, 5, 5], [1, 0, 0], SURFACE_ENCLOSED],
    ["block roof", [5, 5, 10], [0, 0, 1], SURFACE_ENCLOSED],
    ["garden wall, east face", [20.2, 5, 1], [1, 0, 0], SURFACE_FREE],
    ["garden wall, west face", [20, 5, 1], [-1, 0, 0], SURFACE_FREE],
    ["garden wall top", [20.1, 5, 2], [0, 0, 1], SURFACE_FREE],
    ["sheet wall", [30, 5, 1], [1, 0, 0], SURFACE_SHEET],
    ["room's exterior wall (own solid)", [40, 2.5, 1.5], [-1, 0, 0], SURFACE_ENCLOSED],
    ["room's roof slab", [42.5, 2.5, 3.3], [0, 0, 1], SURFACE_ENCLOSED],
    ["canopy slab top", [63, 2, 3.2], [0, 0, 1], SURFACE_FREE],
    ["canopy slab underside", [63, 2, 3], [0, 0, -1], SURFACE_FREE],
    ["canopy sheet", [83, 2, 3], [0, 0, 1], SURFACE_SHEET],
    ["parapet, roof side", [0.2, 5, 10.5], [1, 0, 0], SURFACE_FREE],
  ];
  it("rooms, massing, thin elements and sheets", () => {
    const got = classifySurfaces(Float32Array.from(cells.flatMap((c) => c[1])), Float32Array.from(cells.flatMap((c) => c[2])), hit);
    cells.forEach(([name, , , want], i) => expect(got[i], name).toBe(want));
  });
  it("the same on the worker pool (model context in the workers)", async () => {
    const pool = fakePool(2);
    pool.setContext(buildContext(geo));
    try {
      const got = await runSurfaceClasses(pool, Float32Array.from(cells.flatMap((c) => c[1])), Float32Array.from(cells.flatMap((c) => c[2])), "back");
      expect(Array.from(got)).toEqual(cells.map((c) => c[3]));
    } finally { pool.dispose(); }
  });
});

describe("below an upward face (S6)", () => {
  it("raised plaza, steps, terrain sheet and plinth are ground; roofs, slabs over rooms and canopies are not", () => {
    // Terrain sheet rising from 0 to 4 m (x 100..140); a block 12 m high; a 1 m plaza; three 0.15 m steps
    // stacked; a room (floor slab at 3 m over a 3 m air space under the roof slab); a canopy sheet over
    // a ground sheet; a 1.5 m plinth on the ground sheet; a 3 m solid mound.
    const terrain = new THREE.BufferGeometry();
    terrain.setAttribute("position", new THREE.BufferAttribute(Float32Array.of(100, 0, 0, 140, 0, 4, 140, 20, 4, 100, 0, 0, 140, 20, 4, 100, 20, 0), 3));
    const geo = [
      terrain, solid(0, 0, 0, 10, 10, 12), solid(20, 0, 0, 10, 10, 1),
      solid(40, 0, 0, 1, 3, 0.45), solid(41, 0, 0, 1, 3, 0.3), solid(42, 0, 0, 1, 3, 0.15),
      solid(60, 0, 0, 5, 5, 0.3), solid(60, 0, 3, 5, 5, 0.3),
      sheetZ(70, 0, 80, 10, 3), sheetZ(66, -5, 90, 20, 0), solid(82, 0, 0, 4, 4, 1.5), solid(150, 0, 0, 5, 5, 3),
      solid(170, 0, 3, 4, 4, 0.02), solid(180, 0, 0, 10, 4, 9), solid(190, 0, 3, 1.2, 4, 0.2),
    ];
    const hit = hitOf(geo);
    const cases: [string, number[], number][] = [
      ["terrain sheet at 2 m", [120, 10, 2], 1], ["terrain sheet at 3.9 m", [139, 5, 3.9], 1], ["block roof", [5, 5, 12], 0],
      ["plaza top", [25, 5, 1], 1], ["top step", [40.5, 1, 0.45], 1], ["middle step", [41.5, 1, 0.3], 1],
      ["roof slab over a room", [62, 2, 3.3], 0], ["canopy sheet over ground", [75, 5, 3], 0], ["plinth on the ground sheet", [84, 2, 1.5], 1],
      ["3 m solid mound", [152, 2, 3], 0], ["2 cm canopy slab over the ground level", [172, 2, 3.02], 0], ["balcony slab", [190.5, 2, 3.2], 0],
    ];
    const got = groundColumns(Float32Array.from(cases.flatMap((c) => c[1])), hit, 0);
    cases.forEach(([name, , want], i) => expect(got[i], name).toBe(want));
  });
});

describe("free-standing elements: outdoor air behind them (S5)", () => {
  it("a 240 mm brick garden wall in steady state equals a hand-solved network with the outside film behind", () => {
    const enclosed = buildingProfile("generic-wall", "wall", 25).profile, p = buildingProfile("generic-wall", "wall", 25, true).profile;
    expect(enclosed.inner!.outdoor).toBeUndefined();
    expect(p.inner).toEqual({ t: 25, h: 1 / OUTSIDE_RSE, outdoor: true });
    const H = 24 * 20, G = 500, ta = 38, hc = 12, ir = SIGMA * (ta + 273.15) ** 4;
    const c = (v: number) => new Float64Array(H).fill(v);
    const w = { tAir: c(ta), rh: c(30), pressure: c(101325), wind: c(2), ir: c(ir), day: c(1) };
    const opt = { bottomT: 20, fixedConvection: hc, cosTilt: 0 };
    const free = groundSurfaceTemperature(p, w, c(G), 0.5, opt).surface[H - 1];
    const room = groundSurfaceTemperature(enclosed, w, c(G), 0.5, opt).surface[H - 1];
    // Network: surface node, wall resistance, outside film to the same air. Longwave: sky at σTa⁴, so
    // the surface sees air temperature all round.
    const rWall = p.layers.reduce((s, l) => s + l.thickness / l.k, 0), e = p.emissivity, a = p.solAbs;
    const resid = (ts: number) => a * G + e * SIGMA * ((ta + 273.15) ** 4 - (ts + 273.15) ** 4) - hc * (ts - ta) - (ts - ta) / (rWall + OUTSIDE_RSE);
    let lo = 0, hi = 100;
    for (let k = 0; k < 100; k++) { const m = (lo + hi) / 2; if (resid(m) > 0) lo = m; else hi = m; }
    process.stderr.write(`free-standing brick wall, G ${G}: model ${free.toFixed(3)} °C, network ${lo.toFixed(3)} °C; with a 25 °C room behind ${room.toFixed(3)} °C\n`);
    expect(Math.abs(free - lo)).toBeLessThan(0.02);
    expect(free - room).toBeGreaterThan(0.5);
  });

  it("a sunlit canopy slab, Baghdad 21 July: outdoor air under it in place of a 25 °C room", () => {
    const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
    const s0 = (201 - 4) * 24, H = 5 * 24;
    const sl = (a: Float32Array) => Float64Array.from({ length: H }, (_, k) => a[s0 + k]);
    const G = sl(epw.ghi);
    const w = { tAir: sl(epw.dryBulb), rh: sl(epw.rh), pressure: sl(epw.pressure), wind: sl(epw.windSpeed), ir: sl(epw.horIR), day: G.map((g) => (g > 0 ? 1 : 0)), tAir0: epw.dryBulb[s0 - 1] };
    const run = (free: boolean) => groundSurfaceTemperature(buildingProfile("generic-roof", "roof", 25, free).profile, w, G, 1, { bottomT: 23, warmupDays: 20, cosTilt: 1 }).surface.slice(96);
    const a = run(true), b = run(false);
    const mx = (v: Float64Array) => Math.max(...v), mn = (v: Float64Array) => Math.min(...v);
    process.stderr.write(`canopy slab top, 21 Jul: free-standing ${mn(a).toFixed(1)}–${mx(a).toFixed(1)} °C, over a 25 °C room ${mn(b).toFixed(1)}–${mx(b).toFixed(1)} °C\n`);
    expect(mx(a)).toBeGreaterThan(mx(b));
    expect(mn(a)).toBeGreaterThan(mn(b));
  });
});
