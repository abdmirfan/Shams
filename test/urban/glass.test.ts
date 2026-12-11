/**
 * Review S7: glass on the rays of outdoor comfort. A glazing unit counts once per ray (two sheets or
 * a thin solid); a ground cell under a large glass canopy gets τ_sol of the open cell's sun and sky
 * and sees no longwave sky; a person under it equals the same person with the sun and sky scaled by
 * τ_sol and the sky's longwave replaced by the canopy's (a different path through the code, no
 * glass involved).
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildContext } from "../../src/analysis/context";
import { SunHoursPool } from "../../src/analysis/pool";
import { emptyOccluder } from "../../src/analysis/sunhours";
import { parseEpw } from "../../src/climate/epw";
import { prop } from "../../src/materials/library";
import { buildGlassIndex, glassTransmit } from "../../src/urban/glass";
import { groundProfile, solarTransmittance } from "../../src/urban/groundprofiles";
import { runGroundTemperature } from "../../src/urban/groundrun";
import { mrtCells, mrtTables, SIGMA, type MrtField } from "../../src/urban/mrt";
import { makeClosestHit } from "../../src/urban/mrtrays";
import { mrtSetupFor } from "../../src/urban/mrtrun";
import { FakeWorker } from "./fakes";

const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
const weather = { location: epw.location, dryBulb: epw.dryBulb, rh: epw.rh, pressure: epw.pressure, windSpeed: epw.windSpeed, horIR: epw.horIR, dni: epw.dni, dhi: epw.dhi, ghi: epw.ghi };

/** Horizontal quad at z (two triangles, normal up). */
const quadZ = (h: number, z: number) => [-h, -h, z, h, -h, z, h, h, z, -h, -h, z, h, h, z, -h, h, z];
/** Vertical quad at x. */
const quadX = (x: number, h: number) => [x, -h, -h, x, h, -h, x, h, h, x, -h, -h, x, h, h, x, -h, h];

describe("glass on a ray", () => {
  it("one sheet, a unit of two sheets 2 cm apart, a 24 mm solid, two facades 10 m apart", () => {
    const tau = (pos: number[], t: number) => buildGlassIndex({ positions: Float32Array.from(pos), tau: new Float32Array(pos.length / 9).fill(t) });
    const ray = (gi: ReturnType<typeof tau>) => glassTransmit(gi, -50, 0.3, 0.2, 1, 0, 0);
    expect(ray(tau(quadX(0, 5), 0.6))).toBeCloseTo(0.6, 6);
    expect(ray(tau([...quadX(0, 5), ...quadX(0.02, 5)], 0.6))).toBeCloseTo(0.6, 6);
    const box = new THREE.BoxGeometry(0.024, 10, 10).toNonIndexed().getAttribute("position").array as Float32Array;
    expect(ray(tau(Array.from(box), 0.6))).toBeCloseTo(0.6, 6);
    expect(ray(tau([...quadX(0, 5), ...quadX(10, 5)], 0.6))).toBeCloseTo(0.36, 6);
    // Stops at tMax (an opaque hit first), and nothing without glass.
    expect(glassTransmit(tau(quadX(0, 5), 0.6), -50, 0.3, 0.2, 1, 0, 0, 40)).toBe(1);
    expect(glassTransmit(null, 0, 0, 0, 1, 0, 0)).toBe(1);
  });

  it("τ_sol of library glass and of the generic window; opaque materials 0", () => {
    expect(solarTransmittance("glass-double-clear")).toBeCloseTo(prop("glass-double-clear", "solTrans")!, 2);
    expect(solarTransmittance("glass-single-clear")).toBeCloseTo(0.775, 3);
    expect(solarTransmittance("generic-window")).toBeCloseTo(0.355, 9);
    expect(solarTransmittance("generic-wall")).toBe(0);
  });
});

describe("under a large glass canopy, Baghdad 21 July", () => {
  const T = 0.6, half = 400, Hc = 3;

  it("a ground cell: τ_sol of the open cell's shortwave every hour, no longwave sky", async () => {
    const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
    pool.setContext(buildContext([new THREE.BoxGeometry(1, 1, 1).translate(3000, 3000, 0.5)]));
    const glass = { positions: Float32Array.from(quadZ(half, Hc)), tau: Float32Array.of(T, T) };
    try {
      const r = await runGroundTemperature({
        pool, cells: { points: Float32Array.of(0, 0, 0, 1500, 0, 0), normals: Float32Array.of(0, 0, 1, 0, 0, 1), profile: Uint8Array.of(0, 0) },
        profiles: [groundProfile("paving-concrete").profile], weather, north: 0, month: 7, day: 21, spinupDays: 3, glass,
      });
      let worst = 0, noon = 0;
      for (let h = 0; h < 24; h++) {
        const open = r.irradiance[24 + h], under = r.irradiance[h];
        if (open > 50) worst = Math.max(worst, Math.abs(under / open - T));
        if (h === 12) noon = under;
      }
      let pk = -Infinity, pkOpen = -Infinity;
      for (let h = 0; h < 24; h++) { pk = Math.max(pk, r.surface[h]); pkOpen = Math.max(pkOpen, r.surface[24 + h]); }
      process.stderr.write(`glass canopy (tau ${T}): irradiance under / open worst |ratio - tau| ${worst.toExponential(2)}, noon ${noon.toFixed(0)} W/m2; sky view under ${r.skyView[0].toFixed(4)}; paving peak ${pk.toFixed(1)} °C (open ${pkOpen.toFixed(1)})\n`);
      expect(worst).toBeLessThan(0.01);
      expect(r.skyView[0]).toBeLessThan(0.01);
      expect(r.skyView[1]).toBeCloseTo(1, 6);
    } finally { pool.dispose(); }
  }, 120_000);

  it("a person: equals the open person with sun and sky × τ_sol and the canopy's longwave for the sky", () => {
    const H = 24, Tc = 50, Tg = 45;
    const cellsPts: number[] = [], cellsN: number[] = [];
    const s = 20;
    for (let x = -half + s / 2; x < half; x += s) for (let y = -half + s / 2; y < half; y += s) { cellsPts.push(x, y, Hc); cellsN.push(0, 0, 1); }
    const n = cellsPts.length / 3;
    const field: MrtField = {
      points: Float32Array.from(cellsPts), normals: Float32Array.from(cellsN), temp: new Float32Array(n * H).fill(Tc), irr: new Float32Array(n * H),
      albedo: new Float32Array(n), emissivity: new Float32Array(n).fill(1), size: s, twoSided: new Uint8Array(n).fill(1),
    };
    const open = { temp: new Float32Array(H).fill(Tg), irr: new Float32Array(H).fill(700), albedo: 0.3, emissivity: 1 };
    const base = { open, weather: weather as never, north: 0, month: 7, day: 21, groundZ: 0 };
    const withGlass = mrtSetupFor({ ...base, field, glass: { positions: Float32Array.from(quadZ(half, Hc)), tau: Float32Array.of(T, T) } });
    const a = mrtCells(withGlass, mrtTables(withGlass), { points: Float32Array.of(0, 0, 1.1) }, makeClosestHit(emptyOccluder()), null);
    // No glass: sun and sky scaled by τ, the sky's infrared replaced by the canopy's emission.
    const empty: MrtField = { points: new Float32Array(0), normals: new Float32Array(0), temp: new Float32Array(0), irr: new Float32Array(0), albedo: new Float32Array(0), emissivity: new Float32Array(0), size: 1 };
    const plain = mrtSetupFor({ ...base, field: empty });
    plain.dni = plain.dni.map((v) => v * T); plain.diffuse = plain.diffuse.map((v) => v * T); plain.ir = plain.ir.map(() => SIGMA * (Tc + 273.15) ** 4);
    const b = mrtCells(plain, mrtTables(plain), { points: Float32Array.of(0, 0, 1.1) }, makeClosestHit(emptyOccluder()), null);
    let worst = 0;
    for (let h = 0; h < H; h++) worst = Math.max(worst, Math.abs(a.tmrt[h] - b.tmrt[h]));
    process.stderr.write(`person under glass canopy: 13:00 T_mrt ${a.tmrt[13].toFixed(2)} °C, scaled open ${b.tmrt[13].toFixed(2)}; worst hour ${worst.toFixed(3)} K; unmatched ${a.unmatched}\n`);
    expect(a.unmatched).toBe(0);
    expect(worst).toBeLessThan(0.1);
  });
});
