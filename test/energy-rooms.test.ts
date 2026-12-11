import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeIdf } from "../src/energy/idf";
import { fixture, stubThermal } from "./energy-fixture";
import { makeRooms, type RoomSourceObject } from "../src/energy/rooms";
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

describe("room input from the imported scene", () => {
  const scene = async () => {
    const { importObj } = await import("../src/import/importer");
    const { prepareAssignable } = await import("../src/import/objectroles");
    // The import reads this file as Z-up (z is height) and puts the lowest point at z = 0.
    const boxObj = (name: string, x0: number, x1: number, base: number, mat: string, y0 = 0, y1 = 4, z1 = 3, z0 = 0) => {
      const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
      const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
      return `o ${name}\n` + v.map((p) => `v ${p.join(" ")}`).join("\n") + `\nusemtl ${mat}\n` + f.map((t) => `f ${t.map((k) => k + base + 1).join(" ")}`).join("\n") + "\n";
    };
    const obj = "mtllib m.mtl\n" + boxObj("RoomA", 0, 5, 0, "Wall") + boxObj("RoomB", 5, 10, 8, "Wall") + boxObj("Pane", 1, 3, 16, "Glazing", -0.06, -0.05, 2.5, 0.5);
    const m = importObj(obj, "rooms.obj", "newmtl Wall\nKd 0.8 0.8 0.8\nnewmtl Glazing\nKd 0.5 0.7 0.9\nd 1\n");
    prepareAssignable(m.root);
    return m.root;
  };
  const kind = (o: { glass: string }) => (o.glass !== "none" ? "glass" as const : "room" as const);

  it("collects rooms and glass in world metres and makes rooms off the UI thread", async () => {
    const { collectRoomInput } = await import("../src/energy/room-input");
    const { makeRoomsOffThread } = await import("../src/energy/rooms-client");
    const { input, transfer } = collectRoomInput(await scene(), kind, 0);
    expect(input.objects.map((o) => [o.name, o.kind])).toEqual([["RoomA", "room"], ["RoomB", "room"], ["Pane", "glass"]]);
    expect(transfer).toHaveLength(6);
    const res = await makeRoomsOffThread(input, {}, undefined, transfer);
    expect(res.issues).toEqual([]);
    expect(res.rooms.map((r) => +roomVolume(r).toFixed(3))).toEqual([60, 60]);
    expect(res.rooms[0].faces.filter((f) => f.boundary.kind === "surface")).toHaveLength(1);
    expect(res.rooms.flatMap((r) => r.faces.flatMap((f) => f.apertures)).map((a) => +polygonArea(a.polygon).toFixed(3))).toEqual([4]);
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
  });
});
