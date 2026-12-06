import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { cleanObjectRoles, connectedComponents, countOverrides, orderByComponent, resolveRole } from "../src/import/roles";
import { collectWorldGeometries } from "../src/analysis/context";
import { parseObjText } from "../src/import/pipeline";
import {
  analysisMeshes, applyProjectRoles, buildModel, clearObjectRoles, contextMeshes, importObj, layerMeshes, objectInfo, overrideCounts, pickObject,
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
    const r = connectedComponents(pos, idx);
    // c shares no vertex index with a, but its corners sit at the same positions: welded -> one piece with a.
    expect(r.count).toBe(2);
    expect(r.ofTriangle[0]).toBe(r.ofTriangle[24]);
    expect(r.ofTriangle[0]).not.toBe(r.ofTriangle[12]);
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
  it("handles 50 000 triangles in well under a second", () => {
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
