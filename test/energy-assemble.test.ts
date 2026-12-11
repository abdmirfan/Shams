// buildEnergyModel: rooms + default programs (DOE prototypes, Iraqi week) + typical Iraqi construction.
// With NOOR_ASSEMBLE_OUT=<dir> one IDF per program is written for an EnergyPlus check.
import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildEnergyModel, DEFAULT_HVAC_SYSTEM_ID, DEFAULT_PROGRAMS, DEFAULT_SCHEDULES, PLACEHOLDER_GLAZING, programScheduleIds } from "../src/energy/assemble";
import { checkModel, envelopeSummary, writeIdf } from "../src/energy/idf";
import { thermalTable, writeIdfOffThread } from "../src/energy/idf-offthread";
import type { Vec3 } from "../src/energy/model";
import { makeRooms, type RoomSourceObject } from "../src/energy/rooms";
import { libraryThermal } from "../src/energy/thermal";
import { designConditions } from "../src/energy/design-days";
import { parseEpw } from "../src/climate/epw";
import { readFileSync } from "node:fs";

const designDays = designConditions(parseEpw(readFileSync(new URL("../data/epw/2026.2b/IRQ_Baghdad_ERA5-Shams_2026.2b.epw", import.meta.url), "utf8")));

function box(id: string, a: Vec3, b: Vec3): RoomSourceObject {
  const [x0, y0, z0] = a, [x1, y1, z1] = b;
  const v: Vec3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const positions = new Float32Array(quads.flatMap(([p, q, r, s]) => [p, q, r, p, r, s]).flatMap((i) => v[i]));
  return { id, name: id, layer: id, positions, index: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i), kind: "room" };
}
function pane(id: string, p: Vec3[]): RoomSourceObject {
  return { id, name: id, layer: id, positions: new Float32Array([p[0], p[1], p[2], p[0], p[2], p[3]].flat()), index: Uint32Array.from([0, 1, 2, 3, 4, 5]), kind: "glass" };
}
// Two rooms side by side, one above: interior wall, interior floor, ground floors, roofs, two south windows.
const objects = [
  box("a", [0, 0, 0], [5, 4, 3]), box("b", [5, 0, 0], [10, 4, 3]), box("c", [0, 0, 3], [5, 4, 6]),
  pane("wa", [[1, 0, 1], [4, 0, 1], [4, 0, 2.2], [1, 0, 2.2]]), pane("wc", [[1, 0, 4], [4, 0, 4], [4, 0, 5.2], [1, 0, 5.2]]),
];
const site = { name: "Baghdad", latitude: 33.3, longitude: 44.4, timeZone: 3, elevation: 34 };

describe("buildEnergyModel", () => {
  const rooms = makeRooms({ objects, northDeg: 0 });

  it("makes clean rooms for the fixture", () => {
    expect(rooms.issues).toEqual([]);
    expect(rooms.rooms).toHaveLength(3);
  });

  it("does not change its input and replaces placeholder glazing", () => {
    const before = JSON.stringify(rooms.rooms);
    const { model, notes } = buildEnergyModel(rooms, { northDeg: 10, modelSha: "abc" });
    expect(JSON.stringify(rooms.rooms)).toBe(before);
    const glazing = model.rooms.flatMap((r) => r.faces.flatMap((f) => f.apertures.map((a) => a.glazingId)));
    expect(glazing).toEqual(["glass-single-clear", "glass-single-clear"]);
    expect(rooms.rooms.flatMap((r) => r.faces.flatMap((f) => f.apertures.map((a) => a.glazingId)))).toEqual([PLACEHOLDER_GLAZING, PLACEHOLDER_GLAZING]);
    expect(notes[0]).toMatch(/2 window/);
    expect(model.northDeg).toBe(10);
    expect(model.source.modelSha).toBe("abc");
    expect(model.programs.map((p) => p.id)).toEqual(["apartment"]);
    expect(model.schedules.map((s) => s.id).sort()).toEqual(programScheduleIds(model.programs[0]).sort());
  });

  it("per-room programs, custom programs and missing ids", () => {
    const { model } = buildEnergyModel(rooms, { northDeg: 0, modelSha: "x", programId: "office", roomPrograms: { [rooms.rooms[0].id]: "retail" } });
    expect(model.programs.map((p) => p.id).sort()).toEqual(["office", "retail"]);
    expect(() => buildEnergyModel(rooms, { northDeg: 0, modelSha: "x", programId: "nope" })).toThrow(/no program "nope"/);
    expect(() => buildEnergyModel(rooms, { northDeg: 0, modelSha: "x", constructionSetId: "nope" })).toThrow(/no construction set/);
    const custom = { ...DEFAULT_PROGRAMS[0], id: "mine", lighting: { wPerArea: 3, scheduleId: "missing" } };
    expect(() => buildEnergyModel(rooms, { northDeg: 0, modelSha: "x", programId: "mine", programs: [custom] })).toThrow(/Schedule "missing"/);
    const own = structuredClone(rooms.rooms);
    own[1].programId = "classroom";
    const m2 = buildEnergyModel({ rooms: own, shades: [] }, { northDeg: 0, modelSha: "x", programId: "office", roomPrograms: { gone: "retail" } });
    expect(m2.model.rooms.map((r) => r.programId)).toEqual(["office", "classroom", "office"]);
    expect(m2.notes.join(" ")).toMatch(/no longer exist.*gone/);
    expect(() => buildEnergyModel({ rooms: [], shades: [] }, { northDeg: 0, modelSha: "x" })).toThrow(/no rooms/);
  });

  it("default programs: SI values from the DOE prototypes, Iraqi week", () => {
    const p = Object.fromEntries(DEFAULT_PROGRAMS.map((x) => [x.id, x]));
    // OpenOffice: 5.25 people/1000 ft², 0.61 W/ft² lighting, 0.71 W/ft² equipment, 5 cfm/person + 0.06 cfm/ft².
    expect(p.office.people!.perArea).toBeCloseTo(5.25 / 92.903, 6);
    expect(p.office.lighting!.wPerArea).toBeCloseTo(0.61 / 0.09290304, 4);
    expect(p.office.equipment!.wPerArea).toBeCloseTo(0.71 / 0.09290304, 4);
    expect(p.office.ventilation!.perPerson).toBeCloseTo(0.00236, 5);
    expect(p.apartment.ventilation!.ach).toBe(0.35);
    // Infiltration as the prototypes simulate it: 0.112 cfm/ft² of exterior wall area, all programs, always on.
    for (const x of DEFAULT_PROGRAMS) expect(x.infiltration).toEqual({ perExteriorWallArea: 0.00056896, scheduleId: "always-on" });
    // Apartment lighting includes the prototype's additional 0.27 W/ft².
    expect(p.apartment.lighting!.wPerArea).toBeCloseTo(0.87 / 0.09290304, 3);
    const s = Object.fromEntries(DEFAULT_SCHEDULES.map((x) => [x.id, x]));
    for (const x of DEFAULT_SCHEDULES) for (const d of Object.values(x.days)) expect(d).toHaveLength(24);
    // Offices and schools are closed at the Iraqi weekend (the prototypes' Sunday), shops open (their Saturday).
    expect(Math.max(...s["office-occupancy"].days.weekend)).toBe(0.05);
    expect(Math.max(...s["retail-occupancy"].days.weekend)).toBe(0.8);
    expect(Object.keys(s["classroom-occupancy"].months!)).toEqual(["7", "8", "9"]);
    expect(Math.max(...s["classroom-occupancy"].months![7]!.workday)).toBe(0.15);
    // Cooling sets back outside working hours (the data's "NO_SETBACK" schedules are not used).
    for (const id of ["apartment", "office", "classroom", "retail"]) {
      const c = s[`${id}-cooling`].days;
      expect(Math.min(...c.weekend)).toBeGreaterThanOrEqual(Math.min(...c.workday));
      if (id !== "apartment") expect(Math.max(...c.workday)).toBeGreaterThan(Math.min(...c.workday));
    }
    // Outdoor air only while occupied (dwellings: continuous air changes, no schedule).
    expect(p.office.ventilation!.scheduleId).toBe("office-outdoor-air");
    expect(s["office-outdoor-air"].days.workday.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(p.apartment.ventilation!.scheduleId).toBeUndefined();
  });

  it("writes the same input off the UI thread, with the envelope and input hash", async () => {
    const { model } = buildEnergyModel(rooms, { northDeg: 0, modelSha: "t", programId: "office" });
    const thermal = libraryThermal();
    const here = writeIdf({ model, options: { mode: "ideal-loads" }, thermal, site });
    const off = await writeIdfOffThread({ model, options: { mode: "ideal-loads" }, thermal, site });
    expect(off.idf).toBe(here.idf);
    expect(off.envelope).toEqual(envelopeSummary(model, thermal));
    expect(off.inputSha).toMatch(/^[0-9a-f]{64}$/);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(writeIdfOffThread({ model, options: { mode: "ideal-loads" }, thermal, site }, ctrl.signal)).rejects.toThrow("Cancelled");
  });

  it("a construction that cannot be looked up fails only when it is used", async () => {
    const { model } = buildEnergyModel(rooms, { northDeg: 0, modelSha: "t" });
    const thermal = libraryThermal();
    const broken = { ...thermal, opaque: (id: string) => { if (id === "floor-exposed") throw new Error("no data for exposed floor"); return thermal.opaque(id); } };
    expect(thermalTable(model, broken).opaque["floor-exposed"]).toEqual({ error: "no data for exposed floor" });
    await expect(writeIdfOffThread({ model, options: { mode: "ideal-loads" }, thermal: broken, site })).resolves.toBeTruthy(); // no exposed floor in this model
    const bad = { ...thermal, opaque: (id: string) => { if (id === "wall-brick-240") throw new Error("no data for brick"); return thermal.opaque(id); } };
    await expect(writeIdfOffThread({ model, options: { mode: "ideal-loads" }, thermal: bad, site })).rejects.toThrow("no data for brick");
  });

  it("gives every conditioned room a real system (default: the 90.1-2019 split unit), none to the others", () => {
    const input = structuredClone(rooms);
    input.rooms[1].conditioned = false;
    const { model } = buildEnergyModel(input, { northDeg: 0, modelSha: "t" });
    expect(model.rooms.map((r) => r.hvacSystemId)).toEqual([DEFAULT_HVAC_SYSTEM_ID, null, ...model.rooms.slice(2).map(() => DEFAULT_HVAC_SYSTEM_ID)]);
    expect(model.hvacSystems!.map((h) => [h.id, h.coolingCop, h.heatingCop])).toEqual([[DEFAULT_HVAC_SYSTEM_ID, 3.82, 3.86]]);
    const own = { ...model.hvacSystems![0], id: "old-split", coolingCop: 2.4 };
    const two = buildEnergyModel(input, { northDeg: 0, modelSha: "t", hvacSystems: [own], roomHvac: { [input.rooms[0].id]: "old-split", ghost: "x" } });
    expect(two.model.rooms[0].hvacSystemId).toBe("old-split");
    expect(two.model.hvacSystems!.map((h) => h.id).sort()).toEqual(input.rooms.length > 2 ? ["old-split", DEFAULT_HVAC_SYSTEM_ID].sort() : ["old-split"]);
    expect(two.notes.join(" ")).toMatch(/ghost/);
    expect(() => buildEnergyModel(input, { northDeg: 0, modelSha: "t", hvacSystemId: "nope" })).toThrow(/no system "nope"/);
  });

  for (const prog of DEFAULT_PROGRAMS) {
    it(`writes a valid IDF for ${prog.id} with the material library`, () => {
      const { model } = buildEnergyModel(rooms, { northDeg: 0, modelSha: "t", programId: prog.id });
      expect(checkModel(model)).toEqual([]);
      const out = writeIdf({ model, options: { mode: "ideal-loads" }, thermal: libraryThermal(), site });
      expect(out.idf).toContain("WindowMaterial:SimpleGlazingSystem");
      expect(out.idf).toMatch(/Flow\/ExteriorWallArea/);
      if (prog.id === "apartment") expect(out.idf).toMatch(/DesignSpecification:OutdoorAir,[^;]*,\s*0\.35;/);
      const dir = process.env.NOOR_ASSEMBLE_OUT;
      if (dir) {
        const d = join(dir, prog.id);
        mkdirSync(d, { recursive: true });
        writeFileSync(join(d, "in.idf"), out.idf);
        for (const f of out.files) writeFileSync(join(d, f.name), f.text);
        // The same building with the default split units (run mode "hvac").
        const hv = writeIdf({ model, options: { mode: "hvac" }, thermal: libraryThermal(), site, designDays });
        mkdirSync(join(d, "hvac"), { recursive: true });
        writeFileSync(join(d, "hvac", "in.idf"), hv.idf);
        for (const f of hv.files) writeFileSync(join(d, "hvac", f.name), f.text);
        // And with evaporative coolers (wood-wool pads, electric heaters).
        const ev = buildEnergyModel(rooms, { northDeg: 0, modelSha: "t", programId: prog.id, hvacSystemId: "evaporative-wood-wool" }).model;
        const eo = writeIdf({ model: ev, options: { mode: "hvac" }, thermal: libraryThermal(), site, designDays });
        mkdirSync(join(d, "evap"), { recursive: true });
        writeFileSync(join(d, "evap", "in.idf"), eo.idf);
        for (const f of eo.files) writeFileSync(join(d, "evap", f.name), f.text);
        // And with window ACs (older unit, electric heaters).
        const wm = buildEnergyModel(rooms, { northDeg: 0, modelSha: "t", programId: prog.id, hvacSystemId: "window-ac-eer-8.5" }).model;
        const wo = writeIdf({ model: wm, options: { mode: "hvac" }, thermal: libraryThermal(), site, designDays });
        mkdirSync(join(d, "window"), { recursive: true });
        writeFileSync(join(d, "window", "in.idf"), wo.idf);
        for (const f of wo.files) writeFileSync(join(d, "window", f.name), f.text);
      }
    });
  }
});
