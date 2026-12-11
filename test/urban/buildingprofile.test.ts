/** U1 stage 2: profiles of walls, roofs, soffits and glass from the material library. */
import { describe, expect, it } from "vitest";
import { CONSTRUCTIONS } from "../../src/materials/data";
import { layerEquivalent } from "../../src/materials/energy";
import { prop } from "../../src/materials/library";
import { readFileSync } from "node:fs";
import { parseEpw } from "../../src/climate/epw";
import { IGDB } from "../../src/materials/glazing";
import { buildingProfile, INSIDE_RSI, OUTSIDE_RSE } from "../../src/urban/groundprofiles";
import { groundSurfaceTemperature, SIGMA, TERRAIN, type GroundProfile } from "../../src/urban/groundtemp";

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

  it("double glazing: per-pane absorptance (reflections between the panes traced one by one), inner pane's share below the surface", () => {
    const r = buildingProfile("glass-double-clear", "wall", 25).profile;
    // Brute force: follow the flux bouncing between the two panes until nothing is left.
    const o = IGDB.clear6, i = IGDB.clear6;
    let fIn = o.solTrans, abs1 = 1 - o.solTrans - o.solReflFront, abs2 = 0, out = o.solReflFront, through = 0;
    for (let k = 0; k < 200; k++) {
      abs2 += (1 - i.solTrans - i.solReflFront) * fIn; through += i.solTrans * fIn;
      const fOut = i.solReflFront * fIn;
      abs1 += (1 - o.solTrans - o.solReflBack) * fOut; out += o.solTrans * fOut;
      fIn = o.solReflBack * fOut;
    }
    process.stderr.write(`double clear 6-12-6: pane absorptance outer ${r.solAbs.toFixed(4)} inner ${r.innerAbs![0].share.toFixed(4)} (traced ${abs1.toFixed(4)}, ${abs2.toFixed(4)}); tau ${through.toFixed(4)} rho ${out.toFixed(4)}\n`);
    expect(r.solAbs).toBeCloseTo(abs1, 9);
    expect(r.innerAbs).toHaveLength(1);
    expect(r.innerAbs![0].share).toBeCloseTo(abs2, 9);
    expect(r.solTrans!).toBeCloseTo(through, 9);
    expect(r.solRefl!).toBeCloseTo(out, 9);
    // Layers: pane, gap, pane; the inner share sits on the inner pane's outer face; U kept.
    expect(r.layers.map((l) => l.thickness)).toEqual([0.006, 0.012, 0.006]);
    expect(r.innerAbs![0].layer).toBe(2);
    expect(1 / (OUTSIDE_RSE + rOf(r.layers) + 1 / r.inner!.h)).toBeCloseTo(prop("glass-double-clear", "uValue")!, 6);
  });

  it("double glazing: the surface model's steady state equals a hand-solved three-node network", () => {
    const p = buildingProfile("glass-double-clear", "wall", 25).profile;
    const H = 72, G = 700, ta = 40, ir = 420, hc = 15;
    const c = (v: number) => new Float64Array(H).fill(v);
    const run = groundSurfaceTemperature(p, { tAir: c(ta), rh: c(30), pressure: c(101325), wind: c(2), ir: c(ir), day: c(1) }, c(G), 1, { bottomT: 20, fixedConvection: hc, cosTilt: 1 });
    const model = run.surface[H - 1];
    // Network: outer face A, inner pane's outer face B, inside face C; film to 25 °C.
    const rAB = p.layers[0].thickness / p.layers[0].k + p.layers[1].thickness / p.layers[1].k, rBC = p.layers[2].thickness / p.layers[2].k;
    const r2 = rBC + 1 / p.inner!.h, a1 = p.solAbs, a2 = p.innerAbs![0].share, e = p.emissivity;
    const resid = (tA: number) => {
      const tB = (tA / rAB + a2 * G + 25 / r2) / (1 / rAB + 1 / r2);
      return a1 * G + e * ir - e * SIGMA * (tA + 273.15) ** 4 - hc * (tA - ta) - (tA - tB) / rAB;
    };
    let lo = 0, hi = 100;
    for (let k = 0; k < 100; k++) { const m = (lo + hi) / 2; if (resid(m) > 0) lo = m; else hi = m; }
    // The whole absorptance on the outer face (before this change), same network.
    const allOut = (tA: number) => a1 * G + a2 * G + e * ir - e * SIGMA * (tA + 273.15) ** 4 - hc * (tA - ta) - (tA - 25) / (rAB + r2);
    let lo2 = 0, hi2 = 100;
    for (let k = 0; k < 100; k++) { const m = (lo2 + hi2) / 2; if (allOut(m) > 0) lo2 = m; else hi2 = m; }
    process.stderr.write(`double clear, G ${G}: outer pane ${model.toFixed(3)} °C, network ${lo.toFixed(3)} °C; whole absorptance outside ${lo2.toFixed(3)} °C\n`);
    expect(Math.abs(model - lo)).toBeLessThan(0.01);
    expect(lo2 - lo).toBeGreaterThan(1);
  });

  it("double glazing on a sunlit west facade, Baghdad 21 July: outer pane against the whole absorptance on it", () => {
    const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
    const p = buildingProfile("glass-double-clear", "wall", 25).profile;
    const old: GroundProfile = { ...p, solAbs: p.solAbs + p.innerAbs![0].share, innerAbs: undefined };
    const s = (201 - 4) * 24, H = 5 * 24;
    const sl = (a: Float32Array) => Float64Array.from({ length: H }, (_, k) => a[s + k]);
    // West wall: beam on a vertical west face from the file's DNI (afternoon), half the sky's diffuse.
    const G = Float64Array.from({ length: H }, (_, k) => { const hr = k % 24; return (hr >= 12 && hr <= 18 ? epw.dni[s + k] * 0.6 : 0) + epw.dhi[s + k] * 0.5; });
    const w = { tAir: sl(epw.dryBulb), rh: sl(epw.rh), pressure: sl(epw.pressure), wind: sl(epw.windSpeed), ir: sl(epw.horIR), day: G.map((g) => (g > 0 ? 1 : 0)), tAir0: epw.dryBulb[s - 1] };
    const opt = { bottomT: 23, terrain: TERRAIN.suburbs, warmupDays: 20, cosTilt: 0 };
    const a = groundSurfaceTemperature(p, w, G, 0.5, opt).surface.slice(96), b = groundSurfaceTemperature(old, w, G, 0.5, opt).surface.slice(96);
    let worst = 0, at = 0;
    for (let h = 0; h < 24; h++) if (b[h] - a[h] > worst) { worst = b[h] - a[h]; at = h; }
    process.stderr.write(`west double clear, 21 Jul: outer pane peak ${Math.max(...a).toFixed(1)} °C (was ${Math.max(...b).toFixed(1)}); largest drop ${worst.toFixed(2)} K at ${at}:00\n`);
    expect(worst).toBeGreaterThan(0.5);
  });
});
