// The EnergyPlus input writer (src/energy/idf.ts). The fixture below is also
// run through EnergyPlus 25.2 itself (see docs/engines.md, E1 validation):
//   NOOR_EP_OUT=/some/dir npx vitest run test/energy-idf.test.ts
// writes in.idf and its CSV files there.
import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkModel, envelopeSummary, exposedPerimeter, num, safeName, writeIdf, type EnergyLayer, type ThermalData } from "../src/energy/idf";
import { IRAQ_CALENDAR, type EnergyModel, type Schedule } from "../src/energy/model";
import { boxRoom } from "./energy-model.test";
import { designConditions } from "../src/energy/design-days";
import { parseEpw } from "../src/climate/epw";
import { readFileSync } from "node:fs";
import { libraryThermal } from "../src/energy/thermal";

const baghdad = parseEpw(readFileSync(new URL("../data/epw/2026.2b/IRQ_Baghdad_ERA5-Shams_2026.2b.epw", import.meta.url), "utf8"));

const flat = (v: number) => Array(24).fill(v);
const office = [0, 0, 0, 0, 0, 0, 0, 0.1, 0.9, 0.9, 0.9, 0.9, 0.5, 0.9, 0.9, 0.9, 0.5, 0.1, 0, 0, 0, 0, 0, 0];

const mat = (name: string, thickness: number, conductivity: number, density: number, specificHeat: number): EnergyLayer =>
  ({ kind: "material", name, roughness: "MediumRough", thickness, conductivity, density, specificHeat, thermalAbsorptance: 0.9, solarAbsorptance: 0.7, visibleAbsorptance: 0.7 });

/** Stub thermal data: a few constructions with round numbers. */
export const stubThermal: ThermalData = {
  opaque(id) {
    const plaster = mat("plaster_20", 0.02, 0.57, 1300, 1000);
    const brick = mat("brick_240", 0.24, 0.7, 1800, 840);
    switch (id) {
      case "wall": return { layers: [plaster, brick, plaster], uValue: 2.0 };
      case "roof": return { layers: [mat("tiles_30", 0.03, 1.3, 2000, 840), { kind: "airGap", name: "gap_50", resistance: 0.18 }, mat("concrete_150", 0.15, 1.75, 2300, 1000), plaster], uValue: 1.9 };
      case "slab": return { layers: [mat("screed_50", 0.05, 1.4, 2000, 840), mat("concrete_150", 0.15, 1.75, 2300, 1000)], uValue: 2.6 };
      case "partition": return { layers: [plaster, mat("brick_120", 0.12, 0.7, 1800, 840), plaster], uValue: 2.3 };
      case "door": return { layers: [mat("timber_40", 0.04, 0.13, 500, 1600)], uValue: 2.2 };
      default: throw new Error(`no construction ${id}`);
    }
  },
  glazing(id) {
    if (id !== "dbl") throw new Error(`no glazing ${id}`);
    return { u: 2.8, shgc: 0.6, vt: 0.7 };
  },
};

const sched = (id: string, type: Schedule["type"], workday: number[], weekend: number[], extra: Partial<Schedule> = {}): Schedule =>
  ({ id, names: { en: id, ar: id }, type, days: { workday, weekend }, ...extra });

/** Two rooms side by side (shared wall), a window with an overhang, a door, Iraqi calendar. */
export function fixture(): EnergyModel {
  const a = boxRoom("room-a", [0, 0, 0], [5, 6, 3]);
  const b = boxRoom("room-b", [5, 0, 0], [10, 6, 3]);
  for (const r of [a, b]) {
    r.faces.find((f) => f.name === "floor")!.boundary = { kind: "ground" };
  }
  const aEast = a.faces.find((f) => f.name === "east")!;
  const bWest = b.faces.find((f) => f.name === "west")!;
  aEast.boundary = { kind: "surface", roomId: b.id, faceId: bWest.id };
  bWest.boundary = { kind: "surface", roomId: a.id, faceId: aEast.id };
  // A 3 x 1.5 m window in room A's south wall, 0.9 m sill (counter-clockwise seen from outside, like its wall).
  a.faces.find((f) => f.name === "south")!.apertures.push({ id: "room-a-win1", name: "w1", glazingId: "dbl", operable: true, polygon: [[1, 0, 0.9], [4, 0, 0.9], [4, 0, 2.4], [1, 0, 2.4]] });
  b.faces.find((f) => f.name === "north")!.doors.push({ id: "room-b-door1", name: "d1", constructionId: "door", glass: false, polygon: [[8, 6, 0], [7, 6, 0], [7, 6, 2.1], [8, 6, 2.1]] });
  b.conditioned = false;
  const hourlyEquip = Array.from({ length: 8760 }, (_, h) => (h % 24 >= 8 && h % 24 < 16 ? 0.8 : 0.2));
  return {
    schema: 1,
    northDeg: 0,
    rooms: [a, b],
    shades: [{ id: "overhang", name: "overhang", kind: "attached", polygon: [[1, 0, 2.6], [4, 0, 2.6], [4, -0.8, 2.6], [1, -0.8, 2.6]], reflectance: 0.3 }],
    programs: [{
      id: "p", names: { en: "Office", ar: "مكتب" },
      people: { perArea: 0.1, scheduleId: "occ", activityScheduleId: "act" },
      lighting: { wPerArea: 8, scheduleId: "occ" },
      equipment: { wPerArea: 10, scheduleId: "equip" },
      infiltration: { perExteriorArea: 0.0003, scheduleId: "always" },
      ventilation: { perPerson: 0.01, perArea: 0.0003, scheduleId: "occ" },
      setpoint: { heatingScheduleId: "heat", coolingScheduleId: "cool" },
      source: "test",
    }],
    schedules: [
      sched("occ", "fraction", office, flat(0), { months: { 7: { workday: flat(0), weekend: flat(0) }, 8: { workday: flat(0), weekend: flat(0) } } }),
      sched("act", "activity", flat(120), flat(120)),
      sched("equip", "fraction", flat(0), flat(0), { hourly: hourlyEquip }),
      sched("always", "fraction", flat(1), flat(1)),
      sched("heat", "temperature", flat(20), flat(15)),
      sched("cool", "temperature", flat(24), flat(28)),
      sched("unused", "fraction", flat(1), flat(1)),
    ],
    constructionSets: [{ id: "c", names: { en: "Brick", ar: "طابوق" }, exteriorWall: "wall", interiorWall: "partition", roof: "roof", interiorFloor: "slab", groundFloor: "slab", exposedFloor: "slab", window: "dbl", skylight: "dbl", door: "door" }],
    calendar: { ...IRAQ_CALENDAR, holidays: [[7, 14]] },
    source: { modelSha: "test", materialsLibrary: "test" },
  };
}

const site = { name: "Baghdad", latitude: 33.3, longitude: 44.4, timeZone: 3, elevation: 34 };

function objects(idf: string): string[][] {
  return idf.split("\n").filter((l) => !l.trim().startsWith("!")).join("\n").split(";").map((o) => o.split(",").map((f) => f.trim())).filter((o) => o[0]);
}

describe("IDF writer", () => {
  it("formats numbers and names safely", () => {
    expect(num(0.1 + 0.2)).toBe("0.3");
    expect(num(-0)).toBe("0");
    expect(num(-1e-9)).toBe("0");
    expect(num(1234567.1234567)).toBe("1234567.123457");
    expect(() => num(NaN)).toThrow();
    expect(safeName("a,b;c!d")).toBe("a_b_c_d");
    expect(safeName("Bedroom\\2")).toBe("Bedroom_2");
    expect(safeName("Room 1..3")).toBe("Room 1_3");
    expect(safeName("##x")).toBe("_#x");
    expect(safeName("C:x")).toBe("C_x");
    expect(safeName("/etc")).toBe("_etc");
    expect(() => safeName("  ")).toThrow();
  });

  it("finds model problems in plain words", () => {
    const m = fixture();
    m.rooms[1].faces[0].id = m.rooms[0].faces[0].id;
    m.rooms[0].faces.find((f) => f.name === "east")!.boundary = { kind: "surface", roomId: "room-b", faceId: "nope" };
    const p = checkModel(m);
    expect(p.some((s) => s.includes("share the id"))).toBe(true);
    expect(p.some((s) => s.includes("does not exist"))).toBe(true);
    expect(checkModel(fixture())).toEqual([]);
  });

  it("writes zones, surfaces, schedules and ideal loads", () => {
    const m = fixture();
    const avail = new Uint8Array(8760).fill(1);
    for (let d = 0; d < 365; d++) for (const h of [12, 13]) avail[d * 24 + h] = 0; // daily power cut 12:00-14:00
    const designDays = designConditions(baghdad);
    const out = writeIdf({ model: m, options: { mode: "ideal-loads", availability: avail }, thermal: stubThermal, site, designDays });
    const objs = objects(out.idf);
    const of = (cls: string) => objs.filter((o) => o[0].toLowerCase() === cls.toLowerCase());
    expect(of("Version")[0][1]).toBe("25.2");
    expect(of("Zone").map((o) => o[1])).toEqual(["room-a", "room-b"]);
    expect(of("BuildingSurface:Detailed")).toHaveLength(12);
    expect(of("FenestrationSurface:Detailed").map((o) => o[2])).toEqual(["Window", "Door"]);
    // Interior pair: one side reversed only if not symmetric (the partition is symmetric).
    const shared = of("BuildingSurface:Detailed").filter((o) => o[6] === "Surface");
    expect(shared.map((o) => o[3])).toEqual(["partition", "partition"]);
    // Only room A is conditioned.
    expect(of("ZoneHVAC:IdealLoadsAirSystem").map((o) => o[1])).toEqual(["room-a_ideal_loads"]);
    expect(of("ZoneHVAC:IdealLoadsAirSystem")[0][2]).toBe("HVAC_Availability");
    // Schedules: only used ones; Sunday-Thursday workdays; July/August override as their own Through block.
    expect(of("Schedule:Compact").map((o) => o[1]).sort()).toEqual(["act", "always", "cool", "heat", "occ"]);
    const occ = of("Schedule:Compact").find((o) => o[1] === "occ")!;
    expect(occ).toContain("For: Sunday Monday Tuesday Wednesday Thursday");
    expect(occ).toContain("For: Friday Saturday");
    expect(occ.filter((f) => f.startsWith("Through:"))).toEqual(["Through: 06/30", "Through: 08/31", "Through: 12/31"]);
    expect(out.files.map((f) => f.name).sort()).toEqual(["sch-availability.csv", "sch-equip.csv"]);
    expect(out.files.find((f) => f.name === "sch-availability.csv")!.text.split("\n")[12]).toBe("0");
    expect(of("RunPeriodControl:SpecialDays")[0]).toContain("7/14");
    // Deterministic.
    expect(of("SizingPeriod:DesignDay")).toHaveLength(2);
    expect(of("Sizing:Zone").map((o) => o[1])).toEqual(["room-a"]);
    expect(of("OutdoorAir:NodeList")[0][1]).toBe("room-a_oa_inlet");
    expect(writeIdf({ model: fixture(), options: { mode: "ideal-loads", availability: avail }, thermal: stubThermal, site, designDays }).idf).toBe(out.idf);
    if (process.env.NOOR_EP_OUT) {
      const dir = process.env.NOOR_EP_OUT;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "in.idf"), out.idf);
      for (const f of out.files) writeFileSync(join(dir, f.name), f.text);
      const free = writeIdf({ model: fixture(), options: { mode: "free-running" }, thermal: stubThermal, site });
      mkdirSync(join(dir, "free"), { recursive: true });
      writeFileSync(join(dir, "free", "in.idf"), free.idf);
      for (const f of free.files) writeFileSync(join(dir, "free", f.name), f.text);
    }
  });

  it("free-running has no thermostat or HVAC", () => {
    const out = writeIdf({ model: fixture(), options: { mode: "free-running" }, thermal: stubThermal, site });
    expect(out.idf).not.toMatch(/IdealLoads|Thermostat/);
    expect(out.files.map((f) => f.name)).toEqual(["sch-equip.csv"]);
  });

  it("models ground floors with Kiva by default, fixed ground on request", () => {
    const m = fixture();
    const [a, b] = m.rooms;
    // Room A: south 5 + west 6 + north 5 (east is the shared partition). Room B likewise (west shared).
    expect(exposedPerimeter(a, a.faces.find((f) => f.name === "floor")!)).toBeCloseTo(16, 6);
    expect(exposedPerimeter(b, b.faces.find((f) => f.name === "floor")!)).toBeCloseTo(16, 6);
    const kiva = objects(writeIdf({ model: m, options: { mode: "ideal-loads" }, thermal: stubThermal, site }).idf);
    expect(kiva.filter((o) => o[0] === "Foundation:Kiva")).toEqual([["Foundation:Kiva", "Slab_on_grade"]]);
    const perims = kiva.filter((o) => o[0] === "SurfaceProperty:ExposedFoundationPerimeter");
    expect(perims).toHaveLength(2);
    for (const o of perims) { expect(o[2]).toBe("TotalExposedPerimeter"); expect(Number(o[3])).toBeCloseTo(16, 6); }
    const floorA = kiva.find((o) => o[0] === "BuildingSurface:Detailed" && o[2] === "Floor" && o[4] === "room-a")!;
    expect(floorA.slice(6, 8)).toEqual(["Foundation", "Slab_on_grade"]);
    expect(kiva.some((o) => o[0] === "Site:GroundTemperature:BuildingSurface")).toBe(false);
    const fixed = objects(writeIdf({ model: fixture(), options: { mode: "ideal-loads" }, thermal: stubThermal, site, ground: "fixed", groundTemps: Array(12).fill(21) }).idf);
    expect(fixed.some((o) => o[0] === "Foundation:Kiva")).toBe(false);
    expect(fixed.find((o) => o[0] === "BuildingSurface:Detailed" && o[2] === "Floor" && o[4] === "room-a")![6]).toBe("Ground");
    expect(fixed.find((o) => o[0] === "Site:GroundTemperature:BuildingSurface")!.slice(1)).toEqual(Array(12).fill("21"));
  });

  it("design conditions for Baghdad from the typical year", () => {
    const d = designConditions(baghdad);
    // Baghdad: hottest month July or August, cooling design dry-bulb in the high 40s, heating near freezing.
    expect([7, 8]).toContain(d.cooling.month);
    expect(d.cooling.dryBulb).toBeGreaterThan(44);
    expect(d.cooling.dryBulb).toBeLessThan(52);
    expect(d.cooling.wetBulb).toBeLessThan(d.cooling.dryBulb - 15); // very dry summer air
    expect(d.cooling.range).toBeGreaterThan(8);
    expect(d.heating.dryBulb).toBeGreaterThan(-6);
    expect(d.heating.dryBulb).toBeLessThan(6);
    expect([12, 1, 2]).toContain(d.heating.month);
  });

  it("takes constructions and glazing from the material library", () => {
    const m = fixture();
    m.constructionSets = [{ id: "c", names: { en: "Library", ar: "المكتبة" }, exteriorWall: "wall-brick-240", interiorWall: "partition-brick-120", roof: "roof-slab-insulated",
      interiorFloor: "floor-intermediate", groundFloor: "floor-ground-slab", exposedFloor: "floor-exposed", window: "glass-double-clear", skylight: "glass-double-clear", door: "door-timber" }];
    m.rooms[0].faces.find((f) => f.name === "south")!.apertures[0].glazingId = "glass-double-clear";
    m.rooms[1].faces.find((f) => f.name === "north")!.doors[0].constructionId = "door-timber";
    const thermal = libraryThermal();
    const out = writeIdf({ model: m, options: { mode: "ideal-loads" }, thermal, site, designDays: designConditions(baghdad) });
    const objs = objects(out.idf);
    const mats = objs.filter((o) => o[0] === "Material");
    expect(mats.length).toBeGreaterThan(3);
    // Material names are unique even when one library material appears at two thicknesses.
    expect(new Set(mats.map((o) => o[1])).size).toBe(mats.length);
    expect(objs.find((o) => o[0] === "WindowMaterial:SimpleGlazingSystem")![1]).toBe("glz_glass-double-clear_mat");
    if (process.env.NOOR_EP_OUT) {
      const dir = join(process.env.NOOR_EP_OUT, "library");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "in.idf"), out.idf);
      for (const f of out.files) writeFileSync(join(dir, f.name), f.text);
      // Noor's ISO 6946 U-values, to compare with EnergyPlus's envelope summary.
      const us = Object.fromEntries(["wall-brick-240", "partition-brick-120", "roof-slab-insulated", "floor-ground-slab", "door-timber"].map((id) => [id, thermal.opaque(id).uValue]));
      writeFileSync(join(dir, "noor-u.json"), JSON.stringify(us, null, 1));
    }
  });

  it("summarises the envelope for reports", () => {
    const rows = envelopeSummary(fixture(), stubThermal);
    const south = rows.find((r) => r.id === "room-a-south")!;
    expect(south.area).toBeCloseTo(15 - 4.5, 10);
    expect(south.azimuth).toBeCloseTo(180, 10);
    const win = rows.find((r) => r.id === "room-a-win1")!;
    expect([win.kind, win.area, win.shgc]).toEqual(["window", 4.5, 0.6]);
  });
});

describe("EnergyPlus results", () => {
  it("decodes the series file and builds the result", async () => {
    const { decodeSeries, buildResult, errWarnings } = await import("../src/energy/read-results");
    const m = fixture();
    const names: [string, string, string][] = [["Environment", "Site Outdoor Air Drybulb Temperature", "C"]];
    for (const r of m.rooms) for (const n of ["Zone Mean Air Temperature", "Zone Operative Temperature", "Zone Air Relative Humidity"]) names.push([r.id.toUpperCase(), n, n.includes("Humidity") ? "%" : "C"]);
    names.push(["ROOM-A_IDEAL_LOADS", "Zone Ideal Loads Zone Total Cooling Energy", "J"], ["ROOM-A_IDEAL_LOADS", "Zone Ideal Loads Zone Total Heating Energy", "J"]);
    const meters = ["InteriorLights:Electricity", "DistrictCooling:Facility"];
    const n = 8760, count = names.length + meters.length;
    const header = new TextEncoder().encode(JSON.stringify({ environment: "YEAR", hours: n, series: [...names.map(([key, name, units]) => ({ key, name, units, source: "eso" })), ...meters.map((name) => ({ key: "", name, units: "J", source: "mtr" }))] }));
    const pad = (4 - ((12 + header.length) % 4)) % 4;
    const bytes = new Uint8Array(12 + header.length + pad + count * n * 4);
    bytes.set(new TextEncoder().encode("NOORSER1"));
    new DataView(bytes.buffer).setUint32(8, header.length + pad, true);
    bytes.set(header, 12);
    bytes.fill(32, 12 + header.length, 12 + header.length + pad);
    const data = new Float32Array(bytes.buffer, 12 + header.length + pad);
    for (let s = 0; s < count; s++) data.fill(s === names.length - 2 || s === count - 1 ? 3.6e6 : 20 + s, s * n, (s + 1) * n); // 1 kWh/h of cooling
    const series = decodeSeries(bytes);
    expect(series.series).toHaveLength(count);
    const res = buildResult({ model: m, options: { mode: "ideal-loads" }, series, stamp: {} as never, envelope: [], err: "   ** Warning ** GetHTSurfaceData: x\n   **   ~~~   ** detail\n" });
    expect(res.zones[0].coolingLoad![5]).toBeCloseTo(1, 6);
    expect(res.endUses.find((e) => e.endUse === "cooling")!.annual).toBeCloseTo(8760, 1);
    expect(res.peaks.cooling).toBeCloseTo(1, 6);
    expect(res.conditionedArea).toBeCloseTo(30, 10);
    expect(res.floorArea).toBeCloseTo(60, 10);
    expect(res.warnings).toEqual(["Warning: GetHTSurfaceData: x (detail)"]);
    expect(errWarnings("")).toEqual([]);
  });
});
