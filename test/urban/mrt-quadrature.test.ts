/**
 * T_mrt beside walls and at a building corner against a fine quadrature (400,000 directions with
 * the hit surface found from the geometry), and the north-angle invariance of the person. Black
 * surfaces, no sun: the longwave geometry alone (matching of hits to cells, the 290 directions).
 * The field keeps the cells under the building and behind the wall (at 25 °C) on purpose: a hit
 * must never take a cell that cannot see it. What is left is the 290 directions' own error
 * (−0.67 K at most here, the same at 0.5 and 2 m cells).
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildContext } from "../../src/analysis/context";
import { emptyOccluder, packOccluder } from "../../src/analysis/sunhours";
import { radiationDirections } from "../../src/analysis/radiation";
import { skyPatches } from "../../src/analysis/sky";
import { parseEpw } from "../../src/climate/epw";
import { mrtCells, mrtTables, PERSON, planeWeights, SIGMA, WORLD_PLANES, type MrtField, type MrtSetup } from "../../src/urban/mrt";
import { makeClosestHit } from "../../src/urban/mrtrays";
import { mrtSetupFor } from "../../src/urban/mrtrun";

const K4 = (t: number) => SIGMA * (t + 273.15) ** 4;
const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]], UP = [0, 0, 1], DOWN = [0, 0, -1];
const PL = [...SIDES, UP, DOWN];
const F = [0.22, 0.22, 0.22, 0.22, 0.06, 0.06];
const tmrtLw = (L: number[]) => { let s = 0; for (let i = 0; i < 6; i++) s += F[i] * PERSON.emissivity * L[i]; return (s / (PERSON.emissivity * SIGMA)) ** 0.25 - 273.15; };

/** Plane irradiances by a Fibonacci sphere of N directions. */
function quadrature(hit: (o: number[], d: number[]) => number, rad: (o: number[], d: number[], t: number) => number, o: number[], N = 400000) {
  const L = [0, 0, 0, 0, 0, 0], ga = Math.PI * (3 - Math.sqrt(5));
  for (let k = 0; k < N; k++) {
    const z = 1 - (2 * k + 1) / N, r = Math.sqrt(1 - z * z), ph = ga * k;
    const d = [r * Math.cos(ph), r * Math.sin(ph), z];
    const R = rad(o, d, hit(o, d));
    for (let i = 0; i < 6; i++) { const c = d[0] * PL[i]![0]! + d[1] * PL[i]![1]! + d[2] * PL[i]![2]!; if (c > 0) L[i] += (R * c * 4 * Math.PI) / N; }
  }
  return L;
}

function quietSetup(field: MrtField, tAir: number, ir: number, openT: number): MrtSetup {
  const p = skyPatches(1), P = p.count, H = 24;
  const om = new Float64Array(2 * P); om.set(p.solidAngle); om.set(p.solidAngle, P);
  return {
    field, open: { temp: new Float32Array(H).fill(openT), irr: new Float32Array(H), albedo: 0.2, emissivity: 1 }, groundZ: 0, hours: H, planes: WORLD_PLANES,
    dirs: radiationDirections(p, 0).vectors, omega: om, patches: P, diffuse: new Float32Array(H * P), ir: new Float32Array(H).fill(ir),
    tAir: new Float32Array(H).fill(tAir), sunVectors: new Float32Array(0), sunHour: new Int32Array(0), dni: new Float32Array(0), leafOff: new Uint8Array(H),
  };
}

function fieldOf(pts: number[], nrm: number[], tv: number[], s: number): MrtField {
  const n = pts.length / 3, H = 24, temp = new Float32Array(n * H);
  for (let c = 0; c < n; c++) temp.fill(tv[c]!, c * H, c * H + H);
  return { points: Float32Array.from(pts), normals: Float32Array.from(nrm), temp, irr: new Float32Array(n * H), albedo: new Float32Array(n), emissivity: new Float32Array(n).fill(1), size: s };
}

describe("T_mrt against a fine quadrature", () => {
  it("person beside a long tall wall, ground cells on both sides of it", () => {
    const Hw = 30, Lw = 200, thick = 0.3, ir = 400, ta = 40;
    let worst = 0;
    for (const [Tw, Tg] of [[60, 45], [40, 60]] as const) for (const dist of [1, 2, 5]) {
      const hit = makeClosestHit(packOccluder(buildContext([new THREE.BoxGeometry(thick, 2 * Lw, Hw).translate(-dist - thick / 2, 0, Hw / 2)])));
      const o = [0, 0, 1.1];
      const rad = (oo: number[], d: number[], t: number) => {
        const tg = d[2]! < 0 ? oo[2]! / -d[2]! : Infinity;
        if (tg < t) return K4(Tg) / Math.PI;
        return t === Infinity ? ir / Math.PI : K4(Tw) / Math.PI;
      };
      const ref = tmrtLw(quadrature((oo, d) => hit(oo[0]!, oo[1]!, oo[2]!, d[0]!, d[1]!, d[2]!), rad, o));
      for (const s of [0.5, 1, 2, 3.5]) {
        const pts: number[] = [], nrm: number[] = [], tv: number[] = [];
        for (let y = -Lw + s / 2; y < Lw; y += s) for (let z = s / 2; z < Hw; z += s) { pts.push(-dist, y, z); nrm.push(1, 0, 0); tv.push(Tw); }
        // ground on both sides of the wall (behind it at an indoor-like 25 °C)
        for (let x = -60 + s / 2; x < 60; x += s) for (let y = -60 + s / 2; y < 60; y += s) { pts.push(x, y, 0); nrm.push(0, 0, 1); tv.push(x < -dist ? 25 : Tg); }
        const st = quietSetup(fieldOf(pts, nrm, tv, s), ta, ir, Tg);
        const r = mrtCells(st, mrtTables(st), { points: Float32Array.from(o) }, hit, null);
        const err = r.tmrt[0]! - ref;
        worst = Math.max(worst, Math.abs(err));
        expect(r.unmatched).toBe(0);
        expect(Math.abs(err), `wall ${Tw}, ground ${Tg}, ${dist} m, cells ${s} m`).toBeLessThan(0.7);
      }
    }
    console.log(`wall: worst |T_mrt − quadrature| ${worst.toFixed(2)} K over 24 cases`);
  });

  it("persons at a building corner, with indoor ground cells under the building", () => {
    const B = 20, Hb = 15, Tx = 65, Ty = 38, Tg = 55, Troof = 70, ir = 400, ta = 42, indoor = 25;
    const hit = makeClosestHit(packOccluder(buildContext([new THREE.BoxGeometry(B, B, Hb).translate(B / 2, B / 2, Hb / 2)])));
    const rad = (o: number[], d: number[], t: number) => {
      const tg = d[2]! < 0 ? o[2]! / -d[2]! : Infinity;
      if (tg < t) return K4(Tg) / Math.PI;
      if (t === Infinity) return ir / Math.PI;
      const x = o[0]! + d[0]! * t, y = o[1]! + d[1]! * t, z = o[2]! + d[2]! * t;
      if (Math.abs(x) < 1e-4) return K4(Tx) / Math.PI;
      if (Math.abs(y) < 1e-4) return K4(Ty) / Math.PI;
      if (Math.abs(z - Hb) < 1e-4) return K4(Troof) / Math.PI;
      return K4(ta) / Math.PI;
    };
    let worst = 0;
    for (const o of [[-0.5, -0.5, 1.1], [-1, 2, 1.1], [-1, -1, 1.1], [2, -1.5, 1.1]]) {
      const ref = tmrtLw(quadrature((oo, d) => hit(oo[0]!, oo[1]!, oo[2]!, d[0]!, d[1]!, d[2]!), rad, o));
      for (const s of [0.5, 1, 2, 3.5]) {
        const pts: number[] = [], nrm: number[] = [], tv: number[] = [];
        for (let u = s / 2; u < B; u += s) for (let z = s / 2; z < Hb; z += s) {
          pts.push(0, u, z); nrm.push(-1, 0, 0); tv.push(Tx);
          pts.push(u, 0, z); nrm.push(0, -1, 0); tv.push(Ty);
          pts.push(B, u, z); nrm.push(1, 0, 0); tv.push(ta);
          pts.push(u, B, z); nrm.push(0, 1, 0); tv.push(ta);
        }
        for (let u = s / 2; u < B; u += s) for (let v = s / 2; v < B; v += s) { pts.push(u, v, Hb); nrm.push(0, 0, 1); tv.push(Troof); }
        for (let x = -40 + s / 2; x < 60; x += s) for (let y = -40 + s / 2; y < 60; y += s) {
          pts.push(x, y, 0); nrm.push(0, 0, 1); tv.push(x > 0 && x < B && y > 0 && y < B ? indoor : Tg);
        }
        const st = quietSetup(fieldOf(pts, nrm, tv, s), ta, ir, Tg);
        const r = mrtCells(st, mrtTables(st), { points: Float32Array.from(o) }, hit, null);
        const err = r.tmrt[0]! - ref;
        worst = Math.max(worst, Math.abs(err));
        expect(r.unmatched).toBe(0);
        expect(Math.abs(err), `corner person ${o.join(",")}, cells ${s} m`).toBeLessThan(0.9);
      }
    }
    console.log(`corner: worst |T_mrt − quadrature| ${worst.toFixed(2)} K over 16 cases`);
  });
});

describe("single sheets seen from behind (review S5)", () => {
  it("a person under a canopy drawn as one upward sheet sees its underside at the sheet's temperature", () => {
    const Tc = 62, Tg = 48, ir = 380, ta = 36, Hc = 3, half = 10;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(Float32Array.of(-half, -half, Hc, half, -half, Hc, half, half, Hc, -half, -half, Hc, half, half, Hc, -half, half, Hc), 3));
    const hit = makeClosestHit(packOccluder(buildContext([g])));
    const rad = (o: number[], d: number[], t: number) => {
      const tg = d[2]! < 0 ? o[2]! / -d[2]! : Infinity;
      if (tg < t) return K4(Tg) / Math.PI;
      return t === Infinity ? ir / Math.PI : K4(Tc) / Math.PI;
    };
    const o = [2, 1, 1.1];
    const ref = tmrtLw(quadrature((oo, d) => hit(oo[0]!, oo[1]!, oo[2]!, d[0]!, d[1]!, d[2]!), rad, o));
    // The same geometry summed over the code's own 290 directions: what is left against the
    // quadrature is the directions' error, not the matching.
    const st0 = quietSetup(fieldOf([], [], [], 1), ta, ir, Tg), pw = planeWeights(st0.dirs, st0.omega, WORLD_PLANES), L = [0, 0, 0, 0, 0, 0];
    for (let d = 0; d < st0.omega.length; d++) {
      const dv = [st0.dirs[3 * d]!, st0.dirs[3 * d + 1]!, st0.dirs[3 * d + 2]!];
      const R = rad(o, dv, hit(o[0]!, o[1]!, o[2]!, dv[0]!, dv[1]!, dv[2]!));
      for (let i = 0; i < 6; i++) L[i] += R * pw.w[6 * d + i]!;
    }
    const ref290 = tmrtLw(L);
    for (const s of [0.5, 1, 2]) {
      const pts: number[] = [], nrm: number[] = [], tv: number[] = [];
      for (let x = -half + s / 2; x < half; x += s) for (let y = -half + s / 2; y < half; y += s) { pts.push(x, y, Hc); nrm.push(0, 0, 1); tv.push(Tc); }
      const nCanopy = pts.length / 3;
      for (let x = -40 + s / 2; x < 40; x += s) for (let y = -40 + s / 2; y < 40; y += s) { pts.push(x, y, 0); nrm.push(0, 0, 1); tv.push(Tg); }
      const field = fieldOf(pts, nrm, tv, s);
      const oneSided = quietSetup(field, ta, ir, Tg);
      const r1 = mrtCells(oneSided, mrtTables(oneSided), { points: Float32Array.from(o) }, hit, null);
      const two = quietSetup({ ...field, twoSided: Uint8Array.from({ length: pts.length / 3 }, (_, c) => (c < nCanopy ? 1 : 0)) }, ta, ir, Tg);
      const r2 = mrtCells(two, mrtTables(two), { points: Float32Array.from(o) }, hit, null);
      console.log(`canopy sheet, cells ${s} m: quadrature ${ref.toFixed(2)}, 290 directions ${ref290.toFixed(2)}, two-sided ${r2.tmrt[0]!.toFixed(2)} (unmatched ${r2.unmatched}), one-sided ${r1.tmrt[0]!.toFixed(2)} (unmatched ${r1.unmatched})`);
      expect(r2.unmatched).toBe(0);
      expect(r1.unmatched).toBeGreaterThan(50);
      expect(Math.abs(r2.tmrt[0]! - ref290)).toBeLessThan(0.05);
      expect(Math.abs(r2.tmrt[0]! - ref)).toBeLessThan(1);
      expect(ref - r1.tmrt[0]!).toBeGreaterThan(2);
    }
  });
});

describe("north angle", () => {
  it("open ground: T_mrt does not depend on the model's north angle", () => {
    const epw = parseEpw(readFileSync(new URL("../../data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", import.meta.url), "utf8"));
    const weather = { location: epw.location, dryBulb: epw.dryBulb, horIR: epw.horIR, dni: epw.dni, dhi: epw.dhi, ghi: epw.ghi };
    const H = 24;
    const open = { temp: new Float32Array(H).fill(55), irr: new Float32Array(H).fill(800), albedo: 0.25, emissivity: 0.93 };
    const field: MrtField = { points: new Float32Array(0), normals: new Float32Array(0), temp: new Float32Array(0), irr: new Float32Array(0), albedo: new Float32Array(0), emissivity: new Float32Array(0), size: 1 };
    const run = (north: number) => {
      const s = mrtSetupFor({ field, open, weather: weather as never, north, month: 7, day: 21, groundZ: 0 });
      return mrtCells(s, mrtTables(s), { points: Float32Array.of(0, 0, 1.1) }, makeClosestHit(emptyOccluder()), null).tmrt;
    };
    const base = run(0);
    let worst = 0;
    for (const n of [15, 30, 45, 60, 90, 137]) {
      const v = run(n);
      for (let h = 0; h < H; h++) worst = Math.max(worst, Math.abs(v[h]! - base[h]!));
    }
    console.log(`open ground, north 15..137°: worst change ${worst.toExponential(2)} K`);
    expect(worst).toBeLessThan(1e-3);
  });
});
