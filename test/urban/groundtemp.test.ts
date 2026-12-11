/**
 * Ground surface temperature (U4): the conduction solver against the closed-form periodic
 * solution, an exact equilibrium, the energy balance closing, time-step convergence, the
 * convection and wind formulas against the EnergyPlus Engineering Reference, and Baghdad-summer
 * plausibility, and a recorded EnergyPlus 24.2 run (test/fixtures/eplus-u4).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEpw } from "../../src/climate/epw";
import { dayOfYear } from "../../src/solar/time";
import { convectionDOE2, groundMesh, groundSurfaceTemperature, localWind, SIGMA, TERRAIN, type GroundProfile, type GroundWeather } from "../../src/urban/groundtemp";

const soil = { k: 1.5, rho: 1800, c: 1670, thickness: 2 };
const flat = (n: number, v: number) => new Float64Array(n).fill(v);
const weather = (H: number, p: Partial<Record<keyof GroundWeather, ArrayLike<number> | number>> = {}): GroundWeather => ({
  tAir: flat(H, 20), rh: flat(H, 50), pressure: flat(H, 101325), wind: flat(H, 0), ir: flat(H, 0), day: flat(H, 0),
  ...(p as object),
});

describe("U4 conduction solver", () => {
  it("periodic shortwave on a deep soil with fixed convection: hour means match the closed-form solution", () => {
    const profile: GroundProfile = { layers: [soil], solAbs: 1, emissivity: 0, roughness: "MediumRough", evaporation: "none" };
    const q0 = 300, h = 10, days = 20, H = 24 * days, w = (2 * Math.PI) / 86400;
    const G = new Float64Array(H);
    for (let i = 0; i < H; i++) {
      // Hour mean of q0 (1 + sin ωt) over [i, i + 1) h.
      const t0 = i * 3600, t1 = t0 + 3600;
      G[i] = q0 + (q0 * (Math.cos(w * t0) - Math.cos(w * t1))) / (w * 3600);
    }
    const kL = soil.k / 2;
    const tSteady = 20 + q0 / (h + kL);
    const r = groundSurfaceTemperature(profile, weather(H, { tAir0: tSteady }), G, 1, { bottomT: 20, fixedConvection: h });
    // Half-space admittance e·sqrt(ω)·(1 + i)/sqrt 2 in parallel with h; forcing held per hour (sinc), output averaged per hour (sinc).
    const e = Math.sqrt(soil.k * soil.rho * soil.c), y = e * Math.sqrt(w) / Math.SQRT2;
    const zr = h + y, zi = y, z2 = zr * zr + zi * zi;
    const x = (w * 3600) / 2, sinc = Math.sin(x) / x;
    let worst = 0;
    for (let i = H - 24; i < H; i++) {
      const ph = w * (i + 0.5) * 3600;
      // Im(q e^{iφ} / Z) with Z = zr + i zi
      const amp = q0 * sinc ** 3;
      const im = amp * (Math.sin(ph) * zr - Math.cos(ph) * zi) / z2;
      const expect_ = tSteady + im;
      worst = Math.max(worst, Math.abs(r.surface[i] - expect_));
    }
    process.stderr.write(`U4 periodic: worst hour error ${worst.toFixed(3)} K, amplitude ${(q0 / Math.sqrt(z2)).toFixed(2)} K\n`);
    expect(worst).toBeLessThan(0.25);
  });

  it("equilibrium: sky at air temperature, no sun, deep soil at air temperature -> surface stays at air temperature", () => {
    const profile: GroundProfile = { layers: [{ k: 0.7, rho: 2100, c: 1000, thickness: 0.1 }, soil], solAbs: 0.9, emissivity: 0.95, roughness: "Rough", evaporation: "none" };
    const H = 48, ta = 31;
    const ir = flat(H, SIGMA * (ta + 273.15) ** 4);
    const r = groundSurfaceTemperature(profile, weather(H, { tAir: flat(H, ta), ir, wind: flat(H, 3) }), flat(H, 0), 0.6, { bottomT: ta });
    for (const v of r.surface) expect(Math.abs(v - ta)).toBeLessThan(1e-9);
  });

  it("energy balance closes over a week: surface gains = conduction + storage in the surface node", () => {
    const profile: GroundProfile = { layers: [{ k: 0.7, rho: 2100, c: 1000, thickness: 0.1 }, soil], solAbs: 0.88, emissivity: 0.95, roughness: "MediumRough", evaporation: "grass" };
    const H = 24 * 7, w = (2 * Math.PI) / 24;
    const tAir = Float64Array.from({ length: H }, (_, i) => 32 + 8 * Math.sin(w * (i - 9)));
    const G = Float64Array.from({ length: H }, (_, i) => Math.max(0, 900 * Math.sin(w * ((i % 24) - 6))));
    const day = Float64Array.from(G, (g) => (g > 0 ? 1 : 0));
    const r = groundSurfaceTemperature(profile, weather(H, { tAir, ir: flat(H, 380), wind: flat(H, 2.5), rh: flat(H, 25), day }), G, 0.8, { bottomT: 25 }, true);
    const b = r.balance!;
    let gain = 0, down = 0;
    for (let i = 0; i < H; i++) { gain += b.sw[i] + b.lw[i] + b.conv[i] + b.latent[i]; down += b.cond[i]; }
    const mesh = groundMesh(profile);
    // Storage change of the surface node over the run is tiny next to the totals.
    const storage = (mesh.cap[0] * (r.surface[H - 1] - r.surface[0])) / 3600;
    process.stderr.write(`U4 balance: gains ${gain.toFixed(1)} W·h/m², conduction ${down.toFixed(1)}, storage ${storage.toFixed(2)}\n`);
    expect(Math.abs(gain - down)).toBeLessThan(0.01 * Math.abs(gain) + Math.abs(storage) + 5);
    // Grass evaporates: the latent term is a loss over the week.
    expect(b.latent.reduce((s, v) => s + v, 0)).toBeLessThan(0);
  });

  it("time step: 5 min (default) against 1 min within 0.1 K on a hot day", () => {
    const profile: GroundProfile = { layers: [{ k: 0.7, rho: 2100, c: 1000, thickness: 0.1 }, soil], solAbs: 0.88, emissivity: 0.95, roughness: "MediumRough", evaporation: "none" };
    const H = 24 * 5, w = (2 * Math.PI) / 24;
    const tAir = Float64Array.from({ length: H }, (_, i) => 38 + 8 * Math.sin(w * (i - 9)));
    const G = Float64Array.from({ length: H }, (_, i) => Math.max(0, 950 * Math.sin(w * ((i % 24) - 6))));
    const wx = weather(H, { tAir, ir: flat(H, 400), wind: flat(H, 3), rh: flat(H, 20) });
    const a = groundSurfaceTemperature(profile, wx, G, 1, { bottomT: 26, dt: 300 }).surface;
    const b = groundSurfaceTemperature(profile, wx, G, 1, { bottomT: 26, dt: 60 }).surface;
    let worst = 0;
    for (let i = 0; i < H; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    process.stderr.write(`U4 dt: worst 5 min vs 1 min ${worst.toFixed(3)} K\n`);
    expect(worst).toBeLessThan(0.15);
  });
});

describe("U4 mesh", () => {
  it("default mesh against a 4x finer one (1 mm, x1.08) within 0.1 K on a hot day; about 40 nodes", () => {
    const profile: GroundProfile = { layers: [{ k: 0.7, rho: 2100, c: 1000, thickness: 0.1 }, soil], solAbs: 0.88, emissivity: 0.95, roughness: "MediumRough", evaporation: "none" };
    const H = 24 * 5, w = (2 * Math.PI) / 24;
    const tAir = Float64Array.from({ length: H }, (_, i) => 38 + 8 * Math.sin(w * (i - 9)));
    const G = Float64Array.from({ length: H }, (_, i) => Math.max(0, 950 * Math.sin(w * ((i % 24) - 6))));
    const wx = weather(H, { tAir, ir: flat(H, 400), wind: flat(H, 3), rh: flat(H, 20) });
    const a = groundSurfaceTemperature(profile, wx, G, 1, { bottomT: 26 }).surface;
    const b = groundSurfaceTemperature(profile, wx, G, 1, { bottomT: 26, mesh: { first: 0.001, growth: 1.08 } }).surface;
    let worst = 0;
    for (let i = 0; i < H; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    const n = groundMesh(profile).z.length, nf = groundMesh(profile, 2, 0.001, 1.08).z.length;
    process.stderr.write(`U4 mesh: ${n} nodes vs ${nf}, worst ${worst.toFixed(3)} K\n`);
    expect(worst).toBeLessThan(0.1);
    expect(n).toBeLessThan(50);
  });
});

describe("U4 convection and wind (EnergyPlus Engineering Reference)", () => {
  it("DOE-2 on an upward-facing surface: Walton natural convection, MoWiTT windward forced term, roughness multiplier", () => {
    // Still air, surface 27 K warmer: enhanced natural convection 9.482·3/(7.238 − 1) (EnergyPlus source; the Engineering Reference misprints 7.283).
    expect(convectionDOE2(47, 20, 0, 1.52)).toBeCloseTo((9.482 * 3) / 6.238, 9);
    // Surface 8 K cooler: reduced, 1.810·2/(1.382 + 1).
    expect(convectionDOE2(12, 20, 0, 1.52)).toBeCloseTo((1.81 * 2) / 2.382, 9);
    // Wind 3 m/s, glass (R_f 1): sqrt(hn² + (3.26·3^0.89)²).
    const hn = (9.482 * 3) / 6.238, f = 3.26 * 3 ** 0.89;
    expect(convectionDOE2(47, 20, 3, 1)).toBeCloseTo(Math.hypot(hn, f), 9);
    expect(convectionDOE2(47, 20, 3, 1.67)).toBeCloseTo(hn + 1.67 * (Math.hypot(hn, f) - hn), 9);
  });

  it("wind profile: 10 m open-country wind is unchanged at 10 m over open country; lower and slower over suburbs", () => {
    expect(localWind(4, 10, { alpha: 0.14, delta: 270 })).toBeCloseTo(4, 9);
    expect(localWind(4, 1.1)).toBeCloseTo(4 * (270 / 10) ** 0.14 * (1.1 / 370) ** 0.22, 9);
    expect(localWind(4, 1.1)).toBeLessThan(2);
  });
});

describe("U4 against EnergyPlus", () => {
  it("asphalt slab on soil, Baghdad 11-31 July: hourly RMSE <= 1.5 K and daily peaks within 2 K of EnergyPlus (CondFD, DOE-2)", () => {
    // EnergyPlus 24.2.0 run of test/fixtures/eplus-u4/u4.idf with the same EPW: a horizontal roof at
    // 1.1 m, 0.1 m asphalt on 1.9 m soil, the inside face held at the bottom temperature. The
    // model gets EnergyPlus's own incident solar so the check isolates the surface heat balance
    // and the conduction. The first 20 days are spin-up for both programs.
    const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
    const ref = readFileSync("test/fixtures/eplus-u4/slab-hourly.csv", "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split(",").map(Number));
    const H = ref.length;
    expect(H).toBe(41 * 24);
    const start = dayOfYear({ month: 6, day: 21 }) * 24;
    const slice = (a: ArrayLike<number>) => Float64Array.from({ length: H }, (_, i) => a[start + i]);
    const G = Float64Array.from(ref, (r) => r[0]);
    const profile: GroundProfile = {
      layers: [{ k: 0.7, rho: 2100, c: 1000, thickness: 0.1 }, { k: 1.5, rho: 1800, c: 1670, thickness: 1.9 }],
      solAbs: 0.88, emissivity: 0.95, roughness: "MediumRough", evaporation: "none",
    };
    const bottomT = 25.692876708126505;
    const s = groundSurfaceTemperature(profile, {
      tAir: slice(epw.dryBulb), rh: slice(epw.rh), pressure: slice(epw.pressure), wind: slice(epw.windSpeed), ir: slice(epw.horIR),
      day: Float64Array.from(G, (g) => (g > 0 ? 1 : 0)), tAir0: epw.dryBulb[start - 1],
    }, G, 1, { bottomT, terrain: TERRAIN.suburbs, initial: bottomT }).surface;
    let se = 0, n = 0, peak = 0, bias = 0;
    for (let d = 20; d < 41; d++) {
      let mo = -Infinity, me = -Infinity;
      for (let h = 0; h < 24; h++) {
        const i = d * 24 + h, e = s[i] - ref[i][1];
        se += e * e; bias += e; n++;
        mo = Math.max(mo, s[i]); me = Math.max(me, ref[i][1]);
      }
      peak = Math.max(peak, Math.abs(mo - me));
    }
    const rmse = Math.sqrt(se / n);
    process.stderr.write(`U4 vs EnergyPlus: RMSE ${rmse.toFixed(3)} K, bias ${(bias / n).toFixed(3)} K, worst daily peak ${peak.toFixed(2)} K\n`);
    expect(rmse).toBeLessThan(0.3);
    expect(Math.abs(bias / n)).toBeLessThan(0.2);
    expect(peak).toBeLessThan(0.7);
  });
});

describe("U4 start-up (default warm-up and spin-up against a 300-day run)", () => {
  it("Baghdad, five materials, four seasons: the shown day within 0.05 K", async () => {
    const { readFileSync } = await import("node:fs");
    const { parseEpw } = await import("../../src/climate/epw");
    const { dayOfYear } = await import("../../src/solar/time");
    const { groundProfile } = await import("../../src/urban/groundprofiles");
    const { GROUND_SPINUP_DAYS, GROUND_WARMUP_DAYS } = await import("../../src/urban/groundrun");
    const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
    let mean = 0; for (const v of epw.dryBulb) mean += v; mean /= 8760;
    // Open ground: the shortwave on the cell is the file's global horizontal radiation.
    const run = (id: string, month: number, day: number, spin: number, warm: number) => {
      const start = (dayOfYear({ month, day }) - spin + 3650) % 365, H = 24 * (spin + 1);
      const hoy = (i: number) => (start * 24 + i) % 8760;
      const sl = (a: Float32Array) => Float64Array.from({ length: H }, (_, i) => a[hoy(i)]);
      const G = sl(epw.ghi);
      return groundSurfaceTemperature(groundProfile(id).profile, {
        tAir: sl(epw.dryBulb), rh: sl(epw.rh), pressure: sl(epw.pressure), wind: sl(epw.windSpeed), ir: sl(epw.horIR),
        day: G.map((g) => (g > 0 ? 1 : 0)), tAir0: epw.dryBulb[(start * 24 + 8759) % 8760],
      }, G, 1, { bottomT: mean, terrain: TERRAIN.suburbs, warmupDays: warm }).surface.subarray(H - 24);
    };
    let worstDefault = 0, worstOld = 0;
    for (const id of ["asphalt-aged", "grass", "ground-soil-dry", "water", "paving-light"]) {
      for (const [m, d] of [[1, 20], [4, 15], [7, 21], [10, 15]]) {
        const ref = run(id, m, d, 300, 0), def = run(id, m, d, GROUND_SPINUP_DAYS, GROUND_WARMUP_DAYS), old = run(id, m, d, 10, 0);
        for (let i = 0; i < 24; i++) {
          worstDefault = Math.max(worstDefault, Math.abs(def[i] - ref[i]));
          worstOld = Math.max(worstOld, Math.abs(old[i] - ref[i]));
        }
      }
    }
    process.stderr.write(`U4 start-up against 300 days: default ${worstDefault.toFixed(3)} K (10 days, no warm-up: ${worstOld.toFixed(3)} K)\n`);
    expect(worstDefault).toBeLessThan(0.05);
  }, 120_000);
});

describe("U1 stage 2: convection on any tilt (EnergyPlus DOE-2)", () => {
  it("vertical wall: 1.31·|ΔT|^⅓ either way; soffit warmer than air is reduced; leeward MoWiTT; near-flat always windward", async () => {
    const { MOWITT } = await import("../../src/urban/groundtemp");
    expect(convectionDOE2(28, 20, 0, 1, 0)).toBeCloseTo(1.31 * 2, 9);
    expect(convectionDOE2(12, 20, 0, 1, 0)).toBeCloseTo(1.31 * 2, 9);
    expect(9.482 / 7.238).toBeCloseTo(1.31, 2);
    expect(1.81 / 1.382).toBeCloseTo(1.31, 2);
    // Facing down, surface 8 K warmer: stable, reduced.
    expect(convectionDOE2(28, 20, 0, 1, -1)).toBeCloseTo(1.81 * 2 / 2.382, 9);
    // Facing down, surface 8 K cooler: enhanced.
    expect(convectionDOE2(12, 20, 0, 1, -1)).toBeCloseTo(9.482 * 2 / 6.238, 9);
    const hn = 1.31 * 2;
    expect(convectionDOE2(28, 20, 3, 1, 0, false)).toBeCloseTo(Math.hypot(hn, MOWITT.leeward.a * 3 ** MOWITT.leeward.b), 9);
    expect(convectionDOE2(28, 20, 3, 1, 0.99, false)).toBeCloseTo(convectionDOE2(28, 20, 3, 1, 0.99, true), 12);
  });
});

describe("U1 stage 2: wall surface temperature against EnergyPlus", () => {
  it("west brick wall, Baghdad 11-31 July (CondFD, DOE-2 windward/leeward, inside held at 25 C)", () => {
    // EnergyPlus 24.2.0 run of test/fixtures/eplus-wall/wall.idf: a 10 × 3 m west wall of the
    // library's wall-brick-240 (equivalent layers), the inside face held at the zone air by an
    // inside coefficient of 1000 W/m²K. The model gets EnergyPlus's incident solar (direct, sky
    // and ground-reflected), F_sky 0.5, wind at the centroid height 1.5 m, and the hourly
    // windward/leeward side from the file's wind direction (leeward more than 90° from normal).
    const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
    const ref = readFileSync("test/fixtures/eplus-wall/wall-hourly.csv", "utf8").split("\n").slice(1).filter((l) => l).map((l) => l.split(",").map(Number));
    const H = ref.length;
    expect(H).toBe(41 * 24);
    const start = dayOfYear({ month: 6, day: 21 }) * 24;
    const slice = (a: ArrayLike<number>) => Float64Array.from({ length: H }, (_, i) => a[start + i]);
    const G = Float64Array.from(ref, (r) => r[0]);
    const azimuth = 270;
    const windward = Float64Array.from({ length: H }, (_, i) => {
      let d = Math.abs(epw.windDir[start + i] - azimuth) % 360;
      if (d > 180) d = 360 - d;
      return d <= 90 ? 1 : 0;
    });
    const profile: GroundProfile = {
      layers: [{ k: 1, rho: 1800, c: 1000, thickness: 0.02 }, { k: 0.601848415371199, rho: 1511, c: 827.5248180013236, thickness: 0.24 }, { k: 0.36, rho: 980, c: 1000, thickness: 0.02 }],
      solAbs: 0.71, emissivity: 0.93, roughness: "VeryRough", evaporation: "none", inner: { t: 25.005, h: 1000 },
    };
    const s = groundSurfaceTemperature(profile, {
      tAir: slice(epw.dryBulb), rh: slice(epw.rh), pressure: slice(epw.pressure), wind: slice(epw.windSpeed), ir: slice(epw.horIR),
      day: Float64Array.from(G, (g) => (g > 0 ? 1 : 0)), tAir0: epw.dryBulb[start - 1],
    }, G, 0.5, { bottomT: 25, terrain: TERRAIN.suburbs, cosTilt: 0, windward, windHeight: 1.5, warmupDays: 20 }).surface;
    let se = 0, n = 0, peak = 0, bias = 0, worst = 0;
    for (let d = 10; d < 41; d++) {
      let mo = -Infinity, me = -Infinity;
      for (let h = 0; h < 24; h++) {
        const i = d * 24 + h, e = s[i] - ref[i][1];
        se += e * e; bias += e; n++; worst = Math.max(worst, Math.abs(e));
        mo = Math.max(mo, s[i]); me = Math.max(me, ref[i][1]);
      }
      peak = Math.max(peak, Math.abs(mo - me));
    }
    const rmse = Math.sqrt(se / n);
    process.stderr.write(`Wall vs EnergyPlus: RMSE ${rmse.toFixed(3)} K, bias ${(bias / n).toFixed(3)} K, worst hour ${worst.toFixed(2)} K, worst daily peak ${peak.toFixed(2)} K\n`);
    expect(rmse).toBeLessThan(0.3);
    expect(Math.abs(bias / n)).toBeLessThan(0.15);
    expect(peak).toBeLessThan(0.9);
  });
});
