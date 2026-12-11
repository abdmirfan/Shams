import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeIdf } from "../src/energy/idf";
import { fixture, stubThermal } from "./energy-fixture";
import { convexPieces, holeFree, makeRooms, type RoomSourceObject } from "../src/energy/rooms";
import { checkModel } from "../src/energy/idf";
import { areaVector, polygonArea, roomVolume, type EnergyRoom, type Vec3 } from "../src/energy/model";

/** A box as 12 triangles (outward), optionally with some triangles flipped. */
function box(id: string, a: Vec3, b: Vec3, kind: RoomSourceObject["kind"] = "room", flip: number[] = []): RoomSourceObject {
  const [x0, y0, z0] = a, [x1, y1, z1] = b;
  const v: Vec3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const tris: number[][] = [];
  for (const [p, q, r, s] of quads) tris.push([p, q, r], [p, r, s]);
  flip.forEach((i) => { const t = tris[i]; tris[i] = [t[0], t[2], t[1]]; });
  // Unwelded, as meshes of joined surfaces come in.
  const positions = new Float32Array(tris.flat().flatMap((i) => v[i]));
  return { id, name: id, layer: "L", positions, index: Uint32Array.from(positions.map((_, i) => i).slice(0, positions.length / 3)), kind };
}

/** A vertical prism from a counter-clockwise outline (fan triangulation of convex parts is not needed: ear-free fan from vertex 0 works for this L). */
function prism(id: string, outline: [number, number][], z0: number, z1: number): RoomSourceObject {
  const P: Vec3[] = [];
  const n = outline.length;
  // Floor and roof: triangles of the L as two rectangles.
  const rects: [number, number, number, number][] = [[0, 0, 6, 2], [0, 2, 2, 5]];
  for (const [x0, y0, x1, y1] of rects) {
    P.push([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x0, y0, z0], [x1, y1, z0], [x1, y0, z0]);
    P.push([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y0, z1], [x1, y1, z1], [x0, y1, z1]);
  }
  for (let i = 0; i < n; i++) {
    const [ax, ay] = outline[i], [bx, by] = outline[(i + 1) % n];
    P.push([ax, ay, z0], [bx, by, z0], [bx, by, z1], [ax, ay, z0], [bx, by, z1], [ax, ay, z1]);
  }
  return { id, name: id, layer: "L", positions: new Float32Array(P.flat()), index: Uint32Array.from({ length: P.length }, (_, i) => i), kind: "room" };
}

/** A single quad (two triangles). */
function quad(id: string, pts: Vec3[], kind: RoomSourceObject["kind"] = "glass", ifcClass?: string): RoomSourceObject {
  const positions = new Float32Array([pts[0], pts[1], pts[2], pts[0], pts[2], pts[3]].flat());
  return { id, name: id, layer: "G", positions, index: Uint32Array.from([0, 1, 2, 3, 4, 5]), kind, ifcClass };
}

const closure = (r: EnergyRoom) => {
  const s: Vec3 = [0, 0, 0];
  let total = 0;
  for (const f of r.faces) { const a = areaVector(f.polygon); s[0] += a[0]; s[1] += a[1]; s[2] += a[2]; total += polygonArea(f.polygon); }
  return Math.hypot(...s) / total;
};
const area = (r: EnergyRoom, pred: (f: EnergyRoom["faces"][number]) => boolean) => r.faces.filter(pred).reduce((s, f) => s + polygonArea(f.polygon), 0);

/**
 * Wall-clock limit scaled by how fast this worker runs right now: a fixed allocation-and-arithmetic loop
 * (median of 3) against the 40 ms it takes on the reference machine. A loaded laptop running many test
 * workers gets a proportionally larger limit; an idle one keeps the base limit.
 */
function budget(baseMs: number): number {
  const once = () => {
    const t = performance.now();
    let m = new Map<number, number[]>(), s = 0;
    for (let i = 0; i < 300000; i++) { m.set(i, [i, i + 1, i * 0.5]); if (m.size > 50000) m = new Map(); s += Math.hypot(i, s % 7); }
    return performance.now() - t;
  };
  const runs = [once(), once(), once()].sort((a, b) => a - b);
  return baseMs * Math.max(1, runs[1] / 40);
}

describe("makeRooms", () => {
  it("makes one room from a box, with ground floor, roof and walls", () => {
    const { rooms, issues } = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3], "room", [1, 6])], northDeg: 0 });
    expect(issues).toEqual([]);
    expect(rooms).toHaveLength(1);
    const r = rooms[0];
    expect(r.faces).toHaveLength(6);
    expect(roomVolume(r)).toBeCloseTo(60, 6);
    expect(closure(r)).toBeLessThan(1e-9);
    expect(r.faces.filter((f) => f.type === "floor").map((f) => f.boundary.kind)).toEqual(["ground"]);
    expect(r.faces.filter((f) => f.type === "roof").map((f) => f.boundary.kind)).toEqual(["outdoors"]);
    expect(r.faces.filter((f) => f.type === "wall")).toHaveLength(4);
    expect(r.sourceObjectIds).toEqual(["a"]);
  });

  it("links the shared wall of two rooms side by side", () => {
    const { rooms, issues } = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), box("b", [4, 0, 0], [8, 5, 3])], northDeg: 0 });
    expect(issues).toEqual([]);
    const [a, b] = rooms;
    const sa = a.faces.filter((f) => f.boundary.kind === "surface");
    const sb = b.faces.filter((f) => f.boundary.kind === "surface");
    expect(sa).toHaveLength(1);
    expect(sb).toHaveLength(1);
    expect(sa[0].boundary).toEqual({ kind: "surface", roomId: b.id, faceId: sb[0].id });
    expect(sb[0].boundary).toEqual({ kind: "surface", roomId: a.id, faceId: sa[0].id });
    expect(sb[0].polygon).toEqual([...sa[0].polygon].reverse());
    expect(polygonArea(sa[0].polygon)).toBeCloseTo(15, 6);
    for (const r of rooms) { expect(closure(r)).toBeLessThan(1e-6); expect(roomVolume(r)).toBeCloseTo(60, 4); }
  });

  it("splits a taller room's wall where a lower room touches it", () => {
    const { rooms } = makeRooms({ objects: [box("tall", [0, 0, 0], [4, 5, 6]), box("low", [4, 0, 0], [8, 5, 3])], northDeg: 0 });
    const tall = rooms[0];
    const east = tall.faces.filter((f) => f.type === "wall" && Math.abs(f.polygon[0][0] - 4) < 1e-9 && f.polygon.every((p) => Math.abs(p[0] - 4) < 1e-9));
    expect(east.map((f) => f.boundary.kind).sort()).toEqual(["outdoors", "surface"]);
    expect(area(tall, (f) => f.boundary.kind === "surface")).toBeCloseTo(15, 4);
    expect(east.reduce((s, f) => s + polygonArea(f.polygon), 0)).toBeCloseTo(30, 4);
    expect(roomVolume(tall)).toBeCloseTo(120, 3);
  });

  it("cuts a wall with a smaller room in its middle into pieces without holes", () => {
    const { rooms } = makeRooms({ objects: [box("big", [0, 0, 0], [4, 10, 6]), box("small", [4, 3, 2], [6, 6, 4])], northDeg: 0 });
    const big = rooms[0];
    const east = big.faces.filter((f) => f.polygon.every((p) => Math.abs(p[0] - 4) < 1e-9));
    expect(east.filter((f) => f.boundary.kind === "surface")).toHaveLength(1);
    expect(east.filter((f) => f.boundary.kind === "outdoors").length).toBeGreaterThanOrEqual(2);
    expect(east.reduce((s, f) => s + polygonArea(f.polygon), 0)).toBeCloseTo(60, 4);
    expect(area(big, (f) => f.boundary.kind === "surface")).toBeCloseTo(6, 4);
    expect(closure(big)).toBeLessThan(1e-6);
  });

  it("stacks rooms: floor/ceiling linked, only the lower floor touches the ground", () => {
    const { rooms } = makeRooms({ objects: [box("g", [0, 0, 0], [5, 5, 3]), box("u", [0, 0, 3], [5, 5, 6])], northDeg: 0 });
    const [g, u] = rooms;
    expect(g.faces.find((f) => f.type === "floor")!.boundary.kind).toBe("ground");
    expect(g.faces.find((f) => f.type === "roof")!.boundary).toMatchObject({ kind: "surface", roomId: u.id });
    expect(u.faces.find((f) => f.type === "floor")!.boundary).toMatchObject({ kind: "surface", roomId: g.id });
  });

  it("puts glass on the nearest wall: a pane in the wall's thickness and a glass box both become one window", () => {
    const pane = quad("pane", [[1, -0.2, 1], [3, -0.2, 1], [3, -0.2, 2.5], [1, -0.2, 2.5]]);
    const slab = box("slab", [1, -0.25, 1], [3, -0.2, 2.5], "glass");
    for (const g of [pane, slab]) {
      const { rooms, issues } = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), g], northDeg: 0 });
      expect(issues).toEqual([]);
      const wins = rooms[0].faces.flatMap((f) => f.apertures.map((a) => ({ f, a })));
      expect(wins).toHaveLength(1);
      expect(polygonArea(wins[0].a.polygon)).toBeCloseTo(3, 4);
      expect(wins[0].a.operable).toBe(true);
      expect(wins[0].a.polygon.every((p) => Math.abs(p[1]) < 1e-9)).toBe(true);
      // Same orientation as the wall.
      const n = areaVector(wins[0].a.polygon), m = areaVector(wins[0].f.polygon);
      expect(n[1] * m[1]).toBeGreaterThan(0);
    }
  });

  it("shrinks glass that covers a whole wall, and keeps curtain walls and skylights fixed", () => {
    const g = quad("cw", [[0, 0, 0], [4, 0, 0], [4, 0, 3], [0, 0, 3]], "glass", "IfcCurtainWall");
    const sky = quad("sky", [[1, 1, 3], [2, 1, 3], [2, 2, 3], [1, 2, 3]]);
    const { rooms, issues } = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), g, sky], northDeg: 0 });
    expect(issues.map((i) => i.code)).toEqual(["window-shrunk"]);
    const wall = rooms[0].faces.find((f) => f.apertures.length && f.type === "wall")!;
    expect(polygonArea(wall.apertures[0].polygon)).toBeCloseTo(12 * 0.99, 4);
    expect(wall.apertures[0].operable).toBe(false);
    const roof = rooms[0].faces.find((f) => f.type === "roof")!;
    expect(roof.apertures).toHaveLength(1);
    expect(roof.apertures[0].operable).toBe(false);
  });

  it("reports broken volumes and glass that is on no room", () => {
    const open = box("open", [0, 0, 0], [1, 1, 1]);
    open.index = open.index.slice(0, 30); // one triangle missing
    const far = quad("far", [[10, 10, 0], [11, 10, 0], [11, 10, 1], [10, 10, 1]]);
    const { rooms, issues } = makeRooms({ objects: [open, box("ok", [5, 0, 0], [8, 3, 3]), far], northDeg: 0 });
    expect(rooms.map((r) => r.sourceObjectIds[0])).toEqual(["ok"]);
    expect(issues.map((i) => [i.objectId, i.code])).toEqual([["open", "not-closed"], ["far", "glass-off-room"]]);
    expect(issues[0].ar.length).toBeGreaterThan(10);
  });

  it("closes T-junctions of joined surfaces", () => {
    // A box whose front face (y = 0) is two quads split at x = 2, while the floor and roof are single quads.
    const P: Vec3[] = [];
    const tri = (a: Vec3, b: Vec3, c: Vec3) => P.push(a, b, c);
    const q4 = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => { tri(a, b, c); tri(a, c, d); };
    q4([0, 0, 0], [0, 5, 0], [4, 5, 0], [4, 0, 0]); // floor (down)
    q4([0, 0, 3], [4, 0, 3], [4, 5, 3], [0, 5, 3]); // roof
    q4([0, 0, 0], [2, 0, 0], [2, 0, 3], [0, 0, 3]); // front, left half
    q4([2, 0, 0], [4, 0, 0], [4, 0, 3], [2, 0, 3]); // front, right half
    q4([4, 0, 0], [4, 5, 0], [4, 5, 3], [4, 0, 3]);
    q4([4, 5, 0], [0, 5, 0], [0, 5, 3], [4, 5, 3]);
    q4([0, 5, 0], [0, 0, 0], [0, 0, 3], [0, 5, 3]);
    const positions = new Float32Array(P.flat());
    const o: RoomSourceObject = { id: "t", name: "t", layer: "L", positions, index: Uint32Array.from({ length: P.length }, (_, i) => i), kind: "room" };
    const { rooms, issues } = makeRooms({ objects: [o], northDeg: 0 });
    expect(issues).toEqual([]);
    expect(roomVolume(rooms[0])).toBeCloseTo(60, 4);
    expect(rooms[0].faces).toHaveLength(6); // the two front halves are one face
  });

  it("reports overlapping rooms and glass between two rooms", () => {
    const over = makeRooms({ objects: [box("a", [0, 0, 0], [4, 4, 3]), box("b", [2, 0, 0], [6, 4, 3])], northDeg: 0 });
    expect(over.issues.map((i) => i.code)).toContain("overlap");
    const inner = quad("inner", [[4, 1, 1], [4, 2, 1], [4, 2, 2], [4, 1, 2]]);
    const r = makeRooms({ objects: [box("a", [0, 0, 0], [4, 4, 3]), box("b", [4, 0, 0], [8, 4, 3]), inner], northDeg: 0 });
    expect(r.issues.map((i) => i.code)).toEqual(["interior-glass"]);
    expect(r.rooms.flatMap((x) => x.faces.flatMap((f) => f.apertures))).toEqual([]);
  });

  it("extrudes: an L-shaped room gets a convex roof in pieces, a gable room gets sloped roofs", () => {
    // L footprint extruded 3 m, triangulated as fans from a 2D outline.
    const L: [number, number][] = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 5], [0, 5]];
    const { rooms, issues } = makeRooms({ objects: [prism("L", L, 0, 3)], northDeg: 0 });
    expect(issues).toEqual([]);
    const r = rooms[0];
    expect(roomVolume(r)).toBeCloseTo(3 * 18, 4);
    const roofs = r.faces.filter((f) => f.type === "roof");
    expect(roofs.length).toBeGreaterThanOrEqual(2);
    expect(roofs.reduce((s, f) => s + polygonArea(f.polygon), 0)).toBeCloseTo(18, 4);
    expect(r.faces.filter((f) => f.type === "floor")).toHaveLength(1); // on the ground: kept whole
    expect(closure(r)).toBeLessThan(1e-6);

    // Gable: 6 x 4 m, eaves 3 m, ridge 5 m along x.
    const P: Vec3[] = [];
    const t = (a: Vec3, b: Vec3, c: Vec3) => P.push(a, b, c);
    const A: Vec3 = [0, 0, 0], B: Vec3 = [6, 0, 0], C: Vec3 = [6, 4, 0], D: Vec3 = [0, 4, 0];
    const E: Vec3 = [0, 0, 3], F: Vec3 = [6, 0, 3], G: Vec3 = [6, 4, 3], H: Vec3 = [0, 4, 3], R0: Vec3 = [0, 2, 5], R1: Vec3 = [6, 2, 5];
    t(A, D, C); t(A, C, B); t(A, B, F); t(A, F, E); t(C, D, H); t(C, H, G);
    t(B, C, G); t(B, G, R1); t(B, R1, F); t(D, A, E); t(D, E, R0); t(D, R0, H);
    t(E, F, R1); t(E, R1, R0); t(G, H, R0); t(G, R0, R1);
    const gable: RoomSourceObject = { id: "g", name: "g", layer: "L", positions: new Float32Array(P.flat()), index: Uint32Array.from({ length: P.length }, (_, i) => i), kind: "room" };
    const g = makeRooms({ objects: [gable], northDeg: 0 }).rooms[0];
    expect(roomVolume(g)).toBeCloseTo(6 * 4 * 3 + 0.5 * 4 * 2 * 6, 4);
    const slopes = g.faces.filter((f) => f.type === "roof");
    expect(slopes).toHaveLength(2);
    expect(slopes.every((f) => Math.abs(polygonArea(f.polygon) - 6 * Math.hypot(2, 2)) < 1e-4)).toBe(true);
    expect(g.faces.filter((f) => f.type === "wall")).toHaveLength(4); // gable ends are one pentagon each
  });

  it("splits a window that spans two pieces of a split wall", () => {
    // Low room against the lower half of the tall room's east wall; window on the tall room's
    // south wall is unaffected, but a window on the east wall above and below the roof line of
    // the low room is cut: only the outdoor part stays.
    const win = quad("w", [[6.2, 1, 2], [6.2, 3, 2], [6.2, 3, 4], [6.2, 1, 4]]);
    const { rooms, issues } = makeRooms({ objects: [box("tall", [0, 0, 0], [6, 10, 6]), box("low", [6, 0, 0], [10, 10, 3]), win], northDeg: 0 });
    expect(issues.map((i) => i.code)).toEqual(["interior-glass"]);
    const ap = rooms[0].faces.flatMap((f) => f.apertures);
    expect(ap).toHaveLength(1);
    expect(polygonArea(ap[0].polygon)).toBeCloseTo(2, 4);
  });

  it("turns shades and context into shade surfaces", () => {
    const fin = quad("fin", [[1, -1, 3], [3, -1, 3], [3, 0, 3], [1, 0, 3]], "shade");
    const nb = box("nb", [0, -20, 0], [10, -10, 9], "context");
    const { shades } = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), fin, nb], northDeg: 0 });
    expect(shades.filter((s) => s.kind === "attached")).toHaveLength(1);
    expect(shades.filter((s) => s.kind === "context")).toHaveLength(6);
  });
});

/** A flat polygon object (fan triangles). */
function poly(id: string, pts: Vec3[], kind: RoomSourceObject["kind"] = "glass"): RoomSourceObject {
  const P: Vec3[] = [];
  for (let i = 1; i + 1 < pts.length; i++) P.push(pts[0], pts[i], pts[i + 1]);
  return { id, name: id, layer: "G", positions: new Float32Array(P.flat()), index: Uint32Array.from({ length: P.length }, (_, i) => i), kind };
}
const area2 = (p: { x: number; y: number }[]) => Math.abs(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q.x * r.y - r.x * q.y; }, 0) / 2);
const modelOf = (r: ReturnType<typeof makeRooms>) => ({ ...fixture(), rooms: r.rooms, shades: r.shades });
const allApertures = (r: ReturnType<typeof makeRooms>) => r.rooms.flatMap((x) => x.faces.flatMap((f) => f.apertures.map((a) => ({ f, a }))));

describe("makeRooms review cases (reviews/review-rooms-e1.md)", () => {
  it("B1: windows have 3 or 4 corners (a hexagonal pane, a window across a gable's slope)", () => {
    const hex: Vec3[] = Array.from({ length: 6 }, (_, k) => [2 + 0.8 * Math.cos((k * Math.PI) / 3), -0.1, 1.5 + 0.8 * Math.sin((k * Math.PI) / 3)] as Vec3).reverse();
    const r = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), poly("hex", hex)], northDeg: 0 }, { programId: "p", constructionSetId: "c" });
    const wins = allApertures(r);
    expect(wins.length).toBeGreaterThan(1);
    expect(wins.every(({ a }) => a.polygon.length <= 4)).toBe(true);
    expect(wins.reduce((t, { a }) => t + polygonArea(a.polygon), 0)).toBeCloseTo((3 * Math.sqrt(3) / 2) * 0.64, 3);
    expect(checkModel(modelOf(r))).toEqual([]);
  });

  it("B2: a glass box straddling the wall gives one window, nothing on floor, roof or side walls", () => {
    for (const g of [box("gb", [1, -0.05, 0.05], [3, 0.05, 2.95], "glass"), box("corner", [-0.05, -0.05, 0.5], [2, 0.05, 2.5], "glass")]) {
      const r = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), g], northDeg: 0 });
      const wins = allApertures(r);
      expect(wins.map(({ f }) => f.type)).toEqual(["wall"]);
      expect(wins[0].a.polygon.every((q) => Math.abs(q[1]) < 1e-9)).toBe(true);
    }
  });

  it("B3: pinch polygons keep their area; a wall touched by two rooms meeting at a point stays whole", () => {
    const pinch = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }, { x: 1, y: 2 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    expect(convexPieces(pinch).reduce((t, c) => t + area2(c), 0)).toBeCloseTo(2, 9);
    // Fuzz: unions of random rectangles, as the review's P7.
    let seed = 1;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 1500; n++) {
      const rects = Array.from({ length: 2 + Math.floor(rnd() * 5) }, () => {
        const x = Math.round(rnd() * 40) / 10, y = Math.round(rnd() * 40) / 10, w = 0.1 + Math.round(rnd() * 20) / 10, h = 0.1 + Math.round(rnd() * 20) / 10;
        return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
      });
      for (const p of holeFree(rects)) {
        const pieces = convexPieces(p);
        expect(Math.abs(pieces.reduce((t, c) => t + area2(c), 0) - area2(p))).toBeLessThan(1e-6);
      }
    }
    const r = makeRooms({ objects: [box("big", [0, 0, 0], [4, 10, 6]), box("s1", [4, 2, 1], [6, 5, 3]), box("s2", [4, 5, 3], [6, 8, 5])], northDeg: 0 });
    const big = r.rooms[0];
    const east = big.faces.filter((f) => f.polygon.every((q) => Math.abs(q[0] - 4) < 1e-9));
    expect(east.reduce((t, f) => t + polygonArea(f.polygon), 0)).toBeCloseTo(60, 4);
    expect(roomVolume(big)).toBeCloseTo(240, 3);
  });

  it("S1: ids are unique without case across rooms, faces, windows and shades", () => {
    const r = makeRooms({
      objects: [
        { ...box("Walls#part0", [0, 0, 0], [4, 5, 3]) }, { ...box("walls#part0", [10, 0, 0], [14, 5, 3]) },
        box("x", [20, 0, 0], [24, 5, 3]), box("x-f1", [30, 0, 0], [34, 5, 3]),
        box("ctx.1", [0, 20, 0], [5, 25, 5], "context"), box("ctx_1", [10, 20, 0], [15, 25, 5], "context"),
      ],
      northDeg: 0,
    }, { programId: "p", constructionSetId: "c" });
    expect(checkModel(modelOf(r))).toEqual([]);
  });

  it("S2/S3: shells that touch are two rooms; crossing rooms and a room inside a room are reported", () => {
    const a = box("a", [0, 0, 0], [4, 5, 3]), b = box("b", [-2, 1, 0], [0, 3, 2.5]); // rooms are person-sized (MIN_ROOM_*)
    const both: RoomSourceObject = { ...a, id: "two", name: "two", positions: new Float32Array([...a.positions, ...b.positions]), index: Uint32Array.from({ length: (a.positions.length + b.positions.length) / 3 }, (_, i) => i) };
    const t = makeRooms({ objects: [both], northDeg: 0 });
    expect(t.issues.map((i) => i.code)).not.toContain("hollow");
    expect(t.rooms).toHaveLength(2);
    expect(makeRooms({ objects: [box("a", [0, 0, 0], [4, 4, 3]), box("b", [2, 1, 0.5], [6, 3, 2.5])], northDeg: 0 }).issues.map((i) => i.code)).toContain("overlap");
    expect(makeRooms({ objects: [box("a", [0, 0, 0], [10, 10, 3]), box("b", [2, 2, 0.5], [4, 4, 2.5])], northDeg: 0 }).issues.map((i) => i.code)).toContain("overlap");
    // Touching rooms are not overlapping.
    expect(makeRooms({ objects: [box("a", [0, 0, 0], [4, 4, 3]), box("b", [4, 0, 0], [8, 4, 3]), box("c", [0, 0, 3], [4, 4, 6])], northDeg: 0 }).issues).toEqual([]);
  });

  it("S4: rooms a few mm out of line share the whole wall, with no slivers", () => {
    const r = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), box("b", [4, 0.006, 0], [8, 5.006, 3])], northDeg: 0 });
    const walls = r.rooms.flatMap((x) => x.faces.filter((f) => f.polygon.every((q) => Math.abs(q[0] - 4) < 1e-9)));
    expect(walls.map((f) => f.boundary.kind)).toEqual(["surface", "surface"]);
    for (const x of r.rooms) for (const f of x.faces) {
      const p = f.polygon;
      for (let i = 0; i < p.length; i++) expect(Math.hypot(...p[i].map((v, k) => v - p[(i + 1) % p.length][k]))).toBeGreaterThan(0.01);
    }
  });

  it("S5: an L-shaped shade becomes convex pieces with the same area", () => {
    // One L-shaped shade object, as two triangulated rectangles (4 x 1 m and 1 x 0.5 m).
    const a = quad("La", [[0, -1.5, 2.7], [4, -1.5, 2.7], [4, -0.5, 2.7], [0, -0.5, 2.7]], "shade"), b = quad("Lb", [[0, -0.5, 2.7], [1, -0.5, 2.7], [1, 0, 2.7], [0, 0, 2.7]], "shade");
    const L: RoomSourceObject = { ...a, id: "L", name: "L", positions: new Float32Array([...a.positions, ...b.positions]), index: Uint32Array.from({ length: 12 }, (_, i) => i) };
    const r = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), L], northDeg: 0 });
    expect(r.shades.length).toBeGreaterThan(1);
    expect(r.shades.reduce((t, x) => t + polygonArea(x.polygon), 0)).toBeCloseTo(4.5, 6);
    for (const x of r.shades) {
      const n = areaVector(x.polygon);
      // convex: every corner turns the same way as the polygon
      for (let i = 0; i < x.polygon.length; i++) {
        const a = x.polygon[i], b = x.polygon[(i + 1) % x.polygon.length], c = x.polygon[(i + 2) % x.polygon.length];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
        const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        expect(cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2]).toBeGreaterThanOrEqual(-1e-9);
      }
    }
  });

  it("S6/S7: big inputs stay fast (open 20k-triangle soup; 1,000 rooms with 1,000 glass boxes)", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const P: number[] = [];
    for (let i = 0; i < 20000; i++) { const x = rnd() * 50, y = rnd() * 50, z = rnd() * 50; P.push(x, y, z, x + 0.3, y, z, x, y + 0.3, z + 0.1); }
    const soup: RoomSourceObject = { id: "soup", name: "soup", layer: "L", positions: new Float32Array(P), index: Uint32Array.from({ length: P.length / 3 }, (_, i) => i), kind: "room" };
    let limit = budget(3000), t = performance.now();
    expect(makeRooms({ objects: [soup], northDeg: 0 }).issues.map((i) => i.code)).toEqual(["not-closed"]);
    expect(performance.now() - t).toBeLessThan(limit);
    const objs: RoomSourceObject[] = [];
    for (let f = 0; f < 10; f++) for (let k = 0; k < 100; k++) {
      objs.push(box(`r${f}_${k}`, [k * 4, 0, f * 3], [k * 4 + 4, 6, f * 3 + 3]));
      objs.push(box(`g${f}_${k}`, [k * 4 + 1, -0.05, f * 3 + 1], [k * 4 + 3, -0.04, f * 3 + 2.5], "glass"));
    }
    limit = budget(6000); t = performance.now();
    const r = makeRooms({ objects: objs, northDeg: 0 });
    expect(performance.now() - t).toBeLessThan(limit);
    expect(r.issues).toEqual([]);
    expect(allApertures(r)).toHaveLength(1000);
  }, 120_000); // the time limit is the calibrated budget above, not the test timeout

  it("S8: a floor near the ground that faces outdoors is reported; an explicit ground level fixes it", () => {
    const objs = [box("basement", [0, 0, -3], [4, 4, 0]), box("shop", [10, 0, 0], [14, 4, 3])];
    expect(makeRooms({ objects: objs, northDeg: 0 }).issues.map((i) => i.code)).toEqual(["check-ground"]);
    const r = makeRooms({ objects: objs, northDeg: 0 }, { groundZ: 0 });
    expect(r.issues).toEqual([]);
    expect(r.rooms[1].faces.find((f) => f.type === "floor")!.boundary.kind).toBe("ground");
    // The basement floor, below the ground level, touches the ground too.
    expect(r.rooms[0].faces.find((f) => f.type === "floor")!.boundary.kind).toBe("ground");
  });

  it("N8: a sloped interface is a ceiling on one side and a floor on the other", () => {
    // Two wedge rooms sharing a 55° sloped face.
    const P1: Vec3[] = [], P2: Vec3[] = [];
    const t = (P: Vec3[], a: Vec3, b: Vec3, c: Vec3) => P.push(a, b, c);
    const h = 4 * Math.tan((55 * Math.PI) / 180);
    // lower wedge: under the slope z = x * tan55 ... from x 0..4, y 0..3; upper: box above the slope to z = h
    const A: Vec3 = [0, 0, 0], B: Vec3 = [4, 0, 0], C: Vec3 = [4, 3, 0], D: Vec3 = [0, 3, 0], E: Vec3 = [4, 0, h], F: Vec3 = [4, 3, h], G: Vec3 = [0, 0, h], H: Vec3 = [0, 3, h];
    t(P1, A, D, C); t(P1, A, C, B); t(P1, B, C, F); t(P1, B, F, E); t(P1, A, B, E); t(P1, D, F, C); t(P1, A, E, F); t(P1, A, F, D);
    t(P2, A, F, E); t(P2, A, D, F); t(P2, G, E, F); t(P2, G, F, H); t(P2, A, E, G); t(P2, D, H, F); t(P2, A, G, H); t(P2, A, H, D);
    const o = (id: string, P: Vec3[]): RoomSourceObject => ({ id, name: id, layer: "L", positions: new Float32Array(P.flat()), index: Uint32Array.from({ length: P.length }, (_, i) => i), kind: "room" });
    const r = makeRooms({ objects: [o("lo", P1), o("hi", P2)], northDeg: 0 });
    expect(r.issues).toEqual([]);
    const pair = r.rooms.flatMap((x) => x.faces.filter((f) => f.boundary.kind === "surface")).map((f) => f.type).sort();
    expect(pair).toEqual(["floor", "roof"]);
  });
});

// Opt-in: NOOR_EP_OUT=/dir writes an IDF of generated rooms for a real EnergyPlus run
// (split walls, a wall with a room in its middle, stacked rooms, windows).
describe.skipIf(!process.env.NOOR_EP_OUT)("makeRooms -> EnergyPlus input", () => {
  it("writes rooms-idf/in.idf", () => {
    const objects = [
      box("hall", [0, 0, 0], [6, 10, 6]),
      box("shop", [6, 0, 0], [10, 10, 3]),
      box("flat", [6, 0, 3], [10, 10, 6]),
      box("kiosk", [-2, 4, 2], [0, 6, 4]),
      quad("w-south", [[1, -0.2, 1], [5, -0.2, 1], [5, -0.2, 4], [1, -0.2, 4]]),
      quad("w-shop", [[7, -0.1, 0.5], [9, -0.1, 0.5], [9, -0.1, 2.5], [7, -0.1, 2.5]]),
      quad("sky", [[2, 2, 6], [4, 2, 6], [4, 4, 6], [2, 4, 6]]),
    ];
    const res = makeRooms({ objects, northDeg: 0 }, { programId: "p", constructionSetId: "c", glazingId: "dbl" });
    expect(res.issues).toEqual([]);
    const model = { ...fixture(), rooms: res.rooms, shades: res.shades };
    const site = { name: "Baghdad", latitude: 33.3, longitude: 44.4, timeZone: 3, elevation: 34 };
    const out = writeIdf({ model, options: { mode: "ideal-loads" }, thermal: stubThermal, site });
    const dir = join(process.env.NOOR_EP_OUT!, "rooms-idf");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "in.idf"), out.idf);
    for (const f of out.files) writeFileSync(join(dir, f.name), f.text);
  });
});

describe("makeRooms re-review cases (reviews/rereview-rooms-e1.md)", () => {
  const opts = { programId: "p", constructionSetId: "c" };
  const wins = (r: EnergyRoom) => r.faces.flatMap((f) => f.apertures.map((a) => ({ face: f, area: polygonArea(a.polygon), n: a.polygon.length })));

  it("S-new-1: a curved room whose roof rim is finer than its walls closes (T-junctions only)", () => {
    const cyl = (fine: boolean) => {
    const N = 500, R = 5, H = 3, P: Vec3[] = [];
    const pt = (k: number, z: number): Vec3 => [R * Math.cos((2 * Math.PI * k) / N), R * Math.sin((2 * Math.PI * k) / N), z];
    for (let k = 0; k < N; k++) {
      P.push([0, 0, 0], pt(k + 1, 0), pt(k, 0));
      P.push(pt(k, 0), pt(k + 1, 0), pt(k + 1, H), pt(k, 0), pt(k + 1, H), pt(k, H));
      const a = pt(k, H), b = pt(k + 1, H), m: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, H];
      if (fine) P.push([0, 0, H], a, m, [0, 0, H], m, b); else P.push([0, 0, H], a, b);
    }
    const obj: RoomSourceObject = { id: "cyl", name: "cyl", layer: "L", positions: new Float32Array(P.flat()), index: Uint32Array.from({ length: P.length }, (_, i) => i), kind: "room" };
    return makeRooms({ objects: [obj], northDeg: 0 });
    };
    const fine = cyl(true), coarse = cyl(false);
    expect(fine.issues).toEqual([]);
    // Same room as with matching tessellation (wall facets within the 1° tolerance merge the same way in both).
    expect(roomVolume(fine.rooms[0])).toBeCloseTo(roomVolume(coarse.rooms[0]), 6);
  });

  it("S-new-2/3: edges of a narrow glass box make no window; a small lite in the same object is kept", () => {
    let r = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), box("g", [0.05, -0.05, 0.5], [0.65, 0.05, 2.5], "glass")], northDeg: 0 });
    expect(wins(r.rooms[0]).map((w) => [w.face.polygon.every((q) => Math.abs(q[1]) < 1e-9), +w.area.toFixed(6)])).toEqual([[true, 1.2]]);
    const big = quad("w", [[0.5, -0.1, 0.5], [2.5, -0.1, 0.5], [2.5, -0.1, 1.5], [0.5, -0.1, 1.5]]);
    const vent = quad("w", [[3, -0.1, 1], [3.4, -0.1, 1], [3.4, -0.1, 1.4], [3, -0.1, 1.4]]);
    const obj: RoomSourceObject = { ...big, positions: new Float32Array([...big.positions, ...vent.positions]), index: Uint32Array.from({ length: 12 }, (_, i) => i) };
    r = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), obj], northDeg: 0 });
    expect(r.issues).toEqual([]);
    expect(wins(r.rooms[0]).map((w) => +w.area.toFixed(6)).sort()).toEqual([0.16, 2]);
  });

  it("S-new-4: glass across a set-back goes onto both walls, nearest first", () => {
    const r = makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), box("b", [4, -0.25, 0], [8, 5, 3]), quad("w", [[1, -0.3, 1], [4.2, -0.3, 1], [4.2, -0.3, 2], [1, -0.3, 2]])], northDeg: 0 });
    expect(r.issues).toEqual([]);
    expect(wins(r.rooms[0]).reduce((s, w) => s + w.area, 0)).toBeCloseTo(3, 6);
    expect(wins(r.rooms[1]).reduce((s, w) => s + w.area, 0)).toBeCloseTo(0.2, 6);
  });

  it("S-new-5: an upper floor that overhangs is not taken for a floor on the ground", () => {
    const r = makeRooms({ objects: [box("gf", [0, 0, 0], [4, 4, 3]), box("up", [0, 0, 3], [6, 4, 6])], northDeg: 0 });
    expect(r.issues).toEqual([]);
    expect(r.rooms[1].faces.filter((f) => f.type === "floor").map((f) => f.boundary.kind).sort()).toEqual(["outdoors", "surface"]);
  });

  it("S-new-7: rooms that cross in a plus shape are reported", () => {
    const r = makeRooms({ objects: [box("A", [0, 1, 0], [10, 2, 3]), box("B", [4, -5, 0.5], [5, 8, 2.5])], northDeg: 0 });
    expect(r.issues.map((i) => i.code)).toEqual(["overlap"]);
    // Rooms that only touch, or sit side by side, are not.
    expect(makeRooms({ objects: [box("A", [0, 0, 0], [4, 4, 3]), box("B", [4, 1, 0], [6, 3, 2]), box("C", [1, 4, 0], [3, 6, 3])], northDeg: 0 }).issues).toEqual([]);
  });

  it("S-new-8: no near-straight corners on a rotated roof with a room touching its edge", () => {
    for (const rot of [0.3, Math.PI / 6]) {
      const R = (x: number, y: number): [number, number] => [x * Math.cos(rot) - y * Math.sin(rot), x * Math.sin(rot) + y * Math.cos(rot)];
      const prismOf = (id: string, base: [number, number][], z0: number, z1: number): RoomSourceObject => {
        const b = base.map(([x, y]) => R(x, y)), P: Vec3[] = [];
        for (let i = 1; i + 1 < b.length; i++) { P.push([...b[0], z0], [...b[i + 1], z0], [...b[i], z0]); P.push([...b[0], z1], [...b[i], z1], [...b[i + 1], z1]); }
        b.forEach((p, i) => { const q = b[(i + 1) % b.length]; P.push([...p, z0], [...q, z0], [...q, z1], [...p, z0], [...q, z1], [...p, z1]); });
        return { id, name: id, layer: "L", positions: new Float32Array(P.flat()), index: Uint32Array.from({ length: P.length }, (_, i) => i), kind: "room" };
      };
      const r = makeRooms({ objects: [prismOf("big", [[0, 0], [10, 0], [10, 10], [0, 10]], 0, 3), prismOf("dia", [[5, 0], [6, 1], [5, 2], [4, 1]], 3, 5)], northDeg: 0 }, opts);
      expect(r.issues).toEqual([]);
      expect(roomVolume(r.rooms[0])).toBeCloseTo(300, 3);
      for (const f of r.rooms[0].faces) {
        const n = f.polygon.length;
        for (let i = 0; i < n; i++) {
          const a = f.polygon[(i + n - 1) % n], b = f.polygon[i], c = f.polygon[(i + 1) % n];
          const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
          const x = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
          expect(Math.hypot(...x) / Math.hypot(...ac)).toBeGreaterThan(5e-5);
        }
      }
      expect(checkModel({ ...fixture(), rooms: r.rooms, shades: r.shades })).toEqual([]);
    }
  });

  it("N-new-1: a round pane becomes triangles of even size", () => {
    const c: Vec3[] = Array.from({ length: 64 }, (_, k) => [2 + 0.6 * Math.cos((k * Math.PI) / 32), -0.1, 1.5 + 0.6 * Math.sin((k * Math.PI) / 32)] as Vec3).reverse();
    const P: Vec3[] = [];
    for (let i = 1; i + 1 < c.length; i++) P.push(c[0], c[i], c[i + 1]);
    const pane: RoomSourceObject = { id: "c", name: "c", layer: "G", positions: new Float32Array(P.flat()), index: Uint32Array.from({ length: P.length }, (_, i) => i), kind: "glass" };
    const w = wins(makeRooms({ objects: [box("a", [0, 0, 0], [4, 5, 3]), pane], northDeg: 0 }).rooms[0]);
    expect(w.every((x) => x.n === 3)).toBe(true);
    const a = w.map((x) => x.area);
    expect(Math.min(...a) / Math.max(...a)).toBeGreaterThan(0.99);
    expect(a.reduce((s, x) => s + x, 0)).toBeCloseTo(32 * 0.36 * Math.sin(Math.PI / 32), 4);
  });

  it("N-new-3: a curved room of 4,800 triangles is split into convex pieces quickly", () => {
    const N = 600, P: Vec3[] = [];
    const p = (r: number, k: number, z: number): Vec3 => [r * Math.cos((Math.PI * k) / N), r * Math.sin((Math.PI * k) / N), z];
    const q4 = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => P.push(a, b, c, a, c, d);
    for (let k = 0; k < N; k++) {
      q4(p(8, k, 0), p(8, k + 1, 0), p(10, k + 1, 0), p(10, k, 0));
      q4(p(8, k, 3), p(10, k, 3), p(10, k + 1, 3), p(8, k + 1, 3));
      q4(p(10, k, 0), p(10, k + 1, 0), p(10, k + 1, 3), p(10, k, 3));
      q4(p(8, k, 0), p(8, k, 3), p(8, k + 1, 3), p(8, k + 1, 0));
    }
    q4(p(8, 0, 0), p(10, 0, 0), p(10, 0, 3), p(8, 0, 3));
    q4(p(8, N, 0), p(8, N, 3), p(10, N, 3), p(10, N, 0));
    const obj: RoomSourceObject = { id: "s", name: "s", layer: "L", positions: new Float32Array(P.flat()), index: Uint32Array.from({ length: P.length }, (_, i) => i), kind: "room" };
    const limit = budget(3000), t0 = performance.now();
    const r = makeRooms({ objects: [obj], northDeg: 0 });
    expect(performance.now() - t0).toBeLessThan(limit);
    expect(r.issues).toEqual([]);
    expect(area(r.rooms[0], (f) => f.type === "roof")).toBeCloseTo(0.5 * N * (100 - 64) * Math.sin(Math.PI / N), 3);
  }, 120_000); // the time limit is the calibrated budget above, not the test timeout
});

describe("room input from the imported scene", () => {
  const scene = async () => {
    const { importObj } = await import("../src/import/importer");
    const { prepareAssignable } = await import("../src/import/objectroles");
    // Wide, low rooms so the import's up-axis guess (units.ts detectUpAxis: facing areas) is clearly Z-up.
    const boxObj = (name: string, x0: number, x1: number, base: number, mat: string, y0 = 0, y1 = 4, z1 = 3, z0 = 0) => {
      const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
      const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
      return `o ${name}\n` + v.map((p) => `v ${p.join(" ")}`).join("\n") + `\nusemtl ${mat}\n` + f.map((t) => `f ${t.map((k) => k + base + 1).join(" ")}`).join("\n") + "\n";
    };
    const obj = "mtllib m.mtl\n" + boxObj("RoomA", 0, 10, 0, "Wall", 0, 10) + boxObj("RoomB", 10, 20, 8, "Wall", 0, 10) + boxObj("Pane", 1, 3, 16, "Glazing", -0.06, -0.05, 2.5, 0.5);
    const m = importObj(obj, "rooms.obj", "newmtl Wall\nKd 0.8 0.8 0.8\nnewmtl Glazing\nKd 0.5 0.7 0.9\nd 1\n");
    prepareAssignable(m.root);
    return m.root;
  };
  const kind = (o: { glass: string }) => (o.glass !== "none" ? "glass" as const : "room" as const);

  it("collects rooms and glass in world metres and makes rooms off the UI thread", async () => {
    const { collectRoomInput } = await import("../src/energy/room-input");
    const { makeRoomsOffThread } = await import("../src/energy/rooms-client");
    const { input, transfer } = await collectRoomInput(await scene(), kind, 0);
    expect(input.objects.map((o) => [o.name, o.kind])).toEqual([["RoomA", "room"], ["RoomB", "room"], ["Pane", "glass"]]);
    expect(transfer).toHaveLength(6);
    const res = await makeRoomsOffThread(input, {}, undefined, transfer);
    expect(res.issues).toEqual([]);
    expect(res.rooms.map((r) => +roomVolume(r).toFixed(3))).toEqual([300, 300]);
    expect(res.rooms[0].faces.filter((f) => f.boundary.kind === "surface")).toHaveLength(1);
    expect(res.rooms.flatMap((r) => r.faces.flatMap((f) => f.apertures)).map((a) => +polygonArea(a.polygon).toFixed(3))).toEqual([4]);
  });

  it("sends a room with glass on its own faces twice: room (all triangles) and glass (its glass)", async () => {
    const { collectRoomInput } = await import("../src/energy/room-input");
    const { makeRoomsOffThread } = await import("../src/energy/rooms-client");
    const { importObj } = await import("../src/import/importer");
    const { prepareAssignable } = await import("../src/import/objectroles");
    // One box whose south face (y = 0) uses the glazing material: a wall object with face-level glass.
    const v = [[0, 0, 0], [6, 0, 0], [6, 5, 0], [0, 5, 0], [0, 0, 3], [6, 0, 3], [6, 5, 3], [0, 5, 3]];
    const wall = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    const south = [[0, 1, 5], [0, 5, 4]];
    const f = (t: number[][]) => t.map((x) => `f ${x.map((k) => k + 1).join(" ")}`).join("\n");
    const obj = "mtllib m.mtl\no Room\n" + v.map((p) => `v ${p.join(" ")}`).join("\n") + "\nusemtl Wall\n" + f(wall) + "\nusemtl Glazing\n" + f(south) + "\n";
    const m = importObj(obj, "glassroom.obj", "newmtl Wall\nKd 0.8 0.8 0.8\nnewmtl Glazing\nKd 0.5 0.7 0.9\nd 1\n");
    prepareAssignable(m.root);
    const both = (o: { glass: string }) => (o.glass === "some" ? "room+glass" as const : "room" as const);
    const { input, transfer } = await collectRoomInput(m.root, both, 0);
    expect(input.objects.map((o) => [o.kind, o.index.length / 3])).toEqual([["room", 12], ["glass", 2]]);
    expect(input.objects[1].id).toBe(input.objects[0].id + "#glass");
    const res = await makeRoomsOffThread(input, {}, undefined, transfer);
    expect(res.rooms.map((r) => +roomVolume(r).toFixed(3))).toEqual([90]);
    // The pane fills its whole wall, so it is shrunk slightly to sit inside it (EnergyPlus needs a frame of wall).
    const win = res.rooms[0].faces.flatMap((x) => x.apertures).map((a) => polygonArea(a.polygon));
    expect(win).toHaveLength(1);
    expect(win[0]).toBeGreaterThan(17.5);
    expect(win[0]).toBeLessThan(18);
    expect([...new Set(res.issues.map((i) => i.code))]).toEqual(["window-shrunk"]);
  });

  it("stops collecting when cancelled", async () => {
    const { collectRoomInput } = await import("../src/energy/room-input");
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(collectRoomInput(await scene(), kind, 0, ctrl.signal)).rejects.toThrow("Cancelled");
  });

  it("shares one result per model state and remakes rooms when roles change", async () => {
    const { RoomStore } = await import("../src/energy/room-store");
    const root = await scene();
    const store = new RoomStore(kind, () => 0);
    const seen: (number | null)[] = [];
    store.subscribe((x) => seen.push(x?.version ?? null));
    await expect(store.rooms()).rejects.toThrow("No model");
    store.setRoot(root);
    const [a, b] = await Promise.all([store.rooms(), store.rooms()]);
    expect(a).toBe(b);
    expect(store.current()).toBe(a);
    expect(a.rooms).toHaveLength(2);
    root.dispatchEvent({ type: "rolechange" } as never);
    expect(store.current()).toBeNull();
    const c = await store.rooms();
    expect(c.version).toBe(a.version + 1);
    expect(seen).toEqual([1, null, 2]);
    const ctrl = new AbortController();
    store.invalidate();
    const p = store.rooms(ctrl.signal);
    ctrl.abort();
    await expect(p).rejects.toThrow("Cancelled");
    expect((await store.rooms()).version).toBe(3);
    // Roles change while a run is going on: the waiter gets rooms for the new state, not a cancel.
    store.invalidate();
    const q = store.rooms();
    root.dispatchEvent({ type: "rolechange" } as never);
    expect((await q).version).toBe(4);
    // A listener that throws does not break the run for callers.
    const off = store.subscribe(() => { throw new Error("listener"); });
    const err = console.error;
    console.error = () => {};
    store.invalidate();
    try { expect((await store.rooms()).version).toBe(5); } finally { console.error = err; off(); }
  });
});

describe("only person-sized volumes are rooms", () => {
  it("fins, a water tank, a column and a hood become shading objects; real rooms stay rooms", () => {
    const r = makeRooms({
      objects: [
        box("Living", [0, 0, 0], [6, 5, 3]),
        box("WC", [6, 0, 0], [7.2, 1.3, 2.7]), // 1.56 m², 2.7 m high: still a room
        box("Fin", [0, -0.6, 0], [0.1, 0, 3]), // thin
        box("Tank", [1, 1, 3], [2.2, 2.2, 4.5]), // 1.5 m high, on the roof
        box("Column", [8, 0, 0], [8.3, 0.3, 3]), // 0.09 m² floor
        box("Hood", [2, -0.8, 2.2], [4, 0, 2.3]), // 0.1 m high
      ],
      northDeg: 0,
    });
    expect(r.rooms.map((x) => x.name).sort()).toEqual(["Living", "WC"]);
    const demoted = r.issues.filter((i) => i.code === "not-a-room").map((i) => i.objectId).sort();
    expect(demoted).toEqual(["Column", "Fin", "Hood", "Tank"].sort());
    for (const i of r.issues.filter((x) => x.code === "not-a-room")) expect(i.ar.length).toBeGreaterThan(10);
    // They still cast shade, as building (attached) shading.
    const shadeNames = new Set(r.shades.map((s) => s.name.replace(/ \d+$/, "")));
    for (const n of ["Fin", "Tank", "Column", "Hood"]) expect(shadeNames.has(n)).toBe(true);
    expect(r.shades.every((s) => s.kind === "attached")).toBe(true);
  });
});
