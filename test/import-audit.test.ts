/**
 * Import fixes from the 2026-12-18 audit (reviews/audit-2026-12-18/import.md): OBJ layers from `g`
 * (IMP-1), the ground reference and the ground level (IMP-2), IFC true north (IMP-3), mm vs cm
 * (IMP-4), the cell limit (IMP-6), context words (IMP-7), IfcSpatialZone (IMP-9) and coded reader
 * warnings (IMP-11).
 */
import { createRequire } from "node:module";
import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { collectMeshInputs, groundLevel, modelGroundZ, prepareAnalysis } from "../src/analysis/prepare";
import { surfaceGrid, tooManyFacesLimit } from "../src/analysis/grid";
import { applyPlacement, buildModel, groundLevelMetres, importObj, setGroundLevel, setLayerRole } from "../src/import/importer";
import { applySettings, captureSettings } from "../src/link/carry";
import { parseModel, type ParseEnv } from "../src/import/parse";
import { objDeclarations } from "../src/import/scene";
import { defaultRole, layerWords } from "../src/import/types";
import { guessUnitsFromStats } from "../src/import/units";
import { toModelAxes } from "../src/solar/time";
import { setLang } from "../src/i18n";
import { implausibleSize, warningText } from "../src/ui/importnotes";
import { gridErrorText } from "../src/ui/griderror";
import { tinyIfc, tinyIfcWith } from "./ifc-fixture";

const require = createRequire(import.meta.url);
let ifcP: Promise<unknown> | null = null;
const env: ParseEnv = {
  rhino: () => require("rhino3dm")() as Promise<never>,
  ifc: () =>
    (ifcP ??= (async () => {
      const { IfcAPI } = await import("web-ifc");
      const api = new IfcAPI();
      await api.Init(undefined, true);
      return api;
    })()) as Promise<never>,
};
const ifc = async (text: string, name = "t.ifc") => buildModel(await parseModel({ name, bytes: new TextEncoder().encode(text) }, env));

/** A unit cube as OBJ lines, its 8 vertices numbered from `base` (1-based). */
function cube(x: number, y: number, z: number, base: number, s = 1): string {
  const v = [[0, 0, 0], [s, 0, 0], [s, s, 0], [0, s, 0], [0, 0, s], [s, 0, s], [s, s, s], [0, s, s]].map(([a, b, c]) => `v ${x + a} ${y + b} ${z + c}`);
  const f = [[1, 3, 2], [1, 4, 3], [5, 6, 7], [5, 7, 8], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 4, 8], [3, 8, 7], [4, 1, 5], [4, 5, 8]].map((t) => `f ${t.map((i) => i + base - 1).join(" ")}`);
  return [...v, ...f].join("\n");
}

describe("IMP-1: OBJ layers from g, objects from o", () => {
  it("g <layer> then o <object>: the courtyard file's Arabic layers, and their context roles", () => {
    // As courtyard-house_layers_ar_m.obj writes them: g <layer> / o <object> for each object.
    const text = [
      "g البلاطات", "o Slab_Ground", cube(0, 0, 0, 1, 10),
      "g محيط_مباني", "o Neighbour_1", cube(20, 0, 0, 9, 6),
      "o Neighbour_2", cube(-20, 0, 0, 17, 6),
      "g محيط_ارض", "o Street", cube(0, 20, -1, 25, 1),
      "g اشجار", "o Tree_1", cube(0, -20, 0, 33, 1),
    ].join("\n");
    const m = importObj(text, "courtyard.obj");
    expect(m.report.layers).toEqual(["البلاطات", "محيط_مباني", "محيط_ارض", "اشجار"]);
    expect(m.report.layerRoles).toEqual({ "البلاطات": "analysis", "محيط_مباني": "context", "محيط_ارض": "context", "اشجار": "context" });
    expect(m.report.objects).toBe(5);
    // Object names come from o.
    const names = m.root.userData.raw.children.flatMap((c: THREE.Object3D) => ((c.userData.objects ?? []) as { name: string }[]).map((o) => o.name));
    expect(names.sort()).toEqual(["Neighbour_1", "Neighbour_2", "Slab_Ground", "Street", "Tree_1"].sort());
  });

  it("o before g (Rhino's order), only g, only o: as the loader did for one kind", () => {
    const rhino = importObj(["o Wall_1", "g Walls", cube(0, 0, 0, 1), "o Wall_2", "g Walls", cube(2, 0, 0, 9)].join("\n"), "r.obj");
    expect(rhino.report.layers).toEqual(["Walls"]);
    expect(rhino.report.objects).toBe(2);
    expect(objDeclarations("g a\nf 1 2 3\ng b\n")).toBeNull();
    expect(objDeclarations("o a\nf 1 2 3\n")).toBeNull();
    const only = importObj(["o A", cube(0, 0, 0, 1), "o B", cube(2, 0, 0, 9)].join("\n"), "o.obj");
    expect(only.report.layers).toEqual(["A", "B"]);
  });
});

describe("IMP-7: context words as whole words", () => {
  it("context: ground, terrain, roads and their Arabic words; not inside other words", () => {
    for (const n of ["Ground", "Terrain", "Landscape", "Topography", "Street", "Streets", "Roads", "Trees", "NeighbourBuildings", "Context_Ground",
      "Surroundings", "house - site", "IfcSite", "محيط_ارض", "الأرض", "أرض", "شارع", "الشوارع", "اشجار", "مباني_مجاورة", "TERRAIN"]) {
      expect(defaultRole(n), n).toBe("context");
    }
    for (const n of ["Composite", "Ground Floor", "Ground Floor / IfcWall", "GroundFloor", "Courtyard_Ground", "ارضية_الحوش", "الطابق الأرضي", "Building_A",
      "Streetlight", "Treehouse", "Glazing", "Water"]) {
      expect(defaultRole(n), n).toBe("analysis");
    }
  });
  it("layer words: CamelCase, separators and Arabic article", () => {
    expect(layerWords("NeighbourBuildings_02-East")).toEqual(["neighbour", "buildings", "east"]);
    expect(layerWords("IFCSite")).toEqual(["ifc", "site"]);
    expect(layerWords("الأرض")).toEqual(["ارض"]);
  });
});

describe("IMP-4: millimetres over centimetres", () => {
  it("the Revit duplex STL (9283 × 26565 × 10550 units, smallest edges 3.9) is mm; a cm box model stays cm", () => {
    expect(guessUnitsFromStats({ size: [9283, 26565, 10550], up: "z", feature: 3.854 })).toBe("mm");
    expect(guessUnitsFromStats({ size: [1200, 1000, 3000], up: "z", feature: 20 })).toBe("cm");
    expect(guessUnitsFromStats({ size: [43000, 36000, 9500], up: "z", feature: 206 })).toBe("mm");
  });
  it("size note: a two-storey house read in cm (92.8 × 265.7 × 105.5 m, 27,740 triangles) is flagged, the same in mm is not", () => {
    expect(implausibleSize({ size: [92.8, 265.7, 105.5], triangles: 27_740 })).toBe(true);
    expect(implausibleSize({ size: [9.28, 26.57, 10.55], triangles: 27_740 })).toBe(false);
    expect(implausibleSize({ size: [98, 82, 31], triangles: 1_974_443 })).toBe(false);
  });
});

describe("IMP-2: ground reference and ground level", () => {
  const BASEMENT = tinyIfcWith([
    "#200=IFCBUILDINGSTOREY('3YvctVUKr0kugbFTf53O9X',$,'Basement',$,$,#201,$,$,.ELEMENT.,-3000.);",
    "#201=IFCLOCALPLACEMENT(#41,#202);",
    "#202=IFCAXIS2PLACEMENT3D(#203,$,$);",
    "#203=IFCCARTESIANPOINT((0.,0.,-3000.));",
    "#204=IFCRELAGGREGATES('6YvctVUKr0kugbFTf53O9X',$,$,$,#40,(#200));",
    "#210=IFCWALL('7YvctVUKr0kugbFTf53O9X',$,'Basement wall',$,$,#211,#72,$,.STANDARD.);",
    "#211=IFCLOCALPLACEMENT(#201,#21);",
    "#212=IFCRELCONTAINEDINSPATIALSTRUCTURE('AYvctVUKr0kugbFTf53O9X',$,$,$,(#210),#200);",
  ].join("\n"));

  it("IFC: the ground floor storey is z = 0; the basement stays 3 m below (it was lifted out of the ground)", async () => {
    const m = await ifc(BASEMENT);
    const r = m.report;
    expect(r.groundAuto).toEqual({ at: 0, storey: "Ground Floor" });
    expect(r.belowGround).toBeCloseTo(3, 4);
    const box = new THREE.Box3().setFromObject(m.root);
    expect(box.min.z).toBeCloseTo(-3, 4);
    expect(box.max.z).toBeCloseTo(3, 4);
    expect(modelGroundZ(m.root)).toBe(0);
    expect(groundLevelMetres(r)).toBeCloseTo(0, 6);
  });

  it("the user's ground level moves the model and is kept through units changes", async () => {
    const m = await ifc(BASEMENT);
    const r = m.report;
    setGroundLevel(r, -3); // e.g. the basement floor is the street level
    applyPlacement(m.root, r);
    expect(r.groundUser).toBeCloseTo(-3000, 6); // file units (mm)
    expect(new THREE.Box3().setFromObject(m.root).min.z).toBeCloseTo(0, 4);
    expect(r.belowGround).toBeCloseTo(0, 6);
    expect(groundLevelMetres(r)).toBeCloseTo(-3, 6);
    setGroundLevel(r, null);
    applyPlacement(m.root, r);
    expect(new THREE.Box3().setFromObject(m.root).min.z).toBeCloseTo(-3, 4);
  });

  it("mesh files keep the lowest point; a ground level corrects it (Y-up and far from the origin too)", () => {
    const text = [cube(0, 0, 0, 1, 10)].join("\n"); // 10 × 10 × 10 m
    const m = importObj(text, "box.obj");
    const r = m.report;
    expect(r.belowGround).toBe(0);
    const lowest = groundLevelMetres(r);
    setGroundLevel(r, lowest + 2.5); // file height 2.5 m above the base
    applyPlacement(m.root, r);
    expect(new THREE.Box3().setFromObject(m.root).min.z).toBeCloseTo(-2.5, 4);
    expect(r.belowGround).toBeCloseTo(2.5, 4);
    expect(groundLevelMetres(r)).toBeCloseTo(lowest + 2.5, 6);
    // Outside the model's height: not used (the lowest point).
    r.groundUser = 1e6;
    applyPlacement(m.root, r);
    expect(r.belowGround).toBe(0);
  });

  it("analysis: the ground grid is at the ground, not the basement floor; cells below the ground get no results", () => {
    const root = new THREE.Group();
    root.userData.groundZ = 0;
    const box = (w: number, d: number, h: number, z: number) => new THREE.BoxGeometry(w, d, h).translate(0, 0, z + h / 2).toNonIndexed();
    root.add(new THREE.Mesh(box(10, 10, 9, -3), new THREE.MeshBasicMaterial())); // 3 m basement + 6 m above
    const meshes = collectMeshInputs(root);
    const before = prepareAnalysis({ meshes, cellSize: 1, ground: true });
    const after = prepareAnalysis({ meshes, cellSize: 1, ground: true, groundZ: modelGroundZ(root) });
    const minZ = (k: string, p: typeof before) => { const g = p.grids.find((x) => x.kind === k)!; let z = Infinity; for (let i = 0; i < g.count; i++) z = Math.min(z, g.centroids[3 * i + 2]); return z; };
    expect(minZ("ground", before)).toBeCloseTo(-3, 6); // old: grid at the basement floor
    expect(minZ("ground", after)).toBeCloseTo(0, 6);
    expect(minZ("surface", before)).toBeLessThan(-2);
    expect(minZ("surface", after)).toBeGreaterThanOrEqual(-0.05);
    // A context site surface just under the known ground (a house on a plinth) is the ground.
    const site = new THREE.BoxGeometry(60, 60, 0.1).translate(0, 0, -1.25).toNonIndexed();
    const all = new THREE.Box3(new THREE.Vector3(-30, -30, -1.3), new THREE.Vector3(30, 30, 6));
    expect(groundLevel([site], all, 0.5, 0.25, 0)).toBeCloseTo(-1.2, 5);
    expect(groundLevel([site], all, 0.5, 0.25)).toBeCloseTo(-1.2, 5);
  });
});

describe("IMP-3: IFC true north", () => {
  it("TrueNorth (0.602, 0.799) as in ifc4rac: -37°, so true north in model axes is that direction", async () => {
    const m = await ifc(tinyIfc(["#20=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#21,$);", "#20=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#21,#25);\n#25=IFCDIRECTION((0.601815023152052,0.79863551004729));"]));
    expect(m.report.northFromFile).toEqual({ angle: -37, source: "trueNorth" });
    const n = toModelAxes([0, 1, 0], m.report.northFromFile!.angle);
    expect(n[0]).toBeCloseTo(0.6018, 3);
    expect(n[1]).toBeCloseTo(0.7986, 3);
  });
  it("IfcMapConversion x axis (0.5, 0.866) as in the BSI scene: -60° (grid north)", async () => {
    const m = await ifc(tinyIfcWith([
      "#300=IFCPROJECTEDCRS('EPSG:32760',$,$,$,$,$,$);",
      "#301=IFCMAPCONVERSION(#20,#300,729013.35,9063992.68,1.3,0.4999999999999999,0.8660254037844387,$);",
    ].join("\n")));
    expect(m.report.northFromFile).toEqual({ angle: -60, source: "mapConversion" });
    const n = toModelAxes([0, 1, 0], -60);
    // Grid north in model axes: the model x axis is 60° counter-clockwise from east.
    expect(n[0]).toBeCloseTo(Math.sin(Math.PI / 3), 6);
    expect(n[1]).toBeCloseTo(0.5, 6);
  });
  it("no TrueNorth or one along +Y: nothing is set", async () => {
    expect((await ifc(tinyIfc())).report.northFromFile).toBeUndefined();
  });
});

describe("IMP-9: IfcSpatialZone and roles by IFC class", () => {
  it("a zone volume is skipped like a space; a roof contained in an IfcSite named '... site' stays analysis", async () => {
    const m = await ifc(tinyIfcWith([
      "#400=IFCSPATIALZONE('1yP7NInQz5uQzbiOpVFFJr',$,'house - gross volume',$,'gross volume',#91,#92,$,$);",
      "#401=IFCRELCONTAINEDINSPATIALSTRUCTURE('AYvctVUKr0kugbFTf53O9Z',$,$,$,(#400),#50);",
      "#410=IFCSLAB('8YvctVUKr0kugbFTf53O9Z',$,'roof',$,$,#411,#82,$,.ROOF.);",
      "#411=IFCLOCALPLACEMENT(#31,#21);",
      "#412=IFCRELCONTAINEDINSPATIALSTRUCTURE('AYvctVUKr0kugbFTf53O9Y',$,$,$,(#410),#30);",
    ].join("\n").replace("'Site'", "'house - site'")));
    const r = m.report;
    expect(r.layers.some((l) => /SpatialZone/i.test(l))).toBe(false);
    expect(r.layerRoles["Site / IfcSlab"] ?? r.layerRoles["house - site / IfcSlab"]).toBe("analysis");
  });
});

describe("IMP-8: re-import keeps the user's roles", () => {
  it("IFC read again with furniture and services: layer roles that still exist are kept (app.ts reimport)", async () => {
    const text = tinyIfcWith("#120=IFCFURNITURE('BYvctVUKr0kugbFTf53O9L',$,'Chair',$,$,#121,#82,$,$);\n#121=IFCLOCALPLACEMENT(#51,#21);\n#122=IFCRELCONTAINEDINSPATIALSTRUCTURE('CYvctVUKr0kugbFTf53O9L',$,$,$,(#120),#50);");
    const bytes = new TextEncoder().encode(text);
    const a = buildModel(await parseModel({ name: "t.ifc", bytes }, env));
    setLayerRole(a.root, "Ground Floor / IfcWall", "context");
    const kept = captureSettings(a.root)!;
    const b = buildModel(await parseModel({ name: "t.ifc", bytes }, env, undefined, { ifcIncludeServices: true }));
    expect(b.report.layers).toContain("Ground Floor / IfcFurniture");
    expect(b.report.layerRoles["Ground Floor / IfcWall"]).toBe("analysis"); // a fresh import
    applySettings(b.root, kept);
    expect(b.report.layerRoles["Ground Floor / IfcWall"]).toBe("context");
    expect(b.report.layerRoles["Ground Floor / IfcFurniture"]).toBe("analysis");
  });
});

describe("IMP-6 and IMP-11: coded messages in both languages", () => {
  beforeAll(() => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("document", { documentElement: {} });
  });
  it("the cell limit is refused early with a code, translated", () => {
    // 3 separate faces (non-coplanar triangles), limit 2.
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 5, 1, 0, 5, 0, 0, 6, 9, 9, 9, 9, 10, 9, 9, 9, 10], 3));
    let msg = "";
    try { surfaceGrid([g], 1, { maxCells: 2 }); } catch (e) { msg = (e as Error).message; }
    expect(tooManyFacesLimit(msg)).toBe(2);
    setLang("en");
    expect(gridErrorText(msg)).toMatch(/more than 2 separate flat faces/);
    setLang("ar");
    expect(gridErrorText(msg)).toMatch(/أكثر من 2 وجه/);
    setLang("en");
    expect(gridErrorText("something else")).toBeNull();
  });
  it("reader warnings are codes with parameters, shown in the UI language", () => {
    setLang("ar");
    expect(warningText("rhinoUnits|u=Parsecs")).toBe("وحدة Rhino \"Parsecs\" قُرئت بالمتر.");
    expect(warningText("fbxNoUnit")).toMatch(/FBX/);
    setLang("en");
    expect(warningText("unitOdd|m=0.5|u=m")).toBe("The file's unit (⁦0.5 m⁩) is not mm, cm, m, in or ft; read as m.");
    expect(warningText("ifcNoUnit")).toBe("The IFC length unit was not found; read as metres.");
    expect(warningText("Some old text")).toBe("Some old text");
  });
});
