import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildModel, importObj } from "../src/import/importer";
import { parseModel, type ParseEnv } from "../src/import/parse";
import { setObjectGlass, setObjectRoles } from "../src/import/objectroles";
import {
  applyProjectMaterials, cleanProjectMaterials, clearObjectMaterials, materialsInUse, materialsStamp, materialTriangles, objectMaterial, objectReflectance,
  projectMaterialsState, propertyPerTriangle, setLayerMaterial, setObjectMaterials, triangleMaterial,
} from "../src/materials/scene";
import { projectMaterials, saveCustomMaterial, setProjectMaterials } from "../src/materials/library";
import { LIBRARY_VERSION } from "../src/materials/data";
import { csvReproComments } from "../src/ui/repro";
import { migrate, readShams, SCHEMA_VERSION, writeShams, type ProjectState } from "../src/project/format";
import { tinyIfcWith } from "./ifc-fixture";

let ifcP: Promise<unknown> | null = null;
const env: ParseEnv = {
  rhino: () => Promise.reject(new Error("no rhino")) as Promise<never>,
  ifc: () => (ifcP ??= (async () => { const { IfcAPI } = await import("web-ifc"); const api = new IfcAPI(); await api.Init(undefined, true); return api; })()) as Promise<never>,
};

const box = (x0: number, x1: number, z1: number, base: number, mat: string, d = 1) => {
  const v = [[x0, 0, 0], [x1, 0, 0], [x1, d, 0], [x0, d, 0], [x0, 0, z1], [x1, 0, z1], [x1, d, z1], [x0, d, z1]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return v.map(([x, y, z]) => `v ${x} ${z} ${-y}`).join("\n") + `\nusemtl ${mat}\n` + f.map((t) => `f ${t.map((k) => k + base + 1).join(" ")}`).join("\n") + "\n";
};
/**
 * World boxes (Z up) written as a Y-up OBJ. One OBJ object per box (each becomes a layer with one object): brick wall, glazing pane,
 * unnamed tower, green ground slab. The slab is 4 m deep so the floors and roofs settle the up axis: with every box 1 m deep the
 * row was 6 m tall and 1 m deep, too close to call by area, and the up-axis guess (units.ts, review IMP-5) took the shortest side as up.
 */
function model() {
  const mtl = "newmtl Brick\nKd 0.8 0.7 0.5\nnewmtl Glazing\nKd 0.5 0.7 0.9\nnewmtl Mat5\nKd 0.8 0.8 0.8\nnewmtl Mat9\nKd 0.2 0.6 0.2\n";
  const obj = "mtllib m.mtl\n"
    + "o Wall\n" + box(0, 5, 3, 0, "Brick")
    + "o Pane\n" + box(10, 11, 3, 8, "Glazing")
    + "o Tower\n" + box(20, 24, 6, 16, "Mat5")
    + "o Site\n" + box(-10, 30, 0.05, 24, "Mat9", 4);
  return importObj(obj, "site.obj", mtl);
}

describe("materials on a model", () => {
  it("maps by name, transparency, colour and orientation defaults, and says how", () => {
    const m = model();
    expect(m.report.layers).toEqual(["Wall", "Pane", "Tower", "Site"]);
    expect(objectMaterial(m.root, "Wall", 0)).toMatchObject({ id: "brick-solid", method: "name", mixed: false, matched: "Brick" });
    expect(objectMaterial(m.root, "Pane", 0)).toMatchObject({ id: "generic-window", method: "name" });
    // The unnamed block: walls, roof and (its bottom faces down) soffit by orientation.
    const block = objectMaterial(m.root, "Tower", 0)!;
    expect(block).toMatchObject({ id: "generic-wall", method: "default", mixed: true });
    const ids = new Set<string>();
    for (let t = 0; t < 12; t++) ids.add(triangleMaterial(m.root, "Tower", t)!.id);
    expect([...ids].sort()).toEqual(["generic-roof", "generic-soffit", "generic-wall"]);
    // Green, thin, at the ground: its top is grass by colour; its sides stay generic.
    // "Site" is a context layer by name, so its sides take the generic context material.
    const site = Array.from({ length: 12 }, (_, t) => triangleMaterial(m.root, "Site", t)!);
    expect(site.filter((x) => x.id === "grass" && x.method === "colour")).toHaveLength(2);
    expect(site.filter((x) => x.id === "generic-context")).toHaveLength(10); // sides and the downward bottom
  });

  it("context objects default to the generic context material; a clicked glass mark makes glass", () => {
    const m = model();
    setObjectRoles(m.root, "Tower", [[0, "context"]]);
    expect(objectMaterial(m.root, "Tower", 0)!.id).toBe("generic-context");
    setObjectGlass(m.root, "Wall", [[0, true]]);
    expect(objectMaterial(m.root, "Wall", 0)).toMatchObject({ id: "generic-window", method: "transparency" });
  });

  it("clicked materials beat layer materials beat automatic; undo values come back", () => {
    const m = model();
    expect(setLayerMaterial(m.root, "Wall", "limestone-helan")).toBeNull();
    expect(objectMaterial(m.root, "Wall", 0)).toMatchObject({ id: "limestone-helan", method: "layerSet", mixed: false });
    const prev = setObjectMaterials(m.root, "Wall", [[0, "marble"]]);
    expect(prev).toEqual([[0, null]]);
    expect(objectMaterial(m.root, "Wall", 0)).toMatchObject({ id: "marble", method: "clicked" });
    setObjectMaterials(m.root, "Wall", prev);
    expect(objectMaterial(m.root, "Wall", 0)!.id).toBe("limestone-helan");
    expect(setLayerMaterial(m.root, "Wall", null)).toBe("limestone-helan");
    expect(objectMaterial(m.root, "Wall", 0)!.id).toBe("brick-solid");
    setObjectMaterials(m.root, "Pane", [[0, "glass-double-lowe"]]);
    expect(clearObjectMaterials(m.root)).toEqual([{ layer: "Pane", changes: [[0, "glass-double-lowe"]] }]);
    expect(m.report.objectMaterials).toBeUndefined();
  });

  it("accessors: triangles with materials in world space, properties with stated defaults", () => {
    const m = model();
    const tris = materialTriangles(m.root);
    expect(tris.count).toBe(48);
    expect(tris.palette).toContain("brick-solid");
    const refl = propertyPerTriangle(tris, "visRefl");
    const vt = propertyPerTriangle(tris, "vt");
    const i = tris.material.indexOf(tris.palette.indexOf("brick-solid"));
    expect(refl[i]).toBeCloseTo(0.35, 6); // brick has no sourced visible reflectance: generic wall default
    expect(objectReflectance(m.root, "Wall", 0)).toEqual({ value: 0.35, fromDefault: true });
    expect(vt[tris.material.indexOf(tris.palette.indexOf("generic-window"))]).toBeCloseTo(0.64, 6);
    const use = materialsInUse(m.root);
    expect(use.find((u) => u.id === "grass")!.byMethod.colour).toBeCloseTo(160, 6); // the 40 x 4 m top of the site slab
    expect(use.find((u) => u.id === "brick-solid")!.byMethod.name).toBeGreaterThan(0);
    const stamp = materialsStamp(m.root);
    expect(stamp[0]).toBe(`Material library: Noor ${LIBRARY_VERSION}`);
    expect(stamp.some((l) => l.includes("brick-solid") && l.includes("visRefl=0.35(default)"))).toBe(true);
    const csv = csvReproComments({ sunFormula: "noaa", colourSet: "Noor", glassTransmits: false, materials: stamp });
    expect(csv).toContain(`Material library: Noor ${LIBRARY_VERSION}`);
    expect(csv.some((l) => l.startsWith("Material grass") && l.includes("colour 100 %"))).toBe(true);
  });

  it("project state: saved, validated and applied back; changed object counts drop that layer", () => {
    const m = model();
    setLayerMaterial(m.root, "Wall", "concrete-plain");
    setObjectMaterials(m.root, "Pane", [[0, "glass-double-clear"]]);
    saveCustomMaterial({ id: "custom-lab-brick", names: { en: "Lab brick", ar: "طابوق مختبر" }, category: "masonry", props: { conductivity: { value: 0.61, status: "checked", sources: [{ id: "Lab report 7", where: "Table 2" }] } } });
    const saved = JSON.parse(JSON.stringify(projectMaterialsState(m.root)));
    expect(saved.library).toBe(LIBRARY_VERSION);
    expect(saved.objectCounts.Pane).toBe(1);
    const clean = cleanProjectMaterials(saved)!;
    setProjectMaterials([]);
    const m2 = model();
    expect(applyProjectMaterials(m2.root, clean)).toEqual({ dropped: [], unknown: [] });
    expect(objectMaterial(m2.root, "Pane", 0)!.id).toBe("glass-double-clear");
    expect(objectMaterial(m2.root, "Wall", 0)!.id).toBe("concrete-plain");
    expect(projectMaterials().map((x) => x.id)).toEqual(["custom-lab-brick"]);
    const r2 = applyProjectMaterials(model().root, { ...clean, objectCounts: { Pane: 9 } });
    expect(r2.dropped).toEqual(["Pane"]);
    expect(cleanProjectMaterials({ library: "x", layers: { a: "Bad Id!" }, objects: { a: { "-1": "brick-solid" } } })).toEqual({ library: "x" });
    setProjectMaterials([]);
  });
});

describe("IFC materials", () => {
  it("reads IfcMaterialLayerSetUsage and IfcMaterial and maps them", async () => {
    const extra = [
      "#120=IFCMATERIAL('Cement plaster',$,$);",
      "#121=IFCMATERIAL('Brick, common',$,$);",
      "#122=IFCMATERIALLAYER(#120,20.,$,$,$,$,$);",
      "#123=IFCMATERIALLAYER(#121,240.,$,$,$,$,$);",
      "#124=IFCMATERIALLAYERSET((#122,#123),'Brick wall',$);",
      "#125=IFCMATERIALLAYERSETUSAGE(#124,.AXIS2.,.POSITIVE.,0.,$);",
      "#126=IFCRELASSOCIATESMATERIAL('GYvctVUKr0kugbFTf53O9L',$,$,$,(#70),#125);",
      "#127=IFCMATERIAL('Concrete',$,$);",
      "#128=IFCRELASSOCIATESMATERIAL('HYvctVUKr0kugbFTf53O9L',$,$,$,(#80),#127);",
    ].join("\n");
    const text = tinyIfcWith(extra);
    const parsed = await parseModel({ name: "mat.ifc", bytes: new TextEncoder().encode(text) }, env);
    const wallLayer = parsed.layers.find((l) => l.name.endsWith("IfcWall"))!;
    expect(wallLayer.materials[0].ifcMaterials).toEqual(["Cement plaster", "Brick, common"]);
    const m = buildModel(parsed);
    expect(objectMaterial(m.root, "Ground Floor / IfcWall", 0)).toMatchObject({ id: "plaster-cement", method: "ifc", matched: "Cement plaster" });
    expect(objectMaterial(m.root, "Ground Floor / IfcSlab", 0)).toMatchObject({ id: "concrete-reinforced", method: "ifc" });
  });
});

describe("project file schema v4", () => {
  const base = (): ProjectState => ({
    name: "P", created: "2026-12-01T10:00:00.000Z", modified: "2026-12-01T10:00:00.000Z",
    site: { id: "baghdad", lat: 33.3, lon: 44.4, tz: 3, elevation: 34 }, north: 0,
    moment: { month: 6, day: 21, minutes: 720 }, timeOptions: { clock: "24", base: "local", step: 5, speed: 60 },
    display: "shaded", showSunPath: true, showShadows: true, camera: { position: [1, 2, 3], target: [0, 0, 0], ortho: false, zoom: 1 },
  });
  it("round-trips the materials block", () => {
    const s = { ...base(), materials: { library: LIBRARY_VERSION, layers: { Walls: "brick-solid" }, objects: { Walls: { "3": "marble" } }, objectCounts: { Walls: 5 } } };
    const r = readShams(writeShams(s, null, null));
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(4);
    expect(r.state.materials).toEqual(s.materials);
  });
  it("older files (v3) open without materials", () => {
    const old = { ...base(), schemaVersion: 3, appVersion: "0.1.0", objectGlass: { L: { "0": true } } };
    const st = migrate(old);
    expect(st.materials).toBeUndefined();
    expect(st.objectGlass).toEqual({ L: { "0": true } });
  });
});
