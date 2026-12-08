import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildModel, importObj, layerMeshes } from "../src/import/importer";
import { parseModel, type ParseEnv } from "../src/import/parse";
import { isGlassMaterial } from "../src/import/glass";
import { applyProjectGlass, glassState, glassSummary, glassTriangles, prepareAssignable, setGlassTransmits, setObjectGlass } from "../src/import/objectroles";
import { collectWorldGeometries } from "../src/analysis/context";

const require = createRequire(import.meta.url);
let rhinoP: Promise<unknown> | null = null, ifcP: Promise<unknown> | null = null;
const env: ParseEnv = {
  rhino: () => (rhinoP ??= require("rhino3dm")()) as Promise<never>,
  ifc: () => (ifcP ??= (async () => { const { IfcAPI } = await import("web-ifc"); const api = new IfcAPI(); await api.Init(undefined, true); return api; })()) as Promise<never>,
};

/** Two boxes in one OBJ group: a wall (material Wall) and a pane (material `paneMat`). */
function objWithPane(paneMat: string, mtl: string) {
  const box = (x0: number, x1: number, base: number, mat: string) => {
    const v = [[x0, 0, 0], [x1, 0, 0], [x1, 1, 0], [x0, 1, 0], [x0, 0, 3], [x1, 0, 3], [x1, 1, 3], [x0, 1, 3]];
    const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    return v.map((p) => `v ${p.join(" ")}`).join("\n") + `\nusemtl ${mat}\n` + f.map((t) => `f ${t.map((k) => k + base + 1).join(" ")}`).join("\n") + "\n";
  };
  return importObj("mtllib m.mtl\no House\n" + box(0, 5, 0, "Wall") + box(10, 11, 8, paneMat), "pane.obj", mtl);
}

describe("glass detection", () => {
  it("rules: names (EN/AR), opacity below 0.9, layer names", () => {
    expect(isGlassMaterial({ color: 0, opacity: 1, name: "Glazing_clear" })).toBe(true);
    expect(isGlassMaterial({ color: 0, opacity: 1, name: "زجاج مزدوج" })).toBe(true);
    expect(isGlassMaterial({ color: 0, opacity: 1, name: "Vitrage" })).toBe(true);
    expect(isGlassMaterial({ color: 0, opacity: 0.85, name: "Mat01" })).toBe(true);
    expect(isGlassMaterial({ color: 0, opacity: 0.95, name: "Concrete" })).toBe(false);
    expect(isGlassMaterial({ color: 0, opacity: 1 }, "A-Windows")).toBe(true);
    expect(isGlassMaterial({ color: 0, opacity: 1 }, "شباك")).toBe(true);
    // Opaque window parts are not glass by name; glass in the name still is.
    expect(isGlassMaterial({ color: 0, opacity: 1 }, "A-Window-Frames")).toBe(false);
    expect(isGlassMaterial({ color: 0, opacity: 1, name: "Window sill stone" })).toBe(false);
    expect(isGlassMaterial({ color: 0, opacity: 1, name: "Window frame glass" })).toBe(true);
    expect(isGlassMaterial({ color: 0, opacity: 0.5, name: "Window frame" })).toBe(true); // transparent wins
  });

  it("an OBJ glazing material becomes its own glass part; walls stay solid; glass triangles in world space", () => {
    const m = objWithPane("Glazing", "newmtl Wall\nKd 0.8 0.8 0.8\nnewmtl Glazing\nKd 0.5 0.7 0.9\nd 1\n");
    const meshes = layerMeshes(m.root);
    const glass = meshes.filter((x) => x.userData.glass);
    expect(glass.map((x) => x.userData.triangles)).toEqual([12]);
    expect(meshes.filter((x) => !x.userData.glass).reduce((n, x) => n + (x.userData.triangles as number), 0)).toBe(12);
    const g = glassTriangles(m.root);
    expect(g.count).toBe(12);
    expect(g.transmittance).toBe(0.64); // Honeybee generic_exterior_window_vis_0.64, VT 0.64
    expect(Math.min(...Array.from(g.positions).filter((_, i) => i % 3 === 2))).toBeGreaterThanOrEqual(-1e-6); // world, base on z = 0
    // Opaque by default: glass casts shadows and blocks sun hours.
    expect(glass[0].castShadow).toBe(true);
    expect(collectWorldGeometries(m.root, (x) => !x.userData.letsSunThrough).length).toBe(2);
    setGlassTransmits(m.root, true);
    const g2 = layerMeshes(m.root).filter((x) => x.userData.glass);
    expect(g2[0].castShadow).toBe(false);
    expect(collectWorldGeometries(m.root, (x) => !x.userData.letsSunThrough).length).toBe(1);
  });

  it("transparency alone makes glass; clicking marks and unmarks; marks survive a project round trip", () => {
    const m = objWithPane("Pane", "newmtl Wall\nKd 0.8 0.8 0.8\nnewmtl Pane\nKd 0.5 0.7 0.9\nd 0.4\n");
    prepareAssignable(m.root);
    const layer = m.report.layers[0];
    // One object with two materials: partly glass.
    expect(glassState(m.root, layer, 0).state).toBe("some");
    setObjectGlass(m.root, layer, [[0, false]]);
    expect(glassSummary(m.root)).toEqual({ objects: 0, marked: 0, unmarked: 1 });
    expect(layerMeshes(m.root).some((x) => x.userData.glass)).toBe(false);
    const prev = setObjectGlass(m.root, layer, [[0, true]]);
    expect(glassTriangles(m.root).count).toBe(24);
    setObjectGlass(m.root, layer, prev); // undo
    expect(m.report.objectGlass).toEqual({ [layer]: { 0: false } });
    const saved = JSON.parse(JSON.stringify(m.report.objectGlass));
    const fresh = objWithPane("Pane", "newmtl Wall\nKd 0.8 0.8 0.8\nnewmtl Pane\nKd 0.5 0.7 0.9\nd 0.4\n");
    expect(applyProjectGlass(fresh.root, saved, { [layer]: 1 }, true)).toEqual([]);
    expect(glassTriangles(fresh.root).count).toBe(0);
    expect(fresh.report.glassTransmits).toBe(true);
    expect(applyProjectGlass(fresh.root, saved, { [layer]: 7 })).toEqual([layer]); // objects changed since saving
  });

  it("example models: the Glazing layer is glass", () => {
    const dir = join(__dirname, "..", "examples");
    const f = "03_baghdad_contemporary_shanasheel";
    const m = importObj(readFileSync(join(dir, `${f}.obj`), "utf8"), `${f}.obj`, readFileSync(join(dir, `${f}.mtl`), "utf8"));
    const glassLayers = new Set(layerMeshes(m.root).filter((x) => x.userData.glass).map((x) => x.userData.layer));
    expect([...glassLayers]).toEqual(["Glazing"]);
  });

  it("IFC: IfcWindow and curtain-wall plates are glass, other plates are not", async () => {
    const extra = [
      "#120=IFCWINDOW('GYvctVUKr0kugbFTf53O9L',$,'W1',$,$,#71,#82,$,1000.,1000.,$,$,$);",
      "#121=IFCCURTAINWALL('HYvctVUKr0kugbFTf53O9L',$,'CW',$,$,#71,$,$,$);",
      "#122=IFCPLATE('IYvctVUKr0kugbFTf53O9L',$,'Panel',$,$,#71,#82,$,$);",
      "#123=IFCRELAGGREGATES('JYvctVUKr0kugbFTf53O9L',$,$,$,#121,(#122));",
      "#124=IFCPLATE('KYvctVUKr0kugbFTf53O9L',$,'Steel plate',$,$,#71,#82,$,$);",
      "#125=IFCRELCONTAINEDINSPATIALSTRUCTURE('LYvctVUKr0kugbFTf53O9L',$,$,$,(#120,#121,#124),#50);",
    ].join("\n");
    const text = readFileSync(join(__dirname, "models", "tiny_mm.ifc"), "utf8").replace("ENDSEC;\nEND-ISO", `${extra}\nENDSEC;\nEND-ISO`);
    const parsed = await parseModel({ name: "glass.ifc", bytes: new TextEncoder().encode(text) }, env);
    const glassOf = (id: string) => parsed.layers.flatMap((l) => l.objects.filter((o) => o.id === id).map((o) => {
      const g = l.groups.find((gr) => gr.start <= o.start && o.start < gr.start + gr.count) ?? { materialIndex: 0 };
      return !!l.materials[g.materialIndex]?.glass;
    }));
    expect(glassOf("GYvctVUKr0kugbFTf53O9L")).toEqual([true]);
    expect(glassOf("IYvctVUKr0kugbFTf53O9L")).toEqual([true]);
    expect(glassOf("KYvctVUKr0kugbFTf53O9L")).toEqual([false]);
    expect(glassOf("7YvctVUKr0kugbFTf53O9L")).toEqual([false]); // the wall
    const m = buildModel(parsed);
    expect(glassSummary(m.root).objects).toBe(2);
  });

  it("Rhino: material transparency is read (opacity = 1 - transparency) and makes glass", async () => {
    const rhino = (await env.rhino()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const doc = new rhino.File3dm();
    doc.settings().modelUnitSystem = rhino.UnitSystem.Meters;
    const mat = new rhino.Material();
    mat.name = "Clear";
    mat.transparency = 0.7;
    doc.materials().add(mat);
    const quad = (x: number) => {
      const q = new rhino.Mesh();
      for (const p of [[x, 0, 0], [x + 1, 0, 0], [x + 1, 0, 3], [x, 0, 3]]) q.vertices().add(p[0], p[1], p[2]);
      q.faces().addTriFace(0, 1, 2);
      q.faces().addTriFace(0, 2, 3);
      return q;
    };
    const mesh = quad(0);
    const attrs = new rhino.ObjectAttributes();
    attrs.materialSource = rhino.ObjectMaterialSource.MaterialFromObject;
    attrs.materialIndex = 0;
    doc.objects().addMesh(mesh, attrs);
    doc.objects().addMesh(quad(3), new rhino.ObjectAttributes());
    const bytes = doc.toByteArray();
    doc.delete();
    const parsed = await parseModel({ name: "glass.3dm", bytes }, env);
    const mats = parsed.layers[0].materials;
    const clear = mats.find((x) => x.name === "Clear");
    expect(clear?.opacity).toBeCloseTo(0.3, 5);
    expect(clear?.glass).toBe(true);
    expect(mats.filter((x) => !x.glass).length).toBe(1);
    void THREE;
  });
});
