import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { migrate, readShams, readShamsAsync, SCHEMA_VERSION, ShamsFileError, writeShams, writeShamsAsync, safeFileName, type ProjectState } from "../src/project/format";

const state = (): ProjectState => ({
  name: "Courtyard house",
  created: "2026-12-01T10:00:00.000Z",
  modified: "2026-12-06T09:30:00.000Z",
  site: { id: "baghdad", lat: 33.3152, lon: 44.3661, tz: 3, elevation: 34 },
  north: 12.5,
  moment: { month: 6, day: 21, minutes: 15 * 60 + 30 },
  timeOptions: { clock: "12", base: "solar", step: 15, speed: 180 },
  display: "rendered",
  showSunPath: false,
  showShadows: true,
  camera: { position: [10, -20, 8], target: [0, 0, 3], ortho: true, zoom: 1.75 },
  layerRoles: { Walls: "analysis", "Context buildings": "context" },
  modelName: "house.obj",
  importReport: { fileName: "house.obj", format: "obj", units: "mm", upAxis: "y", triangles: 1234, layers: ["Walls"], size: [10, 12, 6] },
  climateRelease: "2026.2",
});

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const model = new TextEncoder().encode("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");

describe(".shams round trip", () => {
  it("writes and reads back every field, the model bytes and the thumbnail", () => {
    const bytes = writeShams(state(), model, png);
    const r = readShams(bytes);
    expect(r.state).toEqual(state());
    expect(r.modelName).toBe("house.obj");
    expect(Array.from(r.modelBytes!)).toEqual(Array.from(model));
    expect(Array.from(r.thumbnail!)).toEqual(Array.from(png));
  });
  it("works without a model or thumbnail", () => {
    const s = state();
    delete s.modelName;
    delete s.importReport;
    const r = readShams(writeShams(s, null, null));
    expect(r.modelBytes).toBeNull();
    expect(r.thumbnail).toBeNull();
    expect(r.state.name).toBe("Courtyard house");
  });
});

describe("damaged files give clear errors", () => {
  const code = (f: () => unknown) => {
    try { f(); } catch (e) { return (e as ShamsFileError).code; }
    return null;
  };
  it("rejects random bytes", () => {
    expect(code(() => readShams(new Uint8Array([1, 2, 3, 4, 5, 6])))).toBe("notZip");
  });
  it("rejects a truncated zip", () => {
    const bytes = writeShams(state(), model, png);
    expect(code(() => readShams(bytes.slice(0, Math.floor(bytes.length / 2))))).toBe("notZip");
  });
  it("rejects a zip with no project.json", () => {
    expect(code(() => readShams(zipSync({ "x.txt": strToU8("hi") })))).toBe("missingProject");
  });
  it("rejects invalid JSON", () => {
    expect(code(() => readShams(zipSync({ "project.json": strToU8("{nope") })))).toBe("badProject");
  });
  it("rejects a project whose model entry is missing", () => {
    const json = { schemaVersion: 1, ...state() };
    expect(code(() => readShams(zipSync({ "project.json": strToU8(JSON.stringify(json)) })))).toBe("missingModel");
  });
  it("explains the problem in words", () => {
    expect(() => readShams(new Uint8Array([9, 9, 9]))).toThrow(/damaged|not a Shams project/);
  });
});

describe("schema versions", () => {
  it("refuses a newer file with a clear message", () => {
    expect(() => migrate({ schemaVersion: SCHEMA_VERSION + 1 })).toThrow(/newer version/);
  });
  it("refuses a missing version", () => {
    expect(() => migrate({ ...state() })).toThrow(ShamsFileError);
  });
  it("fills defaults for optional fields and rejects out-of-range values", () => {
    const base = { schemaVersion: 1, site: { lat: 33, lon: 44, tz: 3 }, moment: { month: 3, day: 21, minutes: 720 }, camera: { position: [1, 2, 3], target: [0, 0, 0] } };
    const s = migrate(base);
    expect(s.display).toBe("shaded");
    expect(s.timeOptions.step).toBe(5);
    expect(s.camera.zoom).toBe(1);
    expect(() => migrate({ ...base, moment: { month: 13, day: 1, minutes: 0 } })).toThrow(/out of range/);
    expect(() => migrate({ ...base, site: { lat: 99, lon: 0, tz: 0 } })).toThrow(/out of range/);
  });
});

describe("file names", () => {
  it("removes characters Windows does not allow", () => {
    expect(safeFileName('a/b:c*?"<>|d. ')).toBe("a_b_c______d");
    expect(safeFileName("   ")).toBe("Untitled");
  });
});

describe("companion files", () => {
  it("round-trips an .mtl stored next to the model", () => {
    const s = { ...state(), modelName: "a.obj" };
    const r = readShams(writeShams(s, new Uint8Array([1, 2]), null, [{ name: "a.mtl", bytes: new Uint8Array([7]) }]));
    expect(r.companions).toEqual([{ name: "a.mtl", bytes: new Uint8Array([7]) }]);
  });
});

describe("schema 2: per-object roles", () => {
  const base = { site: { lat: 33, lon: 44, tz: 3 }, moment: { month: 3, day: 21, minutes: 720 }, camera: { position: [1, 2, 3], target: [0, 0, 0] } };
  it("opens a version 1 file with no object roles", () => {
    const s = migrate({ ...base, schemaVersion: 1, layerRoles: { A: "context" } });
    expect(s.objectRoles).toBeUndefined();
    expect(s.layerRoles).toEqual({ A: "context" });
  });
  it("keeps valid object roles and drops invalid entries", () => {
    const s = migrate({ ...base, schemaVersion: 2, objectRoles: { A: { 0: "context", 3: "analysis", x: "context", 1: "bad" }, B: {}, C: 5 } });
    expect(s.objectRoles).toEqual({ A: { 0: "context", 3: "analysis" } });
  });
  it("keeps the object counts saved with the roles", () => {
    const s = migrate({ ...base, schemaVersion: 2, objectRoles: { A: { 0: "context" } }, objectCounts: { A: 14, B: -1, C: 2.5, D: "x" } });
    expect(s.objectCounts).toEqual({ A: 14 });
  });
  it("round-trips through the file", () => {
    const st = { ...state(), objectRoles: { Building: { 2: "context" as const, 5: "context" as const } } };
    const back = readShams(writeShams(st, new Uint8Array([1]), null));
    expect(back.state.objectRoles).toEqual(st.objectRoles);
  });
});

describe("schema 3: groups, glass marks, import options", () => {
  const base = { site: { lat: 33, lon: 44, tz: 3 }, moment: { month: 3, day: 21, minutes: 720 }, camera: { position: [1, 2, 3], target: [0, 0, 0] } };
  it("is the current version", () => expect(SCHEMA_VERSION).toBe(4));
  it("a version 2 file still opens, with its roles and no groups", () => {
    const s = migrate({ ...base, schemaVersion: 2, objectRoles: { A: { 0: "context" } }, objectCounts: { A: 3 } });
    expect(s.objectRoles).toEqual({ A: { 0: "context" } });
    expect(s.objectCounts).toEqual({ A: 3 });
    expect(s.objectGroups).toBeUndefined();
    expect(s.groupHintDismissed).toBeUndefined();
  });
  it("keeps valid groups and drops broken ones", () => {
    const s = migrate({ ...base, schemaVersion: 3, objectGroups: [[["A", 0], ["A", 1], ["B", 2]], [["A", 3]], [["A", -1], ["A", 1.5], "x"], "y"], groupHintDismissed: true });
    expect(s.objectGroups).toEqual([[["A", 0], ["A", 1], ["B", 2]]]);
    expect(s.groupHintDismissed).toBe(true);
  });
  it("round-trips groups and import options through the file", () => {
    const st = { ...state(), objectGroups: [[["L", 0], ["L", 4]]] as [string, number][][], importOptions: { ifcIncludeServices: true }, objectGlass: { L: { 3: true, 5: false } }, glassTransmits: true };
    const back = readShams(writeShams(st, new Uint8Array([1]), null));
    expect(back.state.objectGlass).toEqual({ L: { 3: true, 5: false } });
    expect(back.state.glassTransmits).toBe(true);
    expect(migrate({ ...base, schemaVersion: 3, objectGlass: { A: { 0: true, 1: "yes", x: false }, B: 4 } }).objectGlass).toEqual({ A: { 0: true } });
    expect(back.state.objectGroups).toEqual(st.objectGroups);
    expect(back.state.importOptions).toEqual({ ifcIncludeServices: true });
  });
});

describe("analysis settings and model hash (optional fields on schema v3)", () => {
  const settings = () => ({
    radiationSettings: {
      preset: "custom" as const, month: 3, custom: { startMonth: 11, startDay: 15, endMonth: 2, endDay: 10, startHour: 8, endHour: 17 },
      density: 2 as const, cellSize: 0.75, ground: false, reflectance: 0.35, output: "average" as const, part: "direct" as const,
    },
    sunHoursSettings: {
      preset: "custom" as const, custom: { startMonth: 4, startDay: 1, endMonth: 9, endDay: 30, startHour: 6, endHour: 18 },
      timestep: 2 as const, cellSize: 1.5, ground: false,
    },
    modelSha256: "a".repeat(64),
  });
  it("round-trips radiation, sun-hours settings and the model hash", () => {
    const s = { ...state(), ...settings() };
    expect(readShams(writeShams(s, model, png)).state).toEqual(s);
  });
  it("opens v1, v2 and v3 files without analysis settings", () => {
    expect(SCHEMA_VERSION).toBe(4);
    for (const v of [1, 2, 3]) {
      const json = { ...state(), schemaVersion: v, appVersion: "0.0.1" };
      const bytes = zipSync({ "project.json": strToU8(JSON.stringify(json)), "model/house.obj": model });
      const r = readShams(bytes).state;
      expect(r.radiationSettings).toBeUndefined();
      expect(r.sunHoursSettings).toBeUndefined();
      expect(r.modelSha256).toBeUndefined();
      expect(r.name).toBe("Courtyard house");
    }
  });
  it("repairs out-of-range or wrong-typed settings instead of failing", () => {
    const bad = { ...state(), schemaVersion: 3, radiationSettings: { preset: "nope", month: 99, density: 7, reflectance: 5, cellSize: -1, output: 3, custom: { startDay: 99, endHour: -4 } }, sunHoursSettings: { timestep: 5, preset: 1 }, modelSha256: "xyz" };
    const m = migrate(bad);
    expect(m.radiationSettings).toMatchObject({ preset: "year", month: 12, density: 1, reflectance: 1, cellSize: 0, output: "total" });
    expect(m.radiationSettings!.custom).toMatchObject({ startDay: 31, endHour: 0 });
    expect(m.sunHoursSettings).toMatchObject({ preset: "dec21", timestep: 4 });
    expect(m.modelSha256).toBeUndefined();
  });
  it("validates the saved legend range", () => {
    const m = migrate({ ...state(), schemaVersion: 4, sunHoursSettings: { legendRange: { mode: "fixed", min: 1, max: 9, steps: 5 } }, radiationSettings: { legendRange: { mode: "fixed", min: 9, max: 1 } } });
    expect(m.sunHoursSettings?.legendRange).toEqual({ mode: "fixed", min: 1, max: 9, steps: 5 });
    expect(m.radiationSettings?.legendRange).toBeUndefined();
  });
  it("keeps the hot-season preset", () => {
    const m = migrate({ ...state(), schemaVersion: 4, radiationSettings: { preset: "hotSeason" }, sunHoursSettings: { preset: "hotSeason" } });
    expect(m.radiationSettings).toMatchObject({ preset: "hotSeason" });
    expect(m.sunHoursSettings).toMatchObject({ preset: "hotSeason" });
  });
});

describe(".noor zip in workers (no UI freeze on big models)", () => {
  it("async write and read give the same project as the sync ones", async () => {
    const model = new Uint8Array(200_000).map((_, i) => (i * 7) & 255);
    const comps = [{ name: "a.mtl", bytes: strToU8("newmtl a\n") }];
    // The app passes the opened File (a Blob); Uint8Array works too.
    const bytes = await writeShamsAsync(state(), new Blob([model]), new Uint8Array([9, 9]), comps.map((c) => ({ name: c.name, data: new Blob([c.bytes]) })));
    const a = await readShamsAsync(bytes);
    const b = readShams(writeShams(state(), model, new Uint8Array([9, 9]), comps));
    expect(a.state).toEqual(b.state);
    expect(Array.from(new Uint8Array(await a.model!.arrayBuffer()))).toEqual(Array.from(model));
    expect(a.companions.map((c) => c.name)).toEqual(["a.mtl"]);
    expect(await a.companions[0].data.text()).toBe("newmtl a\n");
    expect(Array.from(a.thumbnail!)).toEqual([9, 9]);
    const c = readShams(await writeShamsAsync(state(), model, null, comps.map((x) => ({ name: x.name, data: x.bytes }))));
    expect(Array.from(c.modelBytes!)).toEqual(Array.from(model));
    expect(readShams(bytes).state).toEqual(b.state); // readable by the sync reader too
    await expect(readShamsAsync(new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(ShamsFileError);
  });
});

describe("combined model hash in projects", () => {
  it("is saved when present and absent from older files", () => {
    const s = { ...state(), modelSha256: "a".repeat(64), modelSha256Combined: "b".repeat(64) };
    const back = readShams(writeShams(s, new Uint8Array([1]), null)).state;
    expect(back.modelSha256).toBe("a".repeat(64));
    expect(back.modelSha256Combined).toBe("b".repeat(64));
    expect(readShams(writeShams(state(), new Uint8Array([1]), null)).state.modelSha256Combined).toBeUndefined();
  });
});
