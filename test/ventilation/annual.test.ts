/** Natural ventilation through the year (src/ventilation/annual.ts). */
import { describe, expect, it } from "vitest";
import type { EnergyAperture, EnergyFace, EnergyRoom, Polygon, Vec3 } from "../../src/energy/model";
import { adaptiveUpper, fitBlock, runVentilation, ventRoom, VENT_DEFAULTS } from "../../src/ventilation/annual";
import { airDensity, facadeOf, flowSetup, hourFlow, windAt } from "../../src/ventilation/airflow";

const ap = (id: string, polygon: Polygon, openFraction = 1, operable = true): EnergyAperture => ({ id, name: id, polygon, glazingId: "generic-window", operable, openFraction });
const face = (id: string, type: EnergyFace["type"], polygon: Polygon, apertures: EnergyAperture[] = [], outdoors = true): EnergyFace => ({
  id, name: id, type, polygon, boundary: outdoors ? { kind: "outdoors", sun: true, wind: true } : { kind: "ground" }, constructionId: null, apertures, doors: [],
});

/** The EnergyPlus AirflowNetwork fixture room (test/fixtures/eplus-afn/afn.idf), same vertices. */
function afnRoom(winE = true, rot = 0): EnergyRoom {
  const c = Math.cos((rot * Math.PI) / 180), s = Math.sin((rot * Math.PI) / 180);
  const R = (p: number[][]): Polygon => p.map(([x, y, z]) => [x * c - y * s, x * s + y * c, z] as Vec3);
  const faces = [
    face("S", "wall", R([[0, 0, 3], [0, 0, 0], [6, 0, 0], [6, 0, 3]]), [ap("WinS", R([[2, 0, 2.4], [2, 0, 0.9], [4, 0, 0.9], [4, 0, 2.4]]))]),
    face("E", "wall", R([[6, 0, 3], [6, 0, 0], [6, 5, 0], [6, 5, 3]]), winE ? [ap("WinE", R([[6, 1.5, 2], [6, 1.5, 1], [6, 2.5, 1], [6, 2.5, 2]]))] : []),
    face("N", "wall", R([[6, 5, 3], [6, 5, 0], [0, 5, 0], [0, 5, 3]]), [ap("WinN", R([[4, 5, 2.4], [4, 5, 0.9], [2, 5, 0.9], [2, 5, 2.4]]))]),
    face("W", "wall", R([[0, 5, 3], [0, 5, 0], [0, 0, 0], [0, 0, 3]])),
    face("R", "roof", R([[0, 5, 3], [0, 0, 3], [6, 0, 3], [6, 5, 3]])),
    face("F", "floor", R([[6, 5, 0], [6, 0, 0], [0, 0, 0], [0, 5, 0]]), [], false),
  ];
  return { id: "z", name: "Z", faces, programId: "p", constructionSetId: "c", conditioned: false, regularlyOccupied: true, multiplier: 1, sourceObjectIds: [] };
}

describe("rooms to openings", () => {
  it("the block: long axis east–west (90°), side ratio 5/6, low-rise; turning the model and north together changes nothing", () => {
    const f = fitBlock([afnRoom()], 0);
    expect(f.block.azimuth).toBeCloseTo(90, 9);
    expect(f.block.aspect).toBeCloseTo(5 / 6, 9);
    expect(f.block.type).toBe("lowRise");
    expect(f.height).toBeCloseTo(3, 9);
    // Model turned 30° CCW with north turned 30° CCW too: the same building on the ground.
    const g = fitBlock([afnRoom(true, 30)], 30);
    expect(g.block.azimuth).toBeCloseTo(90, 6);
    expect(g.block.aspect).toBeCloseTo(5 / 6, 9);
  });

  it("a tower taller than three times its short side is high-rise", () => {
    const r = afnRoom();
    for (const fc of r.faces) for (const v of fc.polygon) v[2] *= 6; // 18 m tall, short side 5 m
    expect(fitBlock([r], 0).block.type).toBe("highRise");
  });

  it("openings: the fixture room's three windows with the EnergyPlus test's areas, heights and façades; cross-ventilated", () => {
    const fit = fitBlock([afnRoom()], 0);
    const v = ventRoom(afnRoom(), 0, fit);
    expect(v.volume).toBeCloseTo(90, 9);
    expect(v.cross).toBe(true);
    const byAz = Object.fromEntries(v.openings.map((o) => [Math.round(o.azimuth), o]));
    expect(byAz[180]).toMatchObject({ area: expect.closeTo(3, 9), z0: expect.closeTo(0.9, 9), z1: expect.closeTo(2.4, 9), facade: facadeOf(fit.block, 180, 90) });
    expect(byAz[0]).toMatchObject({ area: expect.closeTo(3, 9), facade: facadeOf(fit.block, 0, 90) });
    expect(byAz[90]).toMatchObject({ area: expect.closeTo(1, 9), z0: expect.closeTo(1, 9), z1: expect.closeTo(2, 9), facade: 1 });
    // Open fraction and fixed windows.
    const r = afnRoom();
    r.faces[0].apertures[0].openFraction = undefined;
    r.faces[1].apertures[0].operable = false;
    const w = ventRoom(r, 0, fit);
    expect(w.openArea).toBeCloseTo(1.5 + 3, 9);
    expect(w.cross).toBe(true); // south and north, 180° apart
  });

  it("openings on one façade only, or on façades less than 90° apart, are single-sided", () => {
    const r = afnRoom(false);
    r.faces[2].apertures = [];
    expect(ventRoom(r, 0, fitBlock([r], 0)).cross).toBe(false);
  });
});

describe("the year", () => {
  const n = 48;
  const weather = {
    dryBulb: Float32Array.from({ length: n }, (_, i) => 22 + 8 * Math.sin((i / 24) * 2 * Math.PI)),
    windSpeed: Float32Array.from({ length: n }, (_, i) => (i % 7) * 0.9),
    windDir: Float32Array.from({ length: n }, (_, i) => (i * 37) % 360),
    pressure: new Float32Array(n).fill(99500),
  };

  it("air changes = inflow × 3600 / volume each hour, the indoor air dT above outdoors; statistics over the occupied hours", () => {
    const room = afnRoom();
    const res = runVentilation([room], 0, weather, { ...VENT_DEFAULTS, terrain: "country" })!;
    const r = res.rooms[0];
    const fit = fitBlock([room], 0), v = ventRoom(room, 0, fit), s = flowSetup(fit.block, "country");
    for (let i = 0; i < n; i++) {
      const f = hourFlow(s, v.openings, { tOut: weather.dryBulb[i], tIn: weather.dryBulb[i] + 2, wind: weather.windSpeed[i], windDir: weather.windDir[i], pressure: 99500 }, false);
      expect(r.ach[i]).toBeCloseTo((f.inflow * 3600) / 90, 3);
    }
    const occ = [...r.ach].filter((_, i) => i % 24 >= 8 && i % 24 < 18);
    expect(r.hours).toBe(20);
    expect(r.mean).toBeCloseTo(occ.reduce((a, b) => a + b, 0) / occ.length, 4);
    const sorted = [...occ].sort((a, b) => a - b);
    expect(r.median).toBeCloseTo((sorted[9] + sorted[10]) / 2, 4);
    expect(r.atTarget).toBeCloseTo(occ.filter((a) => a >= 5).length / occ.length, 9);
    // Calm hours: stack only, two-way through each tall window; close to the sum of CIBSE AM10's
    // single-opening values (C_d A / 3) √(g H ΔT / T̄) (the windows share one indoor pressure).
    for (let i = 0; i < n; i++) {
      if (weather.windSpeed[i] !== 0) continue;
      const T = 273.15 + weather.dryBulb[i] + 1;
      const am10 = [[3, 1.5], [3, 1.5], [1, 1]].reduce((sum, [A, H]) => sum + ((0.6 * A) / 3) * Math.sqrt((9.81 * H * 2) / T), 0);
      expect(Math.abs(r.ach[i] / ((am10 * 3600) / 90) - 1)).toBeLessThan(0.005);
    }
  });

  it("single-sided room: at least the wind-turbulence flow 0.025 A U", () => {
    const room = afnRoom(false);
    room.faces[2].apertures = [];
    const res = runVentilation([room], 0, weather, { ...VENT_DEFAULTS, terrain: "country", dT: 0 })!;
    for (let i = 0; i < n; i++) expect(res.rooms[0].ach[i]).toBeGreaterThanOrEqual((0.025 * 3 * windAt(weather.windSpeed[i], 2.4, "country") * 3600) / 90 - 1e-6);
    expect(res.rooms[0].cross).toBe(false);
  });

  it("useful outdoor air: between 20 °C and the EN 16798-1 category II upper limit (θrm held within 10–30 °C)", () => {
    expect(adaptiveUpper(20)).toBeCloseTo(0.33 * 20 + 18.8 + 3, 12);
    expect(adaptiveUpper(35)).toBeCloseTo(adaptiveUpper(30), 12);
    expect(adaptiveUpper(5)).toBeCloseTo(adaptiveUpper(10), 12);
    const res = runVentilation([afnRoom()], 0, weather, VENT_DEFAULTS)!;
    for (let i = 0; i < n; i++) {
      const t = weather.dryBulb[i];
      if (t < 20) expect(res.usefulHour[i]).toBe(0);
    }
    expect(res.usefulHour.some((u) => u === 1)).toBe(true);
  });

  it("a room without operable windows is listed as closed; missing weather hours are left out", () => {
    const shut = afnRoom();
    for (const f of shut.faces) for (const a of f.apertures) a.operable = false;
    shut.id = "shut";
    const w2 = { ...weather, windSpeed: Float32Array.from(weather.windSpeed) };
    w2.windSpeed[10] = NaN;
    const res = runVentilation([afnRoom(), shut], 0, w2, VENT_DEFAULTS)!;
    expect(res.closed.map((c) => c.id)).toEqual(["shut"]);
    expect(Number.isNaN(res.rooms[0].ach[10])).toBe(true);
    expect(res.rooms[0].hours).toBe(19);
  });

  it("density check: the E+ fixture's first hour through the year runner equals the flow model", () => {
    // 07/01 01:00 in test/fixtures/eplus-afn/hour-end.csv: 36.2 °C, 6.0 m/s from 312°, 99 382 Pa; E+ zone 36.11 °C.
    const w = { dryBulb: [36.2], windSpeed: [6], windDir: [312], pressure: [99382] };
    const res = runVentilation([afnRoom()], 0, w, { ...VENT_DEFAULTS, terrain: "country", dT: 36.1118 - 36.2, hours: [0, 24] })!;
    const kgs = (res.rooms[0].ach[0] * 90) / 3600 * airDensity(36.2, 99382);
    expect(Math.abs(kgs / 6.53045 - 1)).toBeLessThan(0.015); // E+ inflow (north window only): 6.530 kg/s; the AFN test's bound
  });
});
