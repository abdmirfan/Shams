import { describe, expect, it } from "vitest";
import { areaVector, azimuthDeg, polygonArea, roomFloorArea, roomVolume, tiltDeg, type EnergyRoom, type Polygon, type Vec3 } from "../src/energy/model";
import { dailyMeans, runningMeanDaily, runningMeanOutdoor } from "../src/energy/comfort-inputs";

/** An axis-aligned box room, faces counter-clockwise seen from outside. */
export function boxRoom(id: string, [x0, y0, z0]: Vec3, [x1, y1, z1]: Vec3): EnergyRoom {
  const P = (x: number, y: number, z: number): Vec3 => [x, y, z];
  const faces: [string, EnergyRoom["faces"][number]["type"], Polygon][] = [
    ["floor", "floor", [P(x0, y0, z0), P(x0, y1, z0), P(x1, y1, z0), P(x1, y0, z0)]],
    ["roof", "roof", [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)]],
    ["south", "wall", [P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1)]],
    ["east", "wall", [P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1)]],
    ["north", "wall", [P(x1, y1, z0), P(x0, y1, z0), P(x0, y1, z1), P(x1, y1, z1)]],
    ["west", "wall", [P(x0, y1, z0), P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1)]],
  ];
  return {
    id, name: id, programId: "p", constructionSetId: "c", conditioned: true, regularlyOccupied: true, multiplier: 1, sourceObjectIds: [],
    faces: faces.map(([n, type, polygon]) => ({ id: `${id}-${n}`, name: n, type, polygon, boundary: { kind: "outdoors", sun: true, wind: true }, constructionId: null, apertures: [], doors: [] })),
  };
}

describe("energy model geometry", () => {
  const r = boxRoom("r1", [0, 0, 0], [8, 6, 3]);
  it("area, volume, floor area of a box", () => {
    expect(roomFloorArea(r)).toBeCloseTo(48, 10);
    expect(roomVolume(r)).toBeCloseTo(144, 10);
    // Closed and outward: area vectors sum to zero.
    const s = r.faces.map((f) => areaVector(f.polygon)).reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
    expect(Math.hypot(...s)).toBeLessThan(1e-12);
    expect(polygonArea(r.faces[2].polygon)).toBeCloseTo(24, 10);
  });
  it("tilt and azimuth with north rotation", () => {
    const f = Object.fromEntries(r.faces.map((x) => [x.name, x.polygon]));
    expect(tiltDeg(f.roof)).toBeCloseTo(0, 10);
    expect(tiltDeg(f.floor)).toBeCloseTo(180, 10);
    expect(tiltDeg(f.south)).toBeCloseTo(90, 10);
    expect(azimuthDeg(f.south, 0)).toBeCloseTo(180, 10);
    expect(azimuthDeg(f.east, 0)).toBeCloseTo(90, 10);
    expect(azimuthDeg(f.north, 0)).toBeCloseTo(0, 10);
    expect(Number.isNaN(azimuthDeg(f.roof, 0))).toBe(true);
    // North 30° counter-clockwise from +Y: the +Y face now faces 30° east of north.
    expect(azimuthDeg(f.north, 30)).toBeCloseTo(30, 10);
    expect(azimuthDeg(f.west, 30)).toBeCloseTo(300, 10);
  });
});

describe("running mean outdoor temperature (EN 16798-1 B.2.2)", () => {
  it("constant climate gives the constant", () => {
    const rm = runningMeanOutdoor(new Float32Array(8760).fill(25));
    expect(Math.max(...rm)).toBeCloseTo(25, 5);
    expect(Math.min(...rm)).toBeCloseTo(25, 5);
  });
  it("follows the recursion and wraps the year for day 1", () => {
    const daily = Array.from({ length: 365 }, (_, d) => 20 + 10 * Math.sin((2 * Math.PI * d) / 365));
    const rm = runningMeanDaily(daily);
    const w = [1, 0.8, 0.6, 0.5, 0.4, 0.3, 0.2];
    const start = w.reduce((s, wk, k) => s + wk * daily[364 - k], 0) / 3.8;
    expect(rm[0]).toBeCloseTo(start, 12);
    for (const d of [1, 100, 364]) expect(rm[d]).toBeCloseTo(0.2 * daily[d - 1] + 0.8 * rm[d - 1], 12);
  });
  it("hourly series is the day's value", () => {
    const hourly = Float32Array.from({ length: 8760 }, (_, i) => Math.floor(i / 24) % 7);
    const dm = dailyMeans(hourly);
    expect(dm[3]).toBe(3);
    const rm = runningMeanOutdoor(hourly);
    expect(rm[24 * 10]).toBe(rm[24 * 10 + 23]);
  });
});
