/**
 * U4 ground surface temperature on the worker pool: an open cell equals the 1-D model fed with
 * the hour's horizontal irradiance computed independently; shade and tree crowns lower the
 * afternoon peak; identical cells share one model run; Baghdad July values are plausible.
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildContext } from "../../src/analysis/context";
import { SunHoursPool } from "../../src/analysis/pool";
import { forEachSkyHour, skyPatches } from "../../src/analysis/sky";
import { parseEpw } from "../../src/climate/epw";
import { dayOfYear } from "../../src/solar/time";
import { buildingProfile, GROUND_MATERIAL_IDS, groundProfile } from "../../src/urban/groundprofiles";
import { GROUND_SPINUP_DAYS, GROUND_WARMUP_DAYS, runGroundTemperature } from "../../src/urban/groundrun";
import { groundSurfaceTemperature, TERRAIN } from "../../src/urban/groundtemp";
import type { Tree } from "../../src/urban/trees";
import { FakeWorker } from "./fakes";


const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
const weather = { location: epw.location, dryBulb: epw.dryBulb, rh: epw.rh, pressure: epw.pressure, windSpeed: epw.windSpeed, horIR: epw.horIR, dni: epw.dni, dhi: epw.dhi, ghi: epw.ghi };

function pool(context: THREE.BufferGeometry[]) {
  const p = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
  p.setContext(buildContext(context));
  return p;
}
const up = (pts: number[][]) => ({ points: Float32Array.from(pts.flat()), normals: Float32Array.from(pts.flatMap(() => [0, 0, 1])) });
const ids = GROUND_MATERIAL_IDS;
const profiles = ids.map((id) => groundProfile(id).profile);
const idx = (id: string) => ids.indexOf(id);
const tree = (p: Partial<Tree>): Tree => ({ x: 0, y: 0, z: 0, height: 8, crownBase: 3, crownRadius: 3, shape: "ellipsoid", trunkRadius: 0.2, tauLeaf: 0.05, tauBare: 0.5, deciduous: false, ...p });
const far = () => [new THREE.BoxGeometry(1, 1, 1).translate(800, 800, 0.5)];

describe("U4 ground temperature run", () => {
  it("open cell = the 1-D model fed with an independently summed horizontal irradiance", async () => {
    const pl = pool(far());
    const c = up([[0, 0, 0]]);
    const SPIN = 4;
    const r = await runGroundTemperature({ pool: pl, cells: { ...c, profile: Uint8Array.of(idx("asphalt-aged")) }, profiles, weather, north: 0, month: 7, day: 21, spinupDays: SPIN });
    pl.dispose();
    expect(r.skyView[0]).toBeCloseTo(1, 6);
    // Independent: GHI on the cell = DNI sin(alt) + Σ diffuse_p sin(alt_p) for the same hours.
    const spin = SPIN, H = 24 * (spin + 1), start = (dayOfYear({ month: 7, day: 21 }) - spin) * 24;
    const G = new Float64Array(H), patches = skyPatches(1);
    forEachSkyHour(weather as never, { startMonth: 7, startDay: 21 - spin, endMonth: 7, endDay: 21, startHour: 0, endHour: 23 }, { density: 1 }, (h) => {
      const i = h.hoy - start;
      if (i < 0 || i >= H) return;
      if (h.alt > 0 && h.dni > 1e-4) G[i] += h.dni * Math.sin(h.alt);
      if (h.dhi > 0) for (let p = 0; p < patches.count; p++) G[i] += h.diffuse[p] * Math.sin(patches.altitude[p]);
    });
    const slice = (a: Float32Array) => Float64Array.from({ length: H }, (_, i) => a[start + i]);
    const rh = slice(epw.rh), day = Float64Array.from({ length: H }, (_, i) => (G[i] > 0 ? 1 : 0));
    let mean = 0; for (const v of epw.dryBulb) mean += v; mean /= 8760;
    const ref = groundSurfaceTemperature(profiles[idx("asphalt-aged")], {
      tAir: slice(epw.dryBulb), rh, pressure: slice(epw.pressure), wind: slice(epw.windSpeed), ir: slice(epw.horIR), day, tAir0: epw.dryBulb[start - 1],
    }, G, 1, { bottomT: mean, terrain: TERRAIN.suburbs, warmupDays: GROUND_WARMUP_DAYS }).surface;
    let worst = 0;
    for (let i = 0; i < 24; i++) worst = Math.max(worst, Math.abs(r.surface[i] - ref[24 * spin + i]));
    process.stderr.write(`U4 open cell vs independent forcing: worst ${worst.toFixed(4)} K\n`);
    expect(worst).toBeLessThan(0.05);
  }, 60_000);

  it("shade from a wall and a tree crown lowers the afternoon peak; identical open cells share one model run", async () => {
    // A 10 m high, 40 m long wall running north-south 3 m west of x = 0 shades the afternoon sun.
    const pl = pool([new THREE.BoxGeometry(0.3, 40, 10).translate(-3, 0, 5)]);
    // Open cells far enough that the wall blocks no sky patch centre and never the sun.
    const pts = [[0, 0, 0], [-100, 300, 0], [100, 300, 0], [0, -300, 0], [30, 0, 0]];
    const c = up(pts);
    const asphalt = idx("asphalt-aged");
    const profile = Uint8Array.from(pts.map(() => asphalt));
    const crown = tree({ x: 30, y: 0, height: 9, crownBase: 3, crownRadius: 4 });
    const r = await runGroundTemperature({ pool: pl, cells: { ...c, profile }, profiles, weather, north: 0, month: 7, day: 21, spinupDays: 4, trees: [crown] });
    pl.dispose();
    const peak = (i: number) => Math.max(...r.surface.subarray(24 * i, 24 * i + 24));
    const open = peak(1);
    process.stderr.write(`U4 peaks: open ${open.toFixed(1)} °C, east of wall ${peak(0).toFixed(1)}, under crown ${peak(4).toFixed(1)}; model runs ${r.runs} for 5 cells\n`);
    expect(peak(2)).toBe(open);
    expect(peak(3)).toBe(open);
    expect(r.runs).toBe(3);
    // 15:00–16:00: the sun is in the west, low enough for the wall to shade the cell east of it.
    const at = (i: number, h: number) => r.surface[24 * i + h];
    process.stderr.write(`U4 15–16 h: open ${at(1, 15).toFixed(1)} °C, east of wall ${at(0, 15).toFixed(1)}\n`);
    expect(at(1, 15) - at(0, 15)).toBeGreaterThan(5);
    expect(open - peak(4)).toBeGreaterThan(10);
  }, 60_000);

  it("Baghdad, 21 July, open ground: plausible peaks and ordering of materials", async () => {
    const pl = pool(far());
    const list = ["asphalt-aged", "paving-concrete", "paving-light", "ground-soil-dry", "grass", "water"];
    const pts = list.map((_, i) => [i * 2, 0, 0]);
    const c = up(pts);
    const r = await runGroundTemperature({ pool: pl, cells: { ...c, profile: Uint8Array.from(list.map(idx)) }, profiles, weather, north: 0, month: 7, day: 21, spinupDays: 10 });
    pl.dispose();
    const pk: Record<string, number> = {}, mn: Record<string, number> = {};
    list.forEach((id, i) => { const s = r.surface.subarray(24 * i, 24 * i + 24); pk[id] = Math.max(...s); mn[id] = Math.min(...s); });
    const airMax = Math.max(...r.air), airMin = Math.min(...r.air);
    process.stderr.write(`U4 Baghdad 21 Jul (air ${airMin.toFixed(1)}–${airMax.toFixed(1)} °C): ${list.map((id) => `${id} ${mn[id].toFixed(1)}–${pk[id].toFixed(1)}`).join(", ")}\n`);
    expect(pk["asphalt-aged"]).toBeGreaterThan(airMax + 15);
    expect(pk["asphalt-aged"]).toBeLessThan(80);
    expect(pk["asphalt-aged"] - pk["paving-light"]).toBeGreaterThan(8);
    expect(pk.grass).toBeLessThan(pk["paving-concrete"] - 10);
    expect(pk.water).toBeLessThan(pk["paving-concrete"]);
    // At night the ground stays near the air temperature (it may dip just below by radiating to the sky).
    expect(mn["asphalt-aged"]).toBeGreaterThan(airMin - 3);
  }, 120_000);

  it("year wrap: 3 January after the default spin-up runs through December = the 1-D model fed the wrapped hours", async () => {
    const pl = pool(far());
    const c = up([[0, 0, 0]]);
    const r = await runGroundTemperature({ pool: pl, cells: { ...c, profile: Uint8Array.of(idx("asphalt-aged")) }, profiles, weather, north: 0, month: 1, day: 3 });
    pl.dispose();
    const spin = GROUND_SPINUP_DAYS, H = 24 * (spin + 1);
    const startDoy = (dayOfYear({ month: 1, day: 3 }) - spin + 365) % 365;
    expect(startDoy).toBeGreaterThan(300); // starts in December of the file
    const hoy = (i: number) => (startDoy * 24 + i) % 8760;
    const at = new Map<number, number>();
    for (let i = 0; i < H; i++) at.set(hoy(i), i);
    const G = new Float64Array(H), patches = skyPatches(1);
    forEachSkyHour(weather as never, { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, startHour: 0, endHour: 23 }, { density: 1 }, (h) => {
      const i = at.get(h.hoy);
      if (i === undefined) return;
      if (h.alt > 0 && h.dni > 1e-4) G[i] += h.dni * Math.sin(h.alt);
      if (h.dhi > 0) for (let p = 0; p < patches.count; p++) G[i] += h.diffuse[p] * Math.sin(patches.altitude[p]);
    });
    const slice = (a: Float32Array) => Float64Array.from({ length: H }, (_, i) => a[hoy(i)]);
    let mean = 0; for (const v of epw.dryBulb) mean += v; mean /= 8760;
    const ref = groundSurfaceTemperature(profiles[idx("asphalt-aged")], {
      tAir: slice(epw.dryBulb), rh: slice(epw.rh), pressure: slice(epw.pressure), wind: slice(epw.windSpeed), ir: slice(epw.horIR),
      day: Float64Array.from({ length: H }, (_, i) => (G[i] > 0 ? 1 : 0)), tAir0: epw.dryBulb[(startDoy * 24 + 8759) % 8760],
    }, G, 1, { bottomT: mean, terrain: TERRAIN.suburbs, warmupDays: GROUND_WARMUP_DAYS }).surface;
    let worst = 0;
    for (let i = 0; i < 24; i++) worst = Math.max(worst, Math.abs(r.surface[i] - ref[24 * spin + i]));
    const pk = Math.max(...r.surface.subarray(0, 24));
    process.stderr.write(`U4 year wrap (3 Jan, ${spin} d): worst ${worst.toFixed(4)} K, asphalt peak ${pk.toFixed(1)} °C\n`);
    expect(worst).toBeLessThan(0.05);
    expect(pk).toBeGreaterThan(15);
    expect(pk).toBeLessThan(45);
  }, 120_000);

  it("default spin-up (with warm-up): 30 days are within 0.05 K of 60 days", async () => {
    const pl = pool(far());
    const list = ["asphalt-aged", "grass"];
    const c = up(list.map((_, i) => [i * 2, 0, 0]));
    const cells = { ...c, profile: Uint8Array.from(list.map(idx)) };
    const worst: Record<number, number> = {};
    for (const [month, day] of [[1, 20], [7, 21]] as const) {
      const runs = await Promise.all([10, GROUND_SPINUP_DAYS, 60].map((d) => runGroundTemperature({ pool: pl, cells, profiles, weather, north: 0, month, day, spinupDays: d })));
      runs.forEach((r, k) => {
        let w = 0;
        for (let i = 0; i < r.surface.length; i++) w = Math.max(w, Math.abs(r.surface[i] - runs[2].surface[i]));
        worst[k] = Math.max(worst[k] ?? 0, w);
      });
    }
    pl.dispose();
    process.stderr.write(`U4 spin-up against 60 days, worst hour: 10 d ${worst[0].toFixed(3)} K, ${GROUND_SPINUP_DAYS} d ${worst[1].toFixed(3)} K\n`);
    expect(worst[1]).toBeLessThan(0.05);
    expect(worst[0]).toBeGreaterThan(worst[1]);
  }, 240_000);

  it("a missing sky infrared value in the run period stops the run with a clear message; spin-up is capped at 60 days", async () => {
    const pl = pool(far());
    const c = up([[0, 0, 0]]);
    const cells = { ...c, profile: Uint8Array.of(idx("grass")) };
    const ir = Float32Array.from(epw.horIR);
    ir[dayOfYear({ month: 7, day: 20 }) * 24 + 5] = NaN;
    await expect(runGroundTemperature({ pool: pl, cells, profiles, weather: { ...weather, horIR: ir }, north: 0, month: 7, day: 21, spinupDays: 3 })).rejects.toThrow(/infrared/);
    const r = await runGroundTemperature({ pool: pl, cells, profiles, weather, north: 0, month: 7, day: 21, spinupDays: 400 });
    pl.dispose();
    expect(r.surface.length).toBe(24);
    expect(Number.isFinite(r.surface[13])).toBe(true);
  }, 120_000);

  it("a west wall cell (U1 stage 2) = the 1-D wall model fed independently summed sun, sky, ground-reflected light and wind side", async () => {
    const pl = pool(far());
    const wall = buildingProfile("generic-wall", "wall", 25).profile;
    const cells = { points: Float32Array.of(0, 0, 1.5), normals: Float32Array.of(-1, 0, 0), profile: Uint8Array.of(0) };
    const SPIN = 4;
    const wx = { ...weather, windDir: epw.windDir };
    const r = await runGroundTemperature({ pool: pl, cells, profiles: [wall], weather: wx, north: 0, month: 7, day: 21, spinupDays: SPIN, groundZ: 0, groundAlbedo: 0.2 });
    pl.dispose();
    expect(Math.abs(r.skyView[0] - 0.5)).toBeLessThan(0.01); // 145 patches: 0.493
    const spin = SPIN, H = 24 * (spin + 1), start = (dayOfYear({ month: 7, day: 21 }) - spin) * 24;
    const G = new Float64Array(H), patches = skyPatches(1);
    let sv = 0, full = 0;
    for (let p = 0; p < patches.count; p++) {
      sv += Math.max(0, -patches.vectors[3 * p]) * patches.solidAngle[p];
      full += Math.max(0, patches.vectors[3 * p + 2]) * patches.solidAngle[p];
    }
    forEachSkyHour(weather as never, { startMonth: 7, startDay: 21 - spin, endMonth: 7, endDay: 21, startHour: 0, endHour: 23 }, { density: 1 }, (h) => {
      const i = h.hoy - start;
      if (i < 0 || i >= H) return;
      let ghi = 0;
      if (h.alt > 0 && h.dni > 1e-4) { G[i] += h.dni * Math.max(0, -h.sun[0]); ghi += h.dni * Math.sin(h.alt); }
      if (h.dhi > 0) for (let p = 0; p < patches.count; p++) {
        G[i] += h.diffuse[p] * Math.max(0, -patches.vectors[3 * p]);
        ghi += h.diffuse[p] * Math.sin(patches.altitude[p]);
      }
      G[i] += 0.2 * ghi * 0.5;
    });
    const slice = (a: Float32Array) => Float64Array.from({ length: H }, (_, i) => a[start + i]);
    const windward = Float64Array.from({ length: H }, (_, i) => {
      const v = epw.windSpeed[start + i], d0 = epw.windDir[start + i];
      if (!(v > 0)) return 1;
      let d = Math.abs(d0 - 270) % 360;
      if (d > 180) d = 360 - d;
      return d <= 90 ? 1 : 0;
    });
    let mean = 0; for (const v of epw.dryBulb) mean += v; mean /= 8760;
    const ref = groundSurfaceTemperature(wall, {
      tAir: slice(epw.dryBulb), rh: slice(epw.rh), pressure: slice(epw.pressure), wind: slice(epw.windSpeed), ir: slice(epw.horIR),
      day: Float64Array.from(G, (g) => (g > 0 ? 1 : 0)), tAir0: epw.dryBulb[start - 1],
    }, G, sv / full, { bottomT: mean, terrain: TERRAIN.suburbs, warmupDays: GROUND_WARMUP_DAYS, cosTilt: 0, windward, windHeight: 1.5 }).surface;
    let worst = 0, worstG = 0;
    for (let i = 0; i < 24; i++) {
      worst = Math.max(worst, Math.abs(r.surface[i] - ref[24 * spin + i]));
      worstG = Math.max(worstG, Math.abs(r.irradiance[i] - G[24 * spin + i]));
    }
    const pk = Math.max(...r.surface.subarray(0, 24)), hr = r.surface.indexOf(pk);
    process.stderr.write(`Wall cell vs independent forcing: worst ${worst.toFixed(4)} K, irradiance ${worstG.toFixed(3)} W/m²; peak ${pk.toFixed(1)} °C at ${hr}:00\n`);
    expect(worst).toBeLessThan(0.05);
    expect(worstG).toBeLessThan(0.5);
    expect(hr).toBeGreaterThanOrEqual(14);
  }, 60_000);
});
