/**
 * Thermal-bridge solver and junctions (src/architect/bridges): analytic 1-D and 2-D checks,
 * the EN ISO 10211 test reference cases 1 and 2, mesh convergence, symmetry, psi conventions,
 * f_Rsi and timings.
 *
 * Expected values of the ISO 10211 cases (the standard itself was not available here):
 *  - Case 1 (half square column, 28 temperatures): COMSOL Application Gallery, "Thermal Bridges in
 *    Building Construction — 2D Square Column" (model 12569), Table "expected temperatures",
 *    https://doc.comsol.com/5.6/doc/com.comsol.help.models.heat.thermal_bridge_2d_square_column/thermal_bridge_2d_square_column.html
 *    (the same 28 values are in SimScale's validation case "Thermal bridge case 1",
 *    https://www.simscale.com/docs/validation-cases/thermal-bridge-case-1/). They are also checked
 *    here against the analytic series of the problem.
 *  - Case 2 (composite structure, 9 temperatures and the heat flow 9.5 W/m): COMSOL Application
 *    Gallery, "Thermal Bridges in Building Construction — 2D Composite Structure", geometry from its
 *    parameter table and results table, citing EN ISO 10211:2017 Annex A Case 2,
 *    https://doc.comsol.com/6.4/doc/com.comsol.help.models.heat.thermal_bridge_2d_composite_structure/thermal_bridge_2d_composite_structure.html
 * Tolerances (ISO 10211 as quoted there): temperatures within 0.1 K; heat flow: COMSOL quotes
 * 0.1 %, but the reference 9.5 W/m is given to 0.1 W/m, so the test uses ±0.1 W/m and reports the value.
 */
import { describe, expect, it } from "vitest";
import { solve, temperatureAt, type Model, type SurfaceRs } from "../src/architect/bridges/solver";
import { gradedLines, intervalCells, MESH_NORMAL, refined } from "../src/architect/bridges/mesh";
import { runBridge } from "../src/architect/bridges/compute";
import { buildJunction, CUT, edgeInsulationUsed, FLOOR_RAISE, JUNCTION_TYPES, slabCore, slabOnGroundU, structuralIndex, BREAK_WIDTH } from "../src/architect/bridges/junctions";
import { modelLayers, uOf, RSE, RSI_SIDE, thicknessOf } from "../src/architect/bridges/layers";
import { defaultSettings, FLOORS, junctionInput, ROOFS, type BridgeSettings } from "../src/architect/bridges/settings";
import { requiredFRsi } from "../src/architect/bridges/criterion";
import { CONSTRUCTIONS, getConstruction, getMaterial, prop } from "../src/materials/library";
import { constructionUValue } from "../src/materials/uvalue";
import { checkConstruction, monthlyClimate } from "../src/architect/condensation/construction";
import { readFileSync } from "node:fs";
import { parseEpw } from "../src/climate/epw";

const R = (v: number): SurfaceRs => ({ side: v, up: v, down: v });
const job = (o: Partial<BridgeSettings> = {}) => ({ input: junctionInput({ ...defaultSettings(), ...o }) });

describe("mesh", () => {
  it("keeps every region edge and grades the cells", () => {
    const lines = gradedLines([0, 0.02, 0.26, 0.28, 1.5], MESH_NORMAL);
    for (const v of [0, 0.02, 0.26, 0.28, 1.5]) expect(lines.some((x) => Math.abs(x - v) < 1e-12)).toBe(true);
    for (let i = 1; i < lines.length; i++) expect(lines[i] - lines[i - 1]).toBeGreaterThan(1e-4);
    const c = intervalCells(1, MESH_NORMAL);
    expect(c.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(Math.max(...c)).toBeLessThanOrEqual(MESH_NORMAL.hMax + 1e-12);
    expect(c[0]).toBeCloseTo(MESH_NORMAL.hMin, 12);
  });
});

describe("solver: analytic one-dimensional check", () => {
  it("three-layer wall with surface resistances: heat flow and interface temperatures exact", () => {
    // Layers (outside first): 0.02 m λ 1, 0.2 m λ 0.5, 0.05 m λ 0.04; Rse 0.04, Rsi 0.13; a 1 m strip with adiabatic ends.
    const L = [[0.02, 1], [0.2, 0.5], [0.05, 0.04]];
    const model: Model = { materials: L.map(([, k], i) => ({ id: `m${i}`, lambda: k })), envs: [{ theta: 0, rs: R(0.04), interior: false }, { theta: 20, rs: R(0.13), interior: true }], regions: [] };
    model.regions.push({ kind: "env", env: 0, x0: -0.1, y0: 0, x1: 0, y1: 1 });
    let x = 0;
    L.forEach(([d], i) => { model.regions.push({ kind: "solid", mat: i, x0: x, y0: 0, x1: x + d, y1: 1 }); x += d; });
    model.regions.push({ kind: "env", env: 1, x0: x, y0: 0, x1: x + 0.1, y1: 1 });
    const s = solve(model, MESH_NORMAL);
    const RT = 0.04 + 0.02 / 1 + 0.2 / 0.5 + 0.05 / 0.04 + 0.13;
    expect(s.envFlow[1]).toBeCloseTo(20 / RT, 9);
    expect(s.envFlow[0]).toBeCloseTo(-20 / RT, 9);
    const q = 20 / RT;
    expect(temperatureAt(s, 0, 0.5)).toBeCloseTo(q * 0.04, 8);
    expect(temperatureAt(s, 0.22, 0.3)).toBeCloseTo(q * (0.04 + 0.02 + 0.4), 8);
    expect(temperatureAt(s, 0.27, 0.9)).toBeCloseTo(20 - q * 0.13, 8);
    expect(Math.abs(s.balance)).toBeLessThan(1e-9);
  });
});

/** ISO 10211 Case 1: half a square column, λ = 1, left and bottom 0 °C, top 20 °C, right side the symmetry plane. */
const D0 = R(0);
const case1: Model = {
  materials: [{ id: "m", lambda: 1 }],
  envs: [{ theta: 0, rs: D0, interior: false }, { theta: 20, rs: D0, interior: true }],
  regions: [
    { kind: "env", env: 0, x0: -0.1, y0: -0.1, x1: 0, y1: 0.8 },
    { kind: "env", env: 0, x0: -0.1, y0: -0.1, x1: 0.4, y1: 0 },
    { kind: "env", env: 1, x0: 0, y0: 0.8, x1: 0.4, y1: 0.9 },
    { kind: "solid", mat: 0, x0: 0, y0: 0, x1: 0.4, y1: 0.8 },
  ],
};
/** Expected temperatures (°C) at x = 0.1..0.4 (rows) and y = 0.1..0.7 m (columns). */
const CASE1 = [
  [0.3, 0.7, 1.3, 2.0, 3.2, 5.3, 9.7],
  [0.6, 1.4, 2.3, 3.6, 5.6, 8.6, 13.4],
  [0.8, 1.8, 3.0, 4.7, 7.0, 10.3, 14.7],
  [0.9, 1.9, 3.2, 5.0, 7.5, 10.8, 15.1],
];
/** Analytic solution of the full 0.8 m square (top 20 °C, other sides 0 °C), Fourier series. */
function case1Exact(x: number, y: number): number {
  const L = 0.8;
  let T = 0;
  for (let n = 1; n < 2000; n += 2) {
    const k = (n * Math.PI) / L;
    T += (80 / (n * Math.PI)) * Math.sin(k * x) * Math.exp(k * (y - L)) * (1 - Math.exp(-2 * k * y)) / (1 - Math.exp(-2 * k * L));
  }
  return T;
}
const case1Mesh = { hMin: 0.005, hMax: 0.05, ratio: 1.25 };

describe("ISO 10211 Case 1 (half square column)", () => {
  it("the 28 reference temperatures agree with the analytic series to their rounding", () => {
    for (let i = 0; i < 4; i++) for (let j = 0; j < 7; j++) expect(Math.abs(case1Exact(0.1 * (i + 1), 0.1 * (j + 1)) - CASE1[i][j])).toBeLessThanOrEqual(0.05 + 1e-9);
  });
  it("computed temperatures within 0.1 K of the reference", () => {
    const s = solve(case1, case1Mesh);
    let worst = 0;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 7; j++) worst = Math.max(worst, Math.abs(temperatureAt(s, 0.1 * (i + 1), 0.1 * (j + 1)) - CASE1[i][j]));
    console.log(`ISO 10211 case 1: max |T - T_ref| = ${worst.toFixed(3)} K (${s.nodes} nodes)`);
    expect(worst).toBeLessThan(0.1);
  });
  it("mesh convergence against the analytic solution", () => {
    const errs = [0.5, 1, 2, 4].map((f) => {
      const s = solve(case1, refined(case1Mesh, f));
      let e = 0;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 7; j++) e = Math.max(e, Math.abs(temperatureAt(s, 0.1 * (i + 1), 0.1 * (j + 1)) - case1Exact(0.1 * (i + 1), 0.1 * (j + 1))));
      return e;
    });
    console.log(`case 1 max error vs series, mesh /2 x1 x2 x4: ${errs.map((e) => e.toFixed(4)).join(" ")}`);
    for (let k = 1; k < errs.length; k++) expect(errs[k]).toBeLessThan(errs[k - 1]);
    expect(errs[3]).toBeLessThan(0.01);
  });
});

/** ISO 10211 Case 2: aluminium, wood, insulation and concrete; inside (bottom) 20 °C, Rsi 0.11; outside (top) 0 °C, Rse 0.06. */
const case2: Model = {
  materials: [{ id: "aluminium", lambda: 230 }, { id: "wood", lambda: 0.12 }, { id: "insulation", lambda: 0.029 }, { id: "concrete", lambda: 1.15 }],
  envs: [{ theta: 20, rs: R(0.11), interior: true }, { theta: 0, rs: R(0.06), interior: false }],
  regions: [
    { kind: "env", env: 0, x0: 0, y0: -0.01, x1: 0.5, y1: 0 },
    { kind: "env", env: 1, x0: 0, y0: 0.0475, x1: 0.5, y1: 0.06 },
    { kind: "solid", mat: 2, x0: 0, y0: 0, x1: 0.5, y1: 0.0415 },
    { kind: "solid", mat: 3, x0: 0, y0: 0.0415, x1: 0.5, y1: 0.0475 },
    { kind: "solid", mat: 0, x0: 0, y0: 0, x1: 0.5, y1: 0.0015 },
    { kind: "solid", mat: 0, x0: 0, y0: 0, x1: 0.0015, y1: 0.0365 },
    { kind: "solid", mat: 0, x0: 0, y0: 0.035, x1: 0.015, y1: 0.0365 },
    { kind: "solid", mat: 1, x0: 0, y0: 0.0365, x1: 0.015, y1: 0.0415 },
  ],
};
/** Points (mm) A..I and expected temperatures (°C). */
const CASE2: [string, number, number, number][] = [
  ["A", 0, 47.5, 7.1], ["B", 500, 47.5, 0.8], ["C", 0, 41.5, 7.9], ["D", 15, 41.5, 6.3], ["E", 500, 41.5, 0.8],
  ["F", 0, 36.5, 16.4], ["G", 15, 36.5, 16.3], ["H", 0, 0, 16.8], ["I", 500, 0, 18.3],
];

describe("ISO 10211 Case 2 (composite structure)", () => {
  it("temperatures within 0.1 K and heat flow 9.5 W/m within 0.1 W/m", () => {
    const s = solve(case2, { hMin: 0.0005, hMax: 0.01, ratio: 1.25 });
    const diffs = CASE2.map(([n, x, y, t]) => [n, temperatureAt(s, x / 1000, y / 1000) - t] as const);
    console.log(`ISO 10211 case 2: Φ = ${s.envFlow[0].toFixed(3)} W/m (ref 9.5); ΔT ${diffs.map(([n, d]) => `${n} ${d.toFixed(2)}`).join(", ")}; ${s.nodes} nodes`);
    for (const [n, d] of diffs) expect(Math.abs(d), n).toBeLessThan(0.1);
    expect(Math.abs(s.envFlow[0] - 9.5)).toBeLessThan(0.1);
    expect(Math.abs(s.balance)).toBeLessThan(1e-8);
  });
  it("heat flow converges under refinement (successive changes shrink)", () => {
    const q = [0.5, 1, 2].map((f) => solve(case2, refined({ hMin: 0.0005, hMax: 0.01, ratio: 1.25 }, f)).envFlow[0]);
    expect(Math.abs(q[2] - q[1])).toBeLessThan(Math.abs(q[1] - q[0]));
    expect(Math.abs(q[2] - q[1]) / q[2]).toBeLessThan(0.001);
  });
});

describe("constructions as model layers", () => {
  it("the 1-D U of the modelled layers equals ISO 6946's U of the library construction", () => {
    const k = (id: string) => prop(id, "conductivity");
    for (const c of CONSTRUCTIONS.filter((c) => c.kind === "wall" && !c.door && (c.exposure ?? "exterior") === "exterior")) {
      const ml = modelLayers(c.layers, "wall", k);
      expect(uOf(ml, RSI_SIDE, RSE), c.id).toBeCloseTo(constructionUValue("wall", c.layers, k).uValue, 10);
    }
  });
});

describe("junctions: conventions and physics", () => {
  it("a straight wall has no thermal bridge (psi = 0) and its f_Rsi is ISO 13788's 1 - 0.25 U'", () => {
    const inp = junctionInput(defaultSettings());
    const W = inp.wall, t = W.reduce((s, l) => s + l.thickness, 0);
    const model: Model = { materials: W.map((l) => ({ id: l.material, lambda: l.lambda })), envs: [{ theta: 0, rs: R(RSE), interior: false }, { theta: 20, rs: R(RSI_SIDE), interior: true }], regions: [] };
    model.regions.push({ kind: "env", env: 0, x0: -0.05, y0: 0, x1: 0, y1: 2 }, { kind: "env", env: 1, x0: t, y0: 0, x1: t + 0.05, y1: 2 });
    let x = 0;
    W.forEach((l, i) => { model.regions.push({ kind: "solid", mat: i, x0: x, y0: 0, x1: x + l.thickness, y1: 2 }); x += l.thickness; });
    const s = solve(model, MESH_NORMAL);
    const U = uOf(W, RSI_SIDE, RSE);
    expect(s.envFlow[1] / 20 - U * 2).toBeCloseTo(0, 9);
    const m = solve(model, { ...MESH_NORMAL, envs: [model.envs[0], { ...model.envs[1], rs: R(0.25) }] });
    const fRsi = temperatureAt(m, t, 1) / 20;
    const c = getConstruction("wall-brick-240")!;
    const climate = monthlyClimate(new Array(8760).fill(5), new Array(8760).fill(80));
    const g = checkConstruction(c, prop, climate, { humidityClass: 2, coolTo: null }, (id) => getMaterial(id)?.category === "metal");
    expect(fRsi).toBeCloseTo(1 - 0.25 / (0.25 + W.reduce((a, l) => a + l.R, 0) + RSE), 9);
    // Both this tool and the condensation check use layer resistances that add up to ISO 6946's
    // combined-method R_T (condensation/combined.ts), so the plain-wall f_Rsi is the same number.
    expect(fRsi).toBeCloseTo(g.result!.surface!.fRsi, 9);
    // ... and consistent with the U shown by the condensation check: f = 1 - 0.25 U / (1 + (0.25 - Rsi) U).
    const Ushown = g.uValue;
    expect(g.result!.surface!.fRsi).toBeCloseTo(1 - 0.25 / (1 / Ushown - RSI_SIDE + 0.25), 12);
  });

  it("psi_int - psi_ext = sum U (l_ext - l_int) and the signs of ISO 14683", () => {
    for (const type of JUNCTION_TYPES) {
      const r = runBridge({ ...job({ junction: type }), meshCheck: false });
      const d = r.flanks.reduce((s, f) => s + f.U * (f.lExt - f.lInt), 0);
      expect(r.psiInt - r.psiExt, type).toBeCloseTo(d, 10);
      expect(Math.abs(r.balance), type).toBeLessThan(1e-8);
      expect(r.fRsi, type).toBeGreaterThan(0);
      expect(r.fRsi, type).toBeLessThan(1);
    }
    const corner = runBridge({ ...job({ junction: "corner" }), meshCheck: false });
    expect(corner.psiExt).toBeLessThan(0); // external corner: negative on external dimensions
    expect(corner.psiInt).toBeGreaterThan(0);
    const slab = runBridge({ ...job({ junction: "slab" }), meshCheck: false });
    expect(slab.psiExt).toBeGreaterThan(0); // concrete edge through brick: extra loss
  });

  it("insulation reduces psi and raises f_Rsi", () => {
    const base = runBridge({ ...job({ junction: "slab" }), meshCheck: false });
    const edge = runBridge({ ...job({ junction: "slab", edgeInsulation: 0.05 }), meshCheck: false });
    expect(edge.psiExt).toBeLessThan(base.psiExt);
    expect(edge.fRsi).toBeGreaterThan(base.fRsi);
    const bal = runBridge({ ...job({ junction: "balcony" }), meshCheck: false });
    const brk = runBridge({ ...job({ junction: "balcony", thermalBreak: true }), meshCheck: false });
    expect(brk.psiExt).toBeLessThan(bal.psiExt);
    const conc = runBridge({ ...job({ junction: "window", lintel: "concrete" }), meshCheck: false });
    const none = runBridge({ ...job({ junction: "window", lintel: "none" }), meshCheck: false });
    expect(conc.psiExt).toBeGreaterThan(none.psiExt);
  });

  it("corner is symmetric about the diagonal", () => {
    const jm = buildJunction(junctionInput({ ...defaultSettings(), junction: "corner" }));
    const s = solve(jm.model, MESH_NORMAL);
    for (const [x, y] of [[0.1, 0.5], [0.27, 0.9], [0.0, 1.2], [0.15, 0.28]]) expect(temperatureAt(s, x, y)).toBeCloseTo(temperatureAt(s, y, x), 9);
  });

  it("psi meets the ISO 10211 mesh criterion (< 1 % for the grid halved) and converges", () => {
    const r = runBridge(job({ junction: "slab" }));
    expect(r.meshChange!).toBeLessThan(0.01);
    const psi = [0.5, 1, 2].map((f) => runBridge({ ...job({ junction: "slab" }), mesh: refined(MESH_NORMAL, f), meshCheck: false }).psiExt);
    console.log(`slab edge psi_e, mesh /2 x1 x2: ${psi.map((p) => p.toFixed(4)).join(" ")}`);
    expect(Math.abs(psi[2] - psi[1])).toBeLessThan(Math.abs(psi[1] - psi[0]) + 1e-4);
    expect(Math.abs(psi[2] - psi[1])).toBeLessThan(0.005);
  });

  it("ground: ISO 13370 slab U behaves (larger floors lose less per m²)", () => {
    expect(slabOnGroundU(2, 8, 0.28, 0.1)).toBeGreaterThan(slabOnGroundU(2, 20, 0.28, 0.1));
    expect(slabOnGroundU(2, 8, 0.28, 2)).toBeLessThan(slabOnGroundU(2, 8, 0.28, 0.1));
  });
});

describe("Baghdad defaults (brick 240) and timings", () => {
  it("reports psi and f_Rsi of every junction against Baghdad's f_Rsi,min", () => {
    const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
    const climate = monthlyClimate(epw.dryBulb, epw.rh);
    const req = requiredFRsi(climate, { humidityClass: 2, coolTo: 24 });
    // Same number as the condensation check of a plain wall at the same site.
    const c = getConstruction("wall-brick-240")!;
    const g = checkConstruction(c, prop, climate, { humidityClass: 2, coolTo: 24 }, (id) => getMaterial(id)?.category === "metal");
    expect(req?.fMin).toBeCloseTo(g.result!.surface!.fMinMould, 12);
    const rows: string[] = [`Baghdad f_Rsi,min = ${req ? `${req.fMin.toFixed(3)} (month ${req.month + 1})` : "none"}`];
    const variants: Partial<BridgeSettings>[] = [
      { junction: "slab" }, { junction: "slab", edgeInsulation: 0.05 }, { junction: "slab", wallInsulation: 0.05 },
      { junction: "balcony" }, { junction: "balcony", thermalBreak: true },
      { junction: "roof" }, { junction: "roof", parapet: 0 },
      { junction: "window", lintel: "concrete" }, { junction: "window", lintel: "steel" }, { junction: "window", lintel: "none" },
      { junction: "corner" }, { junction: "ground" },
    ];
    for (const v of variants) {
      const r = runBridge(job(v));
      rows.push(`${JSON.stringify(v)}: psi_e ${r.psiExt.toFixed(3)} psi_i ${r.psiInt.toFixed(3)} L2D ${r.L2D.toFixed(3)} f_Rsi ${r.fRsi.toFixed(3)} mesh ${(100 * r.meshChange!).toFixed(2)} % nodes ${r.nodes} ${r.ms.toFixed(0)} ms`);
      expect(r.ms).toBeLessThan(5000);
    }
    console.log(rows.join("\n"));
  });
});

describe("review fixes (2026-12-11)", () => {
  /** Solid regions that paint the slab's load-bearing layer into the wall (x from the structure to the inside face). */
  const coreInWall = (o: Partial<BridgeSettings>) => {
    const inp = junctionInput({ ...defaultSettings(), ...o });
    const jm = buildJunction(inp);
    const W = inp.wall, t = thicknessOf(W), xs0 = thicknessOf(W.slice(0, structuralIndex(W)));
    return jm.model.regions.filter((r) => r.kind === "solid" && Math.abs(r.x0 - xs0) < 1e-9 && Math.abs(r.x1 - t) < 1e-9).map((r) => jm.model.materials[(r as { mat: number }).mat].id);
  };
  it("S1: every library roof and floor bears on the wall with its structural layer (concrete slab or brick arch)", () => {
    for (const c of ROOFS()) {
      const ids = coreInWall({ junction: "roof", roof: c.id });
      expect(ids.length, c.id).toBeGreaterThan(0);
      for (const id of ids) expect(id, c.id).toMatch(/^concrete|^brick-solid$/);
    }
    for (const c of FLOORS()) for (const id of coreInWall({ junction: "slab", floor: c.id })) expect(id, c.id).toMatch(/^concrete/);
    const trad = junctionInput({ ...defaultSettings(), junction: "roof", roof: "roof-traditional" });
    expect(slabCore(trad.roof.slice().reverse()).layer.material).toBe("brick-solid");
    // Independent check (review, brick arch as the bearing layer): psi_e -0.587, psi_i 0.221, f_Rsi 0.565.
    const r = runBridge({ input: trad, meshCheck: false });
    expect(r.psiExt).toBeCloseTo(-0.587, 2);
    expect(r.psiInt).toBeCloseTo(0.221, 2);
    expect(r.fRsi).toBeCloseTo(0.565, 2);
  });

  it("S2: with ETICS the balcony's thermal break sits in the insulation plane, against the structure", () => {
    const o = { junction: "balcony" as const, thermalBreak: true, wallInsulation: 0.15 };
    const inp = junctionInput({ ...defaultSettings(), ...o });
    const jm = buildJunction(inp);
    const xs0 = thicknessOf(inp.wall.slice(0, structuralIndex(inp.wall)));
    const brk = jm.model.regions.find((r) => r.kind === "solid" && jm.model.materials[r.mat].id === "thermal-break")!;
    expect(brk.x1).toBeCloseTo(xs0, 12);
    expect(brk.x0).toBeCloseTo(xs0 - BREAK_WIDTH, 12);
    // Without ETICS the break stays at the wall's outer face.
    const plain = buildJunction(junctionInput({ ...defaultSettings(), junction: "balcony", thermalBreak: true }));
    const b0 = plain.model.regions.find((r) => r.kind === "solid" && plain.model.materials[r.mat].id === "thermal-break")!;
    expect(b0.x1).toBe(0);
    // The break in the insulation plane cuts the loss: well below the slab through the ETICS.
    const none = runBridge({ ...job({ ...o, thermalBreak: false }), meshCheck: false });
    const withBreak = runBridge({ ...job(o), meshCheck: false });
    expect(withBreak.psiExt).toBeLessThan(0.6 * none.psiExt);
  });

  it("S6: the ground block's mesh grows with B (B = 50 m: few nodes, mesh check < 1 %), unchanged up to B = 8 m", () => {
    const g8 = runBridge(job({ junction: "ground" }));
    expect(g8.nodes).toBe(26990); // the same grid as before the far-field rule (hFar 0.5 m)
    const g50 = runBridge(job({ junction: "ground", floorWidth: 50 }));
    console.log(`ground B = 50 m: psi_e ${g50.psiExt.toFixed(4)} psi_i ${g50.psiInt.toFixed(4)} nodes ${g50.nodes} mesh ${(100 * g50.meshChange!).toFixed(2)} % (psi ${g50.meshPsiChange!.toFixed(4)}) ${g50.ms.toFixed(0)} ms for three solves`);
    expect(g50.nodes).toBeLessThan(45000);
    expect(g50.meshChange!).toBeLessThan(0.01);
    expect(g50.meshPsiChange!).toBeLessThan(0.03); // n/2 -> n; against a 2.5x finer grid psi_e is within 0.008 (review fix notes)
  });

  it("S8: ground lengths: external wall from the outside ground, floor to the wall's outer face", () => {
    const inp = junctionInput({ ...defaultSettings(), junction: "ground" });
    const jm = buildJunction(inp);
    const t = thicknessOf(inp.wall);
    const wall = jm.flanks.find((f) => f.key === "wall")!, floor = jm.flanks.find((f) => f.key === "floor")!;
    expect(wall.lExt).toBeCloseTo(FLOOR_RAISE + CUT, 12);
    expect(wall.lInt).toBeCloseTo(CUT, 12);
    expect(floor.lExt).toBeCloseTo(inp.floorWidth / 2 + t, 12);
    expect(floor.lInt).toBeCloseTo(inp.floorWidth / 2, 12);
  });

  it("N2: a solid island with no surface to any environment is refused, not returned as a start value", () => {
    const m: Model = {
      materials: [{ id: "a", lambda: 1 }],
      envs: [{ theta: 0, rs: R(0.04), interior: false }, { theta: 20, rs: R(0.13), interior: true }],
      regions: [
        { kind: "env", env: 0, x0: -0.1, y0: 0, x1: 0, y1: 1 },
        { kind: "solid", mat: 0, x0: 0, y0: 0, x1: 0.2, y1: 1 },
        { kind: "env", env: 1, x0: 0.2, y0: 0, x1: 0.3, y1: 1 },
        { kind: "solid", mat: 0, x0: 1, y0: 0, x1: 1.2, y1: 1 }, // floating, surrounded by void
      ],
    };
    expect(() => solve(m, MESH_NORMAL)).toThrow(/no boundary condition/);
  });

  it("N3: glazing surfaces take rsGlazing in the f_Rsi run; the window panel is glazing", () => {
    const m: Model = {
      materials: [{ id: "glass", lambda: 1, glazing: true }],
      envs: [{ theta: 0, rs: R(0.04), interior: false }, { theta: 20, rs: R(0.25), interior: true, rsGlazing: 0.13 }],
      regions: [
        { kind: "env", env: 0, x0: -0.1, y0: 0, x1: 0, y1: 1 },
        { kind: "solid", mat: 0, x0: 0, y0: 0, x1: 0.1, y1: 1 },
        { kind: "env", env: 1, x0: 0.1, y0: 0, x1: 0.2, y1: 1 },
      ],
    };
    expect(solve(m, MESH_NORMAL).envFlow[1]).toBeCloseTo(20 / (0.04 + 0.1 + 0.13), 9);
    const w = buildJunction(junctionInput({ ...defaultSettings(), junction: "window" }));
    expect(w.model.materials.find((x) => x.id === "window-panel")).toMatchObject({ noSurfaceCheck: true, glazing: true });
  });

  it("N5: edge insulation is limited so 50 mm of slab bears inside it, and the result says so", () => {
    const inp = { ...junctionInput({ ...defaultSettings(), junction: "slab" }), edgeInsulation: 0.5 };
    const e = edgeInsulationUsed(inp.wall, 0.5);
    expect(e).toBeCloseTo(thicknessOf(inp.wall) - thicknessOf(inp.wall.slice(0, structuralIndex(inp.wall))) - 0.05, 12);
    expect(buildJunction(inp).info?.edgeInsulation).toBeCloseTo(e, 12);
    expect(buildJunction(junctionInput({ ...defaultSettings(), junction: "slab", edgeInsulation: 0.05 })).info).toBeUndefined();
  });
});
