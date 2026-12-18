import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { fbxProperty } from "../src/import/formats";
import { IFC, ifcLayerName, ifcUnits, yUpToZUp } from "../src/import/ifc";
import {
  analysisMeshes, buildModel, contextMeshes, importObj, layerMeshes, objectAtFace, setLayerRole, type ImportedModel,
} from "../src/import/importer";
import { parseModel, type ParseEnv } from "../src/import/parse";
import { parseObjText } from "../src/import/pipeline";
import { removeDegenerate } from "../src/import/parts";
import { defaultRole, ImportError, type ParsedModel } from "../src/import/types";
import { detectUpAxis, guessUnitsFromStats } from "../src/import/units";
import { tinyIfc, tinyIfcWith } from "./ifc-fixture";

const MODELS = join(__dirname, "models");
const EXAMPLES = join(__dirname, "..", "examples");
const require = createRequire(import.meta.url);

let rhinoP: Promise<unknown> | null = null;
let ifcP: Promise<unknown> | null = null;
const env: ParseEnv = {
  rhino: () => (rhinoP ??= require("rhino3dm")()) as Promise<never>,
  ifc: () =>
    (ifcP ??= (async () => {
      const { IfcAPI } = await import("web-ifc");
      const api = new IfcAPI();
      await api.Init(undefined, true);
      return api;
    })()) as Promise<never>,
};

async function load(name: string, dir = MODELS, companions?: Record<string, string>): Promise<ImportedModel & { parsed: ParsedModel }> {
  const bytes = new Uint8Array(readFileSync(join(dir, name)));
  const parsed = await parseModel({ name, bytes, companions }, env);
  return { ...buildModel(parsed), parsed };
}
const size = (m: ImportedModel) => m.report.size.map((v) => Math.round(v * 1000) / 1000);
function worldBox(m: ImportedModel) {
  m.root.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(m.root);
}
async function rejects(p: Promise<unknown>, code: string) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ImportError);
    expect((e as ImportError).code).toBe(code);
    return e as ImportError;
  }
  throw new Error(`expected ImportError ${code}`);
}

describe("formats: units, axis, size", () => {
  it("OBJ + MTL (mm, Y-up): units guessed, axis detected, layers merged, MTL colours, degenerate faces removed", async () => {
    const m = await load("house_mm_yup.obj", MODELS, { "house_mm_yup.mtl": readFileSync(join(MODELS, "house_mm_yup.mtl"), "utf8") });
    const r = m.report;
    expect(r.format).toBe("obj");
    expect(r.units).toBe("mm");
    expect(r.unitsGuessed).toBe(true);
    expect(r.upAxis).toBe("y");
    expect(size(m)).toEqual([30, 30, 6.2]);
    expect(r.layers.sort()).toEqual(["Building", "Context_Ground", "Trees"]);
    expect(r.layerRoles).toEqual({ Building: "analysis", Context_Ground: "context", Trees: "context" });
    expect(r.degenerateRemoved).toBe(2);
    // One mesh + one edges object per layer, the two "Building" objects merged.
    expect(layerMeshes(m.root)).toHaveLength(3);
    const building = layerMeshes(m.root).find((x) => x.userData.layer === "Building")!;
    expect(building.userData.objects).toHaveLength(1);
    expect(building.userData.sourceMaterial).toMatchObject({ color: 0xece7dc, opacity: 1 });
    const trees = layerMeshes(m.root).find((x) => x.userData.layer === "Trees")!;
    expect(trees.userData.sourceMaterial.opacity).toBeCloseTo(0.75);
    let edges = 0;
    m.root.traverse((o) => {
      if (o.userData.isEdges) {
        edges++;
        expect(o.userData.role).toBe(r.layerRoles[o.userData.layer]);
      }
    });
    expect(edges).toBe(3);
    // Base on z = 0 in world (metres, Z-up).
    const b = worldBox(m);
    expect(b.min.z).toBeCloseTo(0, 6);
    expect(b.max.z).toBeCloseTo(6.2, 4);
  });

  it("OBJ via the synchronous path keeps working (used by other tests)", () => {
    const m = importObj(readFileSync(join(MODELS, "courtyard_house_mm_yup.obj"), "utf8"), "courtyard.obj");
    expect(m.report.units).toBe("mm");
    expect(m.report.upAxis).toBe("y");
    expect(m.report.triangles).toBeGreaterThan(0);
  });

  it("ASCII STL (m, Z-up): one layer per solid, 'site' is context", async () => {
    const m = await load("block_m_zup.stl");
    expect(m.report.units).toBe("m");
    expect(m.report.upAxis).toBe("z");
    expect(m.report.upAxisGuessed).toBe(true);
    expect(size(m)).toEqual([30, 30, 6.2]);
    expect(m.report.layerRoles).toEqual({ building: "analysis", site: "context" });
  });

  it("PLY (m, Z-up)", async () => {
    const m = await load("block_m_zup.ply");
    expect(m.report.units).toBe("m");
    expect(m.report.upAxis).toBe("z");
    expect(size(m)).toEqual([30, 30, 6.2]);
  });

  it("glTF (metres, Y-up by definition): far node translation keeps half-metre detail; material kept", async () => {
    const m = await load("tower_m.gltf");
    const r = m.report;
    expect(r.format).toBe("gltf");
    expect([r.units, r.unitsGuessed, r.upAxis, r.upAxisGuessed]).toEqual(["m", false, "y", false]);
    // Box is 2 (x) x 4 (y-up) x 3 (z) in glTF: 2 east, 3 north, 4 up.
    expect(size(m)).toEqual([2, 3, 4]);
    expect(r.sourceOrigin[0]).toBeCloseTo(1000001.5, 6);
    expect(r.sourceOrigin[2]).toBeCloseTo(-2000001.75, 6);
    const mesh = layerMeshes(m.root)[0];
    expect(mesh.userData.layer).toBe("Tower");
    expect(mesh.userData.sourceMaterial).toMatchObject({ color: 0xff0000, opacity: 0.5, roughness: 0.25, metalness: 0 });
    // Raw coordinates are centred: exactly ±1 / ±1.5 / ±2.
    const pos = mesh.geometry.getAttribute("position");
    const xs = new Set<number>();
    for (let i = 0; i < pos.count; i++) xs.add(pos.getX(i));
    expect([...xs].sort((a, b) => a - b)).toEqual([-1, 1]);
  });

  it("Collada (SketchUp-style: inches, Z-up from <unit> and <up_axis>)", async () => {
    const m = await load("shed_in_zup.dae");
    const r = m.report;
    expect([r.units, r.unitsGuessed, r.upAxis, r.upAxisGuessed]).toEqual(["in", false, "z", false]);
    expect(r.size[0]).toBeCloseTo(120 * 0.0254, 6);
    expect(r.size[1]).toBeCloseTo(240 * 0.0254, 6);
    expect(r.size[2]).toBeCloseTo(96 * 0.0254, 6);
    expect(r.layers).toEqual(["Shed"]);
    const mat = layerMeshes(m.root)[0].userData.sourceMaterial;
    expect(mat.name).toBe("wall");
  });

  it("3DM (mm): block instances expanded, a planar Brep without render mesh meshed, layers and roles", async () => {
    const m = await load("rooms_block_mm.3dm");
    const r = m.report;
    expect([r.units, r.unitsGuessed, r.upAxis]).toEqual(["mm", false, "z"]);
    expect(size(m)).toEqual([20, 10, 3.2]);
    expect(r.skippedNoMesh).toBe(0); // the box Brep saved without a render mesh is meshed from its faces (review IMP-14)
    expect(r.layerRoles).toEqual({ Building: "analysis", Context: "context" });
    // Two block instances of 12 triangles each and the 12-triangle Brep, merged in one Building mesh with three object ranges.
    const b = layerMeshes(m.root).find((x) => x.userData.layer === "Building")!;
    expect(b.userData.triangles).toBe(36);
    expect(b.userData.objects).toHaveLength(3);
    expect(objectAtFace(b, 13)!.id).toBe(b.userData.objects[1].id);
    expect(b.userData.sourceMaterial.color).toBe(0xece7dc);
  });

  it("IFC (mm project units, Z-up): storey/class layers, IfcSpace skipped", async () => {
    const m = await load("tiny_mm.ifc");
    const r = m.report;
    expect([r.units, r.unitsGuessed, r.upAxis]).toEqual(["mm", false, "z"]);
    expect(size(m)).toEqual([5, 4, 3]);
    expect(r.layers.sort()).toEqual(["Ground Floor / IfcSlab", "Ground Floor / IfcWall"]);
    // web-ifc already leaves IfcSpace/IfcOpeningElement out; our filter is a second guard.
    const wall = layerMeshes(m.root).find((x) => x.userData.layer.endsWith("IfcWall"))!;
    expect(wall.userData.objects[0].id).toBe("7YvctVUKr0kugbFTf53O9L");
  });

  it("IFC envelope filter: furniture and services left out and counted, roof tanks kept; option brings them back", async () => {
    const extra = [
      "#110=IFCFURNITURE('BYvctVUKr0kugbFTf53O9L',$,'Chair',$,$,#71,#82,$,$);",
      "#111=IFCFLOWTERMINAL('CYvctVUKr0kugbFTf53O9L',$,'Lamp',$,$,#71,#82,$);",
      "#112=IFCFURNITURE('DYvctVUKr0kugbFTf53O9L',$,'Desk',$,$,#71,#82,$,$);",
      "#113=IFCTANK('EYvctVUKr0kugbFTf53O9L',$,'Roof tank',$,$,#71,#82,$,$);",
      "#114=IFCRELCONTAINEDINSPATIALSTRUCTURE('FYvctVUKr0kugbFTf53O9L',$,$,$,(#110,#111,#112,#113),#50);",
    ].join("\n");
    const text = tinyIfcWith(extra);
    const bytes = new TextEncoder().encode(text);
    const a = await parseModel({ name: "clutter.ifc", bytes }, env);
    expect(a.report.layers.sort()).toEqual(["Ground Floor / IfcSlab", "Ground Floor / IfcTank", "Ground Floor / IfcWall"]);
    expect(a.report.excluded).toEqual({ IfcFurniture: 2, IfcFlowTerminal: 1 });
    const b = await parseModel({ name: "clutter.ifc", bytes }, env, undefined, { ifcIncludeServices: true });
    expect(b.report.layers.length).toBe(5);
    expect(b.report.excluded).toBeUndefined();
    expect(b.report.options).toEqual({ ifcIncludeServices: true });
  });

  it("IFC georeferenced far away (3.7e9 mm) keeps 0.5 mm offsets", async () => {
    const text = tinyIfc([
      "#31=IFCLOCALPLACEMENT($,#21);",
      "#31=IFCLOCALPLACEMENT($,#32);\n#32=IFCAXIS2PLACEMENT3D(#33,$,$);\n#33=IFCCARTESIANPOINT((3700000000.5,1200000000.,0.));",
    ]);
    const parsed = await parseModel({ name: "far.ifc", bytes: new TextEncoder().encode(text) }, env);
    const m = buildModel(parsed);
    expect(size(m)).toEqual([5, 4, 3]);
    expect(m.report.sourceOrigin[0]).toBeGreaterThan(3.69e9);
  });
});

describe("precision", () => {
  it("OBJ with UTM-like mm coordinates (~3.7e9) keeps 1 mm detail", () => {
    const X = 3_712_345_678, Y = 1_234_567_890;
    // A 10 m building with a 1 mm step in one face.
    const v = [[0, 0, 0], [10000, 0, 0], [10000, 0, 3000], [0, 0, 3000], [0, 1, 0], [10000, 1, 0], [10000, 1, 3000]];
    let s = "";
    for (const [x, y, z] of v) s += `v ${X + x} ${z} ${-(Y + y)}\n`; // Y-up OBJ
    s += "f 1 2 3\nf 1 3 4\nf 5 6 7\n";
    const m = importObj(s, "far.obj");
    expect(m.report.sourceOrigin[0]).toBeGreaterThan(3.7e9);
    const pos = (layerMeshes(m.root)[0].geometry.getAttribute("position").array as Float32Array);
    // In file units (mm) relative to the subtracted origin: the 1 mm step survives exactly.
    const zs = new Set<number>();
    for (let i = 2; i < pos.length; i += 3) zs.add(Math.round(pos[i] * 1000) / 1000);
    const sorted = [...zs].sort((a, b) => a - b);
    expect(sorted).toHaveLength(2);
    expect(sorted[1] - sorted[0]).toBeCloseTo(1, 6);
  });

  it("3DM mesh with double-precision vertices far from the origin keeps 1 mm detail", async () => {
    const rhino = (await env.rhino()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const doc = new rhino.File3dm();
    doc.settings().modelUnitSystem = rhino.UnitSystem.Millimeters;
    const mesh = new rhino.Mesh();
    const X = 3_712_345_678, Y = 1_234_567_890;
    const pts = [[X, Y, 0], [X + 10000, Y, 0], [X + 10000, Y + 1, 3000], [X, Y + 1, 3000]];
    for (const p of pts) mesh.vertices().add(0, 0, 0);
    pts.forEach((p, i) => mesh.vertices().setPoint3dAt(i, p));
    mesh.faces().addTriFace(0, 1, 2);
    mesh.faces().addTriFace(0, 2, 3);
    doc.objects().addMesh(mesh, new rhino.ObjectAttributes());
    const bytes = doc.toByteArray();
    doc.delete();
    const parsed = await parseModel({ name: "far.3dm", bytes }, env);
    const pos = parsed.layers[0].position;
    const ys = new Set<number>();
    for (let i = 1; i < pos.length; i += 3) ys.add(Math.round(pos[i] * 1000) / 1000);
    const sorted = [...ys].sort((a, b) => a - b);
    expect(sorted[1] - sorted[0]).toBeCloseTo(1, 3);
  });
});

describe("errors", () => {
  it("empty files and geometry-less files give a clear error", async () => {
    await rejects(parseModel({ name: "empty.obj", bytes: new Uint8Array(0) }, env), "empty");
    await rejects(parseModel({ name: "lines.obj", bytes: new TextEncoder().encode("v 0 0 0\nv 1 0 0\nl 1 2\n") }, env), "noGeometry");
    await rejects(parseModel({ name: "solid.stl", bytes: new TextEncoder().encode("solid x\nendsolid x\n") }, env), "noGeometry");
  });

  it("3DM with only unmeshed curved Breps says how to fix it", async () => {
    const rhino = (await env.rhino()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const doc = new rhino.File3dm();
    doc.objects().addBrep(rhino.Brep.createFromSphere(new rhino.Sphere([0, 0, 0], 1)), new rhino.ObjectAttributes());
    const bytes = doc.toByteArray();
    doc.delete();
    const e = await rejects(parseModel({ name: "small.3dm", bytes }, env), "noMesh");
    expect(e.params.n).toBe(1);
  });

  it("SketchUp, DWG and unknown files are refused with a hint", async () => {
    await rejects(parseModel({ name: "a.skp", bytes: new Uint8Array(4) }, env), "skp");
    await rejects(parseModel({ name: "Untitled.blend", bytes: new Uint8Array(4) }, env), "blend");
    await rejects(parseModel({ name: "a.dwg", bytes: new Uint8Array(4) }, env), "dwg");
    await rejects(parseModel({ name: "a.xyz", bytes: new Uint8Array(4) }, env), "unsupported");
  });

  it("glTF with external buffers asks for a .glb", async () => {
    const json = JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "model.bin", byteLength: 4 }] });
    await rejects(parseModel({ name: "a.gltf", bytes: new TextEncoder().encode(json) }, env), "gltfExternal");
  });
});

describe("helpers", () => {
  it("removeDegenerate works on non-indexed geometry", () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, /* collinear */ 0, 0, 0, 1, 0, 0, 2, 0, 0, /* repeated */ 3, 3, 3, 3, 3, 3, 4, 4, 4], 3));
    expect(removeDegenerate(g)).toBe(2);
    expect(g.getAttribute("position").count).toBe(3);
  });

  it("unit guess: metres site plans stay metres; mm vs cm decided by feature size", () => {
    expect(guessUnitsFromStats({ size: [900, 700, 25], up: "z", feature: 0.2 })).toBe("m"); // old rule said cm
    expect(guessUnitsFromStats({ size: [12000, 10000, 3000], up: "z", feature: 200 })).toBe("mm");
    expect(guessUnitsFromStats({ size: [1200, 1000, 3000], up: "z", feature: 20 })).toBe("cm");
    expect(guessUnitsFromStats({ size: [40, 7, 30], up: "y", feature: 0.3 })).toBe("m");
    expect(guessUnitsFromStats({ size: [800, 600, 0], up: "z", feature: 5 })).toBe("m"); // flat site plan
  });

  it("up-axis detection: houses and towers, ambiguous cubes fall back", () => {
    expect(detectUpAxis([168, 140, 840], "y")).toEqual({ up: "z", ambiguous: false }); // house, Z-up
    expect(detectUpAxis([168, 840, 140], "z")).toEqual({ up: "y", ambiguous: false }); // house, Y-up
    expect(detectUpAxis([18000, 18000, 1800], "y")).toEqual({ up: "z", ambiguous: false }); // tower
    expect(detectUpAxis([100, 100, 100], "y")).toEqual({ up: "y", ambiguous: true });
  });

  it("up-axis detection: too close to call by area, the model's proportions decide (review IMP-5)", () => {
    // Facing areas and file-axis sizes of the IFC-derived OBJs (metres, Z up): the old rule fell back to Y and laid them on their side.
    expect(detectUpAxis([1911, 1388, 3298], "y", [9.28, 26.57, 10.55])).toEqual({ up: "z", ambiguous: true, bySize: true }); // Revit duplex
    expect(detectUpAxis([22084, 23520, 22172], "y", [53.15, 66.1, 14.75])).toEqual({ up: "z", ambiguous: true, bySize: true }); // Revit clinic
    expect(detectUpAxis([11134, 12718, 15373], "y", [79.02, 34.91, 11.12])).toEqual({ up: "z", ambiguous: true, bySize: true }); // Smiley West
    // A Y-up model lower along Y; a decisive area still wins over the proportions; no clear proportion: the format's axis.
    expect(detectUpAxis([1911, 3298, 1388], "z", [9.28, 10.55, 26.57])).toEqual({ up: "y", ambiguous: true, bySize: true });
    expect(detectUpAxis([18000, 18000, 1800], "y", [20, 20, 60])).toEqual({ up: "z", ambiguous: false });
    expect(detectUpAxis([100, 100, 100], "y", [10, 12, 11])).toEqual({ up: "y", ambiguous: true });
  });

  it("an ambiguous OBJ box stands on its shortest side and says so (review IMP-5)", () => {
    // Faces: X 100 m², Y 70 m², Z 150 m² per side; too close to call by area. 10.2 × 14.6 × 6.8 m: Z is the shortest.
    const x = Math.sqrt(105), y = 150 / x, z = 70 / x;
    const v = [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0], [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]];
    const f = [[1, 3, 2], [1, 4, 3], [5, 6, 7], [5, 7, 8], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 4, 8], [3, 8, 7], [4, 1, 5], [4, 5, 8]];
    const obj = "o Box\n" + v.map((p) => `v ${p.join(" ")}`).join("\n") + "\n" + f.map((t) => `f ${t.join(" ")}`).join("\n") + "\n";
    const { report } = parseObjText(obj, "box.obj");
    expect(report.upAxis).toBe("z");
    expect(report.upAxisGuessed).toBe(true);
    expect(report.warnings).toContain("axisBySize");
    expect(report.warnings).not.toContain("axisAmbiguous");
  });

  it("default roles", () => {
    for (const n of ["Context::Neighbours", "Trees", "existing", "Site", "TERRAIN", "محيط"]) expect(defaultRole(n)).toBe("context");
    for (const n of ["Building", "Glazing", "Shading", "Ground Floor / IfcWall"]) expect(defaultRole(n)).toBe("analysis");
  });

  it("setLayerRole updates meshes, edges and the report, and fires rolechange", () => {
    const m = importObj(readFileSync(join(MODELS, "house_mm_yup.obj"), "utf8"), "house.obj");
    let fired = 0;
    m.root.addEventListener("rolechange" as never, () => fired++);
    expect(analysisMeshes(m.root).map((x) => x.userData.layer)).toEqual(["Building"]);
    setLayerRole(m.root, "Building", "context");
    expect(fired).toBe(1);
    expect(m.report.layerRoles.Building).toBe("context");
    expect(analysisMeshes(m.root)).toHaveLength(0);
    expect(contextMeshes(m.root)).toHaveLength(3);
    m.root.traverse((o) => {
      if (o.userData.isEdges && o.userData.layer === "Building") expect(o.userData.role).toBe("context");
    });
  });

  it("FBX GlobalSettings reader (ASCII and binary property records)", () => {
    const ascii = new TextEncoder().encode('; FBX 7.4.0 project file\nGlobalSettings:  {\n P: "UpAxis", "int", "Integer", "",2\n P: "UnitScaleFactor", "double", "Number", "",0.1\n}');
    expect(fbxProperty(ascii, "UpAxis")).toBe(2);
    expect(fbxProperty(ascii, "UnitScaleFactor")).toBe(0.1);
    // Binary: header + one P record's properties: S"UnitScaleFactor" S"double" S"Number" S"" D100
    const enc = new TextEncoder();
    const parts: number[] = [...enc.encode("Kaydara FBX Binary  \0"), 0x1a, 0, 0xe8, 0x1c, 0, 0];
    const str = (s: string) => {
      const b = enc.encode(s);
      parts.push(0x53, b.length & 255, 0, 0, 0, ...b);
    };
    str("UnitScaleFactor");
    str("double");
    str("Number");
    str("");
    const d = new DataView(new ArrayBuffer(8));
    d.setFloat64(0, 100, true);
    parts.push(0x44, ...new Uint8Array(d.buffer));
    expect(fbxProperty(new Uint8Array(parts), "UnitScaleFactor")).toBe(100);
  });

  it("IFC mapping helpers", async () => {
    const W = await import("web-ifc");
    expect([IFC.SPACE, IFC.OPENING, IFC.SIUNIT, IFC.CONVERSIONUNIT, IFC.REL_CONTAINED, IFC.REL_AGGREGATES]).toEqual([
      W.IFCSPACE, W.IFCOPENINGELEMENT, W.IFCSIUNIT, W.IFCCONVERSIONBASEDUNIT, W.IFCRELCONTAINEDINSPATIALSTRUCTURE, W.IFCRELAGGREGATES,
    ]);
    expect(ifcLayerName("Level 1", "IfcWall")).toBe("Level 1 / IfcWall");
    expect(ifcLayerName(null, "IfcSite")).toBe("IfcSite");
    expect(ifcUnits({ prefix: "MILLI" })).toBe("mm");
    expect(ifcUnits({ prefix: null })).toBe("m");
    expect(ifcUnits(null, "FOOT")).toBe("ft");
    // web-ifc's Z-up -> Y-up rotation plus a translation (5, 6, 7) in Y-up becomes identity + (5, -7, 6).
    const m = yUpToZUp([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 5, 6, 7, 1]);
    expect(new THREE.Vector3(1, 2, 3).applyMatrix4(new THREE.Matrix4().fromArray(m)).toArray()).toEqual([6, -5, 9]);
  });
});

describe("example Baghdad houses (examples/)", () => {
  const names = ["01_baghdad_detached_villa", "02_baghdad_courtyard_row_house", "03_baghdad_contemporary_shanasheel"];
  const expectRoles = (roles: Record<string, string>) => {
    for (const [layer, role] of Object.entries(roles)) {
      const ctx = /context|trees/i.test(layer);
      expect(role, layer).toBe(ctx ? "context" : "analysis");
    }
  };
  for (const n of names) {
    it(`${n}: 3DM and OBJ agree (metres, size, layers, roles)`, async () => {
      const a = await load(`${n}.3dm`, EXAMPLES);
      const b = await load(`${n}.obj`, EXAMPLES, { [`${n}.mtl`]: readFileSync(join(EXAMPLES, `${n}.mtl`), "utf8") });
      expect([a.report.units, a.report.upAxis]).toEqual(["m", "z"]);
      expect([b.report.units, b.report.upAxis]).toEqual(["m", "y"]);
      expect(a.report.skippedNoMesh).toBe(0);
      for (let k = 0; k < 3; k++) expect(b.report.size[k]).toBeCloseTo(a.report.size[k], 2);
      expect(a.report.size[2]).toBeGreaterThan(7);
      expect(a.report.size[2]).toBeLessThan(15);
      expect(a.report.layers.length).toBe(7);
      expect(b.report.layers.length).toBe(7);
      expectRoles(a.report.layerRoles);
      expectRoles(b.report.layerRoles);
      // MTL colours reach the meshes; glazing is half transparent.
      const glazing = layerMeshes(b.root).find((x) => x.userData.layer === "Glazing")!;
      expect(glazing.userData.sourceMaterial).toMatchObject({ opacity: 0.5 });
      // Same tree meshes in both files (the Brep render meshes differ from the OBJ export's meshing).
      expect(a.report.layerTriangles.Trees).toBe(b.report.layerTriangles.Trees);
    });
  }
});

describe("model hash with companion files", () => {
  const obj = "mtllib a.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl red\nf 1 2 3\n";
  const mtl = "newmtl red\nKd 1 0 0\n";
  it("keeps the model file's own SHA-256 and adds a combined one when the .mtl is opened with it", async () => {
    const bytes = new TextEncoder().encode(obj);
    const alone = await parseModel({ name: "m.obj", bytes }, env);
    const withMtl = await parseModel({ name: "m.obj", bytes, companions: { "a.mtl": mtl }, companionBytes: { "a.mtl": new TextEncoder().encode(mtl) } }, env);
    const main = createHash("sha256").update(bytes).digest("hex");
    expect(alone.report.sha256).toBe(main);
    expect(alone.report.sha256Combined).toBeUndefined();
    expect(withMtl.report.sha256).toBe(main); // backward compatible: saved projects and old exports still match
    const mtlHash = createHash("sha256").update(mtl).digest("hex");
    expect(withMtl.report.sha256Combined).toBe(createHash("sha256").update(`m.obj\t${main}\na.mtl\t${mtlHash}\n`).digest("hex"));
    expect(withMtl.report.companionFiles).toEqual(["a.mtl"]);
    // A changed .mtl changes the combined hash only.
    const other = await parseModel({ name: "m.obj", bytes, companions: { "a.mtl": mtl + "d 0.5\n" } }, env);
    expect(other.report.sha256).toBe(main);
    expect(other.report.sha256Combined).not.toBe(withMtl.report.sha256Combined);
  });

});
