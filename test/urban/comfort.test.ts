/**
 * U1 outdoor comfort run on the worker pool: a 10 m cube on open ground in Baghdad, 21 July. The
 * persons see the cube's walls (no unmatched rays), a person in the cube's afternoon shade is
 * cooler than the open reference and one beside the sunlit west wall warmer; UTCI follows T_mrt.
 * Also: the walls' short spin-up (BUILDING_SPINUP_DAYS) against 60 days.
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildContext } from "../../src/analysis/context";
import { SunHoursPool } from "../../src/analysis/pool";
import { parseEpw } from "../../src/climate/epw";
import { utci } from "../../src/climate/utci";
import { BUILDING_SPINUP_DAYS, runComfort, type ComfortCells } from "../../src/urban/comfortrun";
import { buildingProfile, groundProfile } from "../../src/urban/groundprofiles";
import { groundSurfaceTemperature, TERRAIN } from "../../src/urban/groundtemp";
import { FakeWorker } from "./fakes";

const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
const weather = { location: epw.location, dryBulb: epw.dryBulb, rh: epw.rh, pressure: epw.pressure, windSpeed: epw.windSpeed, windDir: epw.windDir, horIR: epw.horIR, dni: epw.dni, dhi: epw.dhi, ghi: epw.ghi };

describe("U1 outdoor comfort run", () => {
  it("a cube on open ground: shade cools, a sunlit wall warms, UTCI follows T_mrt", async () => {
    const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
    pool.setContext(buildContext([new THREE.BoxGeometry(10, 10, 10).translate(0, 0, 5)]));
    const s = 2;
    const gp: number[] = [];
    for (let x = -21; x <= 21; x += s) for (let y = -21; y <= 21; y += s) if (Math.abs(x) > 5 || Math.abs(y) > 5) gp.push(x, y, 0);
    const ground: ComfortCells = { points: Float32Array.from(gp), normals: Float32Array.from(gp.map((_, i) => (i % 3 === 2 ? 1 : 0))), profile: new Uint8Array(gp.length / 3), profiles: [groundProfile("ground-soil-dry").profile] };
    const bp: number[] = [], bn: number[] = [], bk: number[] = [];
    for (let u = -4; u <= 4; u += s) for (let z = 1; z < 10; z += s) {
      bp.push(5, u, z, -5, u, z, u, 5, z, u, -5, z); bn.push(1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0); bk.push(0, 0, 0, 0);
    }
    for (let u = -4; u <= 4; u += s) for (let v = -4; v <= 4; v += s) { bp.push(u, v, 10); bn.push(0, 0, 1); bk.push(1); }
    const building: ComfortCells = { points: Float32Array.from(bp), normals: Float32Array.from(bn), profile: Uint8Array.from(bk), profiles: [buildingProfile("none", "wall", 25).profile, buildingProfile("none", "roof", 25).profile] };
    const r = await runComfort({ pool, ground, openProfile: 0, building, cellSize: s, weather, north: 0, month: 7, day: 21, groundZ: 0, spinupDays: 6, terrain: "suburbs" });
    pool.dispose();
    expect(r.personCell.length).toBe(ground.profile.length);
    expect(r.unmatchedShare).toBe(0);
    const at = (x: number, y: number) => {
      for (let p = 0; p < r.personCell.length; p++) { const c = r.personCell[p]; if (ground.points[3 * c] === x && ground.points[3 * c + 1] === y) return p; }
      throw new Error("no person");
    };
    const east = at(7, 1), west = at(-7, 1), h = 16;
    const T = (p: number) => r.tmrt[p * 24 + h];
    process.stderr.write(`16:00 T_mrt: west (sunlit wall) ${T(west).toFixed(1)}, open ${r.open.tmrt[h].toFixed(1)}, east (shade) ${T(east).toFixed(1)}; air ${r.air[h].toFixed(1)}; UTCI open ${r.open.utci[h].toFixed(1)}\n`);
    expect(T(west)).toBeGreaterThan(r.open.tmrt[h] + 1);
    expect(T(east)).toBeLessThan(r.open.tmrt[h] - 10);
    // UTCI from the polynomial at the same inputs.
    expect(r.utci[east * 24 + h]).toBeCloseTo(utci(r.air[h], T(east), r.wind[h], r.rh[h]), 3);
    expect(r.utci[west * 24 + h]).toBeGreaterThan(r.utci[east * 24 + h]);
    // At night the cube's warm walls keep the persons beside it warmer than the open reference.
    expect(r.tmrt[west * 24 + 3]).toBeGreaterThan(r.open.tmrt[3]);
  }, 120_000);

  it(`walls and roofs: ${BUILDING_SPINUP_DAYS} days of spin-up are within 0.01 K of 60`, () => {
    let worst = 0;
    for (const kind of ["wall", "roof"] as const) for (const outDay of [15, 100, 200, 330]) {
      const prof = buildingProfile("none", kind, 25).profile;
      const run = (days: number) => {
        const s = outDay * 24 - days * 24, H = (days + 1) * 24;
        const at = (a: Float32Array, i: number) => a[(s + i + 8760) % 8760];
        const sl = (a: Float32Array) => Float64Array.from({ length: H }, (_, i) => at(a, i));
        const G = Float64Array.from({ length: H }, (_, i) => at(epw.ghi, i) * (kind === "wall" ? 0.6 : 1));
        return groundSurfaceTemperature(prof, { tAir: sl(epw.dryBulb), rh: sl(epw.rh), pressure: sl(epw.pressure), wind: sl(epw.windSpeed), ir: sl(epw.horIR), day: G.map((g) => (g > 0 ? 1 : 0)), tAir0: at(epw.dryBulb, -1) },
          G, kind === "wall" ? 0.5 : 1, { bottomT: 23, terrain: TERRAIN.suburbs, warmupDays: 20, cosTilt: kind === "wall" ? 0 : 1 }).surface.slice(days * 24);
      };
      const ref = run(60), x = run(BUILDING_SPINUP_DAYS);
      for (let i = 0; i < 24; i++) worst = Math.max(worst, Math.abs(x[i] - ref[i]));
    }
    process.stderr.write(`building spin-up ${BUILDING_SPINUP_DAYS} d vs 60 d: worst ${worst.toFixed(4)} K\n`);
    expect(worst).toBeLessThan(0.01);
  });
});
