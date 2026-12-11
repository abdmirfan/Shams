/** Natural ventilation through the year (src/ventilation/annual.ts). */
import { describe, expect, it } from "vitest";
import type { EnergyAperture, EnergyFace, EnergyRoom, Polygon, Vec3 } from "../../src/energy/model";
import { adaptiveUpper, fitBlock, runVentilation, ventPrepare, ventRoom, VENT_DEFAULTS } from "../../src/ventilation/annual";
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

describe("ground level, skylights and odd inputs", () => {
  const shift = (r: EnergyRoom, dz: number) => { for (const f of r.faces) { for (const v of f.polygon) v[2] += dz; for (const ap of f.apertures) for (const v of ap.polygon) v[2] += dz; } return r; };

  it("the ground is the top of the faces that touch it: a 3 m basement below does not lift the windows", () => {
    const room = afnRoom();
    const fit0 = fitBlock([room], 0);
    expect(fit0.groundFrom).toBe("groundFaces");
    expect(fit0.groundZ).toBeCloseTo(0, 12);
    // A basement under it: its walls and floor touch the ground, their tops at z = 0.
    const base = shift(afnRoom(false), -3);
    base.id = "base";
    for (const f of base.faces) { f.apertures = []; if (f.type !== "roof") f.boundary = { kind: "ground" }; }
    const fit = fitBlock([room, base], 0);
    expect(fit.groundZ).toBeCloseTo(0, 12);
    expect(fit.height).toBeCloseTo(3, 12);
    const v = ventRoom(room, 0, fit);
    expect(Math.min(...v.openings.map((o) => o.z0))).toBeCloseTo(0.9, 9);
  });

  it("a flat modelled alone at 30 m: lowest room point unless the ground level is set", () => {
    const flat = shift(afnRoom(), 30);
    flat.faces[5].boundary = { kind: "adiabatic" } as EnergyFace["boundary"];
    const auto = fitBlock([flat], 0);
    expect(auto.groundFrom).toBe("lowestRoom");
    expect(auto.groundZ).toBeCloseTo(30, 9);
    const set = fitBlock([flat], 0, 0);
    expect(set.groundFrom).toBe("set");
    expect(set.height).toBeCloseTo(33, 9);
    expect(set.block.type).toBe("highRise"); // 33 m ≥ 3 × 5 m
    const v = ventRoom(flat, 0, set);
    expect(Math.min(...v.openings.map((o) => o.z0))).toBeCloseTo(30.9, 9);
  });

  it("high-rise from exactly three times the short side (EnergyPlus: LowRise when less than 3 × width)", () => {
    const r = afnRoom();
    for (const fc of r.faces) for (const v of fc.polygon) v[2] *= 5; // 15 m tall, short side 5 m
    expect(fitBlock([r], 0).block.type).toBe("highRise");
  });

  it("skylights stay shut; open fraction is held to 0–1; a face out of the wind gets no wind pressure", () => {
    const r = afnRoom();
    r.faces[4].apertures = [ap("Sky", [[2, 2, 3], [4, 2, 3], [4, 3, 3], [2, 3, 3]])];
    r.faces[0].apertures[0].openFraction = 3;
    r.faces[2].boundary = { kind: "outdoors", sun: true, wind: false };
    const fit = fitBlock([r], 0);
    const v = ventRoom(r, 0, fit);
    expect(v.openings.length).toBe(3);
    expect(v.openings.find((o) => Math.round(o.azimuth) === 180)!.area).toBeCloseTo(3, 9);
    expect(v.openings.find((o) => Math.round(o.azimuth) === 0)!.facade).toBe(0);
    // Only the skylight is operable: nothing opens, the room is closed.
    const sky = afnRoom(false);
    for (const f of sky.faces) f.apertures = [];
    sky.faces[4].apertures = [ap("Sky", [[2, 2, 3], [4, 2, 3], [4, 3, 3], [2, 3, 3]])];
    expect(ventRoom(sky, 0, fitBlock([sky], 0)).windows).toBe(0);
  });

  it("a missing input gives NaN at once", () => {
    const s = flowSetup({ type: "lowRise", azimuth: 0, aspect: 1 }, "country");
    const f = hourFlow(s, [{ area: 1, z0: 1, z1: 2, facade: 1, azimuth: 0 }], { tOut: 30, tIn: 32, wind: NaN, windDir: 0 }, false);
    expect(Number.isNaN(f.inflow)).toBe(true);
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
    expect(res.counted[10]).toBe(0);
  });

  it("one missing temperature hour does not switch off the useful hours for the rest of the year", () => {
    const N = 8760;
    const year = {
      dryBulb: Float32Array.from({ length: N }, (_, i) => 25 + 5 * Math.sin((i / 24) * 2 * Math.PI)),
      windSpeed: new Float32Array(N).fill(2), windDir: new Float32Array(N).fill(90), pressure: new Float32Array(N).fill(99500),
    };
    const a = ventPrepare({ type: "lowRise", azimuth: 90, aspect: 1 }, year, VENT_DEFAULTS);
    const gap = { ...year, dryBulb: Float32Array.from(year.dryBulb) };
    gap.dryBulb[100] = NaN; gap.dryBulb[8750] = NaN;
    const b = ventPrepare({ type: "lowRise", azimuth: 90, aspect: 1 }, gap, VENT_DEFAULTS);
    const count = (m: Uint8Array) => m.reduce((x, y) => x + y, 0);
    expect(count(b.usefulHour)).toBeGreaterThan(count(a.usefulHour) - 3);
    expect(count(b.counted)).toBe(count(a.counted) - 1); // hour 8750 is 14:00 (counted); hour 100 is 04:00
  });

  it("density check: the E+ fixture's first hour through the year runner equals the flow model", () => {
    // 07/01 01:00 in test/fixtures/eplus-afn/hour-end.csv: 36.2 °C, 6.0 m/s from 312°, 99 382 Pa; E+ zone 36.11 °C.
    const w = { dryBulb: [36.2], windSpeed: [6], windDir: [312], pressure: [99382] };
    const res = runVentilation([afnRoom()], 0, w, { ...VENT_DEFAULTS, terrain: "country", dT: 36.1118 - 36.2, hours: [0, 24] })!;
    const kgs = (res.rooms[0].ach[0] * 90) / 3600 * airDensity(36.2, 99382);
    expect(Math.abs(kgs / 6.53045 - 1)).toBeLessThan(0.015); // E+ inflow (north window only): 6.530 kg/s; the AFN test's bound
  });
});
