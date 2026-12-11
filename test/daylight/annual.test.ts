/**
 * Annual daylight (daylight coefficients + exact suns) against Radiance point-in-time runs of the
 * same hours, and the metrics against hand counts. Radiance parts need NOOR_RADIANCE_BIN / _LIB.
 */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEpw } from "../../src/climate/epw";
import { combineHourly, runAnnual, sunHours, sunRadiance, toHourMajor } from "../../src/daylight/annual";
import { emptyMetrics, occupiedHours, pointMetrics, spatialMetrics, LM83_OCCUPANCY } from "../../src/daylight/metrics";
import { sceneChunks, type RadModifier } from "../../src/daylight/radscene";
import { runPointInTime } from "../../src/daylight/run";
import { haveRadiance, nodeRadExec } from "./radexec";

function quad(...p: number[][]): number[] { return [...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]]; }

describe("metrics (pure)", () => {
  it("occupied hours 8-18: 3650; DA, UDI, ASE and sDA by hand", () => {
    const occ = occupiedHours(LM83_OCCUPANCY);
    expect(occ.length).toBe(3650);
    expect(occ[0]).toBe(8); expect(occ[9]).toBe(17); expect(occ[10]).toBe(32);
    const total = new Float32Array(2 * 8760), sun = new Float32Array(2 * 8760);
    occ.forEach((h, k) => {
      total[h] = k % 2 ? 50 : 500; // sensor 0: half the hours 500 lx, half 50 lx
      total[8760 + h] = k < 300 ? 5000 : 200; // sensor 1
      sun[8760 + h] = k < 300 ? 1200 : 0;
    });
    const m = emptyMetrics(2);
    pointMetrics({ total, sun }, 0, 2, occ, { daLux: 300, udiLow: 100, udiHigh: 3000, aseLux: 1000 }, m);
    expect(m.da[0]).toBeCloseTo(0.5, 6);
    expect(m.cda[0]).toBeCloseTo(0.5 * 1 + 0.5 * (50 / 300), 6);
    expect(m.udiLow[0]).toBeCloseTo(0.5, 6); expect(m.udiUseful[0]).toBeCloseTo(0.5, 6);
    expect(m.da[1]).toBeCloseTo(300 / 3650, 6);
    expect(m.udiHigh[1]).toBeCloseTo(300 / 3650, 6);
    expect(m.aseHours[1]).toBe(300);
    const sp = spatialMetrics(m, [1, 3]);
    expect(sp.sda).toBeCloseTo(0.25, 9); // only sensor 0 has DA ≥ 50 %
    expect(sp.ase).toBeCloseTo(0.75, 9); // only sensor 1 has > 250 h
  });
  it("combine: grey and RGB paths agree; suns land on their hours", () => {
    const P = 3, H = 8760;
    const skyT = new Float32Array(P * H * 3), skyD = new Float32Array(P * H * 3);
    for (let i = 0; i < skyT.length; i++) { skyT[i] = ((i * 7919) % 13) / 13; skyD[i] = ((i * 104729) % 5) / 50; }
    const lit = Int32Array.from({ length: H }, (_, h) => h);
    const dcGrey = Float32Array.from([1, 1, 1, 2, 2, 2, 0.5, 0.5, 0.5]);
    const dcRgb = Float32Array.from([1, 1.0000001, 1, 2, 2, 2, 0.5, 0.5, 0.5]);
    const sun = Float32Array.from([10, 10, 10, 0, 0, 0]);
    const sunRad = Float32Array.from([2, 2, 2, 5, 5, 5]);
    const a = combineHourly({ sensors: 1, sky: { patches: P, total: skyT, direct: skyD, lit }, dcTotal: dcGrey, dcDirect: dcGrey, sun, sunHour: Int32Array.from([100, 200]), sunRad });
    const b = combineHourly({ sensors: 1, sky: { patches: P, total: skyT, direct: skyD, lit }, dcTotal: dcRgb, dcDirect: dcRgb, sun, sunHour: Int32Array.from([100, 200]), sunRad });
    for (let h = 0; h < H; h += 97) expect(a.total[h]).toBeCloseTo(b.total[h], 2);
    expect(a.sun[100]).toBeCloseTo(3580, 2);
    expect(sunRadiance("void light solar450\n0\n0\n3 1 2 3\n\nsolar450 source sun450\n0\n0\n4 0 0 1 0.533\n", "solar450\n")).toEqual(Float32Array.from([1, 2, 3]));
    expect(a.sun[200]).toBe(0);
    expect(sunHours("solar450\nsolar510\nsolar525150\n")).toEqual(Int32Array.from([7, 8, 8752]));
    const m = toHourMajor(Float32Array.from({ length: 2 * 8760 * 3 }, (_, i) => i), 2);
    expect(m[3 * (5 * 2 + 1)]).toBe(3 * (1 * 8760 + 5)); // [h=5][p=1] from [p=1][h=5]
  });
});

describe.skipIf(!haveRadiance)("annual vs point-in-time (Baghdad 2026.2)", () => {
  it("room with a south window: hourly totals match gendaylit + rtrace at clear and cloudy hours", async () => {
    const dir = "data/epw/2026.2";
    const epw = readFileSync(`${dir}/${readdirSync(dir).find((f) => /Baghdad.*\.epw$/.test(f))}`, "utf8");
    // Room 6 (x) × 5 (y) × 3 m, south wall (y = 0) with a 4 × 1.5 m window at sill 0.9 m. Model north = +y.
    const W = 6, D = 5, H = 3, x0 = 1, x1 = 5, z0 = 0.9, z1 = 2.4;
    const wall = 0, floor = 1, ceil = 2, glass = 3;
    const geo: number[] = [], mod: number[] = [];
    const add = (m: number, q: number[]) => { geo.push(...q); mod.push(m, m); };
    add(floor, quad([0, 0, 0], [0, D, 0], [W, D, 0], [W, 0, 0]));
    add(ceil, quad([0, 0, H], [W, 0, H], [W, D, H], [0, D, H]));
    add(wall, quad([0, D, 0], [0, D, H], [W, D, H], [W, D, 0]));
    add(wall, quad([0, 0, 0], [0, 0, H], [0, D, H], [0, D, 0]));
    add(wall, quad([W, 0, 0], [W, D, 0], [W, D, H], [W, 0, H]));
    add(wall, quad([0, 0, 0], [W, 0, 0], [W, 0, z0], [0, 0, z0]));
    add(wall, quad([0, 0, z1], [W, 0, z1], [W, 0, H], [0, 0, H]));
    add(wall, quad([0, 0, z0], [x0, 0, z0], [x0, 0, z1], [0, 0, z1]));
    add(wall, quad([x1, 0, z0], [W, 0, z0], [W, 0, z1], [x1, 0, z1]));
    add(glass, quad([x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]));
    const mods: RadModifier[] = [{ kind: "plastic", reflectance: 0.5 }, { kind: "plastic", reflectance: 0.2 }, { kind: "plastic", reflectance: 0.8 }, { kind: "glass", transmittance: 0.64 }];
    const scene = [...sceneChunks({ positions: Float32Array.from(geo), modifier: Uint16Array.from(mod), count: geo.length / 9 }, 0)];
    const points = [3, 1, 0.8, 3, 2.5, 0.8, 1.5, 4, 0.8], normals = [0, 0, 1, 0, 0, 1, 0, 0, 1];
    let hourly: { total: Float32Array; sun: Float32Array } | null = null;
    const t0 = Date.now();
    const run = await runAnnual({ exec: nodeRadExec, jobId: `ann${Date.now()}`, modifiers: mods, scene, points, normals, northDeg: 0, epw, onChunk: (_f, _c, h) => { hourly = h; } });
    process.stderr.write(`annual: ${run.sunCount} suns, ${run.litHours} lit hours, ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);
    expect(hourly).not.toBeNull();
    const rows = epw.split(/\r?\n/).slice(8).filter(Boolean).map((l) => l.split(","));
    // Pick a clear winter noon (sun in the room), a clear summer noon (sun outside the room) and the cloudiest daytime hour.
    const hoyOf = (m: number, d: number, hr: number) => rows.findIndex((r) => +r[1] === m && +r[2] === d && +r[3] === hr + 1);
    const cloudy = rows.reduce((best, r, i) => (+r[15] > 150 && +r[14] < 20 && (best < 0 || +r[15] > +rows[best][15]) ? i : best), -1);
    const hours = [hoyOf(12, 21, 11), hoyOf(6, 21, 11), cloudy];
    // Sun position of each hour from gendaymtx's own solar sources (same formula and time).
    const sunsRad = (await nodeRadExec({ jobId: `sn${Date.now()}`, program: "gendaymtx", args: ["-n", "-D", "-", "-O0", "weather.epw"], files: [{ name: "weather.epw", text: epw }] }, {})).stdout;
    const dirs = new Map<number, number[]>();
    for (const m of sunsRad.matchAll(/solar(\d+) source sun\d+\s+0\s+0\s+4 (\S+) (\S+) (\S+)/g)) dirs.set(Math.floor(+m[1] / 60), [+m[2], +m[3], +m[4]]);
    for (const h of hours) {
      const d = dirs.get(h)!;
      const alt = (Math.asin(d[2]) * 180) / Math.PI, az = ((Math.atan2(d[0], d[1]) * 180) / Math.PI + 360) % 360;
      // The reference: the mean of 3 high-quality rtrace runs. At standard quality the reference alone
      // varied ±6 % between runs at a sensor deep in the room, which made this test fail 2 runs in 5.
      // rtrace seeds its random numbers with the clock second, so the runs are a second apart.
      // By date, as the panel does: gendaylit places the same sun as gendaymtx and uses the day's extraterrestrial irradiance.
      const L = parseEpw(epw).location;
      const date = { month: +rows[h][1], day: +rows[h][2], hour: +rows[h][3] - 0.5, lat: L.lat, lon: L.lon, tz: L.tz };
      const sky = { kind: "perez" as const, altitude: alt, azimuth: az, dni: +rows[h][14], dhi: +rows[h][15], date };
      const ref = new Float64Array(3);
      for (let k = 0; k < 3; k++) {
        if (k) await new Promise((r) => setTimeout(r, 1050));
        const p = await runPointInTime({ exec: nodeRadExec, jobId: `pit${h}x${k}`, modifiers: mods, scene, points, normals, northDeg: 0, sky, quality: "high" });
        for (let s = 0; s < 3; s++) ref[s] += p.lux[s] / 3;
      }
      for (let s = 0; s < 3; s++) {
        const a = hourly!.total[s * 8760 + h], b = ref[s];
        process.stderr.write(`hour ${h} sensor ${s}: annual ${a.toFixed(0)} lx, point-in-time ${b.toFixed(0)} lx, sun ${hourly!.sun[s * 8760 + h].toFixed(0)}\n`);
        // Measured over 48 annual runs against this reference (6 × 5 × 3 m room, Baghdad 2026.2):
        //  - winter noon, sensor 1, the sun at the window edge: the patch-sun subtraction
        //    (DCtot·Stot − DCdir·Sdir) is noisiest there: annual 3012–3528 lx (±8 % run to run) against
        //    about 3230 lx, so −6.9 % to +9.3 %;
        //  - every other hour and sensor: within 6.1 % (the cloudiest hour, sensor 2, is a steady 2–6 % low:
        //    145 sky patches against the continuous sky), run to run within ±2.6 %.
        // The limits are those maxima with a margin. Annual metrics over repeated runs (100 sensors):
        // DA ≤ 0.6 points, UDI ≤ 1.6 points, ASE hours identical.
        expect(Math.abs(a - b) / Math.max(b, 50)).toBeLessThan(h === hours[0] && s === 1 ? 0.15 : 0.1);
      }
    }
  }, 900_000);

  it("the exact sun is direct only: a glossy floor adds nothing to SUN (its reflection is in DCtot)", async () => {
    const dir = "data/epw/2026.2";
    const epw = readFileSync(`${dir}/${readdirSync(dir).find((f) => /Baghdad.*\.epw$/.test(f))}`, "utf8");
    // An open floor with a specular finish, and a sensor 1 m above it facing down: it never sees the sun itself.
    const geo = quad([-20, -20, 0], [20, -20, 0], [20, 20, 0], [-20, 20, 0]);
    const mods: RadModifier[] = [{ kind: "plastic", reflectance: 0.5, specularity: 0.5, roughness: 0 }];
    const scene = [...sceneChunks({ positions: Float32Array.from(geo), modifier: Uint16Array.from([0, 0]), count: 2 }, 0)];
    let hourly: { total: Float32Array; sun: Float32Array } | null = null;
    await runAnnual({ exec: nodeRadExec, jobId: `spec${Date.now()}`, modifiers: mods, scene, points: [0, 0, 1], normals: [0, 0, -1], northDeg: 0, epw, onChunk: (_f, _c, h) => { hourly = h; } });
    let sun = 0, total = 0;
    for (let h = 0; h < 8760; h++) { sun += hourly!.sun[h]; total += hourly!.total[h]; }
    // SUN is rcontrib -I -ab 0: the sources' direct light at the sensor only, so a glossy plastic adds no
    // reflected sun to it (that is in DCtot·Stot), whether sun.oct has the real or the black materials;
    // this guards ASE's "direct sun only" against a change of materials or parameters.
    expect(total).toBeGreaterThan(0);
    expect(sun).toBe(0);
  }, 300_000);
});
