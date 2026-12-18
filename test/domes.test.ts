import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseEpw } from "../src/climate/epw";
import { cumulativeSky, skyPatches, unobstructedPlane, type SkyMatrix } from "../src/analysis/sky";
import * as THREE from "three";
import { buildContext } from "../src/analysis/context";
import { computeVisibility, radiationDirections } from "../src/analysis/radiation";
import { toModelAxes } from "../src/solar/time";
import { domeDirections, planeValues, roseDirections, skyDomeValues, vectorAngles, visibilityFromBits } from "../src/analysis/domes";

/**
 * Sky Dome, Radiation Dome and Radiation Rose against Ladybug 0.2.11 (run as a black box,
 * test/fixtures/ladybug-domes/README.md), Baghdad ERA5-Shams 2026.2, full year, 145 patches.
 */
type Ref = { total: number[]; direct: number[]; diffuse: number[]; totalIrr?: number[]; vectors: number[][] };
const load = (f: string) => JSON.parse(readFileSync(new URL(`./fixtures/ladybug-domes/${f}`, import.meta.url), "utf8")) as Record<string, Ref & Record<string, unknown>>;
const LB = load("ladybug_domes_baghdad_m1_fixedheader.json");
const LB_SHIFTED = load("ladybug_domes_baghdad_m1.json");
const GDM = readFileSync(new URL("./fixtures/radiance/gendaymtx_baghdad_2026.2_m1.csv", import.meta.url), "utf8")
  .split(/\r?\n/).filter((l) => /^\d/.test(l)).map((l) => l.split(",").map(Number));
const EPW = parseEpw(readFileSync(new URL("../data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", import.meta.url), "utf8"));
const YEAR = { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 };

/** A sky matrix from given patch values (kWh/m2), optionally aimed at other patch vectors. */
function skyOf(direct: number[], diffuse: number[], groundRadiance: number, vectors?: number[][]): SkyMatrix {
  const p = skyPatches(1);
  const patches = vectors ? { ...p, vectors: Float64Array.from(vectors.flat()) } : p;
  return {
    patches, direct: Float64Array.from(direct), diffuse: Float64Array.from(diffuse), groundRadiance, groundReflectance: 0.2,
    period: { ...YEAR, startHour: 0, endHour: 23 }, hours: 8760, ghi: 0, dni: 0, dhi: 0,
  };
}
const flat = (v: number[][]) => Float64Array.from(v.flat());

/** Largest |a/b - 1| over entries whose reference is above `floor` of the largest one, and the median. */
function relDiff(a: ArrayLike<number>, b: number[], floor = 0.02) {
  const top = Math.max(...b);
  const d: number[] = [];
  for (let i = 0; i < b.length; i++) if (b[i] > floor * top) d.push(Math.abs(a[i] / b[i] - 1));
  d.sort((x, y) => x - y);
  return { max: d[d.length - 1], median: d[Math.floor(d.length / 2)] };
}
const pct = (x: number) => `${(x * 100).toFixed(3)} %`;

// The skies: (1) Ladybug's own patch values (its sky dome output) at its own patch vectors: tests the dome method alone;
// (2) the same values at our (Radiance) patch centres; (3) gendaymtx's values (full precision); (4) our own sky.
const lbSky = LB.skyDome;
const groundGdm = (GDM[0][4] * 8760) / 1000;
const SKY_LBVEC = skyOf(lbSky.direct, lbSky.diffuse, groundGdm, lbSky.vectors);
const SKY_LBVAL = skyOf(lbSky.direct, lbSky.diffuse, groundGdm);
const SKY_GDM = skyOf(GDM.slice(1).map((r) => r[5]), GDM.slice(1).map((r) => r[6]), groundGdm);
const SKY_OURS = cumulativeSky(EPW, YEAR);

describe("direction sets (Ladybug's order)", () => {
  it("radiation dome: 72 x 18 + zenith, rows from the horizon, north first, clockwise", () => {
    const g = domeDirections();
    expect(g.count).toBe(1297);
    const ref = LB.radDome.vectors;
    let worst = 0;
    for (let i = 0; i < g.count; i++) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(g.vectors[3 * i + c] - ref[i][c]));
    expect(worst).toBeLessThan(1e-5);
    const g2 = domeDirections(36, 9), ref2 = (LB.radDome36x9 as unknown as Ref).vectors;
    expect(g2.count).toBe(ref2.length);
    for (let i = 0; i < g2.count; i++) for (let c = 0; c < 3; c++) expect(g2.vectors[3 * i + c]).toBeCloseTo(ref2[i][c], 5);
  });
  it("radiation rose: 36 horizontal directions from north, clockwise", () => {
    const v = roseDirections();
    LB.radRose.vectors.forEach((r, i) => r.forEach((c, k) => expect(v[3 * i + k]).toBeCloseTo(c, 5)));
    expect(vectorAngles(v[3 * 9], v[3 * 9 + 1], v[3 * 9 + 2]).azimuth).toBeCloseTo(90, 6); // 10th = east
  });
});

describe("sky dome vs Ladybug", () => {
  it("patch values are the sky matrix (kWh/m2) and the W/m2 average divides by every hour of the period", () => {
    const v = skyDomeValues(SKY_GDM);
    const t = relDiff(v.total, lbSky.total), d = relDiff(v.direct, lbSky.direct), f = relDiff(v.diffuse, lbSky.diffuse);
    const w = skyDomeValues(SKY_GDM, "w");
    const wi = relDiff(w.total, lbSky.totalIrr!);
    const ours = relDiff(skyDomeValues(SKY_OURS).total, lbSky.total);
    console.log(`[domes] sky dome from gendaymtx: total max ${pct(t.max)} (median ${pct(t.median)}), direct ${pct(d.max)}, diffuse ${pct(f.max)}, W/m2 ${pct(wi.max)}; from our own sky: max ${pct(ours.max)}, median ${pct(ours.median)}`);
    // Ladybug reads gendaymtx's 3-significant-digit text output; the CSV has full precision: <= 0.45 % apart.
    expect(t.max).toBeLessThan(0.005);
    expect(wi.max).toBeLessThan(0.005);
    expect(ours.max).toBeLessThan(0.012);
    expect(ours.median).toBeLessThan(0.005);
    for (let i = 0; i < 145; i++) expect(w.total[i]).toBeCloseTo((v.total[i] * 1000) / 8760, 9);
  });
});

describe("radiation dome and rose vs Ladybug", () => {
  const dome = domeDirections(), rose = roseDirections();
  const lbDome = LB.radDome, lbRose = LB.radRose;

  it("the method is Ladybug's to 0.05 % with its sky and patch vectors (ground: 'ladybug' model)", () => {
    const r = planeValues(SKY_LBVEC, dome.vectors, { ground: "ladybug" });
    const t = relDiff(r.total, lbDome.total, 0), d = relDiff(r.direct, lbDome.direct), f = relDiff(r.diffuse, lbDome.diffuse, 0);
    const rr = planeValues(SKY_LBVEC, rose, { ground: "ladybug" });
    const rt = relDiff(rr.total, lbRose.total, 0);
    const r2 = planeValues(SKY_LBVEC, domeDirections(36, 9).vectors, { ground: "ladybug" });
    const t2 = relDiff(r2.total, (LB.radDome36x9 as unknown as Ref).total, 0);
    const tilt = planeValues(SKY_LBVEC, roseDirections(24, 45), { ground: "ladybug" });
    const tt = relDiff(tilt.total, (LB.radRose24t45 as unknown as Ref).total, 0);
    const w = planeValues(SKY_LBVEC, dome.vectors, { ground: "ladybug", unit: "w" });
    const wi = relDiff(w.total, lbDome.totalIrr!, 0);
    console.log(`[domes] method (Ladybug's sky + vectors): dome total ${pct(t.max)}, direct ${pct(d.max)}, diffuse ${pct(f.max)}, W/m2 ${pct(wi.max)}; 36x9 ${pct(t2.max)}; rose ${pct(rt.max)}; rose 24 at 45 deg ${pct(tt.max)}`);
    for (const x of [t, d, f, rt, t2, tt, wi]) expect(x.max).toBeLessThan(0.0005);
    // Best orientation: Ladybug reports azimuth 180, altitude 55, 2315.1 kWh/m2.
    const m = r.maxIndex, a = vectorAngles(dome.vectors[3 * m], dome.vectors[3 * m + 1], dome.vectors[3 * m + 2]);
    expect(a.azimuth).toBeCloseTo(180, 6);
    expect(a.altitude).toBeCloseTo(55, 6);
    expect(r.total[m]).toBeCloseTo(2315.1, 0);
  });

  it("Ladybug's shifted sky (its Radiance 6 header bug) gives its shifted numbers through the same method", () => {
    const s = LB_SHIFTED.skyDome;
    const sky = skyOf(s.direct, s.diffuse, 0, s.vectors);
    const r = planeValues(sky, dome.vectors, { ground: "ladybug" });
    const t = relDiff(r.total, LB_SHIFTED.radDome.total, 0);
    console.log(`[domes] original (shifted) fixture through our method: dome total ${pct(t.max)}`);
    expect(t.max).toBeLessThan(0.0005);
    // ...and that sky is gendaymtx moved by one row: Ladybug's patch i = gendaymtx row i (row 0 = ground).
    for (let i = 1; i < 145; i++) if (GDM[i][6] > 1) expect(Math.abs(s.diffuse[i] / ((GDM[i][4] * GDM[i + 1][2] * 8760) / 1000) - 1)).toBeLessThan(0.005);
  });

  it("with our patch centres and gendaymtx / our own sky: agreement and its cause", () => {
    const rows: string[] = [];
    const out: Record<string, number> = {};
    for (const [name, sky] of [["Ladybug values, Radiance centres", SKY_LBVAL], ["gendaymtx", SKY_GDM], ["our sky", SKY_OURS]] as const) {
      const lbG = planeValues(sky, dome.vectors, { ground: "ladybug" });
      const iso = planeValues(sky, dome.vectors);
      const a = relDiff(lbG.total, lbDome.total, 0), b = relDiff(iso.total, lbDome.total, 0);
      const ro = relDiff(planeValues(sky, rose, { ground: "ladybug" }).total, lbRose.total, 0);
      const m = lbG.maxIndex, ang = vectorAngles(dome.vectors[3 * m], dome.vectors[3 * m + 1], dome.vectors[3 * m + 2]);
      rows.push(`${name}: dome (ladybug ground) max ${pct(a.max)} median ${pct(a.median)}; rose ${pct(ro.max)}; isotropic ground max ${pct(b.max)} median ${pct(b.median)}; best ${ang.azimuth}/${ang.altitude} ${lbG.total[m].toFixed(1)} vs 2315.1`);
      out[name] = a.max;
      out[name + " median"] = a.median;
      expect(ang.azimuth).toBe(180);
      expect(Math.abs(lbG.total[m] / 2315.1 - 1)).toBeLessThan(0.01);
    }
    console.log("[domes] " + rows.join("\n[domes] "));
    // Radiance patch centres vs Ladybug's lower face centroids: up to ~1.2 % near the horizon, 0.1-0.3 % typical.
    expect(out["Ladybug values, Radiance centres"]).toBeLessThan(0.015);
    expect(out["Ladybug values, Radiance centres median"]).toBeLessThan(0.005);
    expect(out["gendaymtx"]).toBeLessThan(0.015);
    expect(out["our sky"]).toBeLessThan(0.02);
    expect(out["our sky median"]).toBeLessThan(0.006);
  });

  it("isotropic ground: an open plane gets the radiation panel's value; zenith and ground terms", () => {
    const dirs = Float64Array.from([0, 0, 1, 0, -1, 0, 1, 0, 0]);
    const r = planeValues(SKY_OURS, dirs);
    for (let k = 0; k < 3; k++) expect(r.total[k]).toBeCloseTo(unobstructedPlane(SKY_OURS, dirs[3 * k], dirs[3 * k + 1], dirs[3 * k + 2]), 6);
    // A vertical wall sees half the ground: ~ rho x GHI / 2 (patch discretisation within 1 %).
    const groundOnly = planeValues({ ...SKY_OURS, direct: new Float64Array(145), diffuse: new Float64Array(145) }, dirs);
    expect(groundOnly.total[0]).toBe(0);
    expect(Math.abs(groundOnly.total[1] / ((0.2 * SKY_OURS.ghi) / 2) - 1)).toBeLessThan(0.01);
    // The Ladybug ground: rho x (sum of patch values) / 2 x (1 - nz) / 2 on an open plane.
    const lbg = planeValues({ ...SKY_OURS, groundRadiance: 0 }, dirs, { ground: "ladybug" });
    const sky = planeValues({ ...SKY_OURS, groundRadiance: 0 }, dirs);
    let sum = 0;
    for (let i = 0; i < 145; i++) sum += SKY_OURS.direct[i] + SKY_OURS.diffuse[i];
    expect(Math.abs((lbg.total[1] - sky.total[1]) / ((0.2 * sum) / 4) - 1)).toBeLessThan(0.01);
  });
});

describe("obstruction (visibility)", () => {
  const dome = domeDirections();
  it("blocked patches give nothing; a box over the point kills the zenith, a wall to the south cuts south-facing values", () => {
    const n = 145;
    const open = planeValues(SKY_OURS, dome.vectors);
    // Roof right above: every sky patch above 60 deg blocked.
    const roof = { sky: Float64Array.from({ length: n }, (_, i) => (skyPatches(1).altitude[i] > Math.PI / 4 ? 0 : 1)), ground: new Float64Array(n).fill(1) };
    const r = planeValues(SKY_OURS, dome.vectors, { visibility: roof });
    const z = dome.count - 1;
    expect(r.total[z]).toBeLessThan(open.total[z] * 0.6);
    // Wall to the south: patches with a southern component below 45 deg are blocked (sky and ground side).
    const v = skyPatches(1).vectors;
    const south = (i: number) => v[3 * i + 1] < -0.2 && skyPatches(1).altitude[i] < Math.PI / 4;
    const wall = { sky: Float64Array.from({ length: n }, (_, i) => (south(i) ? 0 : 1)), ground: Float64Array.from({ length: n }, (_, i) => (v[3 * i + 1] < -0.2 ? 0 : 1)) };
    const w = planeValues(SKY_OURS, dome.vectors, { visibility: wall });
    const southWall = 36, northWall = 0; // row 0: index 36 faces south (180 deg), 0 faces north
    expect(w.total[southWall]).toBeLessThan(open.total[southWall] * 0.6);
    expect(w.total[northWall]).toBeCloseTo(open.total[northWall], 6);
    // All blocked = 0.
    const none = planeValues(SKY_OURS, dome.vectors, { visibility: { sky: new Float64Array(n), ground: new Float64Array(n) } });
    expect(Math.max(...none.total)).toBe(0);
  });
  it("traced from a point: a box above blocks the zenith, a wall to the south cuts the south-facing values (north angle 30)", () => {
    const patches = skyPatches(1);
    const north = 30;
    const dirs = radiationDirections(patches, north);
    const point = new Float32Array([0, 0, 0]), up = new Float32Array([0, 0, 1]);
    const trace = (geoms: THREE.BufferGeometry[]) =>
      visibilityFromBits(computeVisibility(point, up, dirs, geoms.length ? buildContext(geoms) : null, { twoSided: true }), patches.count);
    const open = trace([]);
    expect([...open.sky].every((v) => v === 1) && [...open.ground].every((v) => v === 1)).toBe(true);
    const box = new THREE.BoxGeometry(6, 6, 1).translate(0, 0, 5); // 6 x 6 m slab 5 m above: blocks above ~59 deg
    const vb = trace([box]);
    const zen = patches.count - 1;
    expect(vb.sky[zen]).toBe(0);
    expect(vb.sky[0]).toBe(1);
    const r0 = planeValues(SKY_OURS, dome.vectors), rb = planeValues(SKY_OURS, dome.vectors, { visibility: vb });
    expect(rb.total[dome.count - 1]).toBeLessThan(r0.total[dome.count - 1] * 0.75);
    // A long 10 m high wall 3 m to the true south (model axes: true south turned by the north angle).
    const [sx, sy] = toModelAxes([0, -1, 0], north);
    const wall = new THREE.BoxGeometry(60, 0.3, 10).rotateZ((north * Math.PI) / 180).translate(3 * sx, 3 * sy, 5);
    const vw = trace([wall]);
    const rw = planeValues(SKY_OURS, dome.vectors, { visibility: vw });
    expect(rw.total[36]).toBeLessThan(r0.total[36] * 0.5); // vertical, facing south
    expect(rw.total[0]).toBeGreaterThan(r0.total[0] * 0.95); // facing north: unchanged
  });

  it("bits from the radiation tracer map to sky and ground patches", () => {
    const bits = new Uint32Array(10);
    bits[0] = 0b101; // sky patches 0 and 2
    bits[145 >>> 5] |= 1 << (145 & 31); // ground patch 0
    const vis = visibilityFromBits(bits, 145);
    expect([vis.sky[0], vis.sky[1], vis.sky[2], vis.ground[0], vis.ground[1]]).toEqual([1, 0, 1, 1, 0]);
  });
});
