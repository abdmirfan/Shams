import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseEpw } from "../src/climate/epw";
import { cumulativeSky, perezCoefficients, periodHours, shortFormulaSun, skyPatches, unobstructedPlane } from "../src/analysis/sky";
import { sunPosition } from "../src/solar/noaa";

const EPW = parseEpw(readFileSync(new URL("../data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", import.meta.url), "utf8"));
// The shipped default release (data/epw/releases.json; 2026.2d has a very different direct/diffuse
// split from 2026.2): R1 and R2 run on both, each against its own gendaymtx run.
const DEFAULT = (JSON.parse(readFileSync(new URL("../data/epw/releases.json", import.meta.url), "utf8")) as { default: string }).default;
const EPWS: [string, typeof EPW][] = [["2026.2", EPW], [DEFAULT, parseEpw(readFileSync(new URL(`../data/epw/${DEFAULT}/IRQ_Baghdad_ERA5-Shams_${DEFAULT}.epw`, import.meta.url), "utf8"))]];
const YEAR = { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 };
const sum = (a: ArrayLike<number>) => Array.from(a).reduce((s, v) => s + v, 0);

function readCsv(path: string): number[][] {
  return readFileSync(new URL(path, import.meta.url), "utf8").split(/\r?\n/).filter((l) => /^\d/.test(l)).map((l) => l.split(",").map(Number));
}

describe("sky patches", () => {
  for (const [density, file, count] of [[1, "tregenza", 145], [2, "reinhart", 577]] as const) {
    it(`${file}: ${count} patches laid out like Ladybug's (same order, azimuths, row sizes)`, () => {
      const p = skyPatches(density);
      expect(p.count).toBe(count);
      expect(sum(p.solidAngle)).toBeCloseTo(2 * Math.PI, 9);
      const ref = readCsv(`../research/ladybug-reference/sky_patches_${file}.csv`);
      expect(ref.length).toBe(count);
      let maxAz = 0, maxAlt = 0, maxW = 0, maxWHigh = 0, maxAng = 0;
      for (let i = 0; i < count; i++) {
        const [, x, y, z, altDeg, azDeg, weight] = ref[i];
        const alt = (p.altitude[i] * 180) / Math.PI, az = (p.azimuth[i] * 180) / Math.PI;
        const dAz = Math.abs(az - azDeg) % 360;
        maxAz = Math.max(maxAz, Math.min(dAz, 360 - dAz));
        maxAlt = Math.max(maxAlt, Math.abs(alt - altDeg));
        // Ladybug's weight: the patch's share of the hemisphere relative to an even split.
        const dw = Math.abs(p.solidAngle[i] / ((2 * Math.PI) / count) / weight - 1);
        if (altDeg < 70) maxW = Math.max(maxW, dw);
        else maxWHigh = Math.max(maxWHigh, dw);
        const dot = p.vectors[3 * i] * x + p.vectors[3 * i + 1] * y + p.vectors[3 * i + 2] * z;
        maxAng = Math.max(maxAng, (Math.acos(Math.min(1, dot)) * 180) / Math.PI);
      }
      console.log(`[sky] ${file}: azimuth diff ${maxAz.toFixed(4)} deg, altitude diff max ${maxAlt.toFixed(3)} deg, direction diff max ${maxAng.toFixed(3)} deg, solid-angle weight diff max ${(maxW * 100).toFixed(3)} % below 70 deg, ${(maxWHigh * 100).toFixed(1)} % above`);
      expect(maxAz).toBeLessThan(1e-3);
      // Ladybug draws rays to the centroids of its flat dome mesh faces, slightly below
      // the Radiance patch centres we use (most at <= 0.13 deg; its top Tregenza row 1.8 deg).
      expect(maxAlt).toBeLessThan(2);
      // Ladybug's weights come from its flat mesh faces: identical for Tregenza, up to
      // ~4 % apart for the Reinhart rows (and its zenith cap). Radiation uses our true solid angles.
      expect(maxW).toBeLessThan(density === 1 ? 0.002 : 0.05);
      if (density === 1) expect(maxWHigh).toBeLessThan(0.002);
    });
  }
});

describe("cumulative sky (Perez all-weather, gendaymtx-compatible)", () => {
  it.each(EPWS)("horizontal unobstructed plane gets the climate file's global horizontal total (R1), %s", (rel, epw) => {
    for (const density of [1, 2] as const) {
      const sky = cumulativeSky(epw, YEAR, { density });
      const hor = unobstructedPlane(sky, 0, 0, 1);
      const dif = unobstructedPlane(sky, 0, 0, 1, { direct: false, ground: false });
      console.log(`[sky] ${rel} m${density}: horizontal ${hor.toFixed(1)} kWh/m2 vs EPW GHI ${sky.ghi.toFixed(1)} (${((hor / sky.ghi - 1) * 100).toFixed(2)} %); diffuse ${dif.toFixed(2)} vs DHI ${sky.dhi.toFixed(2)}`);
      expect(Math.abs(hor / sky.ghi - 1)).toBeLessThan(0.01);
      expect(Math.abs(dif / sky.dhi - 1)).toBeLessThan(1e-6);
      expect(sum(sky.direct)).toBeCloseTo(sky.dni, 6); // all direct normal energy is kept
    }
  });

  it("the Methods page quotes these horizontal-plane differences for every listed release (methods-weather HORIZONTAL_CHECK)", async () => {
    const { HORIZONTAL_CHECK } = await import("../src/ui/methods-weather");
    const manifest = JSON.parse(readFileSync(new URL("../data/epw/releases.json", import.meta.url), "utf8")) as { releases: { release: string }[] };
    for (const { release } of manifest.releases) {
      const epw = parseEpw(readFileSync(new URL(`../data/epw/${release}/IRQ_Baghdad_ERA5-Shams_${release}.epw`, import.meta.url), "utf8"));
      const got = ([1, 2] as const).map((density) => { const sky = cumulativeSky(epw, YEAR, { density }); return 100 * (unobstructedPlane(sky, 0, 0, 1) / sky.ghi - 1); });
      expect(HORIZONTAL_CHECK[release], release).toBeDefined();
      for (let k = 0; k < 2; k++) expect(Math.abs(got[k] - HORIZONTAL_CHECK[release][k]), `${release} m${k + 1}: ${got[k].toFixed(3)}`).toBeLessThan(0.006);
    }
  });

  for (const [rel, epw] of EPWS) for (const density of [1, 2] as const) {
    it(`matches Radiance gendaymtx -m ${density} patch by patch (R2), ${rel}`, () => {
      const ref = readCsv(`./fixtures/radiance/gendaymtx_baghdad_${rel}_m${density}.csv`);
      const sky = cumulativeSky(epw, YEAR, { density });
      const n = sky.patches.count;
      expect(ref.length).toBe(n + 1); // gendaymtx: ground row first, then the sky
      const totD = sum(ref.map((r) => r[5])), totS = sum(ref.slice(1).map((r) => r[6]));
      let maxD = 0, maxS = 0;
      for (let i = 0; i < n; i++) {
        const r = ref[i + 1];
        expect(sky.patches.solidAngle[i]).toBeCloseTo(r[2], 6);
        expect((sky.patches.altitude[i] * 180) / Math.PI).toBeCloseTo(r[1], 3);
        if (r[5] > 0.001 * totD) maxD = Math.max(maxD, Math.abs(sky.direct[i] / r[5] - 1));
        if (r[6] > 0.001 * totS) maxS = Math.max(maxS, Math.abs(sky.diffuse[i] / r[6] - 1));
      }
      const groundRef = (ref[0][4] * 8760) / 1000; // average radiance x hours
      console.log(`[sky] ${rel} m${density} vs gendaymtx: direct sum ${sum(sky.direct).toFixed(2)} / ${totD.toFixed(2)}, diffuse sum ${sum(sky.diffuse).toFixed(2)} / ${totS.toFixed(2)}, worst patch direct ${(maxD * 100).toFixed(3)} %, diffuse ${(maxS * 100).toFixed(3)} %, ground ${sky.groundRadiance.toFixed(3)} / ${groundRef.toFixed(3)} kWh/m2/sr`);
      expect(maxD).toBeLessThan(0.01);
      expect(maxS).toBeLessThan(0.01);
      expect(Math.abs(sum(sky.direct) / totD - 1)).toBeLessThan(0.002);
      expect(Math.abs(sum(sky.diffuse) / totS - 1)).toBeLessThan(0.002);
      expect(Math.abs(sky.groundRadiance / groundRef - 1)).toBeLessThan(0.002);
    });
  }

  it("NOAA sun option keeps the totals (within 0.5 %, a south wall within 1.5 %)", () => {
    const a = cumulativeSky(EPW, YEAR), b = cumulativeSky(EPW, YEAR, { sun: "noaa" });
    expect(Math.abs(sum(b.direct) / sum(a.direct) - 1)).toBeLessThan(0.005);
    expect(Math.abs(sum(b.diffuse) / sum(a.diffuse) - 1)).toBeLessThan(0.005);
    const wa = unobstructedPlane(a, 0, -1, 0), wb = unobstructedPlane(b, 0, -1, 0);
    console.log(`[sky] south wall, radiance sun ${wa.toFixed(1)} vs NOAA sun ${wb.toFixed(1)} kWh/m2 (${((wb / wa - 1) * 100).toFixed(2)} %)`);
    expect(Math.abs(wb / wa - 1)).toBeLessThan(0.015);
  });

  it("the short sun formula stays within 1.5 deg of NOAA", () => {
    let worst = 0;
    for (let J = 1; J <= 365; J += 7) for (let h = 6.5; h <= 18.5; h += 2) {
      const [alt, az] = shortFormulaSun(J, h, 33.3152, 44.3661, 3);
      const p = sunPosition(Date.UTC(2026, 0, 1) + (J - 1) * 86_400_000 + (h - 3) * 3_600_000, 33.3152, 44.3661);
      if (p.trueAltitude < 2) continue;
      const a = [Math.cos(alt) * Math.sin(az), Math.cos(alt) * Math.cos(az), Math.sin(alt)];
      const ar = (p.trueAltitude * Math.PI) / 180, zr = (p.azimuth * Math.PI) / 180;
      const b = [Math.cos(ar) * Math.sin(zr), Math.cos(ar) * Math.cos(zr), Math.sin(ar)];
      worst = Math.max(worst, (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180) / Math.PI);
    }
    console.log(`[sky] short formula vs NOAA: worst ${worst.toFixed(3)} deg`);
    expect(worst).toBeLessThan(1.5);
  });

  it("months add up to the year; hour ranges and wrapping periods", () => {
    const year = cumulativeSky(EPW, YEAR);
    const ends = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    const acc = new Float64Array(year.patches.count);
    let ground = 0;
    for (let m = 1; m <= 12; m++) {
      const s = cumulativeSky(EPW, { startMonth: m, startDay: 1, endMonth: m, endDay: ends[m - 1] });
      for (let i = 0; i < acc.length; i++) acc[i] += s.direct[i] + s.diffuse[i];
      ground += s.groundRadiance;
    }
    for (let i = 0; i < acc.length; i++) expect(acc[i]).toBeCloseTo(year.direct[i] + year.diffuse[i], 6);
    expect(ground).toBeCloseTo(year.groundRadiance, 6);
    expect(periodHours({ startMonth: 12, startDay: 31, endMonth: 1, endDay: 1, startHour: 22, endHour: 1 })).toEqual([8758, 8759, 8736, 8737, 22, 23, 0, 1]);
    const morning = cumulativeSky(EPW, { ...YEAR, startHour: 6, endHour: 11 }), afternoon = cumulativeSky(EPW, { ...YEAR, startHour: 12, endHour: 17 });
    // Morning sun is in the east, afternoon sun in the west.
    expect(unobstructedPlane(morning, 1, 0, 0, { ground: false })).toBeGreaterThan(unobstructedPlane(morning, -1, 0, 0, { ground: false }) * 2);
    expect(unobstructedPlane(afternoon, -1, 0, 0, { ground: false })).toBeGreaterThan(unobstructedPlane(afternoon, 1, 0, 0, { ground: false }) * 2);
  });

  it("Perez coefficients: clear-sky bin gives a bright circumsolar region and a darker zenith", () => {
    const [a, b, c, d, e] = perezCoefficients(0.6, 8, 0.15);
    const rel = (gamma: number, zeta: number) => (1 + a * Math.exp(b / Math.cos(zeta))) * (1 + c * Math.exp(d * gamma) + e * Math.cos(gamma) ** 2);
    expect(rel(0.05, 0.6)).toBeGreaterThan(5 * rel(Math.PI / 2, 0.6));
  });
});
