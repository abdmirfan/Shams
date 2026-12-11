/**
 * Radiance daylight chain (R2) against analytic values. Needs Radiance built from source:
 *   NOOR_RADIANCE_BIN=<build>/bin NOOR_RADIANCE_LIB=<src>/src/cal/cal npx vitest run test/daylight
 * Pure parts (transmissivity, text, parsing) always run.
 */
import { describe, expect, it } from "vitest";
import { glassTransmissivity, illuminance, modifierText, parseIlluminance, rotateNorthUp, sceneChunks, sensorText } from "../../src/daylight/radscene";
import { radianceAzimuth, runPointInTime, skyCommand as skyCommandOf, type DaylightSky } from "../../src/daylight/run";
import { shortFormulaSun } from "../../src/analysis/sky";
import { VSC_OPEN_VERTICAL } from "../../src/urban/envelope";
import { haveRadiance, nodeRadExec } from "./radexec";

const rad = Math.PI / 180;
function quad(...p: number[][]): number[] { return [...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]]; }

describe("scene text (pure)", () => {
  it("glass transmissivity: Radiance manual formula; inverting Radiance's two-surface glass model gives Tn back", () => {
    expect(glassTransmissivity(0.88)).toBeCloseTo(0.96, 2); // the manual's example: 88 % transmittance ~ 0.96 transmissivity
    // Radiance glass at normal incidence, n = 1.52: R = ((n−1)/(n+1))², T = tn (1−R)² / (1 − R² tn²).
    const R = ((1.52 - 1) / (1.52 + 1)) ** 2;
    for (const Tn of [0.3, 0.64, 0.88]) {
      const tn = glassTransmissivity(Tn);
      expect((tn * (1 - R) ** 2) / (1 - R * R * tn * tn)).toBeCloseTo(Tn, 3);
    }
    expect(() => glassTransmissivity(0)).toThrow();
  });
  it("modifiers, polygons, sensors: ASCII, no forbidden characters, north rotation", () => {
    const m = modifierText([{ kind: "plastic", reflectance: 0.5 }, { kind: "glass", transmittance: 0.64 }]);
    expect(m).toContain("void plastic m0 0 0 5 0.5 0.5 0.5 0 0");
    expect(m).toMatch(/void glass m1 0 0 3 0\.6975/);
    const chunks = [...sceneChunks({ positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 5, 5, 5, 5, 5, 6, 6, 6]), modifier: Uint16Array.from([0, 1]), count: 2 }, 90)];
    const text = chunks.join("");
    expect(text.split("\n").filter(Boolean)).toHaveLength(1); // degenerate second triangle dropped
    expect(text).not.toMatch(/[!/\\:]/);
    // north 90° (true north = model −X): model +X (south-ish? no: east is model −Y) ... check the rotation itself:
    const r = rotateNorthUp([0, 1, 0, -1, 0, 0], 90);
    expect(r[0]).toBeCloseTo(1, 12); expect(r[1]).toBeCloseTo(0, 12); // model +Y is 90° clockwise of true north = east
    expect(r[3]).toBeCloseTo(0, 12); expect(r[4]).toBeCloseTo(1, 12); // model −X is true north
    expect(sensorText([1, 2, 3], [0, 0, 1], 0)).toBe("1 2 3 0 0 1\n");
    expect(illuminance(1, 1, 1)).toBeCloseTo(179, 9);
    expect(Array.from(parseIlluminance("1 1 1\n2 2 2\n", 2))).toEqual([179, 358]);
    expect(() => parseIlluminance("1 1 1\n", 2)).toThrow();
    expect(radianceAzimuth(270)).toBe(90);
    expect(radianceAzimuth(90)).toBe(-90);
    expect(radianceAzimuth(180)).toBe(0);
  });
});

/** CIE overcast sky component through a set of visible directions: (1/(7π/9)) ∫ (1+2 sinγ)/3 cos θ dω, by quadrature over the hemisphere. */
function skyComponent(normal: number[], visible: (d: number[]) => boolean, n = 1500): number {
  let s = 0;
  const dz = 1 / n, dphi = (2 * Math.PI) / (2 * n);
  for (let i = 0; i < n; i++) {
    const z = (i + 0.5) * dz, r = Math.sqrt(1 - z * z);
    for (let j = 0; j < 2 * n; j++) {
      const phi = (j + 0.5) * dphi;
      const d = [r * Math.cos(phi), r * Math.sin(phi), z];
      const c = d[0] * normal[0] + d[1] * normal[1] + d[2] * normal[2];
      if (c <= 0 || !visible(d)) continue;
      s += ((1 + 2 * z) / 3) * c * dz * dphi;
    }
  }
  return s / ((7 * Math.PI) / 9);
}

describe.skipIf(!haveRadiance)("Radiance chain against analytic values", () => {
  const run = (scene: number[], mods: Parameters<typeof runPointInTime>[0]["modifiers"], modIdx: number[], points: number[], normals: number[], sky: DaylightSky, north = 0, quality: "standard" | "high" = "standard") =>
    runPointInTime({
      exec: nodeRadExec, jobId: `t${Math.random().toString(36).slice(2)}`, modifiers: mods,
      scene: [...sceneChunks({ positions: Float32Array.from(scene), modifier: Uint16Array.from(modIdx), count: scene.length / 9 }, north)],
      points, normals, northDeg: north, sky, quality,
    });
  // A tiny black square far below the ground so oconv has geometry.
  const dummy = quad([1e4, 1e4, -100], [1e4 + 1, 1e4, -100], [1e4 + 1, 1e4 + 1, -100], [1e4, 1e4 + 1, -100]);

  it("open horizontal sensor: DF 100 %; open vertical sensor with a black ground: DF = VSC 39.6 %", async () => {
    const r = await run(dummy, [{ kind: "plastic", reflectance: 0 }], [0, 0], [0, 0, 1, 0, 0, 1], [0, 0, 1, 0, 1, 0], { kind: "df", groundReflectance: 0 });
    process.stderr.write(`open: DF ${r.df![0].toFixed(3)} %, vertical ${r.df![1].toFixed(3)} % (VSC ${(100 * VSC_OPEN_VERTICAL).toFixed(3)})\n`);
    // Over 8 runs: horizontal 99.73–99.79 % (a steady 0.2–0.27 point low bias), vertical within 0.09 points.
    expect(Math.abs(r.df![0] - 100)).toBeLessThan(0.5);
    expect(Math.abs(r.df![1] - 100 * VSC_OPEN_VERTICAL)).toBeLessThan(0.3);
  }, 120_000);

  it("skylight in a black box: DF equals the analytic sky component (off-centre opening, north rotated)", async () => {
    // Box 10 x 10 x 3 m, black, roof with a 2 x 3 m opening centred at (2, -1); sensor at (0, 0, 0.8) facing up.
    const H = 3, ox0 = 1, ox1 = 3, oy0 = -2.5, oy1 = 0.5;
    const roof = [
      ...quad([-5, -5, H], [5, -5, H], [5, oy0, H], [-5, oy0, H]),
      ...quad([-5, oy1, H], [5, oy1, H], [5, 5, H], [-5, 5, H]),
      ...quad([-5, oy0, H], [ox0, oy0, H], [ox0, oy1, H], [-5, oy1, H]),
      ...quad([ox1, oy0, H], [5, oy0, H], [5, oy1, H], [ox1, oy1, H]),
    ];
    const walls = [
      ...quad([-5, -5, 0], [5, -5, 0], [5, -5, H], [-5, -5, H]), ...quad([5, -5, 0], [5, 5, 0], [5, 5, H], [5, -5, H]),
      ...quad([5, 5, 0], [-5, 5, 0], [-5, 5, H], [5, 5, H]), ...quad([-5, 5, 0], [-5, -5, 0], [-5, -5, H], [-5, 5, H]),
      ...quad([-5, -5, 0], [-5, 5, 0], [5, 5, 0], [5, -5, 0]),
    ];
    const scene = [...roof, ...walls];
    const p = [0, 0, 0.8];
    const ref = 100 * skyComponent([0, 0, 1], (d) => {
      const t = (H - p[2]) / d[2];
      const x = p[0] + t * d[0], y = p[1] + t * d[1];
      return x > ox0 && x < ox1 && y > oy0 && y < oy1;
    });
    for (const north of [0, 37]) {
      const r = await run(scene, [{ kind: "plastic", reflectance: 0 }], new Array(scene.length / 9).fill(0), p, [0, 0, 1], { kind: "df", groundReflectance: 0 }, north);
      process.stderr.write(`skylight north ${north}: DF ${r.df![0].toFixed(3)} % vs analytic ${ref.toFixed(3)} %\n`);
      // Over 8 runs: 10.24–10.48 % against 10.354 %, at most 1.2 % off.
      expect(Math.abs(r.df![0] - ref)).toBeLessThan(Math.max(0.03 * ref, 0.05));
    }
  }, 300_000);

  it("a long obstruction at 25° in front of a vertical window: DF matches the VSC quadrature (27.3 %)", async () => {
    const h = Math.tan(25 * rad) * 20;
    const wall = quad([-2000, 20, -1], [2000, 20, -1], [2000, 20, 1 + h], [-2000, 20, 1 + h]);
    const r = await run(wall, [{ kind: "plastic", reflectance: 0 }], [0, 0], [0, 0, 1], [0, 1, 0], { kind: "df", groundReflectance: 0 });
    const ref = 100 * skyComponent([0, 1, 0], (d) => d[1] <= 0 || Math.atan2(d[2], d[1]) > Math.atan2(h, 20) || Math.abs((20 / d[1]) * d[0]) > 2000);
    process.stderr.write(`obstruction: DF ${r.df![0].toFixed(3)} % vs quadrature ${ref.toFixed(3)} %\n`);
    // Over 8 runs: 27.46–27.58 % against 27.31 %, 0.15 to 0.27 points high; the limit leaves room for the noise.
    expect(Math.abs(r.df![0] - ref)).toBeLessThan(0.4);
  }, 120_000);

  it("sun direction convention: a sensor facing the gendaylit sun gets more than one facing away", async () => {
    // Sun at azimuth 250° (WSW), altitude 30°: model with north 0.
    const az = 250, alt = 30;
    const toSun = [Math.sin(az * rad) * Math.cos(alt * rad), Math.cos(az * rad) * Math.cos(alt * rad), Math.sin(alt * rad)];
    const r = await run(dummy, [{ kind: "plastic", reflectance: 0 }], [0, 0], [0, 0, 1, 0, 0, 1], [...toSun, ...toSun.map((x) => -x)], { kind: "perez", altitude: alt, azimuth: az, dni: 700, dhi: 100, groundReflectance: 0 });
    // Direct beam on the sun-facing sensor ≈ DNI × luminous efficacy of gendaylit; diffuse on both. Facing-away sensor sees only sky behind it.
    expect(r.lux[0]).toBeGreaterThan(5 * r.lux[1]);
  }, 120_000);

  it("a weather hour's Perez sky by date: the same sun as the short formula, and the day's extraterrestrial irradiance", async () => {
    // Baghdad, 21 June 11:00-12:00 (sun at 11:30 local standard time, UTC+3).
    const site = { lat: 33.26, lon: 44.23, tz: 3 };
    const J = 31 + 28 + 31 + 30 + 31 + 21;
    const [a, z] = shortFormulaSun(J, 11.5, site.lat, site.lon, site.tz);
    const base = { kind: "perez" as const, altitude: a / rad, azimuth: z / rad, dni: 700, dhi: 150, groundReflectance: 0.2 };
    const sky = async (s: DaylightSky) => {
      const r = await nodeRadExec({ jobId: `gd${Date.now().toString(36)}`, ...skyCommandOf(s) }, {});
      expect(r.code).toBe(0);
      const sun = /source\s+\S+\s+0\s+0\s+4\s+(\S+)\s+(\S+)\s+(\S+)/.exec(r.stdout)!;
      // The Perez sky function's 10 real arguments: diffuse and ground normalisation, the five Perez coefficients, the sun direction.
      const perez = /brightfunc skyfunc\s+2 skybright perezlum\.cal\s+0\s+10((?:\s+\S+){10})/.exec(r.stdout)!;
      return { dir: [+sun[1], +sun[2], +sun[3]], sky: perez[1].trim().split(/\s+/).slice(0, 7).map(Number) };
    };
    const byDate = await sky({ ...base, date: { month: 6, day: 21, hour: 11.5, ...site } });
    const byAngle = await sky(base);
    // The sun of the date form is the short-formula sun (to the rounding of the printed angles).
    for (let k = 0; k < 3; k++) expect(byDate.dir[k]).toBeCloseTo(byAngle.dir[k], 3);
    // The sky brightness parameters differ: 21 June is near aphelion, about 6.5 % less extraterrestrial
    // irradiance than the 1 January that -ang assumes, which changes the Perez sky's brightness index.
    expect(byDate.sky).not.toEqual(byAngle.sky);
  }, 120_000);
});
