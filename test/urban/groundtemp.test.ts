/**
 * Ground surface temperature (U4): the conduction solver against the closed-form periodic
 * solution, an exact equilibrium, the energy balance closing, time-step convergence, the
 * convection and wind formulas against the EnergyPlus Engineering Reference, and Baghdad-summer
 * plausibility.
 */
import { describe, expect, it } from "vitest";
import { convectionDOE2, groundMesh, groundSurfaceTemperature, localWind, SIGMA, type GroundProfile, type GroundWeather } from "../../src/urban/groundtemp";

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
    expect(worst).toBeLessThan(0.1);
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
    // Still air, surface 27 K warmer: enhanced natural convection 9.482·3/(7.283 − 1).
    expect(convectionDOE2(47, 20, 0, 1.52)).toBeCloseTo((9.482 * 3) / 6.283, 9);
    // Surface 8 K cooler: reduced, 1.810·2/(1.382 + 1).
    expect(convectionDOE2(12, 20, 0, 1.52)).toBeCloseTo((1.81 * 2) / 2.382, 9);
    // Wind 3 m/s, glass (R_f 1): sqrt(hn² + (3.26·3^0.89)²).
    const hn = (9.482 * 3) / 6.283, f = 3.26 * 3 ** 0.89;
    expect(convectionDOE2(47, 20, 3, 1)).toBeCloseTo(Math.hypot(hn, f), 9);
    expect(convectionDOE2(47, 20, 3, 1.67)).toBeCloseTo(hn + 1.67 * (Math.hypot(hn, f) - hn), 9);
  });

  it("wind profile: 10 m open-country wind is unchanged at 10 m over open country; lower and slower over suburbs", () => {
    expect(localWind(4, 10, { alpha: 0.14, delta: 270 })).toBeCloseTo(4, 9);
    expect(localWind(4, 1.1)).toBeCloseTo(4 * (270 / 10) ** 0.14 * (1.1 / 370) ** 0.22, 9);
    expect(localWind(4, 1.1)).toBeLessThan(2);
  });
});
