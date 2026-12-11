/** U1 stage 2: profiles of walls, roofs, soffits and glass from the material library. */
import { describe, expect, it } from "vitest";
import { CONSTRUCTIONS } from "../../src/materials/data";
import { layerEquivalent } from "../../src/materials/energy";
import { prop } from "../../src/materials/library";
import { buildingProfile, INSIDE_RSI } from "../../src/urban/groundprofiles";

const rOf = (layers: { k: number; thickness: number }[]) => layers.reduce((s, l) => s + l.thickness / l.k, 0);

describe("building surface profiles", () => {
  it("a generic wall is the default brick wall: same layer resistance as ISO 6946, inside film 0.13, its own optics", () => {
    const r = buildingProfile("generic-wall", "wall", 26);
    expect(r.construction).toBe("wall-brick-240");
    const eq = layerEquivalent(CONSTRUCTIONS.find((c) => c.id === "wall-brick-240")!);
    expect(rOf(r.profile.layers)).toBeCloseTo(eq.rLayers, 9);
    expect(r.profile.inner).toEqual({ t: 26, h: 1 / INSIDE_RSI });
    expect(r.profile.solAbs).toBe(prop("generic-wall", "solAbs"));
  });

  it("a surface material that is a construction's outer layer picks that construction; a soffit is the roof slab reversed", () => {
    const outer = CONSTRUCTIONS.find((c) => c.kind === "wall" && !c.door && c.exposure !== "interior" && c.id !== "wall-brick-240")!;
    expect(buildingProfile(outer.layers[0].material, "wall", 25).construction).toBe(CONSTRUCTIONS.find((c) => c.kind === "wall" && !c.door && c.exposure !== "interior" && c.layers[0].material === outer.layers[0].material)!.id);
    const roof = buildingProfile("generic-roof", "roof", 25).profile.layers, soffit = buildingProfile("generic-soffit", "soffit", 25).profile.layers;
    expect(soffit.map((l) => l.thickness)).toEqual(roof.map((l) => l.thickness).reverse());
  });

  it("glass: the inside film reproduces the unit's U value; absorptance 1 − τ − ρ, reflectance ρ", () => {
    for (const id of ["glass-single-clear", "generic-window"]) {
      const r = buildingProfile(id, "wall", 25);
      expect(r.construction).toBe("glass");
      const u = prop(id, "uValue") ?? 5.8;
      const total = 0.04 + rOf(r.profile.layers) + 1 / r.profile.inner!.h;
      expect(1 / total).toBeCloseTo(u, 6);
      const tau = prop(id, "solTrans"), rho = prop(id, "solReflOut");
      if (tau !== undefined && rho !== undefined) expect(r.profile.solAbs).toBeCloseTo(1 - tau - rho, 9);
      else expect(r.defaulted.length).toBeGreaterThan(0);
      // Seen from outside, glass returns only its reflectance (outdoor comfort), not 1 − α.
      expect(r.profile.solRefl).toBeCloseTo(rho ?? 0.08, 9);
    }
  });
});
