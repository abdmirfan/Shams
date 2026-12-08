import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { cleanObjectRoles, connectedComponents, countOverrides, orderByComponent, resolveRole } from "../src/import/roles";
import { collectWorldGeometries } from "../src/analysis/context";
import { parseObjText } from "../src/import/pipeline";
import {
  analysisMeshes, applyProjectRoles, buildModel, clearObjectRoles, contextMeshes, disposeSources, importObj, layerMeshes, objectInfo, overrideCounts, pickObject,
  prepareAssignable, setLayerRole, setObjectRoles,
} from "../src/import/importer";

/** Axis-aligned box as indexed triangles (12 triangles, 8 vertices). */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, base = 0) {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return { v, f: f.map((t) => t.map((i) => i + base)) };
}
const toPos = (v: number[][]) => new Float32Array(v.flat());

/** OBJ text: boxes in the given `o` objects of one layer (or without any `o` line when names is empty). */
function objText(boxes: [number, number, number, number, number, number][], names: string[] | null) {
  let s = "";
  let base = 1;
  boxes.forEach((b, i) => {
    if (names) s += `o ${names[i]}\n`;
    const { v, f } = box(...b, base - 1);
    for (const p of v) s += `v ${p.join(" ")}\n`;
    for (const t of f) s += `f ${t.map((k) => k + 1).join(" ")}\n`;
    base += 8;
  });
  return s;
}

describe("role resolution", () => {
  it("uses the layer role unless the object has its own", () => {
    expect(resolveRole("analysis", undefined, 3)).toBe("analysis");
    expect(resolveRole("context", {}, 0)).toBe("context");
    expect(resolveRole("analysis", { 2: "context" }, 2)).toBe("context");
    expect(resolveRole("analysis", { 2: "context" }, 1)).toBe("analysis");
    expect(resolveRole("context", { 0: "analysis" }, 0)).toBe("analysis");
  });
  it("counts overrides and cleans saved data", () => {
    expect(countOverrides({ 0: "context", 1: "context", 4: "analysis" })).toEqual({ analysis: 1, context: 2 });
    const clean = cleanObjectRoles({ A: { 0: "context", 1: "bogus", "-1": "context", x: "context", 9: "analysis" }, B: {}, C: "no" }, { A: 5 });
    expect(clean).toEqual({ A: { 0: "context" } });
  });
});

describe("connected components", () => {
  it("separates boxes that share no vertex and keeps touching ones together", () => {
    const a = box(0, 0, 0, 1, 1, 1, 0), b = box(5, 0, 0, 6, 1, 1, 8), c = box(1, 0, 0, 2, 1, 1, 16);
    const pos = toPos([...a.v, ...b.v, ...c.v]);
    const idx = Uint32Array.from([...a.f, ...b.f, ...c.f].flat());
    // c shares no vertex index with a, but its corners sit at the same positions: welded.
    // By vertices only, a and c are one piece.
    const v = connectedComponents(pos, idx, false);
    expect(v.count).toBe(2);
    expect(v.ofTriangle[0]).toBe(v.ofTriangle[24]);
    expect(v.ofTriangle[0]).not.toBe(v.ofTriangle[12]);
    // As closed shells, the two boxes that share a face (a party wall) are two pieces.
    const r = connectedComponents(pos, idx);
    expect(r.count).toBe(3);
    expect(new Set([r.ofTriangle[0], r.ofTriangle[12], r.ofTriangle[24]]).size).toBe(3);
  });

  const soup = (specs: number[][], flip: number[] = []) => {
    const pos: number[] = [], idx: number[] = [];
    specs.forEach((s, i) => {
      const b = box(s[0], s[1], s[2], s[3], s[4], s[5], pos.length / 3);
      pos.push(...b.v.flat());
      for (const t of b.f) idx.push(...(flip.includes(i) ? [t[0], t[2], t[1]] : t));
    });
    return [new Float32Array(pos), Uint32Array.from(idx)] as const;
  };
  const pieceOf = (r: { ofTriangle: Uint32Array }, boxIndex: number) => r.ofTriangle[boxIndex * 12];

  it("a row of touching houses of different heights: one piece per house", () => {
    const [pos, idx] = soup([[0, 0, 0, 6, 10, 7], [6, 0, 0, 12, 10, 9], [12, 0, 0, 18, 10, 7], [18, 0, 0, 24, 10, 8], [24, 0, 0, 30, 10, 7.5]]);
    expect(connectedComponents(pos, idx, false).count).toBe(1);
    const r = connectedComponents(pos, idx);
    expect(r.count).toBe(5);
    // Every triangle of a box is in that box's piece.
    for (let b = 0; b < 5; b++) for (let k = 0; k < 12; k++) expect(r.ofTriangle[b * 12 + k]).toBe(pieceOf(r, b));
  });

  it("a block of houses touching along edges and corners comes apart too", () => {
    const specs: number[][] = [];
    for (let i = 0; i < 9; i++) specs.push([i % 3, Math.floor(i / 3), 0, (i % 3) + 1, Math.floor(i / 3) + 1, 1 + (i % 3)]);
    specs.push([3, 3, 0, 4, 4, 1]); // touches the last one at a corner only
    const [pos, idx] = soup(specs);
    expect(connectedComponents(pos, idx).count).toBe(10);
  });

  it("open surfaces and inconsistent normals fall back to vertex pieces (never more pieces than safe)", () => {
    // A ground quad (open) touching two houses at corners glues them, as before.
    const [bp, bi] = soup([[0, 0, 0, 1, 1, 1], [1, 0, 0, 2, 1, 1]]);
    const pos = new Float32Array([...bp, 0, 0, 0, 2, 0, 0, 2, -3, 0, 0, -3, 0]);
    const q = bp.length / 3;
    const idx = Uint32Array.from([...bi, q, q + 2, q + 1, q, q + 3, q + 2]);
    expect(connectedComponents(pos, idx).count).toBe(1);
    // One box turned inside out next to a normal one: its winding is repaired first, so they still come apart.
    const [fp, fi] = soup([[0, 0, 0, 1, 1, 1], [1, 0, 0, 2, 1, 1]], [0]);
    const fr = connectedComponents(fp, fi);
    expect(fr.count).toBe(2);
    expect(fr.flipCount).toBe(12); // the inside-out box is turned outwards
    // (The two coincident party-wall faces are interchangeable: either one may close either box.)
    for (let k = 0; k < 12; k++) if (k !== 6 && k !== 7) expect(fr.flip![k]).toBe(1);
    // Both inside out: consistent again, two pieces.
    const [gp, gi] = soup([[0, 0, 0, 1, 1, 1], [1, 0, 0, 2, 1, 1]], [0, 1]);
    expect(connectedComponents(gp, gi).count).toBe(2);
  });
  it("normal repair: inside-out houses in a row, and single flipped triangles, still split one per house", () => {
    const specs = [[0, 0, 0, 6, 10, 7], [6, 0, 0, 12, 10, 9], [12, 0, 0, 18, 10, 7], [18, 0, 0, 24, 10, 8], [24, 0, 0, 30, 10, 7.5]];
    for (const flipped of [[1, 3], [0, 2, 4], [0, 1, 2, 3, 4], [4]]) {
      const [pos, idx] = soup(specs, flipped);
      const r = connectedComponents(pos, idx);
      expect(r.count).toBe(5);
      expect(r.flipCount).toBe(flipped.length * 12);
      for (const b of flipped) expect(r.flip![b * 12]).toBe(1);
    }
    // One triangle of the middle house turned round (a bad export): repaired by the manifold-edge propagation.
    const [pos, idx] = soup(specs);
    const t = 2 * 12 + 4;
    [idx[3 * t + 1], idx[3 * t + 2]] = [idx[3 * t + 2], idx[3 * t + 1]];
    const r = connectedComponents(pos, idx);
    expect(r.count).toBe(5);
    expect(r.flipCount).toBe(1);
    expect(r.flip![t]).toBe(1);
    // Consistent models are left exactly as they are.
    const [cp, ci] = soup(specs);
    expect(connectedComponents(cp, ci).flip).toBeNull();
    // Far from the origin (georeferenced metres): same answer.
    const far = specs.map((s) => [s[0] + 512000, s[1] + 3700000, s[2] + 40, s[3] + 512000, s[4] + 3700000, s[5] + 40]);
    const [gp, gi] = soup(far, [1, 3]);
    const g = connectedComponents(gp, gi);
    expect(g.count).toBe(5);
    expect(g.flipCount).toBe(24);
    expect(connectedComponents(...soup(far)).flip).toBeNull();
  });
  it("welds duplicated (unindexed) vertices by position", () => {
    const a = box(0, 0, 0, 1, 1, 1), b = box(3, 0, 0, 4, 1, 1);
    const pos: number[] = [];
    for (const bx of [a, b]) for (const t of bx.f) for (const i of t) pos.push(...bx.v[i]);
    const r = connectedComponents(new Float32Array(pos), Uint32Array.from({ length: pos.length / 3 }, (_, i) => i));
    expect(r.count).toBe(2);
  });
  it("reorders triangles into contiguous ranges", () => {
    const o = orderByComponent(Uint32Array.from([1, 0, 1, 0, 0]), 2);
    expect([...o.order]).toEqual([1, 3, 4, 0, 2]);
    expect([...o.starts]).toEqual([0, 9]);
    expect([...o.counts]).toEqual([9, 6]);
  });
  it("handles 50 000 touching-free triangles in well under a second", () => {
    // 4 200 boxes (12 triangles each) = 50 400 triangles, on a grid.
    const pos: number[] = [];
    const idx: number[] = [];
    let base = 0;
    for (let i = 0; i < 4200; i++) {
      const b = box((i % 70) * 3, Math.floor(i / 70) * 3, 0, (i % 70) * 3 + 1, Math.floor(i / 70) * 3 + 1, 1, base);
      for (const p of b.v) pos.push(...p);
      for (const t of b.f) idx.push(...t);
      base += 8;
    }
    const t0 = performance.now();
    const r = connectedComponents(new Float32Array(pos), Uint32Array.from(idx));
    orderByComponent(r.ofTriangle, r.count);
    const ms = performance.now() - t0;
    console.info(`components: ${idx.length / 3} triangles, ${r.count} pieces, ${ms.toFixed(0)} ms`);
    expect(r.count).toBe(4200);
    expect(ms).toBeLessThan(1000);
  });
});

describe("per-object roles on a model", () => {
  // Three boxes on ONE layer without object structure: a building and two neighbours.
  const make = () => importObj(objText([[0, 0, 0, 10, 10, 6], [20, 0, 0, 30, 10, 9], [40, 0, 0, 50, 10, 12]], null), "single.obj");
  // Same boxes, but the layer already has three objects (as a 3DM / glTF import gives): the object ranges are used as they are.
  const makeObjects = () => {
    const parsed = parseObjText(objText([[0, 0, 0, 10, 10, 6], [20, 0, 0, 30, 10, 9], [40, 0, 0, 50, 10, 12]], null), "objects.obj");
    parsed.layers[0].objects = ["a", "b", "c"].map((id, i) => ({ id, name: `Building ${id}`, start: i * 36, count: 36 }));
    return buildModel(parsed);
  };

  it("splits a one-object layer into connected pieces, once", () => {
    const m = make();
    const info = prepareAssignable(m.root);
    expect(info.split).toBe(1);
    const mesh = layerMeshes(m.root)[0];
    expect((mesh.userData.objects as unknown[]).length).toBe(3);
    expect(objectInfo(m.root, mesh.userData.layer, 2)!.role).toBe("analysis");
    expect(prepareAssignable(m.root).split).toBe(1); // cached
  });

  it("an override moves one object to the context meshes and back", () => {
    const m = make();
    const layer = layerMeshes(m.root)[0].userData.layer as string;
    prepareAssignable(m.root);
    const events: unknown[] = [];
    m.root.addEventListener("rolechange" as never, (e: unknown) => events.push(e));
    const prev = setObjectRoles(m.root, layer, [[1, "context"]]);
    expect(prev).toEqual([[1, null]]);
    expect(events).toHaveLength(1);
    expect(analysisMeshes(m.root)).toHaveLength(1);
    expect(contextMeshes(m.root)).toHaveLength(1);
    const tri = (x: THREE.Mesh[]) => x.reduce((n, k) => n + (k.userData.triangles as number), 0);
    expect(tri(analysisMeshes(m.root))).toBe(24);
    expect(tri(contextMeshes(m.root))).toBe(12);
    expect(tri(analysisMeshes(m.root)) + tri(contextMeshes(m.root))).toBe(m.report.triangles);
    expect(objectInfo(m.root, layer, 1)).toMatchObject({ role: "context", overridden: true });
    expect(overrideCounts(m.root, layer)).toEqual({ analysis: 0, context: 1 });
    expect(m.report.objectRoles).toEqual({ [layer]: { 1: "context" } });
    // Undo with what was returned.
    setObjectRoles(m.root, layer, prev);
    expect(contextMeshes(m.root)).toHaveLength(0);
    expect(layerMeshes(m.root)).toHaveLength(1);
    expect(m.report.objectRoles).toEqual({});
  });

  it("parts cover the geometry exactly once (sun hours collects both)", () => {
    const m = makeObjects();
    const layer = layerMeshes(m.root)[0].userData.layer as string;
    setObjectRoles(m.root, layer, [[0, "context"], [2, "context"]]);
    const parts = layerMeshes(m.root);
    expect(parts).toHaveLength(2);
    const total = parts.reduce((n, p) => n + p.geometry.getIndex()!.count / 3, 0);
    expect(total).toBe(36);
    const ctx = contextMeshes(m.root)[0];
    expect(ctx.userData.objects.map((o: { index: number }) => o.index)).toEqual([0, 2]);
  });

  it("a layer role replaces the clicked roles of that layer", () => {
    const m = makeObjects();
    const layer = layerMeshes(m.root)[0].userData.layer as string;
    setObjectRoles(m.root, layer, [[1, "context"]]);
    setLayerRole(m.root, layer, "context");
    expect(m.report.objectRoles?.[layer]).toBeUndefined();
    expect(layerMeshes(m.root)).toHaveLength(1);
    expect(contextMeshes(m.root)).toHaveLength(1);
    setLayerRole(m.root, layer, "analysis");
    setObjectRoles(m.root, layer, [[0, "context"]]);
    expect(clearObjectRoles(m.root, layer)[0].changes).toEqual([[0, "context"]]);
    expect(contextMeshes(m.root)).toHaveLength(0);
  });

  it("a layer set to context can have analysis objects", () => {
    const m = makeObjects();
    const layer = layerMeshes(m.root)[0].userData.layer as string;
    setLayerRole(m.root, layer, "context");
    setObjectRoles(m.root, layer, [[1, "analysis"]]);
    expect(analysisMeshes(m.root).map((x) => x.userData.triangles)).toEqual([12]);
    expect(contextMeshes(m.root).map((x) => x.userData.triangles)).toEqual([24]);
  });

  it("context objects still cast shadows: all triangles are collected, analysis ones only get cells", () => {
    const m = make();
    const layer = layerMeshes(m.root)[0].userData.layer as string;
    prepareAssignable(m.root);
    setObjectRoles(m.root, layer, [[0, "context"], [1, "context"]]);
    const count = (gs: THREE.BufferGeometry[]) => gs.reduce((n, g) => n + g.getIndex()!.count / 3, 0);
    expect(count(collectWorldGeometries(m.root))).toBe(36); // the shadow BVH sees everything
    expect(count(collectWorldGeometries(m.root, (x) => x.userData.role !== "context"))).toBe(12); // the grid only the analysis box
  });

  it("picks the object under a ray, in world space", () => {
    const m = make();
    prepareAssignable(m.root);
    const layer = layerMeshes(m.root)[0].userData.layer as string;
    m.root.updateMatrixWorld(true);
    const wb = new THREE.Box3().setFromObject(m.root);
    const c = wb.getCenter(new THREE.Vector3());
    // From high above, straight down at the middle of the middle box.
    const hit = pickObject(m.root, new THREE.Ray(new THREE.Vector3(c.x, c.y, wb.max.z + 10), new THREE.Vector3(0, 0, -1)));
    expect(hit?.layer).toBe(layer);
    expect(objectInfo(m.root, layer, hit!.index)).toBeTruthy();
    const left = pickObject(m.root, new THREE.Ray(new THREE.Vector3(wb.min.x + 1, c.y, wb.max.z + 10), new THREE.Vector3(0, 0, -1)));
    const right = pickObject(m.root, new THREE.Ray(new THREE.Vector3(wb.max.x - 1, c.y, wb.max.z + 10), new THREE.Vector3(0, 0, -1)));
    expect(new Set([hit!.index, left!.index, right!.index]).size).toBe(3);
    expect(pickObject(m.root, new THREE.Ray(new THREE.Vector3(wb.max.x + 50, c.y, 20), new THREE.Vector3(0, 0, -1)))).toBeNull();
  });

  it("project roles apply to a freshly imported model and drop what does not fit", () => {
    const m = make();
    const layer = layerMeshes(m.root)[0].userData.layer as string;
    applyProjectRoles(m.root, { [layer]: "analysis" }, { [layer]: { 0: "context", 2: "context", 7: "context" }, nope: { 0: "context" } });
    expect(m.report.objectRoles).toEqual({ [layer]: { 0: "context", 2: "context" } });
    expect(contextMeshes(m.root)).toHaveLength(1);
    expect(contextMeshes(m.root)[0].userData.triangles).toBe(24);
    applyProjectRoles(m.root, undefined, undefined);
    expect(contextMeshes(m.root)).toHaveLength(0);
    expect(layerMeshes(m.root)).toHaveLength(1);
  });
});

describe("example models", () => {
  const dir = join(__dirname, "..", "examples");
  for (const f of readdirSync(dir).filter((n) => /\.obj$/i.test(n))) {
    it(`${f}: objects are found quickly`, () => {
      const mtl = existsSync(join(dir, f.replace(/\.obj$/i, ".mtl"))) ? readFileSync(join(dir, f.replace(/\.obj$/i, ".mtl")), "utf8") : undefined;
      const m = importObj(readFileSync(join(dir, f), "utf8"), f, mtl);
      const t0 = performance.now();
      prepareAssignable(m.root);
      const ms = performance.now() - t0;
      const per = m.report.layers.map((l) => `${l}:${(layerMeshes(m.root).find((x) => x.userData.layer === l)!.userData.objects as unknown[]).length}`);
      console.info(`${f}: ${m.report.triangles} triangles, objects per layer ${per.join(", ")}, ${ms.toFixed(0)} ms`);
      expect(ms).toBeLessThan(1000);
    });
  }
});

describe("review fixes", () => {
  const row = () => importObj(objText([[0, 0, 0, 10, 10, 6], [20, 0, 0, 30, 10, 9], [40, 0, 0, 50, 10, 12]], null), "single.obj");

  it("example 02: the neighbour row is one object per house", () => {
    const dir = join(__dirname, "..", "examples");
    const f = "02_baghdad_courtyard_row_house.obj";
    const m = importObj(readFileSync(join(dir, f), "utf8"), f);
    prepareAssignable(m.root);
    const n = layerMeshes(m.root).find((x) => x.userData.layer === "Context_Neighbours")!;
    expect((n.userData.objects as unknown[]).length).toBe(14); // 14 closed boxes; by shared vertices only it was 9
  });

  it("roles saved in a project land on the same houses after re-opening", async () => {
    const { readShams, writeShams } = await import("../src/project/format");
    const dir = join(__dirname, "..", "examples");
    const f = "02_baghdad_courtyard_row_house.obj";
    const text = readFileSync(join(dir, f), "utf8");
    const a = importObj(text, f);
    setObjectRoles(a.root, "Context_Neighbours", [[3, "analysis"], [7, "analysis"]]);
    const boxOf = (root: THREE.Object3D) => {
      const parts = analysisMeshes(root).filter((x) => x.userData.layer === "Context_Neighbours");
      const b = new THREE.Box3();
      for (const p of parts) b.union(new THREE.Box3().setFromObject(p));
      return [parts.reduce((n, p) => n + (p.userData.triangles as number), 0), b.min.toArray().map((v) => +v.toFixed(3)), b.max.toArray().map((v) => +v.toFixed(3))];
    };
    const before = boxOf(a.root);
    const state = {
      name: "t", created: "", modified: "", site: { id: "baghdad", lat: 33, lon: 44, tz: 3, elevation: 34 }, north: 0,
      moment: { month: 6, day: 21, minutes: 720 }, timeOptions: { clock: "24", base: "local", step: 5, speed: 60 }, display: "shaded",
      showSunPath: true, showShadows: true, camera: { position: [1, 2, 3], target: [0, 0, 0] },
      layerRoles: { ...a.report.layerRoles }, objectRoles: a.report.objectRoles,
    } as never;
    const back = readShams(writeShams(state, new Uint8Array([1]), null)).state;
    const b = importObj(text, f);
    applyProjectRoles(b.root, back.layerRoles, back.objectRoles);
    expect(b.report.objectRoles).toEqual({ Context_Neighbours: { 3: "analysis", 7: "analysis" } });
    expect(boxOf(b.root)).toEqual(before);
    expect(before[0]).toBe(24);
  });

  it("a layer whose object count changed since saving keeps its layer role (indices would hit other houses)", () => {
    const m = row();
    const layer = layerMeshes(m.root)[0].userData.layer as string;
    const dropped = applyProjectRoles(m.root, undefined, { [layer]: { 0: "context" } }, { [layer]: 2 }); // saved with 2 pieces, now 3
    expect(dropped).toEqual([layer]);
    expect(m.report.objectRoles).toEqual({});
    expect(applyProjectRoles(m.root, undefined, { [layer]: { 0: "context" } }, { [layer]: 3 })).toEqual([]);
    expect(m.report.objectRoles).toEqual({ [layer]: { 0: "context" } });
  });

  it("splitting into pieces reorders the index in place (no orphaned GPU buffer)", () => {
    const m = row();
    const mesh = layerMeshes(m.root)[0];
    const attr = mesh.geometry.getIndex()!;
    const v = attr.version;
    prepareAssignable(m.root);
    expect(mesh.geometry.getIndex()).toBe(attr);
    expect(attr.version).toBeGreaterThan(v);
  });

  it("parts free only their own index: the layer's shared vertex buffers stay", () => {
    const m = row();
    const layer = layerMeshes(m.root)[0].userData.layer as string;
    const source = layerMeshes(m.root)[0];
    prepareAssignable(m.root);
    setObjectRoles(m.root, layer, [[1, "context"]]);
    const parts = layerMeshes(m.root);
    expect(parts.every((p) => p.geometry.getAttribute("position") === source.geometry.getAttribute("position"))).toBe(true);
    const disposedWith: string[][] = [];
    for (const p of parts) p.geometry.addEventListener("dispose", () => disposedWith.push(Object.keys(p.geometry.attributes)));
    setObjectRoles(m.root, layer, [[1, null]]); // back to one mesh: the parts are freed
    expect(disposedWith).toEqual([[], []]);
    expect(source.geometry.getAttribute("position")).toBeTruthy();
    expect(layerMeshes(m.root)).toEqual([source]);
  });

  it("edge lines follow their objects, also where objects share corners", () => {
    // Two houses sharing a party wall: edges at the shared corners must not all go to the first house.
    const parsed = parseObjText(objText([[0, 0, 0, 10, 10, 6], [10, 0, 0, 20, 10, 9]], null), "pair.obj");
    parsed.layers[0].objects = [{ id: "a", name: "A", start: 0, count: 36 }, { id: "b", name: "B", start: 36, count: 36 }];
    const m = buildModel(parsed);
    const layer = parsed.layers[0].name;
    const edgesOf = (role: string) => {
      const out: THREE.LineSegments[] = [];
      m.root.traverse((o) => { if (o.userData.isEdges && o.userData.role === role) out.push(o as THREE.LineSegments); });
      return out;
    };
    if (!edgesOf("analysis").length) return; // this import draws no edges
    const bb = layerMeshes(m.root)[0].geometry.boundingBox!;
    const wall = (bb.min.x + bb.max.x) / 2; // the files' x = 10, in the layer's (recentred) coordinates
    setObjectRoles(m.root, layer, [[1, "context"]]);
    const ctx = edgesOf("context")[0].geometry.getAttribute("position");
    const ana = edgesOf("analysis")[0].geometry.getAttribute("position");
    // Context edges are house B's (x >= wall), analysis edges house A's (x <= wall).
    for (let i = 0; i < ctx.count; i += 2) expect(Math.min(ctx.getX(i), ctx.getX(i + 1))).toBeGreaterThanOrEqual(wall - 1e-4);
    for (let i = 0; i < ana.count; i += 2) expect(Math.max(ana.getX(i), ana.getX(i + 1))).toBeLessThanOrEqual(wall + 1e-4);
    // House B's edges on the party wall above house A's roof are B's.
    expect(ctx.count / 2).toBe(11); // 12 box edges; only the bottom edge of the party wall (both ends shared) goes to A
  });

  it("closing a model frees its sources", () => {
    const m = row();
    prepareAssignable(m.root);
    disposeSources(m.root);
    expect((m.root.userData.layerSources as Map<string, unknown>).size).toBe(0);
  });
});

describe("assign tool: undo", () => {
  // Just enough DOM for the tool (tests run in Node).
  const fakeEl = (): any => Object.assign(new EventTarget(), {
    style: {}, hidden: false, className: "", textContent: "", classList: { toggle() {} }, append() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }),
  });
  const g = globalThis as any;
  g.window ??= new EventTarget();
  g.document ??= { createElement: fakeEl };
  g.requestAnimationFrame ??= () => 0;

  const setup = async (keyActive = true) => {
    const { AssignTool } = await import("../src/viewport/assign");
    const parsed = parseObjText(objText([[0, 0, 0, 10, 10, 6], [20, 0, 0, 30, 10, 9], [40, 0, 0, 50, 10, 12]], null), "objects.obj");
    parsed.layers[0].objects = ["a", "b", "c"].map((id, i) => ({ id, name: id, start: i * 36, count: 36 }));
    const m = buildModel(parsed);
    const vp: any = { renderer: { domElement: fakeEl() }, container: fakeEl(), overlayRoot: new THREE.Group(), requestRender() {} };
    let active = keyActive;
    const tool = new AssignTool(vp, { model: () => m, tip: () => "", changed() {}, undoKeyActive: () => active });
    const key = (code: string, ctrl = true) => (tool as any).onKey({ preventDefault() {}, code, ctrlKey: ctrl, metaKey: false, shiftKey: false, altKey: false, target: { tagName: "BODY", closest: () => null } });
    return { tool, m, layer: parsed.layers[0].name, key, setActive: (v: boolean) => (active = v) };
  };

  it("a layer role change drops the clicked objects and one undo brings both back", async () => {
    const { tool, m, layer } = await setup();
    setObjectRoles(m.root, layer, [[1, "context"]]);
    tool.setLayerRole(layer, "context");
    expect(m.report.layerRoles[layer]).toBe("context");
    expect(m.report.objectRoles?.[layer]).toBeUndefined();
    tool.undo();
    expect(m.report.layerRoles[layer]).toBe("analysis");
    expect(m.report.objectRoles?.[layer]).toEqual({ 1: "context" });
    expect(contextMeshes(m.root).map((x) => x.userData.triangles)).toEqual([12]);
  });

  it("Reset is undoable", async () => {
    const { tool, m, layer } = await setup();
    setObjectRoles(m.root, layer, [[0, "context"], [2, "context"]]);
    tool.clearLayer(layer);
    expect(m.report.objectRoles?.[layer]).toBeUndefined();
    tool.undo();
    expect(m.report.objectRoles?.[layer]).toEqual({ 0: "context", 2: "context" });
  });

  it("Group as one building and Split back are undoable; a role click acts on the whole group", async () => {
    const { tool, m, layer } = await setup();
    setObjectRoles(m.root, layer, [[0, "context"]]);
    tool.setActive(true);
    tool.setTarget("select");
    (tool as any).apply([{ layer, index: 0 }, { layer, index: 2 }], false);
    expect(tool.selection.length).toBe(2);
    tool.groupSelection();
    expect(m.report.objectGroups).toEqual([[[layer, 0], [layer, 2]]]);
    expect(m.report.objectRoles?.[layer]).toEqual({ 0: "context", 2: "context" });
    tool.setTarget("analysis");
    (tool as any).apply([{ layer, index: 2 }], false, true); // a click on one member
    expect(m.report.objectRoles?.[layer]).toBeUndefined(); // both back to analysis
    tool.undo();
    expect(m.report.objectRoles?.[layer]).toEqual({ 0: "context", 2: "context" });
    tool.undo(); // the grouping
    expect(m.report.objectGroups).toBeUndefined();
    expect(m.report.objectRoles?.[layer]).toEqual({ 0: "context" });
    tool.setTarget("select");
    (tool as any).apply([{ layer, index: 0 }, { layer, index: 1 }], false);
    tool.groupSelection();
    tool.splitSelection();
    expect(m.report.objectGroups).toBeUndefined();
    tool.undo();
    expect(m.report.objectGroups?.length).toBe(1);
  });

  it("Ctrl+Z only undoes roles while the Model panel is open", async () => {
    const { tool, m, layer, key, setActive } = await setup(false);
    tool.setLayerRole(layer, "context");
    key("KeyZ");
    expect(m.report.layerRoles[layer]).toBe("context"); // e.g. on the Sun Hours panel: nothing happens
    setActive(true);
    key("KeyZ");
    expect(m.report.layerRoles[layer]).toBe("analysis");
    expect(tool.canUndo).toBe(false);
  });
});
