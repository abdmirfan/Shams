/**
 * U1 stage 3, mean radiant temperature: the closest-hit caster against brute force; closed forms
 * (a uniform enclosure gives T_mrt = its temperature, grey walls included; open flat ground at night
 * gives (½(L_sky + L_ground)/σ)^¼; by day an independent sum of sky, sun and ground on the six
 * planes); the worker run equals the direct computation; trees are cut at the hit distance.
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildContext } from "../../src/analysis/context";
import { SunHoursPool } from "../../src/analysis/pool";
import { radiationDirections } from "../../src/analysis/radiation";
import { forEachSkyHour, skyPatches } from "../../src/analysis/sky";
import { packOccluder } from "../../src/analysis/sunhours";
import { parseEpw } from "../../src/climate/epw";
import { dayOfYear } from "../../src/solar/time";
import { mrtCells, mrtTables, PERSON, planeWeights, SIGMA, WORLD_PLANES, type MrtField, type MrtSetup } from "../../src/urban/mrt";
import { makeClosestHit } from "../../src/urban/mrtrays";
import { runMeanRadiant } from "../../src/urban/mrtrun";
import { buildTreeIndex, traceTrees, treeRayScratch, type Tree } from "../../src/urban/trees";
import { FakeWorker } from "./fakes";

const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
const weather = { location: epw.location, dryBulb: epw.dryBulb, horIR: epw.horIR, dni: epw.dni, dhi: epw.dhi, ghi: epw.ghi };
const K4 = (t: number) => SIGMA * (t + 273.15) ** 4;
const fromS = (s: number) => (s / SIGMA) ** 0.25 - 273.15;

/** Brute-force closest hit over a geometry's triangles. */
function brute(pos: ArrayLike<number>, o: number[], d: number[]): number {
  let best = Infinity;
  for (let t = 0; t < pos.length; t += 9) {
    const a = [pos[t], pos[t + 1], pos[t + 2]], e1 = [pos[t + 3] - a[0], pos[t + 4] - a[1], pos[t + 5] - a[2]], e2 = [pos[t + 6] - a[0], pos[t + 7] - a[1], pos[t + 8] - a[2]];
    const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (Math.abs(det) < 1e-12) continue;
    const s = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
    const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
    if (u < 0 || u > 1) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
    if (v < 0 || u + v > 1) continue;
    const dist = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
    if (dist > 1e-9 && dist < best) best = dist;
  }
  return best;
}

/** Cells on the inner faces of the box [−a, a]² × [0, h], normals inward, spacing `s`. */
function boxCells(a: number, h: number, s: number) {
  const pts: number[] = [], nrm: number[] = [];
  const add = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => { pts.push(x, y, z); nrm.push(nx, ny, nz); };
  for (let u = -a + s / 2; u < a; u += s) {
    for (let v = -a + s / 2; v < a; v += s) { add(u, v, 0, 0, 0, 1); add(u, v, h, 0, 0, -1); }
    for (let z = s / 2; z < h; z += s) { add(-a, u, z, 1, 0, 0); add(a, u, z, -1, 0, 0); add(u, -a, z, 0, 1, 0); add(u, a, z, 0, -1, 0); }
  }
  return { points: Float32Array.from(pts), normals: Float32Array.from(nrm) };
}

/** A setup with no sun and no diffuse sky over 24 hours. */
function quietSetup(field: MrtField, tAir: number, ir: number, open = { temp: 30, irr: 0 }): MrtSetup {
  const patches = skyPatches(1), P = patches.count, H = 24;
  const omega = new Float64Array(2 * P); omega.set(patches.solidAngle); omega.set(patches.solidAngle, P);
  return {
    field, open: { temp: new Float32Array(H).fill(open.temp), irr: new Float32Array(H).fill(open.irr), albedo: 0.2, emissivity: 0.95 },
    groundZ: 0, hours: H, planes: WORLD_PLANES, dirs: radiationDirections(patches, 0).vectors, omega, patches: P,
    diffuse: new Float32Array(H * P), ir: new Float32Array(H).fill(ir), tAir: new Float32Array(H).fill(tAir),
    sunVectors: new Float32Array(0), sunHour: new Int32Array(0), dni: new Float32Array(0), leafOff: new Uint8Array(H),
  };
}

const emptyField = (): MrtField => ({ points: new Float32Array(0), normals: new Float32Array(0), temp: new Float32Array(0), irr: new Float32Array(0), albedo: new Float32Array(0), emissivity: new Float32Array(0), size: 1 });

describe("U1 mean radiant temperature", () => {
  it("closest hit equals brute force", () => {
    const geos = [new THREE.BoxGeometry(4, 6, 3).translate(3, 0, 1.5), new THREE.SphereGeometry(2, 16, 12).translate(-4, 2, 2), new THREE.BoxGeometry(20, 20, 0.2).translate(0, 0, -0.1)];
    const bvh = buildContext(geos);
    const hit = makeClosestHit(packOccluder(bvh));
    const pos = bvh.geometry.getAttribute("position").array as Float32Array;
    const idx = bvh.geometry.index ? Array.from(bvh.geometry.index.array) : null;
    const flat = idx ? Float32Array.from(idx.flatMap((i) => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]])) : pos;
    let rnd = 7;
    const r = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
    let worst = 0, hits = 0;
    for (let k = 0; k < 2000; k++) {
      const o = [r() * 16 - 8, r() * 16 - 8, r() * 5 + 0.2];
      let d = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1];
      const l = Math.hypot(d[0], d[1], d[2]); d = d.map((x) => x / l);
      const a = hit(o[0], o[1], o[2], d[0], d[1], d[2]), b = brute(flat, o, d);
      if (a === Infinity || b === Infinity) { expect(a).toBe(b); continue; }
      hits++;
      worst = Math.max(worst, Math.abs(a - b));
    }
    expect(hits).toBeGreaterThan(500);
    expect(worst).toBeLessThan(1e-4);
  });

  it("plane weights integrate a uniform radiance to π on every plane", () => {
    const s = quietSetup(emptyField(), 30, 400);
    const { w } = planeWeights(s.dirs, s.omega);
    for (let i = 0; i < 6; i++) {
      let sum = 0;
      for (let d = 0; d < s.omega.length; d++) sum += w[6 * d + i];
      expect(sum).toBeCloseTo(Math.PI, 10);
    }
  });

  it("a uniform enclosure gives T_mrt = its temperature (black, and grey with the air's reflection)", () => {
    const geo = [new THREE.BoxGeometry(8, 8, 4).translate(0, 0, 2)];
    const hit = makeClosestHit(packOccluder(buildContext(geo)));
    const c = boxCells(4, 4, 0.5), n = c.points.length / 3, H = 24;
    for (const [e, ts, ta] of [[1, 35, 20], [0.9, 50, 30]]) {
      const field: MrtField = { ...c, temp: new Float32Array(n * H).fill(ts), irr: new Float32Array(n * H), albedo: new Float32Array(n).fill(0.3), emissivity: new Float32Array(n).fill(e), size: 0.5 };
      const s = quietSetup(field, ta, 350);
      const r = mrtCells(s, mrtTables(s), { points: Float32Array.of(0, 0, 1.1, 1.5, -2, 2.5) }, hit, null);
      expect(r.unmatched).toBe(0);
      const want = fromS(e * K4(ts) + (1 - e) * K4(ta));
      for (const v of r.tmrt) expect(v).toBeCloseTo(want, 4);
      expect(r.skyView[0]).toBe(0);
    }
  });

  it("open flat ground at night: T_mrt = (½(L_sky + L_ground)/σ)^¼", () => {
    const hit = makeClosestHit(packOccluder(null));
    const s = quietSetup(emptyField(), 28, 380, { temp: 31, irr: 0 });
    const r = mrtCells(s, mrtTables(s), { points: Float32Array.of(0, 0, 1.1) }, hit, null);
    // Open ground reflects the sky's infrared it receives (it sees the whole sky).
    const lg = 0.95 * K4(31) + 0.05 * 380;
    expect(r.tmrt[5]).toBeCloseTo(fromS(0.5 * (380 + lg)), 4);
    expect(r.skyView[0]).toBeCloseTo(1, 12);
  });

  it("worker run over open ground by day = an independent sum of sky, sun and ground on the six planes", async () => {
    const pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
    pool.setContext(buildContext([new THREE.BoxGeometry(1, 1, 1).translate(900, 900, 0.5)]));
    const H = 24, tg = Float32Array.from({ length: H }, (_, h) => 30 + 25 * Math.max(0, Math.sin(((h - 6) / 14) * Math.PI)));
    const month = 7, day = 21, doy = dayOfYear({ month, day });
    // Open ground's irradiance: the horizontal sum of the same sky (as groundrun gives it).
    const patches = skyPatches(1), P = patches.count;
    const G = new Float32Array(H), side = Array.from({ length: H }, () => new Float64Array(4)), up = new Float64Array(H), cyl = new Float64Array(H);
    const sidesN = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    forEachSkyHour(weather as never, { startMonth: month, startDay: day, endMonth: month, endDay: day, startHour: 0, endHour: 23 }, { density: 1 }, (hr) => {
      const h = hr.hoy - doy * 24;
      if (hr.dhi > 0) for (let p = 0; p < P; p++) {
        const v = [patches.vectors[3 * p], patches.vectors[3 * p + 1], patches.vectors[3 * p + 2]];
        G[h] += hr.diffuse[p] * v[2]; up[h] += hr.diffuse[p] * v[2];
        sidesN.forEach(([x, y], i) => { side[h][i] += hr.diffuse[p] * Math.max(0, v[0] * x + v[1] * y); });
      }
      if (hr.alt > 0 && hr.dni > 1e-4) {
        G[h] += hr.dni * hr.sun[2]; up[h] += hr.dni * hr.sun[2];
        // The beam falls on the cylinder (cos h), not on the side planes.
        cyl[h] += hr.dni * Math.hypot(hr.sun[0], hr.sun[1]);
      }
    });
    const open = { temp: tg, irr: G, albedo: 0.2, emissivity: 0.95 };
    const r = await runMeanRadiant({ pool, persons: Float32Array.of(0, 0, 1.1, 10, -5, 1.1), field: emptyField(), open, weather, north: 0, month, day, groundZ: 0 });
    pool.dispose();
    expect(r.unmatchedShare).toBe(0);
    let worst = 0;
    for (let h = 0; h < H; h++) {
      const i = doy * 24 + h, ta = (epw.dryBulb[i - 1] + epw.dryBulb[i]) / 2, ir = epw.horIR[doy * 24 + h];
      void ta;
      const lg = 0.95 * K4(tg[h]) + 0.05 * ir, kg = 0.2 * G[h];
      // Up: sky and beam; down: ground; each side: its own diffuse sky, plus half the ground's; the beam's cylinder.
      let s = PERSON.fCylinder * PERSON.absorptance * cyl[h] + PERSON.fVertical * (PERSON.absorptance * (up[h] + kg) + PERSON.emissivity * (ir + lg));
      for (let i = 0; i < 4; i++) s += PERSON.fSide * (PERSON.absorptance * (side[h][i] + kg / 2) + PERSON.emissivity * (ir + lg) / 2);
      const want = fromS(s / PERSON.emissivity);
      for (let p = 0; p < 2; p++) worst = Math.max(worst, Math.abs(r.tmrt[p * H + h] - want));
    }
    // The ground and sky radiances go through the normalised weights; sky patches through their cosines.
    // The only difference is the normalisation of the ground's Σ cos·Ω (exactly π in both).
    process.stderr.write(`MRT open ground vs independent sum: worst ${worst.toFixed(5)} K, noon ${r.tmrt[12].toFixed(1)} °C (air ${r.air[12].toFixed(1)})\n`);
    expect(worst).toBeLessThan(1e-3);
  }, 60_000);

  it("a person beside a hot sunlit wall is warmer than one in the open, and colder in its shade", () => {
    // Wall 0.3 m thick, 60 m long, 12 m high, at x = −2; cells on its east face (x = −1.85) at 60 °C.
    const geo = [new THREE.BoxGeometry(0.3, 60, 12).translate(-2, 0, 6)];
    const hit = makeClosestHit(packOccluder(buildContext(geo)));
    const pts: number[] = [], nrm: number[] = [];
    for (let y = -30 + 0.25; y < 30; y += 0.5) for (let z = 0.25; z < 12; z += 0.5) { pts.push(-1.85, y, z); nrm.push(1, 0, 0); }
    const n = pts.length / 3, H = 24;
    const field: MrtField = { points: Float32Array.from(pts), normals: Float32Array.from(nrm), temp: new Float32Array(n * H).fill(60), irr: new Float32Array(n * H), albedo: new Float32Array(n).fill(0.3), emissivity: new Float32Array(n).fill(0.9), size: 0.5 };
    const s = quietSetup(field, 35, 420, { temp: 35, irr: 0 });
    const r = mrtCells(s, mrtTables(s), { points: Float32Array.of(0, 0, 1.1, 40, 0, 1.1) }, hit, null);
    expect(r.unmatched).toBe(0);
    expect(r.tmrt[5]).toBeGreaterThan(r.tmrt[H + 5] + 3);
    // Beside the wall about half the sky is hidden; 40 m away only the low patches are.
    expect(r.skyView[0]).toBeLessThan(0.6);
    expect(r.skyView[1]).toBeGreaterThan(0.9);
    expect(r.skyView[1]).toBeLessThan(1);
  });

  it("trees count only in front of the hit", () => {
    const t: Tree = { x: 10, y: 0, z: 0, height: 8, crownBase: 3, crownRadius: 3, shape: "ellipsoid", trunkRadius: 0.2, tauLeaf: 0.05, tauBare: 0.5, deciduous: false };
    const idx = buildTreeIndex([t]), sc = treeRayScratch(idx);
    traceTrees(idx, sc, 0, 0, 5, 1, 0, 0);
    expect(sc.on).toBeLessThan(0.5);
    traceTrees(idx, sc, 0, 0, 5, 1, 0, 0, 5); // a wall at 5 m, before the crown (7–13 m)
    expect(sc.on).toBe(1);
    traceTrees(idx, sc, 0, 0, 5, 1, 0, 0, 10); // a hit inside the crown: the crown counts whole (τ per crossing)
    expect(sc.on).toBeCloseTo(0.05, 12);
  });
});
