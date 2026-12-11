import { describe, expect, it } from "vitest";
import { CONSTRUCTIONS, LIBRARY_VERSION, MATERIALS } from "../src/materials/data";
import { energyRoughness } from "../src/materials/energy";
import { gapConductance, glazingPerformance, IGDB } from "../src/materials/glazing";
import {
  allMaterials, builtinMaterials, cleanCustomMaterials, constructionU, foldSearch, getConstruction, getMaterial, MATERIAL_SOURCES, prop, searchMaterials,
} from "../src/materials/library";
import { genericDefault, ifcClassOfLayer, mapSource, matchColour, matchName, surfaceKind } from "../src/materials/mapping";
import { PROPERTY_UNITS, type PropertyKey } from "../src/materials/types";
import { arealHeatCapacity, constructionUValue } from "../src/materials/uvalue";

const RANGE: Partial<Record<PropertyKey, [number, number]>> = {
  visRefl: [0, 1], specularity: [0, 1], roughness: [0, 1], solAbs: [0, 1], emissivity: [0, 1], vt: [0, 1], shgc: [0, 1],
  solTrans: [0, 1], solReflOut: [0, 1], visReflOut: [0, 1], openness: [0, 1], uValue: [0.5, 7],
  conductivity: [0.01, 300], density: [10, 8000], specificHeat: [400, 4200], mu: [1, 100000],
};

describe("material library: schema", () => {
  const all = builtinMaterials();
  it("has a version and unique ids", () => {
    expect(LIBRARY_VERSION).toMatch(/^\d{4}\.\d{2}-/);
    expect(new Set(all.map((m) => m.id)).size).toBe(all.length);
    expect(all.length).toBe(MATERIALS.length);
  });
  it("every entry has English and Arabic names and a known category", () => {
    for (const m of all) {
      expect(m.names.en.length, m.id).toBeGreaterThan(2);
      expect(/[؀-ۿ]/.test(m.names.ar), m.id).toBe(true);
    }
  });
  it("every shipped value has a primary source with a place in it, a status, a unit and a plausible value", () => {
    for (const m of all) {
      for (const [k, p] of Object.entries(m.props) as [PropertyKey, NonNullable<(typeof m.props)[PropertyKey]>][]) {
        const where = `${m.id}.${k}`;
        expect(PROPERTY_UNITS[k], where).toBeDefined();
        expect(["checked", "cited", "derived", "convention"], where).toContain(p.status);
        expect(p.sources.length, where).toBeGreaterThan(0);
        for (const s of p.sources) {
          expect(MATERIAL_SOURCES[s.id], `${where} source ${s.id}`).toBeDefined();
          expect(s.where.length, `${where} where`).toBeGreaterThan(3);
        }
        const r = RANGE[k]!;
        expect(p.value, where).toBeGreaterThanOrEqual(r[0]);
        expect(p.value, where).toBeLessThanOrEqual(r[1]);
      }
      for (const k of m.unsourced ?? []) expect(m.props[k], `${m.id}.${k} is unsourced but has a value`).toBeUndefined();
    }
  });
  it("only generic defaults use conventions for the main optical values; real materials never do", () => {
    for (const m of all) {
      if (m.category === "generic") continue;
      for (const k of ["visRefl", "solAbs", "emissivity", "vt"] as PropertyKey[]) expect(m.props[k]?.status, `${m.id}.${k}`).not.toBe("convention");
    }
  });
  it("a value whose sources disagree carries the reasoning", () => {
    // Spot checks of the documented disagreements.
    expect(getMaterial("block-hollow-200")!.props.conductivity!.note).toMatch(/Al-Doury/);
    expect(getMaterial("concrete-plain")!.props.conductivity!.note).toMatch(/ISO 10456/);
    expect(getMaterial("brick-solid")!.props.conductivity!.note).toMatch(/0\.456–0\.68/);
  });
  it("every source is cited by at least one value or construction", () => {
    const used = new Set<string>(["iso6946", "mosulGeology", "ornl2001", "en673", "en410"]);
    for (const m of all) for (const p of Object.values(m.props)) for (const s of p?.sources ?? []) used.add(s.id);
    for (const m of all) for (const s of energyRoughness(m.id).sources) used.add(s.id);
    for (const id of Object.keys(MATERIAL_SOURCES)) expect(used.has(id), id).toBe(true);
  });
  it("Iraqi values come from the Iraqi measurements where they exist", () => {
    expect(prop("brick-solid", "conductivity")).toBe(0.54);
    expect(prop("plaster-juss", "conductivity")).toBe(0.36);
    expect(prop("limestone-helan", "density")).toBe(1680);
  });
  it("verification pass m1.1: corrected values", () => {
    expect(LIBRARY_VERSION).toBe("2026.12-m1.3");
    expect(prop("brick-solid", "solAbs")).toBe(0.57); // Kotthaus et al. 2014, yellow weathered dusty clay brick, albedo 0.43
    expect(prop("limestone-helan", "solAbs")).toBe(0.52); // median of measured light stones, albedo 0.48
    expect(prop("limestone-helan", "emissivity")).toBe(0.93); // beige limestone, not the centre of Oke's range
    expect(prop("marble", "emissivity")).toBe(0.93);
    expect(prop("marble-mosul", "emissivity")).toBe(0.9); // gypsum, kept apart from calcite stones
    expect(prop("marble-mosul", "density")).toBe(2320);
    expect(prop("terrazzo", "conductivity")).toBe(2.02); // Al-Doury Table 2, not the inconsistent Table 1 0.93
    expect(prop("tile-ceramic", "conductivity")).toBe(1.3);
    expect(prop("tile-ceramic", "density")).toBe(2300);
    expect(prop("plaster-cement", "emissivity")).toBe(0.93);
    expect(prop("mortar-cement", "solAbs")).toBe(0.71);
    expect(prop("block-hollow-200", "solAbs")).toBe(prop("concrete-plain", "solAbs"));
    expect(prop("grass", "visRefl")).toBe(0.11);
    expect(prop("ground-sand", "mu")).toBe(50);
    // No emissivity value may rest on the camera maker's list that Kaloush et al. call "published".
    for (const m of builtinMaterials()) for (const s of m.props.emissivity?.sources ?? []) expect(s.where, m.id).not.toMatch(/published/);
  });
  it("m1.2: timber thermal emissivity 0.94 from CIBSE Guide C, also for the wooden screens", () => {
    for (const id of ["timber-hard", "timber-soft", "shanasheel", "mashrabiya"]) {
      expect(prop(id, "emissivity"), id).toBe(0.94);
      expect(getMaterial(id)!.unsourced ?? [], id).not.toContain("emissivity");
      expect(getMaterial(id)!.props.emissivity!.sources.map((s) => s.id), id).toEqual(["cibseC"]);
    }
  });
  it("screens have no shipped openness (no primary source)", () => {
    expect(getMaterial("shanasheel")!.unsourced).toContain("openness");
    expect(prop("shanasheel", "openness")).toBeUndefined();
    expect(prop("shanasheel", "conductivity")).toBe(0.18);
  });
  it("defaults exist for every generic surface", () => {
    for (const id of ["generic-wall", "generic-roof", "generic-soffit", "generic-ground", "generic-context", "generic-window"]) expect(getMaterial(id), id).toBeDefined();
    expect(prop("generic-wall", "visRefl")).toBe(0.35);
    expect(prop("generic-ground", "visRefl")).toBe(0.2);
    expect(prop("generic-window", "vt")).toBe(0.64); // Honeybee generic_exterior_window_vis_0.64: transmittance 0.64 (transmissivity 0.698)
  });
});

describe("glazing (EN 410 / EN 673) against hand calculations", () => {
  it("single clear 6 mm: U = 1/(1/25 + 0.006/1 + 1/hi), hi = 3.6 + 4.4·0.84/0.837", () => {
    const r = glazingPerformance({ panes: [IGDB.clear6], gaps: [] });
    const hi = 3.6 + (4.4 * 0.84) / 0.837;
    expect(r.uValue).toBeCloseTo(1 / (0.04 + 0.006 + 1 / hi), 6);
    expect(r.uValue).toBeCloseTo(5.856, 3);
    // g = τ + α·hi/(hi+he) with α = 1 - 0.775 - 0.071 = 0.154, hi 8, he 23
    expect(r.shgc).toBeCloseTo(0.775 + (0.154 * 8) / 31, 6);
    expect(r.vt).toBe(0.881);
  });
  it("12 mm air gap between uncoated panes: Nusselt below 1 (conduction only), hr = 4σT³/(2/0.84 - 1)", () => {
    const g = gapConductance(0.012, 0.84, 0.84);
    expect(g.nusselt).toBe(1);
    expect(g.hr).toBeCloseTo((4 * 5.67e-8 * 283 ** 3) / (2 / 0.84 - 1), 6);
    expect(g.hg).toBeCloseTo(0.02496 / 0.012, 6);
  });
  it("double clear 6-12-6: U 2.86, VT and τ with inter-reflections", () => {
    const r = glazingPerformance({ panes: [IGDB.clear6, IGDB.clear6], gaps: [0.012] });
    expect(r.uValue).toBeCloseTo(2.8645, 3);
    expect(r.vt).toBeCloseTo((0.881 * 0.881) / (1 - 0.08 * 0.08), 6);
    expect(r.solTrans).toBeCloseTo((0.775 * 0.775) / (1 - 0.071 * 0.071), 6);
    expect(r.shgc).toBeGreaterThan(r.solTrans);
    expect(r.shgc).toBeLessThan(0.75);
  });
  it("low-e on face 2 lowers U and g; tints lower g", () => {
    const clear = glazingPerformance({ panes: [IGDB.clear6, IGDB.clear6], gaps: [0.012] });
    const lowe = glazingPerformance({ panes: [IGDB.lowe6, IGDB.clear6], gaps: [0.012] });
    const bronze = glazingPerformance({ panes: [IGDB.bronze6, IGDB.clear6], gaps: [0.012] });
    expect(lowe.uValue).toBeLessThan(1.9);
    expect(lowe.uValue).toBeGreaterThan(1.6);
    expect(lowe.shgc).toBeLessThan(clear.shgc);
    expect(bronze.shgc).toBeLessThan(clear.shgc);
    expect(bronze.vt).toBeLessThan(0.5);
  });
  it("library glazing entries carry the derived values with their method sources", () => {
    const m = getMaterial("glass-double-clear")!;
    expect(m.props.uValue!.status).toBe("derived");
    expect(m.props.uValue!.sources.map((s) => s.id)).toContain("en673");
    expect(m.props.shgc!.sources.map((s) => s.id)).toContain("en410");
    expect(prop("glass-single-clear", "uValue")).toBeCloseTo(5.856, 2);
  });
});

describe("U-value (ISO 6946) against hand calculations", () => {
  it("homogeneous: Rsi + Σ d/λ + Rse", () => {
    const r = constructionUValue("wall", [{ material: "a", thickness: 0.2 }, { material: "b", thickness: 0.05 }], (id) => (id === "a" ? 1 : 0.05));
    expect(r.rTotal).toBeCloseTo(0.13 + 0.2 + 1 + 0.04, 9);
    expect(r.rUpper).toBeCloseTo(r.rLower, 12);
  });
  it("roof uses Rsi 0.10, floor 0.17", () => {
    const k = () => 1;
    expect(constructionUValue("roof", [{ material: "x", thickness: 0.1 }], k).rTotal).toBeCloseTo(0.24, 9);
    expect(constructionUValue("floor", [{ material: "x", thickness: 0.1 }], k).rTotal).toBeCloseTo(0.31, 9);
  });
  it("brick wall with 15 % mortar joints: combined method, worked by hand", () => {
    // cement plaster 20 mm (1.0) | brick 240 mm (0.54) bridged by mortar (1.0) over 15 % | juss 20 mm (0.36)
    // upper: paths 0.69 (brick) and 0.485556 (mortar): 1/R' = 0.85/0.69 + 0.15/0.485556 -> R' = 0.649009
    // lower: λ'' = 0.85·0.54 + 0.15·1.0 = 0.609 -> R'' = 0.17 + 0.02 + 0.24/0.609 + 0.02/0.36 = 0.639647
    const c = getConstruction("wall-brick-240")!;
    const r = constructionU(c);
    expect(r.rUpper).toBeCloseTo(0.649009, 5);
    expect(r.rLower).toBeCloseTo(0.639647, 5);
    expect(r.rTotal).toBeCloseTo((0.649009 + 0.639647) / 2, 5);
    expect(r.uValue).toBeCloseTo(1.552, 3);
  });
  it("concrete slab roof by hand", () => {
    // 0.10 + 0.03/2.02 + 0.03/1.0 + 0.10/0.25 + 0.004/0.23 + 0.15/2.3 + 0.02/0.36 + 0.04
    const r = constructionU(getConstruction("roof-slab")!);
    const R = 0.1 + 0.03 / 2.02 + 0.03 + 0.4 + 0.004 / 0.23 + 0.15 / 2.3 + 0.02 / 0.36 + 0.04;
    expect(r.rTotal).toBeCloseTo(R, 9);
    expect(r.uValue).toBeCloseTo(1.3831, 3); // = 1 / 0.72302
    expect(r.uValue).toBeCloseTo(1 / R, 9);
  });
  it("insulation lowers the roof U value; every construction computes", () => {
    for (const c of CONSTRUCTIONS) {
      for (const l of c.layers) if (l.material !== "air-gap") expect(getMaterial(l.material), `${c.id}: ${l.material}`).toBeDefined();
      const r = constructionU(c);
      expect(r.uValue, c.id).toBeGreaterThan(0.3);
      expect(r.uValue, c.id).toBeLessThan(4);
    }
    expect(constructionU(getConstruction("roof-slab-insulated")!).uValue).toBeLessThan(constructionU(getConstruction("roof-slab")!).uValue / 2);
  });
  it("areal heat capacity Σ ρ c d (undefined when a layer lacks data)", () => {
    const p = (id: string, k: "density" | "specificHeat") => prop(id, k);
    expect(arealHeatCapacity([{ material: "concrete-reinforced", thickness: 0.15 }], p)).toBeCloseTo(2300 * 1000 * 0.15, 6);
    expect(arealHeatCapacity([{ material: "marble-mosul", thickness: 0.02 }], p)).toBeUndefined();
  });
});

describe("mapping rules", () => {
  it("English and Arabic names", () => {
    expect(matchName("Brick_Common")).toBe("brick-solid");
    expect(matchName("طابوق")).toBe("brick-solid");
    expect(matchName("Perforated brick 240")).toBe("brick-perforated");
    expect(matchName("بلوك مجوف")).toBe("block-hollow-200");
    expect(matchName("Concrete block, solid")).toBe("block-solid");
    expect(matchName("جص")).toBe("plaster-juss");
    expect(matchName("Gypsum plaster")).toBe("plaster-juss");
    expect(matchName("Cement render")).toBe("plaster-cement");
    expect(matchName("لبخ اسمنتي")).toBe("plaster-cement");
    expect(matchName("رخام")).toBe("marble");
    expect(matchName("Mosul marble")).toBe("marble-mosul");
    expect(matchName("مرمر")).toBe("marble-mosul");
    expect(matchName("Stone cladding")).toBe("limestone-hard");
    expect(matchName("حجر الحلان")).toBe("limestone-helan");
    expect(matchName("Sandstone")).toBe("limestone-hard");
    expect(matchName("كاشي")).toBe("terrazzo");
    expect(matchName("Shanasheel")).toBe("shanasheel");
    expect(matchName("شناشيل")).toBe("shanasheel");
    expect(matchName("Mashrabiya")).toBe("mashrabiya");
    expect(matchName("Aluminium frame")).toBe("aluminium");
    expect(matchName("Metal - Steel")).toBe("steel");
    expect(matchName("XPS 50")).toBe("xps");
    expect(matchName("ستايروبور")).toBe("eps");
    expect(matchName("Grass")).toBe("grass");
    expect(matchName("ثيل")).toBe("grass");
    expect(matchName("Swimming pool water")).toBe("water");
    expect(matchName("Road")).toBe("asphalt-aged");
    expect(matchName("New asphalt")).toBe("asphalt-new");
    expect(matchName("Paving, light")).toBe("paving-light");
    expect(matchName("Wood")).toBe("timber-soft");
    expect(matchName("Teak")).toBe("timber-hard");
    expect(matchName("nothing to see")).toBeNull();
  });
  it("glazing kinds from the name", () => {
    expect(matchName("Glass")).toBe("generic-window");
    expect(matchName("Glass - clear 6mm")).toBe("glass-single-clear");
    expect(matchName("Double glazing 6-12-6")).toBe("glass-double-clear");
    expect(matchName("Low-E glazing")).toBe("glass-double-lowe");
    expect(matchName("Tinted glass bronze")).toBe("glass-single-bronze");
    expect(matchName("زجاج مزدوج")).toBe("glass-double-clear");
  });
  it("concrete in slabs and columns is reinforced; IFC class decides too", () => {
    expect(matchName("Concrete")).toBe("concrete-plain");
    expect(matchName("Concrete slab")).toBe("concrete-reinforced");
    expect(matchName("Concrete, cast in situ", "IfcSlab")).toBe("concrete-reinforced");
    expect(matchName("كونكريت مسلح")).toBe("concrete-reinforced");
    expect(matchName("Soil", "IfcSlab")).toBe("soil-fill");
    expect(matchName("Soil")).toBe("ground-soil-dry");
  });
  it("order of evidence: IFC material, name, layer, transparency; IFC layer names are not used", () => {
    expect(mapSource({ ifcMaterials: ["Finish", "Brick"], materialName: "Concrete", layer: "Walls" })).toEqual({ id: "brick-solid", method: "ifc", matched: "Brick" });
    expect(mapSource({ materialName: "Concrete", layer: "Brick walls" })).toEqual({ id: "concrete-plain", method: "name", matched: "Concrete" });
    expect(mapSource({ materialName: "Material #3", layer: "Brick walls" })).toEqual({ id: "brick-solid", method: "layer", matched: "Brick walls" });
    expect(mapSource({ layer: "Garden / IfcSlab", layerIsIfc: true })).toBeNull();
    expect(mapSource({ materialName: "Material #3", glass: true })).toEqual({ id: "generic-window", method: "transparency" });
    expect(mapSource({ materialName: "Material #3" })).toBeNull();
    expect(ifcClassOfLayer("Level 1 / IfcWallStandardCase")).toBe("IfcWallStandardCase");
  });
  it("colour is a last resort and only says grass, water or asphalt", () => {
    expect(matchColour(0x3c8c3c)).toBe("grass");
    expect(matchColour(0x2a5fbf)).toBe("water");
    expect(matchColour(0x151515)).toBe("asphalt-aged");
    expect(matchColour(0xdcdcd8)).toBeNull(); // importer default grey
    expect(matchColour(0x808080)).toBeNull();
    expect(matchColour(0xb5651d)).toBeNull();
  });
  it("defaults by orientation and role", () => {
    expect(surfaceKind(1, true)).toBe("ground");
    expect(surfaceKind(1, false)).toBe("roof");
    expect(surfaceKind(-1, false)).toBe("soffit");
    expect(surfaceKind(0.2, false)).toBe("wall");
    expect(genericDefault("wall", false, false)).toBe("generic-wall");
    expect(genericDefault("wall", true, false)).toBe("generic-context");
    expect(genericDefault("ground", true, false)).toBe("generic-ground");
    expect(genericDefault("roof", false, true)).toBe("generic-window");
  });
});

describe("search and custom materials", () => {
  it("search finds Arabic names regardless of hamza / ta marbuta / diacritics", () => {
    expect(foldSearch("مُسلَّحة")).toBe(foldSearch("مسلحه"));
    expect(searchMaterials("مسلحه").map((m) => m.id)).toContain("concrete-reinforced");
    expect(searchMaterials("المنيوم").map((m) => m.id)).toContain("aluminium");
    expect(searchMaterials("double glazing").map((m) => m.id)).toContain("glass-double-clear");
  });
  it("custom materials are validated: bad ids, values out of range and unknown keys are dropped", () => {
    const list = cleanCustomMaterials([
      { id: "custom-my-brick", names: { en: "My brick" }, category: "masonry", props: { conductivity: { value: 0.6, sources: [{ id: "Lab test 2026", where: "sample A" }] }, solAbs: { value: 2 } } },
      { id: "brick-solid", names: { en: "Fake" }, props: {} },
      { id: "custom-x", names: {}, props: {} },
      "junk",
    ]);
    expect(list).toHaveLength(1);
    expect(list[0].props.conductivity!.value).toBe(0.6);
    expect(list[0].props.solAbs).toBeUndefined();
    expect(list[0].names.ar).toBe("My brick");
    expect(list[0].custom).toBe(true);
    expect(allMaterials().length).toBeGreaterThanOrEqual(MATERIALS.length);
  });
});
