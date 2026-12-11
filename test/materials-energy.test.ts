import { describe, expect, it } from "vitest";
import { CONSTRUCTIONS } from "../src/materials/data";
import { energyRoughness, layerEquivalent, reversedConstruction, ROUGHNESS_MULTIPLIER } from "../src/materials/energy";
import { constructionU, getConstruction, MATERIAL_SOURCES, prop, setProjectMaterials } from "../src/materials/library";
import { AIR_GAP, airGapR, arealHeatCapacity, constructionUValue } from "../src/materials/uvalue";

describe("ISO 6946 air layers (2007 Table 2 = 2017 Table 8)", () => {
  it("table points and linear interpolation by heat-flow direction", () => {
    expect(airGapR(0.025, "roof")).toBeCloseTo(0.16, 12);
    expect(airGapR(0.025, "wall")).toBeCloseTo(0.18, 12);
    expect(airGapR(0.025, "floor")).toBeCloseTo(0.19, 12);
    expect(airGapR(0.3, "floor")).toBeCloseTo(0.23, 12);
    expect(airGapR(0.04, "wall")).toBeCloseTo(0.18, 12);
    expect(airGapR(0.04, "floor")).toBeCloseTo(0.19 + (15 / 25) * 0.02, 12);
    expect(airGapR(0.012, "roof")).toBeCloseTo(0.15 + (2 / 5) * 0.01, 12);
    expect(airGapR(0, "wall")).toBe(0);
    expect(() => airGapR(0.35, "wall")).toThrow();
  });
  it("an air layer adds its table resistance and no heat capacity; it cannot be bridged", () => {
    const k = () => 50;
    const r = constructionUValue("wall", [{ material: "s", thickness: 0.0015 }, { material: AIR_GAP, thickness: 0.04 }, { material: "s", thickness: 0.0015 }], k);
    expect(r.rTotal).toBeCloseTo(0.13 + 0.04 + 0.003 / 50 + 0.18, 12);
    expect(arealHeatCapacity([{ material: AIR_GAP, thickness: 0.04 }], () => 1)).toBe(0);
    expect(() => constructionUValue("wall", [{ material: "s", thickness: 0.1, bridge: { material: AIR_GAP, fraction: 0.1 } }], k)).toThrow();
  });
});

describe("exposure", () => {
  it("interior uses Rsi on both faces, ground Rsi only", () => {
    const k = () => 1;
    const L = [{ material: "x", thickness: 0.1 }];
    expect(constructionUValue("wall", L, k, "interior").rTotal).toBeCloseTo(0.26 + 0.1, 12);
    expect(constructionUValue("floor", L, k, "interior").rTotal).toBeCloseTo(0.34 + 0.1, 12);
    expect(constructionUValue("floor", L, k, "ground").rTotal).toBeCloseTo(0.17 + 0.1, 12);
  });
  it("half-brick partition by hand (combined method, Rsi both faces)", () => {
    // juss 20 (0.36) | brick 120 (0.54) + 15 % mortar (1.0) | juss 20
    const kj = prop("plaster-juss", "conductivity")!, kb = prop("brick-solid", "conductivity")!, km = prop("mortar-cement", "conductivity")!;
    const fixed = 0.26 + 0.04 / kj;
    const upper = 1 / (0.85 / (fixed + 0.12 / kb) + 0.15 / (fixed + 0.12 / km));
    const lower = fixed + 0.12 / (0.85 * kb + 0.15 * km);
    expect(constructionU(getConstruction("partition-brick-120")!).rTotal).toBeCloseTo((upper + lower) / 2, 12);
  });
  it("steel door by hand", () => {
    const ks = prop("steel", "conductivity")!;
    expect(constructionU(getConstruction("door-steel")!).uValue).toBeCloseTo(1 / (0.17 + 0.003 / ks + 0.18), 12);
  });
});

describe("equivalent layers for the energy engine", () => {
  const layerR = (l: ReturnType<typeof layerEquivalent>["layers"][number]) => (l.type === "airGap" ? l.resistance : l.thickness / l.conductivity);
  it("every construction: homogeneous layers reproduce the ISO 6946 total exactly and keep the heat capacity", () => {
    for (const c of CONSTRUCTIONS) {
      const e = layerEquivalent(c);
      const u = constructionU(c);
      expect(e.layers.reduce((s, l) => s + layerR(l), 0), c.id).toBeCloseTo(e.rLayers, 12);
      expect(e.rTotal, c.id).toBeCloseTo(u.rTotal, 12);
      const ahc = arealHeatCapacity(c.layers, (id, key) => prop(id, key));
      const eq = e.layers.reduce((s, l) => s + (l.type === "material" ? l.thickness * l.density! * l.specificHeat! : 0), 0);
      if (ahc != null) expect(eq, c.id).toBeCloseTo(ahc, 6);
      expect(e.missing, c.id).toEqual([]);
    }
  });
  it("layer names are unique across the whole library: one name, one set of properties (IDF names are file-wide)", () => {
    const seen = new Map<string, string>();
    for (const c of CONSTRUCTIONS) for (const l of layerEquivalent(c).layers) {
      const sig = JSON.stringify({ ...l, defaulted: undefined, bridge: undefined });
      const prev = seen.get(l.name);
      if (prev != null) expect(sig, `${c.id}: ${l.name}`).toBe(prev);
      else seen.set(l.name, sig);
    }
    expect(seen.has("air gap 40mm wall")).toBe(true);
  });
  it("interzone pairs: the reversed construction has the same layers in reverse order", () => {
    const e = layerEquivalent(getConstruction("floor-intermediate")!);
    const r = reversedConstruction(e);
    expect(r.layers.map((l) => l.name)).toEqual([...e.layers].reverse().map((l) => l.name));
    expect(r.id).not.toBe(e.id);
    expect(r.rLayers).toBe(e.rLayers);
    expect(e.layers[0].name).not.toBe(r.layers[0].name);
  });
  it("an air layer on a face is refused", () => {
    expect(() => constructionUValue("wall", [{ material: AIR_GAP, thickness: 0.04 }, { material: "brick-solid", thickness: 0.24 }], (id) => prop(id, "conductivity"))).toThrow(/between two solid layers/);
    expect(() => constructionUValue("wall", [{ material: "brick-solid", thickness: 0.24 }, { material: AIR_GAP, thickness: 0.04 }], (id) => prop(id, "conductivity"))).toThrow(/between two solid layers/);
  });
  it("240 mm brick wall: the bridged layer carries R_T − R''_T (hand numbers)", () => {
    const e = layerEquivalent(getConstruction("wall-brick-240")!);
    const brick = e.layers[1];
    if (brick.type !== "material") throw new Error("expected material");
    // R'' brick = 0.24/0.609 = 0.394089; R_T − R''_T = 0.644328 − 0.639647 = 0.004681
    expect(0.24 / brick.conductivity).toBeCloseTo(0.24 / 0.609 + (0.649009 + 0.639647) / 2 - 0.639647, 5);
    expect(brick.density).toBeCloseTo(0.85 * prop("brick-solid", "density")! + 0.15 * prop("mortar-cement", "density")!, 9);
    expect(brick.name).toContain("bridged 15 %");
  });
  it("optical values come from the library; EnergyPlus defaults only where none, and flagged", () => {
    const e = layerEquivalent(getConstruction("roof-slab")!);
    const top = e.layers[0];
    if (top.type !== "material") throw new Error("expected material");
    expect(top.solarAbsorptance).toBe(prop("terrazzo", "solAbs") ?? 0.7);
    for (const l of e.layers) if (l.type === "material") {
      expect(l.defaulted.includes("visibleAbsorptance")).toBe(prop(l.material, "visRefl") == null);
      expect(l.defaulted.includes("solarAbsorptance")).toBe(prop(l.material, "solAbs") == null);
    }
    const door = layerEquivalent(getConstruction("door-steel")!);
    expect(door.layers.map((l) => l.type)).toEqual(["material", "airGap", "material"]);
    expect(door.layers[1].type === "airGap" && door.layers[1].resistance).toBeCloseTo(0.18, 12);
    expect(door.layers[0].name).toBe("steel 1.5mm"); // both skins are the same Material object
    expect(door.layers[2].name).toBe(door.layers[0].name);
  });
});

describe("energy roughness", () => {
  it("matches the Walton table's example materials and sources resolve", () => {
    expect(energyRoughness("brick-solid")).toMatchObject({ value: "Rough", status: "checked" });
    expect(energyRoughness("plaster-cement").value).toBe("VeryRough");
    expect(energyRoughness("plaster-juss").value).toBe("Smooth");
    expect(energyRoughness("concrete-reinforced").value).toBe("MediumRough");
    expect(energyRoughness("timber-hard").value).toBe("MediumSmooth");
    expect(energyRoughness("glass-double-clear").value).toBe("VerySmooth");
    expect(energyRoughness("nonexistent")).toMatchObject({ value: "MediumRough", status: "convention" });
    expect(ROUGHNESS_MULTIPLIER.VeryRough.rf).toBe(2.17);
    for (const id of ["brick-solid", "steel", "eps", "bitumen-membrane", "marble"]) for (const s of energyRoughness(id).sources) expect(MATERIAL_SOURCES[s.id], s.id).toBeDefined();
  });
  it("custom materials fall back by category", () => {
    setProjectMaterials([{ id: "custom-zinc", names: { en: "Zinc", ar: "زنك" }, category: "metal", props: {}, custom: true }]);
    expect(energyRoughness("custom-zinc")).toMatchObject({ value: "Smooth", status: "convention" });
    setProjectMaterials([]);
  });
});
