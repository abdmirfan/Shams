// The EnergyPlus input writer (src/energy/idf.ts). The fixture below is also
// run through EnergyPlus 25.2 itself (see docs/engines.md, E1 validation):
//   NOOR_EP_OUT=/some/dir npx vitest run test/energy-idf.test.ts
// writes in.idf and its CSV files there.
import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkModel, envelopeSummary, glazingLayersProblem, exposedPerimeter, num, safeName, upperLeftFirst, writeIdf, type EnergyLayer, type ThermalData } from "../src/energy/idf";
import { fixture, stubThermal } from "./energy-fixture";
import { designConditions } from "../src/energy/design-days";
import { parseEpw } from "../src/climate/epw";
import { readFileSync } from "node:fs";
import { libraryThermal } from "../src/energy/thermal";
import { cleanCustomMaterials, setProjectMaterials } from "../src/materials/library";
import { DEFAULT_NATURAL_VENTILATION } from "../src/energy/results";
import { roomVolume } from "../src/energy/model";
import { padOutletTemp, padWaterLitresPerHour } from "../src/energy/hvac/evaporative";

const baghdad = parseEpw(readFileSync(new URL("../data/epw/2026.2b/IRQ_Baghdad_ERA5-Shams_2026.2b.epw", import.meta.url), "utf8"));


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
      // Natural ventilation check against Honeybee (validation/honeybee-e1): fixed ground, Cd 0.45.
      const nv = writeIdf({ model: fixture(), options: { mode: "free-running", naturalVentilation: { ...DEFAULT_NATURAL_VENTILATION, dischargeCoefficient: 0.45 } }, thermal: stubThermal, site, ground: "fixed" });
      mkdirSync(join(dir, "nv"), { recursive: true });
      writeFileSync(join(dir, "nv", "in.idf"), nv.idf);
      for (const f of nv.files) writeFileSync(join(dir, "nv", f.name), f.text);
    }
  });

  it("hvac mode: a split unit (heat pump) per conditioned room, sized from the design days", () => {
    const avail = new Uint8Array(8760).fill(1);
    const designDays = designConditions(baghdad);
    const split = { id: "split", names: { en: "Split unit", ar: "سبلت" }, template: "split-heat-pump" as const, coolingCop: 3, heatingCop: 3.3, backupHeat: true, fan: "outdoorAir" as const, outdoorAir: true };
    const model = () => { const m = fixture(); m.hvacSystems = [split]; m.rooms[0].hvacSystemId = "split"; return m; };
    expect(() => writeIdf({ model: model(), options: { mode: "hvac" }, thermal: stubThermal, site })).toThrow(/design days/);
    const bare = fixture();
    expect(() => writeIdf({ model: bare, options: { mode: "hvac" }, thermal: stubThermal, site, designDays })).toThrow(/have no system: /);
    const wrong = model(); wrong.rooms[0].hvacSystemId = "nope";
    expect(checkModel(wrong)).toEqual([expect.stringMatching(/system nope not found/)]);
    const out = writeIdf({ model: model(), options: { mode: "hvac", availability: avail }, thermal: stubThermal, site, designDays });
    const objs = objects(out.idf);
    const of = (c: string) => objs.filter((o) => o[0] === c);
    expect(of("ZoneHVAC:IdealLoadsAirSystem")).toHaveLength(0);
    const unit = of("ZoneHVAC:PackagedTerminalHeatPump");
    expect(unit.map((o) => o[1])).toEqual(["room-a_split_unit"]);
    expect(unit[0][2]).toBe("HVAC_Availability");
    expect(unit[0].slice(3, 5)).toEqual(["room-a_exhaust", "room-a_supply"]);
    expect(of("Coil:Cooling:DX:SingleSpeed")[0][5]).toBe("3");
    expect(of("Coil:Heating:DX:SingleSpeed")[0][4]).toBe("3.3");
    expect(of("ZoneHVAC:EquipmentConnections")[0].slice(3, 5)).toEqual(["room-a_supply", "room-a_exhaust"]);
    expect(of("OutdoorAir:NodeList")[0][1]).toBe("room-a_oa_inlet");
    expect(of("Sizing:Zone").map((o) => o[1])).toEqual(["room-a"]);
    expect(of("Output:Meter").map((o) => o[1])).toEqual(expect.arrayContaining(["Heating:Electricity", "Cooling:Electricity", "Fans:Electricity"]));
    expect(of("Output:Meter").map((o) => o[1])).not.toContain("DistrictCooling:Facility");
    if (process.env.NOOR_EP_OUT) {
      const dir = join(process.env.NOOR_EP_OUT, "hvac");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "in.idf"), out.idf);
      for (const f of out.files) writeFileSync(join(dir, f.name), f.text);
      // Honeybee comparison variant (validation/honeybee-hvac): fixed ground, as Honeybee has no Kiva.
      const hb = model(); hb.hvacSystems![0].coolingCurveMaxOutdoorC = 46.1; // Honeybee keeps the curves' fitted range
      const fixed = writeIdf({ model: hb, options: { mode: "hvac" }, thermal: stubThermal, site, designDays, ground: "fixed" });
      mkdirSync(join(dir, "fixed"), { recursive: true });
      writeFileSync(join(dir, "fixed", "in.idf"), fixed.idf + "\nOutput:Variable,*,Schedule Value,Hourly;\n");
      for (const f of fixed.files) writeFileSync(join(dir, "fixed", f.name), f.text);
    }
  });

  it("hvac mode: ductless units, fan modes, backup heater, curve range and notes", () => {
    const designDays = designConditions(baghdad);
    const base = { id: "s", names: { en: "Split", ar: "سبلت" }, template: "split-heat-pump" as const, coolingCop: 3.82, heatingCop: 3.86, backupHeat: false, fan: "cycling" as const, outdoorAir: false };
    const run = (sys: Partial<typeof base> & { coolingCurveMaxOutdoorC?: number; fan?: "cycling" | "continuous" | "outdoorAir" }) => {
      const m = fixture(); m.hvacSystems = [{ ...base, ...sys }]; m.rooms[0].hvacSystemId = "s";
      const out = writeIdf({ model: m, options: { mode: "hvac" }, thermal: stubThermal, site, designDays });
      const objs = objects(out.idf);
      return { out, of: (c: string) => objs.filter((o) => o[0] === c) };
    };
    // Ductless (default): no outdoor air through the unit; the program's air enters separately on its own schedule.
    const d = run({});
    const unit = d.of("ZoneHVAC:PackagedTerminalHeatPump")[0];
    expect(unit.slice(11, 14)).toEqual(["0", "0", "0"]);
    expect(unit[27]).toBe("Always_Off"); // fan cycles with the compressor
    expect(d.of("ZoneVentilation:DesignFlowRate").map((o) => [o[1], o[3], o[4]])).toEqual([["room-a_outdoor_air_person", "occ", "Flow/Person"], ["room-a_outdoor_air_area", "occ", "Flow/Area"]]);
    expect(d.of("Sizing:Zone")[0][10]).toBe(""); // no outdoor air on the unit's sizing
    const backup = d.of("Coil:Heating:Electric")[0];
    expect([backup[2], backup[4]]).toEqual(["Always_Off", "0"]);
    expect(d.of("Curve:Biquadratic").find((o) => o[1].endsWith("clg_cap_ft"))!.slice(-1)).toEqual(["55"]);
    expect(d.out.notes.join(" ")).toMatch(/extrapolated from 46.1 °C .* to 55 °C/);
    expect(d.of("Output:Meter").map((o) => o[1])).toContain("Electricity:HVAC");
    // Ducted with outdoor air: fan continuous while the program asks for outdoor air; no separate ventilation objects.
    const o = run({ outdoorAir: true, fan: "outdoorAir", backupHeat: true, coolingCurveMaxOutdoorC: 46.1 });
    expect(o.of("ZoneHVAC:PackagedTerminalHeatPump")[0][27]).toBe("occ");
    expect(o.of("ZoneVentilation:DesignFlowRate")).toHaveLength(0);
    expect(o.of("Coil:Heating:Electric")[0].slice(4, 5)).toEqual(["Autosize"]);
    expect(o.of("Curve:Biquadratic").find((x) => x[1].endsWith("clg_eir_ft"))!.slice(-1)).toEqual(["46.1"]);
    expect(o.out.notes.join(" ")).not.toMatch(/extrapolated/);
    expect(run({ fan: "continuous" }).of("ZoneHVAC:PackagedTerminalHeatPump")[0][27]).toBe("Always_On");
    expect(run({ fan: "outdoorAir" }).of("ZoneHVAC:PackagedTerminalHeatPump")[0][27]).toBe("Always_Off"); // ductless: nothing to deliver
  });

  it("hvac mode: window AC (net EER, zero-power fan, normalised flow curve) with an electric heater", () => {
    const designDays = designConditions(baghdad);
    const base = { id: "w", names: { en: "Window AC", ar: "مكيف شباك" }, template: "window-ac" as const, eer: 8.5, heater: "electric" as const, outdoorAir: true };
    const run = (sys: Partial<typeof base> & { coolingCurveMaxOutdoorC?: number }, ground?: "fixed") => {
      const m = fixture(); m.hvacSystems = [{ ...base, ...sys }]; m.rooms[0].hvacSystemId = "w";
      const out = writeIdf({ model: m, options: { mode: "hvac" }, thermal: stubThermal, site, designDays, ground });
      const objs = objects(out.idf);
      return { out, of: (c: string) => objs.filter((o) => o[0] === c) };
    };
    const r = run({});
    const unit = r.of("ZoneHVAC:PackagedTerminalAirConditioner")[0];
    expect(unit.slice(3, 5)).toEqual(["room-a_exhaust", "room-a_supply"]);
    expect(unit.slice(11, 14)).toEqual(["Autosize", "Autosize", "Autosize"]); // vent damper open: design outdoor air
    expect(unit[21]).toBe("occ"); // vent open: fan on while the program wants outdoor air
    const coil = r.of("Coil:Cooling:DX:SingleSpeed")[0];
    expect(Number(coil[4])).toBeCloseTo(0.65, 9);
    expect(Number(coil[5])).toBeCloseTo(8.5 / 3.412141633, 6);
    expect([coil[7], coil[8]]).toEqual(["0", "0"]); // rated fan power: already inside the net EER
    const ff = r.of("Curve:Quadratic").find((o) => o[1].endsWith("eir_ff"))!;
    expect(Number(ff[2]) + Number(ff[3]) + Number(ff[4])).toBeCloseTo(1, 9);
    expect(r.of("Curve:Biquadratic").find((o) => o[1].endsWith("cap_ft"))!.slice(-4)).toEqual(["12.78", "23.89", "21.1", "55"]);
    // The unit cools first, the heater heats first.
    expect(r.of("ZoneHVAC:EquipmentList")[0].slice(3, 13)).toEqual(["ZoneHVAC:PackagedTerminalAirConditioner", "room-a_window_ac", "1", "2", "", "", "ZoneHVAC:Baseboard:Convective:Electric", "room-a_window_ac_heater", "2", "1"]);
    const fan = r.of("Fan:OnOff")[0];
    expect([fan[3], fan[4]]).toEqual(["1", "0"]); // fan power is inside the net EER
    expect(r.of("Coil:Heating:Electric")[0].slice(2, 5)).toEqual(["Always_Off", "1", "0"]);
    expect(r.of("ZoneHVAC:Baseboard:Convective:Electric")).toHaveLength(1);
    expect(r.of("ZoneVentilation:DesignFlowRate")).toHaveLength(0);
    expect(r.of("Output:Variable").map((o) => o[2])).toContain("Zone Packaged Terminal Air Conditioner Total Cooling Energy");
    expect(r.out.notes.join(" ")).toMatch(/Window-AC cooling curves .* from 21.1 to 55 °C/);
    // Vent closed: program air separately; no heater; bad EER refused.
    const c = run({ outdoorAir: false, heater: "none" });
    expect(c.of("ZoneHVAC:PackagedTerminalAirConditioner")[0].slice(11, 14)).toEqual(["0", "0", "0"]);
    expect(c.of("ZoneHVAC:PackagedTerminalAirConditioner")[0][21]).toBe("Always_Off"); // vent closed: fan cycles
    expect(c.of("ZoneVentilation:DesignFlowRate").length).toBeGreaterThan(0);
    expect(c.of("ZoneHVAC:Baseboard:Convective:Electric")).toHaveLength(0);
    expect(c.out.notes.join(" ")).toMatch(/window AC and no heater/);
    const bad = fixture(); bad.hvacSystems = [{ ...base, eer: 0 }];
    expect(checkModel(bad).join(" ")).toMatch(/EER must be/);
    const hot = fixture(); hot.hvacSystems = [{ ...base, coolingCurveMaxOutdoorC: 80 }];
    expect(checkModel(hot).join(" ")).toMatch(/curve limit must be 35-60/);
    if (process.env.NOOR_EP_OUT) {
      // Honeybee comparison variant (validation/honeybee-hvac, WindowAC_ElectricBaseboard): fixed ground.
      const fx = run({}, "fixed");
      const dir = join(process.env.NOOR_EP_OUT, "window", "fixed");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "in.idf"), fx.out.idf + "\nOutput:Variable,*,Schedule Value,Hourly;\n");
      for (const f of fx.out.files) writeFileSync(join(dir, f.name), f.text);
    }
  });

  it("hvac mode: evaporative cooler (100 % outdoor air, wet pad, electric heater) and its checks", () => {
    const designDays = designConditions(baghdad);
    const base = { id: "e", names: { en: "Cooler", ar: "مبردة" }, template: "evaporative-cooler" as const, effectiveness: 0.7, airChangesPerHour: 30, heater: "electric" as const };
    const run = (sys: Partial<typeof base> & { shutOffRh?: number | null }) => {
      const m = fixture(); m.hvacSystems = [{ ...base, ...sys }]; m.rooms[0].hvacSystemId = "e";
      const out = writeIdf({ model: m, options: { mode: "hvac" }, thermal: stubThermal, site, designDays });
      const objs = objects(out.idf);
      return { m, out, of: (c: string) => objs.filter((o) => o[0] === c) };
    };
    const r = run({});
    const unit = r.of("ZoneHVAC:EvaporativeCoolerUnit")[0];
    const flow = roomVolume(r.m.rooms[0]) * 30 / 3600;
    // Outdoor-air inlet, zone inlet, relief through the zone exhaust node; flow = volume x 30 ach.
    expect(unit.slice(4, 7)).toEqual(["room-a_oa_inlet", "room-a_supply", "room-a_exhaust"]);
    expect(Number(unit[9])).toBeCloseTo(flow, 6);
    expect(unit[10]).toBe("BlowThrough");
    expect(unit[11]).toBe("ZoneCoolingLoadOnOffCycling");
    expect(unit[19] ?? "").toBe(""); // no humidity shut-off (trailing blanks are dropped)
    const pad = r.of("EvaporativeCooler:Direct:ResearchSpecial")[0];
    expect([pad[3], pad[10], pad[11]]).toEqual(["0.7", "room-a_supply", "room-a_supply"]);
    expect(pad.slice(16, 19).filter(Boolean)).toEqual([]); // no dry-bulb / wet-bulb operating limits (Honeybee's stop it above 28 °C)
    const fan = r.of("Fan:OnOff")[0];
    expect([fan[3], fan[4], fan[8]]).toEqual(["0.55", "62.2703", "room-a_oa_inlet"]);
    expect(r.of("OutdoorAir:NodeList")[0]).toContain("room-a_oa_inlet");
    expect(r.of("ZoneHVAC:Baseboard:Convective:Electric")).toHaveLength(1);
    expect(r.of("ZoneHVAC:EquipmentList")[0].slice(3, 13)).toEqual(["ZoneHVAC:EvaporativeCoolerUnit", "room-a_evaporative_cooler", "1", "1", "", "", "ZoneHVAC:Baseboard:Convective:Electric", "room-a_electric_heater", "2", "2"]);
    expect(r.of("Output:Meter").map((o) => o[1])).toContain("Cooling:Water");
    expect(r.of("Output:Variable").map((o) => o[2])).toEqual(expect.arrayContaining(["Zone Evaporative Cooler Unit Total Cooling Energy", "Baseboard Total Heating Energy"]));
    expect(r.out.idf).not.toMatch(/PackagedTerminalHeatPump/);
    expect(r.out.notes.join(" ")).toMatch(/Evaporative coolers/);
    expect(r.out.notes.join(" ")).not.toMatch(/Split-unit/);
    // Program outdoor air still enters separately; no heater when asked; humidity shut-off passed through.
    expect(r.of("ZoneVentilation:DesignFlowRate").length).toBeGreaterThan(0);
    const n = run({ heater: "none", shutOffRh: 70 });
    expect(n.of("ZoneHVAC:Baseboard:Convective:Electric")).toHaveLength(0);
    expect(n.of("ZoneHVAC:EvaporativeCoolerUnit")[0][19]).toBe("70");
    // Helpers for pre-design tools: outlet temperature and water use, as the EnergyPlus objects.
    expect(padOutletTemp(45, 22, 0.7)).toBeCloseTo(28.9, 9);
    expect(padWaterLitresPerHour(1, 0.006, 0.0125)).toBeCloseTo(35.1, 9);
    // Checks.
    const bad = fixture(); bad.hvacSystems = [{ ...base, effectiveness: 1.2, airChangesPerHour: 0, shutOffRh: 120 }];
    expect(checkModel(bad).join(" ")).toMatch(/effectiveness.*air changes.*humidity/);
  });

  it("free-running has no thermostat or HVAC", () => {
    const out = writeIdf({ model: fixture(), options: { mode: "free-running" }, thermal: stubThermal, site });
    expect(out.idf).not.toMatch(/IdealLoads|Thermostat/);
    expect(out.files.map((f) => f.name)).toEqual(["sch-equip.csv"]);
  });

  it("opens operable windows for natural ventilation when asked", () => {
    const shut = writeIdf({ model: fixture(), options: { mode: "free-running" }, thermal: stubThermal, site });
    expect(shut.idf).not.toMatch(/ZoneVentilation/);
    const nv = { ...DEFAULT_NATURAL_VENTILATION };
    const out = writeIdf({ model: fixture(), options: { mode: "free-running", naturalVentilation: nv }, thermal: stubThermal, site });
    const v = objects(out.idf).filter((o) => o[0] === "ZoneVentilation:WindandStackOpenArea");
    expect(v.length).toBe(1);
    const [, name, zone, area, sched, cw, angle, dh, cd, tin] = v[0];
    expect([name, zone, sched]).toEqual(["room-a-win1_opening", "room-a", ""]);
    expect(Number(area)).toBeCloseTo(4.5 * 0.5, 6); // default half the window opens
    expect(cw).toBe("0"); // one opening: stack only
    expect(Number(angle)).toBeCloseTo(180, 6); // faces south
    expect(Number(dh)).toBeCloseTo(1.5 / 18, 6); // CIBSE single-sided stack, see idf.ts
    expect(cd).toBe("autocalculate");
    expect(Number(tin)).toBe(22);
    // A second opening on another side makes it cross ventilation: wind counts.
    const m = fixture();
    const a = m.rooms.find((r) => r.id === "room-a")!;
    a.faces.find((f) => f.name === "north")!.apertures.push({ id: "room-a-win2", name: "w2", glazingId: "dbl", operable: true, polygon: [[4, 6, 1], [1, 6, 1], [1, 6, 2], [4, 6, 2]] });
    const both = objects(writeIdf({ model: m, options: { mode: "free-running", naturalVentilation: nv }, thermal: stubThermal, site }).idf).filter((o) => o[0] === "ZoneVentilation:WindandStackOpenArea");
    expect(both.map((o) => o[5])).toEqual(["autocalculate", "autocalculate"]);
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

  it("starts every surface at its upper-left corner, keeping the winding", () => {
    // South wall and window given lower-left first: EnergyPlus mis-shades them (overhang ignored).
    expect(upperLeftFirst([[0, 0, 0], [5, 0, 0], [5, 0, 3], [0, 0, 3]])).toEqual([[0, 0, 3], [0, 0, 0], [5, 0, 0], [5, 0, 3]]);
    // North wall (outward +y): seen from outside, left is +x.
    expect(upperLeftFirst([[5, 6, 0], [0, 6, 0], [0, 6, 3], [5, 6, 3]])).toEqual([[5, 6, 3], [5, 6, 0], [0, 6, 0], [0, 6, 3]]);
    // Gable: the single top vertex starts.
    expect(upperLeftFirst([[0, 0, 0], [4, 0, 0], [4, 0, 3], [2, 0, 4], [0, 0, 3]])[0]).toEqual([2, 0, 4]);
    // Level roof (outward +z): up is plan north, so the north-west corner starts.
    expect(upperLeftFirst([[0, 0, 3], [5, 0, 3], [5, 6, 3], [0, 6, 3]])).toEqual([[0, 6, 3], [0, 0, 3], [5, 0, 3], [5, 6, 3]]);
    const { idf } = writeIdf({ model: fixture(), options: { mode: "free-running" }, thermal: stubThermal, site });
    const win = idf.slice(idf.indexOf("FenestrationSurface:Detailed,\n  room-a-win1"));
    const nums = win.split(";")[0].split(",").map((x) => x.trim()).slice(-12).map(Number);
    expect(nums.slice(0, 6)).toEqual([1, 0, 2.4, 1, 0, 0.9]);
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

  it("writes glazing layers when given, the simple model otherwise, and refuses impossible panes", () => {
    const base = stubThermal;
    const pane = { name: "p", thickness: 0.006, conductivity: 0.9, solTrans: 0.775, solReflFront: 0.071, solReflBack: 0.071, visTrans: 0.881, visReflFront: 0.08, visReflBack: 0.08, irFront: 0.84, irBack: 0.84 };
    const withLayers = (layers: unknown): ThermalData => ({ opaque: base.opaque, glazing: (id) => ({ ...base.glazing(id), layers: layers as never }) });
    // Custom glazing (U, SHGC, VT only): simple glazing model.
    expect(writeIdf({ model: fixture(), options: { mode: "ideal-loads" }, thermal: base, site }).idf).toContain("WindowMaterial:SimpleGlazingSystem");
    // Triple glazing with argon.
    const triple = writeIdf({ model: fixture(), options: { mode: "ideal-loads" }, thermal: withLayers({ panes: [pane, pane, pane], gaps: [{ width: 0.012, gas: "Argon" }, { width: 0.012, gas: "Argon" }] }), site }).idf;
    expect(triple).not.toContain("SimpleGlazingSystem");
    expect(triple.match(/WindowMaterial:Glazing,/g)).toHaveLength(3);
    expect(triple).toMatch(/WindowMaterial:Gas,\s*\S+_gap2,\s*Argon,\s*0\.012;/);
    expect(glazingLayersProblem({ panes: [pane, pane], gaps: [] })).toMatch(/gaps/);
    expect(glazingLayersProblem({ panes: [{ ...pane, solTrans: 0.95 }], gaps: [] })).toMatch(/transmittance/);
    expect(glazingLayersProblem({ panes: [{ ...pane, irBack: 0 }], gaps: [] })).toMatch(/emissivity/);
    expect(glazingLayersProblem({ panes: [pane, pane], gaps: [{ width: 0, gas: "Air" }] })).toMatch(/gap width/);
    expect(() => writeIdf({ model: fixture(), options: { mode: "ideal-loads" }, thermal: withLayers({ panes: [pane, pane], gaps: [] }), site })).toThrow(/gaps for 2 panes/);
    expect(glazingLayersProblem({ panes: [], gaps: [] })).toMatch(/0 panes/);
    expect(glazingLayersProblem({ panes: [pane, pane, pane, pane, pane], gaps: [{ width: 0.01, gas: "Air" }, { width: 0.01, gas: "Air" }, { width: 0.01, gas: "Air" }, { width: 0.01, gas: "Air" }] })).toMatch(/5 panes/);
    expect(glazingLayersProblem({ panes: [{ ...pane, thickness: 0 }], gaps: [] })).toMatch(/thickness/);
    expect(glazingLayersProblem({ panes: [{ ...pane, visTrans: 0.9, visReflBack: 0.2 }], gaps: [] })).toMatch(/transmittance/);
    // Exactly 1 is accepted (EnergyPlus ran it), above is not.
    expect(glazingLayersProblem({ panes: [{ ...pane, solTrans: 0.929, solReflFront: 0.071 }], gaps: [] })).toBeNull();
  });

  it("library glazing: panes as layers (low-e on face 2), custom glazing with only U, SHGC and VT as the simple model", () => {
    const t = libraryThermal();
    const lowe = t.glazing("glass-double-lowe").layers!;
    expect(lowe.panes[0].irBack).toBe(0.1); // coating faces the gap
    expect(lowe.panes[0].irFront).toBe(0.84);
    expect(lowe.panes[1].irBack).toBe(0.84);
    expect(lowe.gaps).toEqual([{ width: 0.012, gas: "Air" }]);
    // A custom copy of a library glazing keeps only its values (its panes could contradict an edited U).
    setProjectMaterials(cleanCustomMaterials([{ id: "custom-my-glass", names: { en: "My glass", ar: "زجاجي" }, category: "glazing", glazing: { panes: lowe.panes, gaps: [0.012] },
      props: { uValue: { value: 2.5, sources: [{ id: "x", where: "test" }] }, shgc: { value: 0.5, sources: [{ id: "x", where: "test" }] }, vt: { value: 0.6, sources: [{ id: "x", where: "test" }] } } }]));
    try {
      const g = libraryThermal().glazing("custom-my-glass");
      expect(g).toEqual({ u: 2.5, shgc: 0.5, vt: 0.6 });
    } finally {
      setProjectMaterials([]);
    }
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
    // A library glazing goes to EnergyPlus as its panes (IGDB clear 6 mm) and air gap, not the simple model.
    expect(objs.some((o) => o[0] === "WindowMaterial:SimpleGlazingSystem")).toBe(false);
    const panes = objs.filter((o) => o[0] === "WindowMaterial:Glazing");
    expect(panes.map((o) => o[1])).toEqual(["glz_glass-double-clear_pane1", "glz_glass-double-clear_pane2"]);
    expect(panes[0].slice(2, 15)).toEqual(["SpectralAverage", "", "0.006", "0.775", "0.071", "0.071", "0.881", "0.08", "0.08", "0", "0.84", "0.84", "0.9"]);
    expect(objs.find((o) => o[0] === "WindowMaterial:Gas")).toEqual(["WindowMaterial:Gas", "glz_glass-double-clear_gap1", "Air", "0.012"]);
    expect(objs.find((o) => o[0] === "Construction" && o[1] === "glz_glass-double-clear")).toEqual(["Construction", "glz_glass-double-clear", "glz_glass-double-clear_pane1", "glz_glass-double-clear_gap1", "glz_glass-double-clear_pane2"]);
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

  it("hvac mode: delivered heat from the split units, electricity by end use", async () => {
    const { decodeSeries, buildResult } = await import("../src/energy/read-results");
    const m = fixture();
    m.hvacSystems = [{ id: "split", names: { en: "Split", ar: "سبلت" }, template: "split-heat-pump", coolingCop: 3, heatingCop: 3.3, backupHeat: true, fan: "outdoorAir", outdoorAir: true }];
    m.rooms[0].hvacSystemId = "split";
    const names: [string, string][] = [["Environment", "Site Outdoor Air Drybulb Temperature"]];
    for (const r of m.rooms) for (const n of ["Zone Mean Air Temperature", "Zone Operative Temperature", "Zone Air Relative Humidity"]) names.push([r.id.toUpperCase(), n]);
    names.push(["ROOM-A_SPLIT_UNIT", "Zone Packaged Terminal Heat Pump Total Cooling Energy"], ["ROOM-A_SPLIT_UNIT", "Zone Packaged Terminal Heat Pump Total Heating Energy"]);
    // kWh per hour on each meter: cooling 0.5, fans 0.1, heating 0.
    const meters: [string, number][] = [["Cooling:Electricity", 0.5], ["Fans:Electricity", 0.1], ["Heating:Electricity", 0], ["Electricity:HVAC", 0.6]];
    const n = 8760, count = names.length + meters.length;
    const header = new TextEncoder().encode(JSON.stringify({ environment: "YEAR", hours: n, series: [...names.map(([key, name]) => ({ key, name, units: "J", source: "eso" })), ...meters.map(([name]) => ({ key: "", name, units: "J", source: "mtr" }))] }));
    const pad = (4 - ((12 + header.length) % 4)) % 4;
    const bytes = new Uint8Array(12 + header.length + pad + count * n * 4);
    bytes.set(new TextEncoder().encode("NOORSER1"));
    new DataView(bytes.buffer).setUint32(8, header.length + pad, true);
    bytes.set(header, 12);
    bytes.fill(32, 12 + header.length, 12 + header.length + pad);
    const data = new Float32Array(bytes.buffer, 12 + header.length + pad);
    for (let s = 0; s < count; s++) {
      const v = s === names.length - 2 ? 3.6e6 : s === names.length - 1 ? 0 : s >= names.length ? meters[s - names.length][1] * 3.6e6 : 20;
      data.fill(v, s * n, (s + 1) * n);
    }
    const res = buildResult({ model: m, options: { mode: "hvac" }, series: decodeSeries(bytes), stamp: {} as never, envelope: [], err: "" });
    expect(res.zones[0].coolingLoad![100]).toBeCloseTo(1, 6);
    expect(res.peaks.cooling).toBeCloseTo(1, 6);
    expect(res.peaks.hvacElectricity).toBeCloseTo(0.6, 6);
    expect(res.endUses.filter((e) => ["heating", "cooling", "fans"].includes(e.endUse)).map((e) => [e.endUse, e.carrier, Math.round(e.annual)])).toEqual([["cooling", "electricity", 4380], ["fans", "electricity", 876]]);
  });

  it("hvac mode: split and cooler in one model; unused or setpoint-less coolers write nothing", async () => {
    const { buildResult } = await import("../src/energy/read-results");
    const designDays = designConditions(baghdad);
    const split = { id: "s", names: { en: "Split", ar: "سبلت" }, template: "split-heat-pump" as const, coolingCop: 3.82, heatingCop: 3.86, backupHeat: false, fan: "cycling" as const, outdoorAir: false };
    const cooler = { id: "e", names: { en: "Cooler", ar: "مبردة" }, template: "evaporative-cooler" as const, effectiveness: 0.7, airChangesPerHour: 30, heater: "none" as const };
    const m = fixture(); m.rooms[1].conditioned = true;
    m.hvacSystems = [split, cooler, { ...cooler, id: "spare" }];
    m.rooms[0].hvacSystemId = "s"; m.rooms[1].hvacSystemId = "e";
    const out = writeIdf({ model: m, options: { mode: "hvac" }, thermal: stubThermal, site, designDays });
    const objs = objects(out.idf), of = (c: string) => objs.filter((o) => o[0] === c);
    expect(of("ZoneHVAC:PackagedTerminalHeatPump").map((o) => o[1])).toEqual(["room-a_split_unit"]);
    expect(of("ZoneHVAC:EvaporativeCoolerUnit").map((o) => o[1])).toEqual(["room-b_evaporative_cooler"]); // "spare" is not written
    expect(of("OutdoorAir:NodeList")[0].slice(1)).toEqual(["room-a_oa_inlet", "room-b_oa_inlet"]);
    expect(out.notes.join(" ")).toMatch(/Split-unit.*Evaporative coolers.*humidity.*no heater/s);
    // Results: each room reads its own system; the cooler room has zero heating, NaN outside a run period.
    const runPeriod = { startDay: 181, days: 10 }, hours = 24 * 24;
    const v = (x: number) => new Float32Array(hours).fill(x);
    const series = [{ key: "Environment", name: "Site Outdoor Air Drybulb Temperature", units: "C", source: "eso", values: v(40) }];
    for (const r of m.rooms) for (const n of ["Zone Mean Air Temperature", "Zone Operative Temperature", "Zone Air Relative Humidity"]) series.push({ key: r.id, name: n, units: "C", source: "eso", values: v(28) });
    series.push({ key: "ROOM-A_SPLIT_UNIT", name: "Zone Packaged Terminal Heat Pump Total Cooling Energy", units: "J", source: "eso", values: v(3.6e6) });
    series.push({ key: "ROOM-A_SPLIT_UNIT", name: "Zone Packaged Terminal Heat Pump Total Heating Energy", units: "J", source: "eso", values: v(0) });
    series.push({ key: "ROOM-B_EVAPORATIVE_COOLER", name: "Zone Evaporative Cooler Unit Total Cooling Energy", units: "J", source: "eso", values: v(1.8e6) });
    series.push({ key: "", name: "Cooling:Water", units: "m3", source: "mtr", values: v(0.01) });
    const res = buildResult({ model: m, options: { mode: "hvac", runPeriod }, series: { environment: "RUN PERIOD 1", hours, series } as never, stamp: {} as never, envelope: [], err: "" });
    const [a, b] = res.zones;
    expect(a.coolingLoad![182 * 24]).toBeCloseTo(1, 6);
    expect(b.coolingLoad![182 * 24]).toBeCloseTo(0.5, 6);
    expect(b.heatingLoad![182 * 24]).toBe(0);
    expect(b.heatingLoad![100]).toBeNaN();
    expect(res.water!.evaporativeCoolers).toBeCloseTo(2.4, 4); // 10 days x 24 h x 0.01, lead-in not counted
    // A missing cooler series leaves the room without loads instead of inventing zeros.
    const partial = buildResult({ model: m, options: { mode: "hvac", runPeriod }, series: { environment: "RUN PERIOD 1", hours, series: series.filter((x) => x.key !== "ROOM-B_EVAPORATIVE_COOLER") } as never, stamp: {} as never, envelope: [], err: "" });
    expect(partial.zones[1].coolingLoad).toBeUndefined();
    // A cooler room whose program has no setpoints is left free-running: no cooler, no water meter.
    const fr = fixture(); fr.hvacSystems = [cooler]; fr.rooms[0].hvacSystemId = "e"; delete fr.programs[0].setpoint;
    const fo = writeIdf({ model: fr, options: { mode: "hvac" }, thermal: stubThermal, site, designDays });
    expect(fo.idf).not.toMatch(/EvaporativeCoolerUnit|Cooling:Water/);
  });

  it("hvac mode: evaporative cooler results (total cooling, heater, water)", async () => {
    const { buildResult } = await import("../src/energy/read-results");
    const m = fixture();
    m.hvacSystems = [{ id: "e", names: { en: "Cooler", ar: "مبردة" }, template: "evaporative-cooler", effectiveness: 0.7, airChangesPerHour: 30, heater: "none" }];
    m.rooms[0].hvacSystemId = "e";
    const v = (x: number) => new Float32Array(8760).fill(x);
    const series = [{ key: "Environment", name: "Site Outdoor Air Drybulb Temperature", units: "C", source: "eso", values: v(40) }];
    for (const r of m.rooms) for (const n of ["Zone Mean Air Temperature", "Zone Operative Temperature", "Zone Air Relative Humidity"]) series.push({ key: r.id, name: n, units: "C", source: "eso", values: v(28) });
    series.push({ key: "ROOM-A_EVAPORATIVE_COOLER", name: "Zone Evaporative Cooler Unit Total Cooling Energy", units: "J", source: "eso", values: v(1.8e6) });
    series.push({ key: "", name: "Cooling:Electricity", units: "J", source: "mtr", values: v(3.6e5) });
    series.push({ key: "", name: "Cooling:Water", units: "m3", source: "mtr", values: v(0.002) });
    const res = buildResult({ model: m, options: { mode: "hvac" }, series: { environment: "YEAR", hours: 8760, series } as never, stamp: {} as never, envelope: [], err: "" });
    expect(res.zones[0].coolingLoad![10]).toBeCloseTo(0.5, 6);
    expect(res.zones[0].heatingLoad![10]).toBe(0); // no heater
    expect(res.water!.evaporativeCoolers).toBeCloseTo(17.52, 3);
    expect(res.endUses.find((e) => e.endUse === "cooling")!.annual).toBeCloseTo(876, 3);
  });

  it("hvac mode: window AC results (unit cooling, heater heating)", async () => {
    const { buildResult } = await import("../src/energy/read-results");
    const m = fixture();
    m.hvacSystems = [{ id: "w", names: { en: "Window AC", ar: "مكيف شباك" }, template: "window-ac", eer: 8.5, heater: "electric", outdoorAir: false }];
    m.rooms[0].hvacSystemId = "w";
    const v = (x: number) => new Float32Array(8760).fill(x);
    const series = [{ key: "Environment", name: "Site Outdoor Air Drybulb Temperature", units: "C", source: "eso", values: v(40) }];
    for (const r of m.rooms) for (const n of ["Zone Mean Air Temperature", "Zone Operative Temperature", "Zone Air Relative Humidity"]) series.push({ key: r.id, name: n, units: "C", source: "eso", values: v(26) });
    series.push({ key: "ROOM-A_WINDOW_AC", name: "Zone Packaged Terminal Air Conditioner Total Cooling Energy", units: "J", source: "eso", values: v(3.6e6) });
    series.push({ key: "ROOM-A_WINDOW_AC_HEATER", name: "Baseboard Total Heating Energy", units: "J", source: "eso", values: v(7.2e5) });
    const res = buildResult({ model: m, options: { mode: "hvac" }, series: { environment: "YEAR", hours: 8760, series } as never, stamp: {} as never, envelope: [], err: "" });
    expect(res.zones[0].coolingLoad![5]).toBeCloseTo(1, 6);
    expect(res.zones[0].heatingLoad![5]).toBeCloseTo(0.2, 6);
    expect(res.water).toBeUndefined();
  });

  it("part-year runs: RunPeriod with lead-in, series placed in the year, totals over the window", async () => {
    const { buildResult } = await import("../src/energy/read-results");
    const m = fixture();
    // 10 days from 1 July (day 181), 14 days of lead-in from 17 June (day 167, a ... day of the week).
    const runPeriod = { startDay: 181, days: 10 };
    const out = writeIdf({ model: m, options: { mode: "ideal-loads", runPeriod }, thermal: stubThermal, site });
    expect(out.idf).toMatch(/RunPeriod,\s*Year,\s*6,\s*17,\s*,\s*7,\s*10,/);
    const jan1 = m.calendar.jan1;
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    expect(out.idf).toContain(days[(jan1 + 167) % 7]);
    const cut = writeIdf({ model: m, options: { mode: "ideal-loads", runPeriod: { startDay: 3, days: 2 } }, thermal: stubThermal, site });
    expect(cut.idf).toMatch(/RunPeriod,\s*Year,\s*1,\s*1,\s*,\s*1,\s*5,/);
    expect(cut.notes.join(" ")).toMatch(/cut at 1 January/);
    expect(() => writeIdf({ model: m, options: { mode: "ideal-loads", runPeriod: { startDay: 360, days: 10 } }, thermal: stubThermal, site })).toThrow(/31 December/);

    const hours = 24 * 24; // 14 + 10 days
    const v = (x: number) => new Float32Array(hours).fill(x);
    const series = [{ key: "Environment", name: "Site Outdoor Air Drybulb Temperature", units: "C", source: "eso", values: v(30) }];
    for (const r of m.rooms) for (const n of ["Zone Mean Air Temperature", "Zone Operative Temperature", "Zone Air Relative Humidity"]) series.push({ key: r.id, name: n, units: "C", source: "eso", values: v(25) });
    series.push({ key: "ROOM-A_IDEAL_LOADS", name: "Zone Ideal Loads Zone Total Cooling Energy", units: "J", source: "eso", values: v(3.6e6) });
    series.push({ key: "", name: "DistrictCooling:Facility", units: "J", source: "mtr", values: v(3.6e6) });
    const res = buildResult({ model: m, options: { mode: "ideal-loads", runPeriod }, series: { environment: "RUN PERIOD 1", hours, series } as never, stamp: {} as never, envelope: [], err: "" });
    expect(res.zones[0].operativeTemp).toHaveLength(8760);
    expect(res.zones[0].operativeTemp[167 * 24 - 1]).toBeNaN();
    expect(res.zones[0].operativeTemp[167 * 24]).toBe(25);
    expect(res.zones[0].operativeTemp[191 * 24]).toBeNaN();
    expect(res.endUses.find((e) => e.endUse === "cooling")!.annual).toBeCloseTo(240, 3); // 10 days x 24 h x 1 kWh, lead-in not counted
    expect(res.outdoor.runningMean[181 * 24]).toBeCloseTo(30, 4);
    expect(res.outdoor.runningMean[0]).toBeNaN();
    expect(() => buildResult({ model: m, options: { mode: "ideal-loads" }, series: { environment: "x", hours, series } as never, stamp: {} as never, envelope: [], err: "" })).toThrow(/expected 8760/);
  });
});
