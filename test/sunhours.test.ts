import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { sunTimes } from "../src/solar/noaa";
import { DEFAULT_SITE } from "../src/site";
import { sampleHours, periodDays, sunVectors } from "../src/analysis/sunvectors";
import { groundGrid, gridArea, gridTriangles, surfaceGrid } from "../src/analysis/grid";
import { buildContext, STACKED_FACES } from "../src/analysis/context";
import { computeSunHours, makeAnyHit, packOccluder } from "../src/analysis/sunhours";

const SITE = { lat: DEFAULT_SITE.lat, lon: DEFAULT_SITE.lon, tz: DEFAULT_SITE.tz };

/** Box from (x0,y0,0) .. (x1,y1,h), outward-facing triangles. */
function box(x0: number, y0: number, x1: number, y1: number, h: number, seg = 1): THREE.BufferGeometry {
  return new THREE.BoxGeometry(x1 - x0, y1 - y0, h, seg, seg, seg).translate((x0 + x1) / 2, (y0 + y1) / 2, h / 2);
}

/** A vertical w x h wall plane facing -Y (south), bottom edge centred at (cx, y, 0). */
function southWall(cx: number, y: number, w: number, h: number): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(w, h).rotateX(Math.PI / 2).translate(cx, y, h / 2);
}

/** Reverses every triangle's winding (flips its normal). */
function flip(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const f = g.clone();
  const idx = f.getIndex()!;
  const a = idx.array as Uint16Array | Uint32Array;
  for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
  return f;
}

function point(x: number, y: number, z: number, nx: number, ny: number, nz: number) {
  return { points: new Float32Array([x, y, z]), normals: new Float32Array([nx, ny, nz]) };
}

describe("sun vectors", () => {
  it("full year at timestep 1 has about 4,4xx sun-up hours at lat 33.3", () => {
    const sv = sunVectors(SITE, { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, timestep: 1 });
    console.log(`[sun vectors] Baghdad full year, timestep 1: ${sv.count} vectors (period ${sv.periodHours} h)`);
    expect(sv.count).toBeGreaterThanOrEqual(4400);
    expect(sv.count).toBeLessThan(4500);
    expect(sv.periodHours).toBe(8760);
    expect(sv.weights.every((w) => w === 1)).toBe(true);
  });

  it("samples on the timestep grid, inclusive of the end hour (Ladybug convention)", () => {
    const h = sampleHours({ startMonth: 1, startDay: 1, endMonth: 1, endDay: 1, startHour: 8, endHour: 16, timestep: 4 });
    expect(h.length).toBe(9 * 4);
    expect(h[0]).toBe(8);
    expect(h[1]).toBe(8.25);
    expect(h[h.length - 1]).toBe(16.75);
    const mid = sampleHours({ startMonth: 1, startDay: 1, endMonth: 1, endDay: 1, startHour: 8, endHour: 8, timestep: 4, sampling: "mid-step" });
    expect(mid).toEqual([8.125, 8.375, 8.625, 8.875]);
    // Hour range over midnight.
    expect(sampleHours({ startMonth: 1, startDay: 1, endMonth: 1, endDay: 1, startHour: 22, endHour: 1, timestep: 1 })).toEqual([22, 23, 0, 1]);
  });

  it("periods can wrap over the new year", () => {
    const d = periodDays({ startMonth: 11, startDay: 1, endMonth: 2, endDay: 28 });
    expect(d.length).toBe(30 + 31 + 31 + 28);
    expect(() => periodDays({ startMonth: 2, startDay: 29, endMonth: 3, endDay: 1 })).toThrow();
  });

  it("weights are 1/timestep and fractional minutes are not truncated", () => {
    const p = { startMonth: 6, startDay: 21, endMonth: 6, endDay: 21 } as const;
    const on = sunVectors(SITE, { ...p, timestep: 4 });
    const mid = sunVectors(SITE, { ...p, timestep: 4, sampling: "mid-step" });
    expect(on.weights[0]).toBe(0.25);
    // The 07.5-minute shift must change the sun position (Date.UTC would have truncated it to 07).
    const i = on.hoys.findIndex((h) => h % 24 === 12);
    const j = mid.hoys.findIndex((h) => Math.abs((h % 24) - 12.125) < 1e-9);
    expect(j).toBeGreaterThan(-1);
    expect(on.altitudes[i]).not.toBeCloseTo(mid.altitudes[j], 3);
  });
});

describe("sun hours: analytic cases (no obstructions)", () => {
  it("horizontal plane on 21 June in Baghdad = day length within one timestep", () => {
    const sv = sunVectors(SITE, { startMonth: 6, startDay: 21, endMonth: 6, endDay: 21, timestep: 4 });
    const { points, normals } = point(0, 0, 0, 0, 0, 1);
    const [hours] = computeSunHours(points, normals, sv, null, { twoSided: false });
    const t = sunTimes(2026, 6, 21, SITE.lat, SITE.lon, SITE.tz);
    const dayLength = t.sunset - t.sunrise;
    console.log(`[analytic] 21 Jun horizontal: ${hours} h, NOAA day length ${dayLength.toFixed(3)} h`);
    expect(Math.abs(hours - dayLength)).toBeLessThanOrEqual(0.25);
  });

  it("south wall on the equinox receives about 12 h", () => {
    const sv = sunVectors(SITE, { startMonth: 3, startDay: 20, endMonth: 3, endDay: 20, timestep: 4 });
    const { points, normals } = point(0, 0, 1, 0, -1, 0);
    const [hours] = computeSunHours(points, normals, sv, null, { twoSided: false });
    console.log(`[analytic] 20 Mar south wall: ${hours} h`);
    expect(Math.abs(hours - 12)).toBeLessThanOrEqual(0.5);
  });

  it("north wall in December gets 0 h", () => {
    const sv = sunVectors(SITE, { startMonth: 12, startDay: 1, endMonth: 12, endDay: 31, timestep: 4 });
    const { points, normals } = point(0, 0, 1, 0, 1, 0);
    expect(computeSunHours(points, normals, sv, null, { twoSided: false })[0]).toBe(0);
  });

  it("north angle: with north rotated 90 deg CCW, a +X wall faces true south", () => {
    const period = { startMonth: 3, startDay: 20, endMonth: 3, endDay: 20, timestep: 4 } as const;
    const south = computeSunHours(...Object.values(point(0, 0, 1, 0, -1, 0)) as [Float32Array, Float32Array],
      sunVectors(SITE, period), null, { twoSided: false })[0];
    const east = computeSunHours(...Object.values(point(0, 0, 1, 1, 0, 0)) as [Float32Array, Float32Array],
      sunVectors({ ...SITE, northDeg: 90 }, period), null, { twoSided: false })[0];
    expect(east).toBeCloseTo(south, 6);
  });
});

describe("sun hours: obstructions", () => {
  it("a tall box shades the ground north of it", () => {
    const tower = box(-5, -5, 5, 5, 20);
    const bvh = buildContext([tower]);
    const grid = groundGrid([tower], 1, { margin: 20 });
    const sv = sunVectors(SITE, { startMonth: 12, startDay: 1, endMonth: 12, endDay: 31, timestep: 1 });
    const hours = computeSunHours(grid.centroids, grid.normals, sv, bvh, { twoSided: false });
    const at = (x: number, y: number) => {
      let best = -1, bd = Infinity;
      for (let i = 0; i < grid.count; i++) {
        const d = Math.hypot(grid.centroids[3 * i] - x, grid.centroids[3 * i + 1] - y);
        if (d < bd) { bd = d; best = i; }
      }
      return hours[best];
    };
    const north = at(0.5, 6.5), farSouth = at(0.5, -20.5), inside = at(0.5, 0.5);
    const open = computeSunHours(new Float32Array([0, 0, 0]), new Float32Array([0, 0, 1]), sv, null)[0];
    console.log(`[box] December: north of box ${north} h, far south ${farSouth} h, inside ${inside} h, open ground ${open} h`);
    expect(north).toBeLessThan(farSouth);
    expect(north).toBeLessThan(0.2 * farSouth); // a 20 m tower in December shades its north side almost all day
    expect(farSouth).toBe(open);
    expect(inside).toBe(0);
  });

  it("a flipped-normal wall with two-sided ON matches the correct normal", () => {
    // A closed 10 m box; the analysis surface is its south face (y = -5).
    const ctx = buildContext([box(-5, -5, 5, 5, 10)]);
    const wall = southWall(0, -5, 10, 10);
    const good = surfaceGrid([wall], 1);
    const bad = surfaceGrid([flip(wall)], 1);
    expect(good.normals[1]).toBeCloseTo(-1, 6);
    expect(bad.normals[1]).toBeCloseTo(1, 6);
    const sv = sunVectors(SITE, { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, timestep: 1 });
    const hGood = computeSunHours(good.centroids, good.normals, sv, ctx, { twoSided: true });
    const hGoodOneSided = computeSunHours(good.centroids, good.normals, sv, ctx, { twoSided: false });
    const hBad = computeSunHours(bad.centroids, bad.normals, sv, ctx, { twoSided: true });
    const hBadOneSided = computeSunHours(bad.centroids, bad.normals, sv, ctx, { twoSided: false });
    expect(Array.from(hBad)).toEqual(Array.from(hGood));
    expect(Array.from(hGoodOneSided)).toEqual(Array.from(hGood));
    // Without two-sided, the flipped wall only "sees" the inside of the box.
    expect(Math.max(...hBadOneSided)).toBe(0);
    console.log(`[flip] south facade, full year: ${hGood[0]} h (correct), ${hBad[0]} h (flipped, two-sided)`);
  });
});

describe("sun hours: non-finite input (review S3)", () => {
  /** A 4 x 4 m roof 3 m up, over the origin; the sun straight overhead for one hour. */
  const roof = () => new THREE.PlaneGeometry(4, 4).translate(0, 0, 3);
  const overhead = { count: 1, vectors: new Float32Array([0, 0, 1]), weights: new Float32Array([1]) };
  const cells = { points: new Float32Array([-1, 0, 0, NaN, 0, 0, 1, 0, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]) };

  it("a NaN cell does not poison the other cells' ray offset (native core gives [0, 1, 0])", () => {
    const hours = computeSunHours(cells.points, cells.normals, overhead, buildContext([roof()]));
    expect(Array.from(hours)).toEqual([0, 1, 0]);
  });

  it("a NaN blocker vertex does not poison the ray offset", () => {
    const bad = new THREE.BufferGeometry();
    bad.setAttribute("position", new THREE.Float32BufferAttribute([50, 50, 0, NaN, 51, 0, 50, 51, 0], 3));
    const occ = packOccluder(buildContext([roof(), bad]));
    expect(Number.isFinite(occ.maxAbsCoord)).toBe(true);
    const hours = computeSunHours(new Float32Array([-1, 0, 0, 1, 0, 0]), new Float32Array([0, 0, 1, 0, 0, 1]), overhead, occ);
    expect(Array.from(hours)).toEqual([0, 0]);
  });
});

describe("shading context: more than 65,535 blockers in one place", () => {
  it("is refused, not built with triangles missing (16-bit leaf count)", () => {
    const tri = [0, 0, 0, 1, 0, 0, 0, 1, 0];
    const stack = (n: number) => {
      const g = new THREE.BufferGeometry();
      const p = new Float32Array(9 * n);
      for (let i = 0; i < n; i++) p.set(tri, 9 * i);
      g.setAttribute("position", new THREE.BufferAttribute(p, 3));
      return g;
    };
    expect(() => buildContext([stack(0xffff)])).not.toThrow();
    expect(() => buildContext([stack(0x10000)])).toThrow(STACKED_FACES);
  });
});

describe("BVH walker", () => {
  function city(n: number, seed = 1) {
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const geoms: THREE.BufferGeometry[] = [];
    for (let i = 0; i < n; i++) {
      const x = (rnd() - 0.5) * 200, y = (rnd() - 0.5) * 200;
      const w = 4 + rnd() * 16, d = 4 + rnd() * 16, h = 3 + rnd() * 30;
      geoms.push(box(x, y, x + w, y + d, h, 3).rotateZ(0)); // 3 segments per edge: 108 triangles per box
    }
    return { geoms, rnd };
  }

  it("agrees with three-mesh-bvh raycastFirst on random rays (indexed and indirect BVHs)", () => {
    const { geoms, rnd } = city(60);
    const direct = buildContext(geoms);
    const indirectGeom = direct.geometry.clone();
    indirectGeom.setIndex(null);
    const indirect = new MeshBVH(indirectGeom, { indirect: true, verbose: false });
    for (const bvh of [direct, indirect]) {
      const hit = makeAnyHit(packOccluder(bvh));
      const ray = new THREE.Ray();
      let mismatches = 0, hits = 0;
      for (let i = 0; i < 20000; i++) {
        const o = new THREE.Vector3((rnd() - 0.5) * 240, (rnd() - 0.5) * 240, rnd() * 40);
        const theta = rnd() * 2 * Math.PI, z = rnd() * 2 - 1, r = Math.sqrt(1 - z * z);
        const d = new THREE.Vector3(r * Math.cos(theta), r * Math.sin(theta), z);
        ray.set(o, d);
        const ref = bvh.raycastFirst(ray, THREE.DoubleSide) !== null;
        const ours = hit(o.x, o.y, o.z, d.x, d.y, d.z);
        if (ref !== ours) mismatches++;
        if (ref) hits++;
      }
      expect(hits).toBeGreaterThan(2000); // the test means something
      expect(mismatches).toBe(0);
    }
  });

  it("throughput (single thread)", () => {
    const { geoms } = city(200);
    const t0 = performance.now();
    const bvh = buildContext(geoms);
    const tBuild = performance.now() - t0;
    const tris = bvh.geometry.getIndex()!.count / 3;
    const grid = groundGrid(geoms, 4, { margin: 10 });
    const sv = sunVectors(SITE, { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, timestep: 1 });
    const occ = packOccluder(bvh);
    const stats = { rays: 0 };
    const n = Math.min(grid.count, 600);
    const t1 = performance.now();
    computeSunHours(grid.centroids, grid.normals, sv, occ, { twoSided: false, end: n, stats });
    const secs = (performance.now() - t1) / 1000;
    const rate = stats.rays / secs;
    // The same first 100 cells' rays through three-mesh-bvh's raycastFirst (closest hit), for comparison.
    const ray = new THREE.Ray();
    const hit = makeAnyHit(occ);
    let refRays = 0, refHits = 0, ourHits = 0;
    const t2 = performance.now();
    for (let c = 0; c < 100; c++) {
      ray.origin.set(grid.centroids[3 * c], grid.centroids[3 * c + 1], grid.centroids[3 * c + 2] + 0.01);
      for (let k = 0; k < sv.count; k++) {
        ray.direction.set(sv.vectors[3 * k], sv.vectors[3 * k + 1], sv.vectors[3 * k + 2]);
        if (bvh.raycastFirst(ray, THREE.DoubleSide)) refHits++;
        refRays++;
      }
    }
    const refSecs = (performance.now() - t2) / 1000;
    const t3 = performance.now();
    for (let c = 0; c < 100; c++) {
      const x = grid.centroids[3 * c], y = grid.centroids[3 * c + 1], z = grid.centroids[3 * c + 2] + 0.01;
      for (let k = 0; k < sv.count; k++) if (hit(x, y, z, sv.vectors[3 * k], sv.vectors[3 * k + 1], sv.vectors[3 * k + 2])) ourHits++;
    }
    const ourSecs = (performance.now() - t3) / 1000;
    expect(ourHits).toBe(refHits);
    console.log(`[throughput] same ${refRays} rays: any-hit walker ${(refRays / ourSecs / 1e6).toFixed(2)} M rays/s, raycastFirst ${(refRays / refSecs / 1e6).toFixed(2)} M rays/s`);
    console.log(`[throughput] ${tris} triangles (BVH build ${tBuild.toFixed(0)} ms), ${n} ground cells x ${sv.count} sun vectors = ${stats.rays} rays in ${secs.toFixed(2)} s = ${(rate / 1e6).toFixed(2)} M rays/s single thread`);
    expect(rate).toBeGreaterThan(1e5);
  });
});

describe("real model", () => {
  it("courtyard house (test/models OBJ): surface + ground grids run end to end", async () => {
    const objText = (await import("./models/courtyard_house_mm_yup.obj?raw")).default;
    const { importObj } = await import("../src/import/importer");
    const { collectWorldGeometries } = await import("../src/analysis/context");
    const model = importObj(objText, "courtyard.obj");
    const geoms = collectWorldGeometries(model.root);
    const bvh = buildContext(geoms);
    const surf = surfaceGrid(geoms, 0.5);
    const ground = groundGrid(geoms, 0.5, { z: 0 });
    const sv = sunVectors(SITE, { startMonth: 6, startDay: 21, endMonth: 6, endDay: 21, timestep: 4 });
    const stats = { rays: 0 };
    const t0 = performance.now();
    const hs = computeSunHours(surf.centroids, surf.normals, sv, bvh, { twoSided: true, stats });
    const hg = computeSunHours(ground.centroids, ground.normals, sv, bvh, { twoSided: false, stats });
    const secs = (performance.now() - t0) / 1000;
    console.log(`[courtyard] ${bvh.geometry.getIndex()!.count / 3} triangles, ${surf.count} surface + ${ground.count} ground cells, 21 Jun ts4: ${stats.rays} rays in ${secs.toFixed(2)} s (${(stats.rays / secs / 1e6).toFixed(2)} M rays/s); surface max ${Math.max(...hs)} h, ground min ${Math.min(...hg)} max ${Math.max(...hg)} h`);
    const day = sunTimes(2026, 6, 21, SITE.lat, SITE.lon, SITE.tz);
    expect(Math.max(...hg)).toBeCloseTo(day.sunset - day.sunrise, 0); // open ground sees the whole day
    expect(Math.min(...hg)).toBe(0); // ground under the building
    expect(Math.max(...hs)).toBeLessThanOrEqual(Math.max(...hg));
  });
});

describe("grids", () => {
  it("surface grid areas sum to the surface area; cells respect the size", () => {
    const g = box(0, 0, 10, 10, 20);
    const grid = surfaceGrid([g], 0.7);
    expect(gridArea(grid)).toBeCloseTo(2 * 100 + 4 * 200, 2);
    expect(grid.regions).toBe(6); // 12 triangles merge into the 6 faces
    // Any triangle: area preserved, every cell fits in a size x size square.
    const tri = new THREE.BufferGeometry();
    tri.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 7.3, 1.1, 0.4, 2.2, 5.9, 3.3], 3));
    const tg = surfaceGrid([tri], 0.5);
    const a = new THREE.Vector3(0, 0, 0), b = new THREE.Vector3(7.3, 1.1, 0.4), c = new THREE.Vector3(2.2, 5.9, 3.3);
    const area = new THREE.Triangle(a, b, c).getArea();
    expect(gridArea(tg)).toBeCloseTo(area, 3);
    const t = gridTriangles(tg);
    const span: number[] = new Array(tg.count).fill(0);
    const ref = new Map<number, number[]>();
    for (let k = 0; k < tg.triangleCell.length; k++) {
      const cell = tg.triangleCell[k];
      for (let v = 0; v < 3; v++) {
        const p = Array.from(t.subarray(9 * k + 3 * v, 9 * k + 3 * v + 3));
        const r = ref.get(cell) ?? (ref.set(cell, p), p);
        span[cell] = Math.max(span[cell], Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]));
      }
    }
    expect(Math.max(...span)).toBeLessThanOrEqual(0.5 * Math.SQRT2 + 1e-5);
    for (let k = 0; k < tg.count; k++) expect(tg.areas[k]).toBeLessThanOrEqual(0.25 + 1e-6);
    // Test points lie in the triangle's plane.
    const n = new THREE.Triangle(a, b, c).getNormal(new THREE.Vector3());
    for (let k = 0; k < tg.count; k++) expect(Math.abs(n.dot(new THREE.Vector3().fromArray(tg.centroids, 3 * k)))).toBeLessThan(1e-4);
  });

  it("drops degenerate triangles", () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    const grid = surfaceGrid([g], 0.25);
    expect(grid.droppedDegenerate).toBe(1);
    expect(gridArea(grid)).toBeCloseTo(0.5, 5);
  });

  it("coarsens automatically above the cell cap", () => {
    const g = box(0, 0, 50, 50, 30);
    const grid = surfaceGrid([g], 0.1, { maxCells: 5000 });
    expect(grid.count).toBeLessThanOrEqual(5000);
    expect(grid.coarsened).toBe(true);
    expect(grid.size).toBeGreaterThan(0.1);
    expect(gridArea(grid)).toBeCloseTo(2 * 2500 + 4 * 1500, 0);
    const gg = groundGrid(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(100, 100, 10)), 0.1, { margin: 0, maxCells: 10000 });
    expect(gg.count).toBeLessThanOrEqual(10000);
    expect(gg.coarsened).toBe(true);
  });

  it("ground grid covers the bounds plus margin with square cells", () => {
    const gg = groundGrid([box(0, 0, 10, 6, 4)], 1, { margin: 5, z: 0 });
    expect(gg.count).toBe(20 * 16);
    expect(gridArea(gg)).toBeCloseTo(20 * 16, 6);
    expect(gg.triangleCell.length).toBe(4 * gg.count); // 4 triangles around each square's centre
    expect(gg.normals[2]).toBe(1);
    // Drawing triangles are wound counter-clockwise (normal +Z).
    const t = gridTriangles(gg);
    for (let k = 0; k < gg.triangleCell.length; k++) {
      const o = 9 * k;
      const nz = (t[o + 3] - t[o]) * (t[o + 7] - t[o + 1]) - (t[o + 4] - t[o + 1]) * (t[o + 6] - t[o]);
      expect(nz).toBeGreaterThan(0);
    }
  });
});

describe("custom period day clamping", () => {
  it("turns impossible dates into the last day of the month", async () => {
    const { clampPeriodDays } = await import("../src/ui/period");
    const p = clampPeriodDays({ startMonth: 4, startDay: 31, endMonth: 2, endDay: 30, startHour: 0, endHour: 23 });
    expect(p).toMatchObject({ startDay: 30, endDay: 28, startHour: 0, endHour: 23 });
    expect(() => periodDays(p)).not.toThrow();
    expect(() => periodDays({ startMonth: 4, startDay: 31, endMonth: 5, endDay: 1 })).toThrow(RangeError);
    expect(clampPeriodDays({ startMonth: 1, startDay: 0, endMonth: 12, endDay: 31 })).toMatchObject({ startDay: 1, endDay: 31 });
  });
});
