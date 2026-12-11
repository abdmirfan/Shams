// Shared test fixture for the EnergyPlus writer and runner tests: two rooms
// side by side, a window with an overhang, a door, the Iraqi calendar.
import type { EnergyLayer, ThermalData } from "../src/energy/idf";
import { IRAQ_CALENDAR, type EnergyModel, type Schedule } from "../src/energy/model";
import { boxRoom } from "./energy-model.test";

export const flat = (v: number) => Array(24).fill(v);
export const office = [0, 0, 0, 0, 0, 0, 0, 0.1, 0.9, 0.9, 0.9, 0.9, 0.5, 0.9, 0.9, 0.9, 0.5, 0.1, 0, 0, 0, 0, 0, 0];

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

