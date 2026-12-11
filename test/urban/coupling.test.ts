/**
 * Longwave coupling of the surfaces (review S3). The excess longwave a surface cell gets from what
 * it sees (mrt.ts surfaceLwExcess) against the analytic view factors of a long wall, and the effect
 * of the one coupling pass on a sunlit paved court in front of a west wall (Baghdad, 21 July).
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildContext } from "../../src/analysis/context";
import { SunHoursPool } from "../../src/analysis/pool";
import { packOccluder } from "../../src/analysis/sunhours";
import { radiationDirections } from "../../src/analysis/radiation";
import { skyPatches } from "../../src/analysis/sky";
import { parseEpw } from "../../src/climate/epw";
import { runComfort, type ComfortCells } from "../../src/urban/comfortrun";
import { buildingProfile, groundProfile } from "../../src/urban/groundprofiles";
import { mrtTables, SIGMA, surfaceLwExcess, WORLD_PLANES, type MrtField, type MrtSetup } from "../../src/urban/mrt";
import { makeClosestHit } from "../../src/urban/mrtrays";
import { FakeWorker } from "./fakes";

const K4 = (t: number) => SIGMA * (t + 273.15) ** 4;

function quietSetup(field: MrtField, tAir: number, openT: number): MrtSetup {
  const p = skyPatches(1), P = p.count, H = 24;
  const om = new Float64Array(2 * P); om.set(p.solidAngle); om.set(p.solidAngle, P);
  return {
    field, open: { temp: new Float32Array(H).fill(openT), irr: new Float32Array(H), albedo: 0.2, emissivity: 1 }, groundZ: 0, hours: H, planes: WORLD_PLANES,
    dirs: radiationDirections(p, 0).vectors, omega: om, patches: P, diffuse: new Float32Array(H * P), ir: new Float32Array(H).fill(400),
    tAir: new Float32Array(H).fill(tAir), sunVectors: new Float32Array(0), sunHour: new Int32Array(0), dni: new Float32Array(0), leafOff: new Uint8Array(H),
  };
}

describe("longwave coupling of the surfaces (review S3)", () => {
  it("excess longwave against the analytic view factors of a long wall", () => {
    // A wall 10 m high and 400 m long (x = 0, facing +x), black, at 60 °C; air 40 °C; open ground 55 °C.
    const Hw = 10, Lw = 400, ta = 40, tw = 60, tg = 55, s = 1;
    const hit = makeClosestHit(packOccluder(buildContext([new THREE.BoxGeometry(0.3, Lw, Hw).translate(-0.15, 0, Hw / 2)])));
    const pts: number[] = [], nrm: number[] = [];
    for (let y = -Lw / 2 + s / 2; y < Lw / 2; y += s) for (let z = s / 2; z < Hw; z += s) { pts.push(0, y, z); nrm.push(1, 0, 0); }
    const n = pts.length / 3, H = 24;
    const field: MrtField = {
      points: Float32Array.from(pts), normals: Float32Array.from(nrm), temp: new Float32Array(n * H).fill(tw), irr: new Float32Array(n * H),
      albedo: new Float32Array(n), emissivity: new Float32Array(n).fill(1), size: s,
    };
    const st = quietSetup(field, ta, tg), tb = mrtTables(st);
    const lines: string[] = [];
    let worst = 0;
    // A level ground cell d m in front of the wall: F = (1 − d/√(d² + H²))/2 (infinite strip).
    for (const d of [0.5, 1, 2, 5, 10, 20]) {
      const e = surfaceLwExcess(st, tb, { points: Float32Array.of(d, 0.3, 0), normals: Float32Array.of(0, 0, 1), offset: 0.1 }, hit, null);
      const F = (1 - d / Math.hypot(d, Hw)) / 2, want = F * (K4(tw) - K4(ta));
      worst = Math.max(worst, Math.abs(e[12] - want));
      lines.push(`ground d ${d} m: ${e[12].toFixed(1)} (F ${F.toFixed(3)}: ${want.toFixed(1)})`);
      for (let h = 0; h < H; h++) expect(e[h]).toBe(e[12]);
    }
    // A wall cell sees the open ground over half its hemisphere and the sky over the rest.
    const e = surfaceLwExcess(st, tb, { points: Float32Array.of(0, 0.3, 5.2), normals: Float32Array.of(1, 0, 0), offset: 0.1 }, hit, null);
    const want = 0.5 * (K4(tg) - K4(ta));
    lines.push(`wall cell: ${e[12].toFixed(1)} (F 0.5: ${want.toFixed(1)})`);
    worst = Math.max(worst, Math.abs(e[12] - want));
    process.stderr.write(`excess longwave W/m2 (290 directions vs analytic): ${lines.join("; ")}; worst ${worst.toFixed(2)} W/m2\n`);
    // The 290 directions' own error (as for the persons): 6.1 W/m² (8 %) at 0.5 m, where the wall
    // fills the lowest band of sky patches, under 2 W/m² from 2 m on.
    expect(worst).toBeLessThan(7);
    // A cell facing the open sky gets nothing.
    const sky = surfaceLwExcess(st, tb, { points: Float32Array.of(300, 0, 0), normals: Float32Array.of(0, 0, 1), offset: 0.1 }, hit, null);
    expect(sky.every((v) => v === 0)).toBe(true);
  });

  it("sunlit paving in front of a west wall: one coupling pass", async () => {
    const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
    const weather = { location: epw.location, dryBulb: epw.dryBulb, rh: epw.rh, pressure: epw.pressure, windSpeed: epw.windSpeed, windDir: epw.windDir, horIR: epw.horIR, dni: epw.dni, dhi: epw.dhi, ghi: epw.ghi };
    // A building 20 x 40 x 12 m (x 0..20); its west wall (x = 0, facing −x) gets the afternoon sun
    // and looks onto a paved court 15 x 20 m.
    const s = 1, Hw = 12;
    const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
    pool.setContext(buildContext([new THREE.BoxGeometry(20, 40, Hw).translate(10, 0, Hw / 2)]));
    const gp: number[] = [];
    for (let x = -14.5; x < 0; x += s) for (let y = -9.5; y < 10; y += s) gp.push(x, y, 0);
    const ground: ComfortCells = { points: Float32Array.from(gp), normals: Float32Array.from(gp.map((_, i) => (i % 3 === 2 ? 1 : 0))), profile: new Uint8Array(gp.length / 3), profiles: [groundProfile("asphalt-aged").profile] };
    const bp: number[] = [], bn: number[] = [];
    for (let y = -19.5; y < 20; y += s) for (let z = 0.5; z < Hw; z += s) { bp.push(0, y, z); bn.push(-1, 0, 0); }
    const building: ComfortCells = { points: Float32Array.from(bp), normals: Float32Array.from(bn), profile: new Uint8Array(bp.length / 3), profiles: [buildingProfile("none", "wall", 25).profile] };
    const base = { pool, ground, openProfile: 0, building, cellSize: s, weather, north: 0, month: 7, day: 21, groundZ: 0, spinupDays: 10, terrain: "suburbs" as const };
    let t0 = Date.now();
    const off = await runComfort({ ...base, coupling: false });
    const tOff = (Date.now() - t0) / 1000;
    t0 = Date.now();
    const on = await runComfort(base);
    const tOn = (Date.now() - t0) / 1000;
    pool.dispose();
    const H = 24;
    const cellAt = (pts: Float32Array, x: number, y: number, z: number) => {
      for (let c = 0; c < pts.length / 3; c++) if (Math.abs(pts[3 * c] - x) < 1e-3 && Math.abs(pts[3 * c + 1] - y) < 1e-3 && Math.abs(pts[3 * c + 2] - z) < 1e-3) return c;
      throw new Error("no cell");
    };
    const peak = (a: Float32Array, c: number) => Math.max(...a.subarray(c * H, c * H + H));
    const wallC = cellAt(building.points, 0, 0.5, 1.5), pavNear = cellAt(ground.points, -0.5, 0.5, 0), pavFar = cellAt(ground.points, -14.5, 0.5, 0);
    const wOff = peak(off.building!.surface, wallC), wOn = peak(on.building!.surface, wallC);
    const pOff = peak(off.ground.surface, pavNear), pOn = peak(on.ground.surface, pavNear);
    const fOff = peak(off.ground.surface, pavFar), fOn = peak(on.ground.surface, pavFar);
    const person = (r: typeof on, c: number) => r.personCell.indexOf(c);
    const pn = person(on, pavNear), pf = person(on, cellAt(ground.points, -4.5, 0.5, 0));
    let dT = 0, dHour = 0;
    for (let h = 0; h < H; h++) { const d = on.tmrt[pn * H + h] - off.tmrt[pn * H + h]; if (Math.abs(d) > Math.abs(dT)) { dT = d; dHour = h; } }
    const at16 = (r: typeof on, p: number) => r.tmrt[p * H + 16];
    process.stderr.write(
      `coupling, west wall over aged asphalt, 21 Jul: wall 1.5 m peak ${wOff.toFixed(1)} -> ${wOn.toFixed(1)} °C; paving 0.5 m from wall peak ${pOff.toFixed(1)} -> ${pOn.toFixed(1)}; ` +
      `paving 14.5 m peak ${fOff.toFixed(1)} -> ${fOn.toFixed(1)}; T_mrt 16:00 at 0.5 m ${at16(off, pn).toFixed(1)} -> ${at16(on, pn).toFixed(1)}, at 4.5 m ${at16(off, pf).toFixed(1)} -> ${at16(on, pf).toFixed(1)}; ` +
      `largest T_mrt change at 0.5 m ${dT.toFixed(2)} K (${dHour}:00); rerun ground ${on.coupled.ground}/${ground.profile.length}, wall ${on.coupled.building}/${building.profile.length}, largest surface change ${on.coupled.maxChange.toFixed(2)} K; ` +
      `run ${tOff.toFixed(1)} s -> ${tOn.toFixed(1)} s\n`);
    expect(off.coupled.ground + off.coupled.building).toBe(0);
    // The wall sees hot asphalt and the asphalt near the wall sees a hot wall: both warmer.
    expect(wOn).toBeGreaterThan(wOff + 0.5);
    expect(pOn).toBeGreaterThan(pOff + 0.2);
    // Far from the wall less (and there the shaded wall of the early afternoon is cooler than the air).
    expect(Math.abs(fOn - fOff)).toBeLessThan(pOn - pOff);
    expect(at16(on, pn)).toBeGreaterThan(at16(off, pn));
  }, 300_000);
});
