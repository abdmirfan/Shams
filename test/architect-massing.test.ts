// Massing editor core: block geometry (closed solids, outward normals, volumes, areas),
// editing operations with undo / redo, serialization, the .noorlink model through the import
// pipeline, live radiation physics, and the no-freeze scheduler.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseEpw } from "../src/climate/epw";
import { cumulativeSky, unobstructedPlane } from "../src/analysis/sky";
import { buildModel, layerMeshes } from "../src/import/importer";
import { parseModel as parseImport, type ParseEnv } from "../src/import/parse";
import { prepareLayers } from "../src/import/split";
import { readLinkHeader } from "../src/link/format";
import { cleanBlock, corners, emptyModel, footprint, heightOf, modelKey, parseMassing, serializeModel, LIMITS, type Block, type MassingModel } from "../src/architect/massing/model";
import { addBlock, deleteBlock, duplicateBlock, freeSpot, History, insidePlan, moveBlock, overlapsPlan, resizeFace, rotateBlock, sameModel, setBlock, setHeightByDrag, setRole } from "../src/architect/massing/ops";
import { blockFaces, blockMesh, blockStats, isClosed, LAYERS, massingSnapshot, meshArea, meshVolume, MASSING_SOURCE } from "../src/architect/massing/mesh";
import { cellSize, compassOf, inFront, massingRadiation, PERIODS, rayHitsBox, summarize } from "../src/architect/massing/solar";
import { LiveScheduler, type Timers } from "../src/architect/massing/scheduler";
import { MassCore } from "../src/architect/massing/compute";
import { MassClient } from "../src/architect/massing/client";
import { worldOffset } from "../src/architect/massing/placement";

const root = join(__dirname, "..");
const BAGHDAD = readFileSync(join(root, "data/epw/2026.2d/IRQ_Baghdad_ERA5-Shams_2026.2d.epw"), "utf8");
const E = parseEpw(BAGHDAD);
const WEATHER = { location: E.location, dni: E.dni, dhi: E.dhi, ghi: E.ghi };
const YEAR_SKY = cumulativeSky(WEATHER, PERIODS.year);

const blk = (p: Partial<Block> = {}, id = 1) => cleanBlock({ id, ...p });
const close = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe("block geometry", () => {
  const cases: Partial<Block>[] = [
    { w: 12, d: 8, floors: 3, floorHeight: 3.2 },
    { w: 20, d: 5, floors: 10, floorHeight: 3, rot: 30, x: 14, y: -7 },
    { w: 7.5, d: 31, floors: 1, floorHeight: 4.5, rot: -135, base: 6, x: -100, y: 250 },
  ];
  for (const c of cases) {
    const b = blk(c);
    const h = heightOf(b);
    it(`closed solid, outward, volume and area: ${JSON.stringify(c)}`, () => {
      for (const flat of [true, false]) {
        const { positions, indices } = blockMesh(b, flat);
        expect(indices.length).toBe(36);
        expect(isClosed(positions, indices)).toBe(true);
        // Positive signed volume = every triangle faces outward; equals w d h.
        close(meshVolume(positions, indices), b.w * b.d * h, 1e-3 * b.w * b.d * h);
        close(meshArea(positions, indices), 2 * (b.w * b.d + b.w * h + b.d * h), 1e-3);
      }
      // Each face normal points away from the block centre; areas add up.
      const cz = b.base + h / 2;
      for (const f of blockFaces(b)) {
        const q = f.quad;
        const fc = [0, 1, 2].map((k) => (q[k] + q[3 + k] + q[6 + k] + q[9 + k]) / 4);
        const out = (fc[0] - b.x) * f.normal[0] + (fc[1] - b.y) * f.normal[1] + (fc[2] - cz) * f.normal[2];
        expect(out).toBeGreaterThan(0);
        expect(Math.hypot(...f.normal)).toBeCloseTo(1, 9);
      }
      const byKind = Object.fromEntries(blockFaces(b).map((f) => [f.kind, f]));
      close(byKind.top.area, b.w * b.d, 1e-6);
      close(byKind["+x"].area, b.d * h, 1e-6);
      close(byKind["-y"].area, b.w * h, 1e-6);
      expect(byKind.top.normal[2]).toBeCloseTo(1, 12);
      expect(byKind.bottom.normal[2]).toBeCloseTo(-1, 12);
    });
  }

  it("a one-sided triangle flipped breaks the closed / outward checks", () => {
    const { positions, indices } = blockMesh(blk({ w: 3, d: 4 }), false);
    const bad = Uint32Array.from(indices);
    [bad[1], bad[2]] = [bad[2], bad[1]];
    expect(isClosed(positions, bad)).toBe(false);
    expect(isClosed(positions, indices.subarray(0, 30))).toBe(false); // a face missing
  });

  it("rotation turns the footprint counter-clockwise about the centre", () => {
    const b = blk({ w: 10, d: 4, rot: 90, x: 5, y: 5 });
    const fp = footprint(b);
    // Width now runs along y: corners at x 5 +- 2, y 5 +- 5.
    const xs = fp.map((p) => p[0]), ys = fp.map((p) => p[1]);
    close(Math.min(...xs), 3, 1e-9); close(Math.max(...xs), 7, 1e-9);
    close(Math.min(...ys), 0, 1e-9); close(Math.max(...ys), 10, 1e-9);
    expect(corners(b).length).toBe(24);
  });

  it("quantities: footprint, GFA = footprint x floors, volume, envelope", () => {
    const s = blockStats(blk({ w: 10, d: 20, floors: 4, floorHeight: 3 }));
    expect(s).toEqual({ footprint: 200, gfa: 800, volume: 2400, envelope: 2 * 30 * 12 + 200, height: 12 });
  });

  it("clamps sizes, floors and angles into range", () => {
    const b = cleanBlock({ id: 3, w: -5, d: 1e9, floors: 2.6, floorHeight: 1, rot: 540, x: NaN });
    expect(b).toMatchObject({ w: LIMITS.minSize, d: LIMITS.maxSize, floors: 3, floorHeight: LIMITS.minFloorHeight, rot: 180, x: 0, name: "B3", role: "analysis" });
    expect(cleanBlock({ id: 1, rot: -190 }).rot).toBe(170);
  });
});

describe("editing operations and history", () => {
  const start = (): { m: MassingModel; id: number } => {
    const { model, id } = addBlock(emptyModel(), { x: 0, y: 0, w: 10, d: 6 });
    return { m: model, id };
  };

  it("add, duplicate and delete keep ids unique and never reuse them", () => {
    let { m, id } = start();
    expect(id).toBe(1);
    const dup = duplicateBlock(m, id);
    m = dup.model;
    expect(dup.id).toBe(2);
    expect(overlapsPlan(m.blocks[0], m.blocks[1])).toBe(false);
    m = deleteBlock(m, 1);
    const again = addBlock(m);
    expect(again.id).toBe(3);
    expect(again.model.blocks.map((b) => b.id)).toEqual([2, 3]);
  });

  it("operations are pure: the input model is unchanged and untouched blocks are shared", () => {
    let { m } = start();
    m = addBlock(m, { x: 30 }).model;
    const before = JSON.stringify(m);
    const moved = moveBlock(m, 1, 3, -2);
    expect(JSON.stringify(m)).toBe(before);
    expect(moved.blocks[1]).toBe(m.blocks[1]);
    expect(moved.blocks[0]).toMatchObject({ x: 3, y: -2 });
    expect(moveBlock(m, 99, 1, 1)).toBe(m); // unknown id: same model
  });

  it("dragging a side face keeps the opposite face where it was", () => {
    for (const rot of [0, 37, -120]) {
      let { m, id } = start();
      m = setBlock(m, id, { rot });
      const b0 = m.blocks[0];
      const opp0 = blockFaces(b0).find((f) => f.kind === "-x")!.quad;
      const r = resizeFace(m, id, "+x", 4).blocks[0];
      close(r.w, 14, 1e-9);
      const opp1 = blockFaces(r).find((f) => f.kind === "-x")!.quad;
      opp0.forEach((v, k) => close(opp1[k], v, 2e-3));
      // Shrinking past the minimum stops at the minimum, still anchored.
      const tiny = resizeFace(m, id, "-y", -100).blocks[0];
      expect(tiny.d).toBe(LIMITS.minSize);
      const keep0 = blockFaces(b0).find((f) => f.kind === "+y")!.quad;
      const keep1 = blockFaces(tiny).find((f) => f.kind === "+y")!.quad;
      keep0.forEach((v, k) => close(keep1[k], v, 2e-3));
    }
  });

  it("roof drag sets whole floors; height is always floors x floor height", () => {
    let { m, id } = start();
    m = setHeightByDrag(m, id, 17); // 17 / 3.2 = 5.3 -> 5 floors
    expect(m.blocks[0].floors).toBe(5);
    expect(heightOf(m.blocks[0])).toBeCloseTo(16, 9);
    expect(setHeightByDrag(m, id, 0.2).blocks[0].floors).toBe(1);
    m = setBlock(m, id, { floorHeight: 4 });
    expect(heightOf(m.blocks[0])).toBe(20);
  });

  it("rotate snaps and wraps; role switches", () => {
    let { m, id } = start();
    expect(rotateBlock(m, id, 47, 15).blocks[0].rot).toBe(45);
    expect(rotateBlock(m, id, 359).blocks[0].rot).toBe(-1);
    m = setRole(m, id, "context");
    expect(m.blocks[0].role).toBe("context");
  });

  it("undo / redo walk back and forth; a new edit drops the redo branch", () => {
    const { m, id } = start();
    const h = new History(m);
    const m1 = moveBlock(m, id, 5, 0);
    const m2 = resizeFace(m1, id, "+y", 2);
    expect(h.push(m1)).toBe(true);
    expect(h.push(m2)).toBe(true);
    expect(h.push(resizeFace(m2, id, "+y", 0))).toBe(false); // no change, no step
    expect(h.undo()).toBe(m1);
    expect(h.undo()).toBe(m);
    expect(h.undo()).toBeNull();
    expect(h.canRedo).toBe(true);
    expect(h.redo()).toBe(m1);
    const m3 = deleteBlock(m1, id);
    h.push(m3);
    expect(h.canRedo).toBe(false);
    expect(h.model).toBe(m3);
    expect(h.undo()).toBe(m1);
  });

  it("history keeps at most its limit", () => {
    let { m, id } = start();
    const h = new History(m, 5);
    for (let k = 1; k <= 12; k++) h.push((m = moveBlock(m, id, 1, 0)));
    let n = 0;
    while (h.undo()) n++;
    expect(n).toBe(5);
    expect(h.model.blocks[0].x).toBe(7);
  });

  it("free spot and plan tests", () => {
    const { m } = start();
    const [x, y] = freeSpot(m, 0, 0);
    expect(overlapsPlan(m.blocks[0], blk({ x, y }, 9))).toBe(false);
    expect(insidePlan(m.blocks[0], 4.9, 2.9)).toBe(true);
    expect(insidePlan(m.blocks[0], 5.1, 0)).toBe(false);
    // Rotated rectangles: touching at a corner region but separated along the rotated axis.
    expect(overlapsPlan(blk({ w: 10, d: 10, rot: 45 }), blk({ x: 7.2, y: 7.2, w: 10, d: 10, rot: 45 }, 2))).toBe(false);
    expect(overlapsPlan(blk({ w: 10, d: 10 }), blk({ x: 9, y: 9, w: 10, d: 10 }, 2))).toBe(true);
  });
});

describe("serialization", () => {
  it("round trips through JSON exactly", () => {
    let m = emptyModel();
    m = addBlock(m, { x: 1.2345, y: -3, w: 11, d: 9.5, rot: 12.5, floors: 7, floorHeight: 3.35, name: "Tower" }).model;
    m = addBlock(m, { x: 40, role: "context", base: 4 }).model;
    m = deleteBlock(addBlock(m).model, 3);
    const back = parseMassing(JSON.parse(JSON.stringify(serializeModel(m))));
    expect(back).toEqual(m);
    expect(sameModel(back, m)).toBe(true);
    expect(modelKey(back)).toBe(modelKey(m));
    expect(back.next).toBe(4); // id 3 is never reused
  });

  it("drops malformed blocks and duplicate ids, clamps the rest, never throws", () => {
    const m = parseMassing({ v: 1, next: 1, blocks: [{ id: 2, w: 5 }, { id: 2, w: 9 }, null, { id: "x" }, { id: 0 }, { id: 5, floors: 1e6, role: "nope" }] });
    expect(m.blocks.map((b) => b.id)).toEqual([2, 5]);
    expect(m.blocks[1]).toMatchObject({ floors: LIMITS.maxFloors, role: "analysis" });
    expect(m.next).toBe(6);
    expect(parseMassing(undefined)).toEqual(emptyModel());
    expect(parseMassing("garbage")).toEqual(emptyModel());
  });

  it("the key changes with any edit", () => {
    const m = addBlock(emptyModel()).model;
    expect(modelKey(m)).not.toBe(modelKey(moveBlock(m, 1, 0.001, 0)));
  });
});

describe("massing as a normal Noor model (.noorlink snapshot)", () => {
  const env: ParseEnv = { rhino: () => Promise.reject(new Error("no rhino")), ifc: () => Promise.reject(new Error("no ifc")) };
  let m = emptyModel();
  m = addBlock(m, { x: 10, y: 20, w: 12, d: 8, rot: 30, floors: 4, name: "Main" }).model;
  m = addBlock(m, { x: -30, y: 5, w: 20, d: 20, floors: 2, role: "context", name: "Neighbour" }).model;
  m = addBlock(m, { x: 10, y: 50, w: 6, d: 6, floors: 1, base: 3 }).model;

  it("header: metres, Z up, source, roles by layer", () => {
    const bytes = massingSnapshot(m);
    const { header } = readLinkHeader(bytes);
    expect(header).toMatchObject({ source: MASSING_SOURCE, units: "m", objects: 3, triangles: 36 });
    expect(header.layers).toEqual([{ i: 0, name: LAYERS.analysis, role: "analysis" }, { i: 1, name: LAYERS.context, role: "context" }]);
  });

  it("imports with the right roles, objects, outward faces and world positions", async () => {
    const parsed = await parseImport({ name: "Massing.noorlink", bytes: massingSnapshot(m) }, env);
    expect(parsed.report).toMatchObject({ format: "noorlink", units: "m", upAxis: "z", triangles: 36, objects: 3 });
    expect(parsed.report.layerRoles).toEqual({ [LAYERS.analysis]: "analysis", [LAYERS.context]: "context" });
    expect(parsed.layers.find((l) => l.name === LAYERS.analysis)!.objects.map((o) => o.id)).toEqual(["massing-1", "massing-3"]);
    prepareLayers(parsed);
    const model = buildModel(parsed);
    const off = worldOffset(model.report);
    // Every block corner lands in world space at its massing position + offset.
    const pts: THREE.Vector3[] = [];
    for (const mesh of layerMeshes(model.root)) {
      mesh.updateWorldMatrix(true, false);
      const p = mesh.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld));
    }
    for (const b of m.blocks) {
      const c = corners(b);
      for (let k = 0; k < 8; k++) {
        const w = new THREE.Vector3(c[3 * k] + off[0], c[3 * k + 1] + off[1], c[3 * k + 2] + off[2]);
        expect(Math.min(...pts.map((p) => p.distanceTo(w)))).toBeLessThan(2e-3);
      }
    }
    // The imported geometry is still a closed outward solid (volume of all three blocks).
    let vol = 0;
    for (const mesh of layerMeshes(model.root)) {
      const g = mesh.geometry;
      vol += meshVolume(g.getAttribute("position").array, g.getIndex()!.array);
    }
    const want = m.blocks.reduce((s, b) => s + blockStats(b).volume, 0);
    close(vol, want, want * 1e-4);
  });
});

describe("live radiation", () => {
  const north = 0;

  it("a lone block's roof and walls match the unobstructed plane (same sky)", () => {
    const b = blk({ w: 10, d: 10, floors: 3 });
    const r = massingRadiation([b], YEAR_SKY, north, "year", 2);
    const roof = r.faces.find((f) => f.kind === "top")!;
    const want = unobstructedPlane(YEAR_SKY, 0, 0, 1);
    // Roof: every cell sees the whole sky.
    close(roof.mean, want, want * 1e-6);
    for (const [kind, n] of [["-y", [0, -1, 0]], ["+x", [1, 0, 0]], ["+y", [0, 1, 0]], ["-x", [-1, 0, 0]]] as const) {
      const f = r.faces.find((x) => x.kind === kind)!;
      const w = unobstructedPlane(YEAR_SKY, n[0], n[1], n[2]);
      close(f.mean, w, w * 1e-6);
      close(f.open, w, w * 1e-6);
    }
    const s = summarize(r);
    // Baghdad: south > east, west > north; nothing shaded.
    const by = Object.fromEntries(s.map((x) => [x.compass, x]));
    expect(by.S.mean).toBeGreaterThan(by.E.mean);
    expect(by.E.mean).toBeGreaterThan(by.N.mean);
    expect(by.W.mean).toBeGreaterThan(by.N.mean);
    for (const x of s) expect(x.shaded).toBeLessThan(1e-9);
    expect(by.roof.area).toBe(100);
  });

  it("a tall neighbour to the south shades the south wall, not the north wall", () => {
    const b = blk({ w: 20, d: 10, floors: 3 });
    const tower = blk({ y: -20, w: 40, d: 10, floors: 20, role: "context" }, 2);
    const alone = summarize(massingRadiation([b], YEAR_SKY, north, "year", 2));
    const both = summarize(massingRadiation([b, tower], YEAR_SKY, north, "year", 2));
    const S0 = alone.find((x) => x.compass === "S")!, S1 = both.find((x) => x.compass === "S")!;
    const N0 = alone.find((x) => x.compass === "N")!, N1 = both.find((x) => x.compass === "N")!;
    expect(S1.mean).toBeLessThan(0.6 * S0.mean);
    expect(S1.shaded).toBeGreaterThan(0.4);
    close(N1.mean, N0.mean, 1e-6 * N0.mean);
    // Context blocks get no results of their own.
    const ctx = massingRadiation([b, tower], YEAR_SKY, north, "year", 2);
    expect(ctx.faces.every((f) => f.block === 1)).toBe(true);
    // As an analysis block the tower gets its own faces too (and its north wall is shaded by b a little).
    const an = massingRadiation([b, { ...tower, role: "analysis" }], YEAR_SKY, north, "year", 2);
    expect(new Set(an.faces.map((f) => f.block))).toEqual(new Set([1, 2]));
  });

  it("the north angle turns the sky: a wall facing model +x is south when north is 90 deg", () => {
    // north 90: true north is 90 deg counter-clockwise from +Y, i.e. along -X; so +X faces true south.
    expect(compassOf(1, 0, 90)).toBe("S");
    expect(compassOf(0, 1, 90)).toBe("E");
    expect(compassOf(0, 1, 0)).toBe("N");
    expect(compassOf(-1, 0, 0)).toBe("W");
    const b = blk({ w: 10, d: 10 });
    const r = massingRadiation([b], YEAR_SKY, 90, "year", 2);
    const px = r.faces.find((f) => f.kind === "+x")!;
    close(px.mean, unobstructedPlane(YEAR_SKY, 0, -1, 0), 1);
  });

  it("abutting blocks: the shared wall is a party wall, out of the mean and of 'lost to neighbours' (S6)", () => {
    // Two 10 m cubes side by side along x: A's +x wall and B's -x wall touch.
    const a = blk({ x: 0, w: 10, d: 10, floors: 4, floorHeight: 2.5 });
    const b = blk({ x: 10, w: 10, d: 10, floors: 4, floorHeight: 2.5 }, 2);
    const r = massingRadiation([a, b], YEAR_SKY, north, "year", 2);
    const shared = r.faces.filter((f) => (f.block === 1 && f.kind === "+x") || (f.block === 2 && f.kind === "-x"));
    for (const f of shared) { close(f.buried, f.area, 1e-6); expect(f.mean).toBe(0); }
    const s = Object.fromEntries(summarize(r).map((x) => [x.compass, x]));
    close(s.E.buried + s.W.buried, 200, 1e-6);
    // The exposed E and W walls are those of a lone cube: nothing "lost" to the neighbour there.
    const lone = Object.fromEntries(summarize(massingRadiation([a], YEAR_SKY, north, "year", 2)).map((x) => [x.compass, x]));
    close(s.E.mean, lone.E.mean, 1e-6 * lone.E.mean);
    expect(s.E.shaded).toBeLessThan(1e-9);
    close(s.E.area, 100, 1e-6);
  });

  it("broad phase: a block wholly behind a face changes nothing on it (S9)", () => {
    const a = blk({ w: 20, d: 10, floors: 3 });
    const far = blk({ y: 30, w: 30, d: 10, floors: 30, role: "context" }, 2); // north of a, behind its south wall
    const S = (bs: Block[]) => massingRadiation(bs, YEAR_SKY, north, "year", 2).faces.find((f) => f.kind === "-y")!;
    expect(Array.from(S([a, far]).values)).toEqual(Array.from(S([a]).values));
    const o = (cx: number, cy: number) => ({ cx, cy, cz: 5, hx: 2, hy: 2, hz: 5, c: 1, s: 0, id: 1 });
    expect(inFront(o(0, -10), 0, 0, 0, [0, -1, 0])).toBe(true);
    expect(inFront(o(0, 10), 0, 0, 0, [0, -1, 0])).toBe(false);
    expect(inFront(o(0, 1.5), 0, 0, 0, [0, -1, 0])).toBe(true); // reaches across the plane
    // Rotated 45 deg: half-diagonal 2.83 reaches a plane 2.5 away.
    const r45 = { ...o(0, 2.5), c: Math.SQRT1_2, s: Math.SQRT1_2 };
    expect(inFront(r45, 0, 0, 0, [0, -1, 0])).toBe(true);
  });

  it("ray-box test", () => {
    const o = { cx: 0, cy: 0, cz: 5, hx: 2, hy: 2, hz: 5, c: 1, s: 0, id: 1 };
    expect(rayHitsBox(o, -10, 0, 1, 1, 0, 0)).toBe(true);
    expect(rayHitsBox(o, -10, 0, 1, -1, 0, 0)).toBe(false); // pointing away
    expect(rayHitsBox(o, -10, 0, 11, 1, 0, 0)).toBe(false); // above
    expect(rayHitsBox(o, -10, 3, 1, 1, 0, 0)).toBe(false); // beside
    const a = Math.PI / 4; // rotated 45 deg: the corner reaches 2.83 along x
    const r = { ...o, c: Math.cos(a), s: Math.sin(a) };
    expect(rayHitsBox(r, -10, 2.5, 1, 1, 0, 0)).toBe(true);
    expect(rayHitsBox({ ...o }, -10, 2.5, 1, 1, 0, 0)).toBe(false);
  });

  it("cell size grows to keep the work bounded", () => {
    const many = Array.from({ length: 40 }, (_, i) => blk({ x: i * 30, w: 25, d: 25, floors: 20 }, i + 1));
    const c = cellSize(many, 2);
    expect(c).toBeGreaterThan(2);
    const r = massingRadiation(many.slice(0, 3), YEAR_SKY, 0, "year", 2);
    expect(r.faces.reduce((n, f) => n + f.values.length, 0)).toBeLessThan(6000 * 1.3);
  });

  it("worker core caches the climate and asks for it when it does not hold it", () => {
    const core = new MassCore();
    const blocks = [blk({ w: 10, d: 10 })];
    expect(core.run({ id: 1, climateKey: "bgd", period: "summer", north: 0, blocks, cell: 2 })).toEqual({ id: 1, needText: true });
    const r = core.run({ id: 2, climateKey: "bgd", text: BAGHDAD, period: "summer", north: 0, blocks, cell: 2 });
    expect("result" in r).toBe(true);
    const again = core.run({ id: 3, climateKey: "bgd", period: "winter", north: 0, blocks, cell: 2 });
    expect("result" in again).toBe(true);
    if ("result" in r && "result" in again) {
      // Summer roof > winter roof in Baghdad; winter south wall > summer south wall (high summer sun).
      const roof = (x: typeof r.result) => x.faces.find((f) => f.kind === "top")!.mean;
      const south = (x: typeof r.result) => x.faces.find((f) => f.kind === "-y")!.mean;
      expect(roof(r.result)).toBeGreaterThan(roof(again.result));
      expect(south(again.result)).toBeGreaterThan(south(r.result));
    }
  });

  it("client runs in place where there are no workers, sending the climate once", async () => {
    const c = new MassClient();
    let asked = 0;
    const text = async () => { asked++; return BAGHDAD; };
    const req = { climateKey: "bgd", period: "year" as const, north: 0, blocks: [blk({})], cell: 2 };
    const r1 = await c.compute(req, text);
    const r2 = await c.compute({ ...req, period: "summer" }, text);
    expect(asked).toBe(1);
    expect(r1.faces.length).toBe(5);
    expect(r2.period).toBe("summer");
    c.dispose();
  });
});

describe("scheduler: debounced, one job at a time, latest input only", () => {
  /** Manual clock. */
  function clock() {
    let now = 0;
    const q: { at: number; f: () => void; id: number }[] = [];
    let ids = 0;
    const timers: Timers = {
      set: (f, ms) => { const id = ++ids; q.push({ at: now + ms, f, id }); return id; },
      clear: (h) => { const i = q.findIndex((x) => x.id === h); if (i >= 0) q.splice(i, 1); },
    };
    const advance = async (ms: number) => {
      const end = now + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at);
        const t = q[0];
        if (!t || t.at > end) break;
        q.shift();
        now = t.at;
        t.f();
        await Promise.resolve();
      }
      now = end;
      for (let k = 0; k < 5; k++) await Promise.resolve();
    };
    return { timers, advance };
  }

  it("a burst of edits runs once, with the last input", async () => {
    const { timers, advance } = clock();
    const ran: number[] = [];
    const got: number[] = [];
    const s = new LiveScheduler<number, number>(async (x) => { ran.push(x); return x * 10; }, (o) => got.push(o), undefined, 250, timers);
    for (let k = 1; k <= 60; k++) { s.schedule(k); await advance(16); } // 60 pointer moves at 60 Hz
    expect(ran).toEqual([]);
    await advance(300);
    expect(ran).toEqual([60]);
    expect(got).toEqual([600]);
  });

  it("edits during a slow job run once more afterwards with the newest input; stale results are dropped", async () => {
    const { timers, advance } = clock();
    const ran: number[] = [];
    const got: number[] = [];
    const resolvers: (() => void)[] = [];
    const s = new LiveScheduler<number, number>(
      (x) => new Promise<number>((res) => { ran.push(x); resolvers.push(() => res(x)); }),
      (o) => got.push(o), undefined, 100, timers);
    s.schedule(1);
    await advance(150);
    expect(ran).toEqual([1]);
    s.schedule(2); s.schedule(3);
    await advance(150); // debounce over, but job 1 still running: nothing new starts
    expect(ran).toEqual([1]);
    resolvers.shift()!();
    await advance(1);
    expect(got).toEqual([]); // job 1's result is stale
    expect(ran).toEqual([1, 3]); // 2 was skipped
    resolvers.shift()!();
    await advance(1);
    expect(got).toEqual([3]);
    expect(s.busy).toBe(false);
  });

  it("a stale job running over 300 ms is aborted when newer input is due; a short one is waited for (S9)", async () => {
    let now = 0;
    const q: { at: number; f: () => void; id: number }[] = [];
    let ids = 0;
    const timers: Timers = {
      set: (f, ms) => { const id = ++ids; q.push({ at: now + ms, f, id }); return id; },
      clear: (h) => { const i = q.findIndex((x) => x.id === h); if (i >= 0) q.splice(i, 1); },
      now: () => now,
    };
    const advance = async (ms: number) => {
      const end = now + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at);
        const t = q[0];
        if (!t || t.at > end) break;
        q.shift();
        now = t.at;
        t.f();
        for (let k = 0; k < 5; k++) await Promise.resolve();
      }
      now = end;
      for (let k = 0; k < 5; k++) await Promise.resolve();
    };
    const ran: number[] = [];
    const got: number[] = [];
    const pending: { x: number; res: (v: number) => void; rej: (e: Error) => void }[] = [];
    let aborted = 0;
    const s = new LiveScheduler<number, number>(
      (x) => new Promise<number>((res, rej) => { ran.push(x); pending.push({ x, res, rej }); }),
      (o) => got.push(o), () => {}, 100, timers,
      { abort: () => { aborted++; for (const p of pending.splice(0)) p.rej(new Error("aborted")); }, after: 300 });
    s.schedule(1);
    await advance(100); // job 1 starts at t = 100
    s.schedule(2);
    await advance(100); // t = 200: debounce over, job 1 is 100 ms old: not aborted yet
    expect(aborted).toBe(0);
    await advance(250); // t = 450: job 1 is over 300 ms old: aborted, job 2 starts at once
    expect(aborted).toBe(1);
    expect(s.aborts).toBe(1);
    expect(ran).toEqual([1, 2]);
    pending.shift()!.res(2);
    await advance(1);
    expect(got).toEqual([2]);
    // A short stale job: waited for, not aborted.
    s.schedule(3);
    await advance(100);
    s.schedule(4);
    await advance(100);
    pending.shift()!.res(3);
    await advance(1);
    expect(aborted).toBe(1);
    expect(ran).toEqual([1, 2, 3, 4]);
    expect(got).toEqual([2]); // 3 was stale
    s.dispose();
  });

  it("cancel and dispose drop pending work", async () => {
    const { timers, advance } = clock();
    const ran: number[] = [];
    const s = new LiveScheduler<number, number>(async (x) => { ran.push(x); return x; }, () => {}, undefined, 100, timers);
    s.schedule(1);
    s.cancel();
    await advance(200);
    expect(ran).toEqual([]);
    s.dispose();
    s.schedule(2);
    await advance(200);
    expect(ran).toEqual([]);
  });
});
