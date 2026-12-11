// Power-cut survival study on real EnergyPlus (opt-in: NOOR_EPLUS=<path to the energyplus binary>;
// skipped otherwise, so normal runs never need it). A two-room single-storey box with windows
// (makeRooms, as the engines tests build rooms), the default built-in Baghdad climate file, the
// default study (hottest 7 days, a daily cut from 12:00 for 6 h, part-year run) and the baseline.
//
// Outside Tauri there is no engine runner: the IDF is written with the engines team's writeIdf
// (as tools/engines/bestest does), EnergyPlus runs in a temporary folder, and eplusout.eso is read
// here into the same SeriesFile that the runner's noor-series.bin holds, then buildResult
// (src/energy/read-results.ts) makes the EnergyResult. Two extra hourly outputs are appended to the
// IDF for the checks only (ideal-loads outdoor air and the availability schedule's value).
//
//   NOOR_EPLUS=/tmp/claude-0/eplus-pack/energyplus npx vitest run test/architect-powercut-eplus.test.ts
// Set NOOR_EPLUS_OUT=<dir> to keep the run folders.
import { execFile } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { simulatePowerCut, type PowerCutDeps } from "../src/architect/powercut/run";
import { defaultSettings, hottestPeriod, sliceWindow } from "../src/architect/powercut/scenario";
import { parseEpw } from "../src/climate/epw";
import { writeIdf } from "../src/energy/idf";
import { buildResult, type RawSeries, type SeriesFile } from "../src/energy/read-results";
import type { EnergyRun, EnergyRunInput } from "../src/energy/run";
import { makeRooms, type RoomSourceObject } from "../src/energy/rooms";
import { libraryThermal } from "../src/energy/thermal";
import type { Vec3 } from "../src/energy/model";

const EP = process.env.NOOR_EPLUS;
const RELEASES = JSON.parse(readFileSync(join(__dirname, "..", "data/epw/releases.json"), "utf8")) as { default: string };
const EPW_PATH = join(__dirname, "..", `data/epw/${RELEASES.default}/IRQ_Baghdad_ERA5-Shams_${RELEASES.default}.epw`);

function box(id: string, a: Vec3, b: Vec3, kind: RoomSourceObject["kind"] = "room"): RoomSourceObject {
  const [x0, y0, z0] = a, [x1, y1, z1] = b;
  const v: Vec3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const positions = new Float32Array(quads.flatMap(([p, q, r, s]) => [p, q, r, p, r, s]).flatMap((i) => v[i]));
  return { id, name: id, layer: id, positions, index: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i), kind };
}

/** Hourly series of eplusout.eso (the run period's environment), as the runner's SeriesFile. */
export function readEso(text: string): SeriesFile {
  const lines = text.split(/\r?\n/);
  const dict = new Map<number, { key: string; name: string; units: string }>();
  let i = 0;
  for (; i < lines.length && !lines[i].startsWith("End of Data Dictionary"); i++) {
    const m = /^(\d+),1,([^,]*),([^[]+?)\s*\[([^\]]*)\]\s*!Hourly/.exec(lines[i]);
    if (m && Number(m[1]) > 6) dict.set(Number(m[1]), { key: m[2], name: m[3].trim(), units: m[4] });
  }
  const values = new Map<number, number[]>([...dict.keys()].map((k) => [k, []]));
  let environment = "", hours = 0;
  for (i++; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith("End of Data")) break;
    const c = l.indexOf(",");
    const id = Number(l.slice(0, c));
    if (id === 1) { environment = l.split(",")[1]; hours = 0; for (const v of values.values()) v.length = 0; }
    else if (id === 2) hours++;
    else values.get(id)?.push(Number(l.slice(c + 1)));
  }
  const series: RawSeries[] = [...dict].map(([id, d]) => ({ ...d, source: "eso", values: Float32Array.from(values.get(id)!) }));
  for (const s of series) if (s.values.length !== hours) throw new Error(`${s.name} for ${s.key}: ${s.values.length} values, ${hours} hours`);
  return { environment, hours, series };
}

const exec = promisify(execFile);
const EXTRA = ["Zone Ideal Loads Outdoor Air Standard Density Volume Flow Rate", "Schedule Value"].map((v) => `Output:Variable,*,${v},Hourly;\n`).join("");

describe.skipIf(!EP)("power-cut study on real EnergyPlus (NOOR_EPLUS)", () => {
  it("default study, Baghdad, two rooms with windows: physics and availability check out", async () => {
    const epwText = readFileSync(EPW_PATH, "utf8");
    const epw = parseEpw(epwText);
    const rooms = makeRooms({
      objects: [
        box("Living", [0, 0, 0], [5, 4, 3]), box("Bedroom", [5, 0, 0], [10, 4, 3]),
        box("g-living-s", [1, -0.05, 0.8], [3.5, 0.05, 2.2], "glass"),
        box("g-bed-s", [6, -0.05, 0.8], [8.5, 0.05, 2.2], "glass"),
        box("g-bed-w", [9.95, 1, 0.8], [10.05, 3, 2.2], "glass"),
      ],
      northDeg: 0,
    });
    expect(rooms.issues).toEqual([]);
    const outRoot = process.env.NOOR_EPLUS_OUT ?? mkdtempSync(join(tmpdir(), "noor-powercut-"));
    const raw: Record<string, SeriesFile> = {};
    const engine = async (input: EnergyRunInput): Promise<EnergyRun> => {
      const label = input.options.availability ? "scenario" : "baseline";
      const dir = join(outRoot, label);
      mkdirSync(dir, { recursive: true });
      const out = writeIdf(input);
      writeFileSync(join(dir, "in.idf"), out.idf + "\n" + EXTRA);
      for (const f of out.files) writeFileSync(join(dir, f.name), f.text);
      writeFileSync(join(dir, "weather.epw"), input.epwText);
      const t0 = Date.now();
      await exec(EP!, ["-w", "weather.epw", "in.idf"], { cwd: dir, maxBuffer: 64 << 20 });
      const seconds = (Date.now() - t0) / 1000;
      const err = readFileSync(join(dir, "eplusout.err"), "utf8");
      expect(err).toMatch(/EnergyPlus Completed Successfully/);
      expect(err).not.toMatch(/\*\* Severe/);
      const series = readEso(readFileSync(join(dir, "eplusout.eso"), "utf8"));
      raw[label] = series;
      const version = /EnergyPlus, Version ([\d.]+)/.exec(err)?.[1] ?? "?";
      const result = buildResult({
        model: input.model, options: input.options, series, envelope: [], err,
        stamp: { modelSha: input.model.source.modelSha, climateRelease: input.climateRelease, materialsLibrary: input.model.source.materialsLibrary, engine: "energyplus", engineVersion: version, engineSha256: "unpinned", noorVersion: "test", inputSha: "test" },
      });
      console.log(`${label}: EnergyPlus ${version}, ${series.hours} hours simulated in ${seconds.toFixed(1)} s`);
      return { result, notes: out.notes, cached: false, seconds };
    };
    const deps: PowerCutDeps = {
      rooms: async () => rooms,
      modelSha: () => "0".repeat(64),
      northDeg: () => 0,
      weatherText: async () => epwText,
      climateRelease: () => RELEASES.default,
      engine: engine as never,
      thermal: () => libraryThermal(),
    };
    const s = defaultSettings();
    const r = await simulatePowerCut(s, deps, { signal: new AbortController().signal });

    // The window: the hottest 7 days of the file; 21 days simulated (7 + 14 lead-in).
    const hp = hottestPeriod(epw.dryBulb, 7);
    expect(r.window).toMatchObject({ start: hp.startDay * 24, hours: 168 });
    expect(raw.scenario.hours).toBe(21 * 24);
    expect(r.cuts).toHaveLength(7);

    const fmt = (x: number | null) => (x === null ? "-" : x.toFixed(2));
    const lines = [`Window: day ${hp.startDay + 1} (${hp.meanC.toFixed(1)} °C mean outdoor); outdoor ${Math.min(...r.outdoor.subarray(1)).toFixed(1)}-${Math.max(...r.outdoor.subarray(1)).toFixed(1)} °C`];
    for (const m of r.metrics) {
      const b = r.baseMetrics!.get(m.roomId)!;
      lines.push(`${m.name}: peak ${m.peak.toFixed(2)} °C (offset ${m.peakAt} h), baseline peak ${b.peak.toFixed(2)} °C; ` +
        m.byThreshold.map((t) => `>${t.threshold}: ${t.hoursAbove} h, ${t.degreeHours.toFixed(1)} K·h, time ${fmt(t.hoursToCross)} h${t.alreadyAbove ? " (already above)" : ""} (cut ${t.cutIndex})`).join("; "));
    }
    console.log(lines.join("\n"));

    // EnergyPlus's outdoor series lines up with the file's hours (index i = the hour i to i + 1).
    const fileW = sliceWindow(epw.dryBulb, r.window).subarray(1);
    const md = r.outdoor.subarray(1).reduce((m, v, i) => m + Math.abs(v - fileW[i]), 0) / 168;
    console.log(`mean |EnergyPlus outdoor - file| over the window: ${md.toFixed(2)} K`);
    expect(md).toBeLessThan(0.6);
    // Outdoors: a Baghdad heatwave week.
    const out = r.outdoor.subarray(1);
    expect(Math.max(...out)).toBeGreaterThan(42);
    expect(Math.max(...out)).toBeLessThan(52);

    const cool = (label: string, room: string) => {
      const s = raw[label].series.find((x) => x.key.toUpperCase() === `${room}_IDEAL_LOADS`.toUpperCase() && x.name === "Zone Ideal Loads Zone Total Cooling Energy")!;
      return sliceWindow(placed(s.values), r.window);
    };
    const oa = (label: string, room: string) => {
      const s = raw[label].series.find((x) => x.key.toUpperCase() === `${room}_IDEAL_LOADS`.toUpperCase() && x.name === "Zone Ideal Loads Outdoor Air Standard Density Volume Flow Rate");
      return s ? sliceWindow(placed(s.values), r.window) : null;
    };
    const sched = raw.scenario.series.find((x) => x.key.toUpperCase() === "HVAC_AVAILABILITY" && x.name === "Schedule Value")!;
    const schedW = sliceWindow(placed(sched.values), r.window);
    // Series of the run period placed in the year (as buildResult does).
    function placed(v: Float32Array) { const y = new Float32Array(8760).fill(NaN); y.set(v, (hp.startDay - 14) * 24); return y; }

    const off = new Uint8Array(168);
    for (const c of r.cuts) off.fill(1, c.from, c.to);
    // EnergyPlus's own availability schedule value: 0 exactly in the cut hours (12:00-18:00 each day).
    for (let o = 0; o < 168; o++) expect(schedW[o + 1], `schedule at offset ${o}`).toBe(off[o] ? 0 : 1);
    for (const m of r.metrics) {
      const room = rooms.rooms.find((x) => x.id === m.roomId)!;
      const c = cool("scenario", room.id), a = oa("scenario", room.id);
      const t = r.scenario.get(m.roomId)!, b = r.baseline!.get(m.roomId)!;
      for (let o = 0; o < 168; o++) {
        if (off[o]) {
          // The ideal loads are off during the cut: no cooling, no mechanical outdoor air.
          expect(c[o + 1], `${m.name} cooling at offset ${o}`).toBe(0);
          if (a) expect(a[o + 1], `${m.name} outdoor air at offset ${o}`).toBe(0);
        }
      }
      // Each day: the temperature rises through the cut and falls back when the AC returns.
      for (const k of r.cuts) {
        expect(t[k.to], `${m.name} end of cut ${k.from}`).toBeGreaterThan(t[k.from + 1] + 1);
        if (k.to < 168) expect(t[k.to + 1 + 1], `${m.name} after cut ${k.from}`).toBeLessThan(t[k.to] - 1);
        // The first hour back: cooling is large (the stored heat is removed at once).
        if (k.to < 168) expect(c[k.to + 1]).toBeGreaterThan(c[k.from]);
      }
      // The baseline holds the air at the apartment's 24.4 °C cooling set point (operative is higher:
      // hot walls and roof radiate); the cut is clearly hotter.
      const air = raw.baseline.series.find((x) => x.key.toUpperCase() === room.id.toUpperCase() && x.name === "Zone Mean Air Temperature")!;
      const airW = sliceWindow(placed(air.values), r.window).subarray(1);
      expect(Math.max(...airW)).toBeLessThan(24.4 + 0.3);
      expect(Math.max(...b.subarray(1))).toBeLessThan(32);
      expect(m.peak).toBeGreaterThan(r.baseMetrics!.get(m.roomId)!.peak + 3);
      if (a) console.log(`${m.name}: ideal-loads outdoor air in the hour before the first cut ${(a[r.cuts[0].from] * 1000).toFixed(1)} L/s, during cuts 0`);
      const hourly = [...Array(36).keys()].map((o) => `${o}:${t[o + 1].toFixed(1)}/${(c[o + 1] / 3.6e6).toFixed(2)}`).join(" ");
      console.log(`${m.name} first 36 h (offset:operative °C/cooling kWh): ${hourly}`);
    }
    if (!process.env.NOOR_EPLUS_OUT) rmSync(outRoot, { recursive: true, force: true });
  }, 600_000);

  it("a leap-year (actual-year) climate file: a period after 29 February still lines up (N10)", async () => {
    // The default file with 29 February inserted (a copy of 28 February) and the leap-year flag set.
    const lines = readFileSync(EPW_PATH, "utf8").split(/\r?\n/);
    const head = lines.findIndex((l) => /^\d{4},2,28,1,/.test(l));
    const feb28 = lines.slice(head, head + 24).map((l) => l.replace(/^(\d{4}),2,28,/, "$1,2,29,"));
    lines.splice(head + 24, 0, ...feb28);
    const epwText = lines.map((l) => l.replace(/^HOLIDAYS\/DAYLIGHT SAVINGS,No,/, "HOLIDAYS/DAYLIGHT SAVINGS,Yes,")).join("\n");
    expect(epwText.split("\n").filter((l) => /^\d{4},/.test(l))).toHaveLength(8784);
    const rooms = makeRooms({ objects: [box("Living", [0, 0, 0], [5, 4, 3]), box("g", [1, -0.05, 0.8], [3.5, 0.05, 2.2], "glass")], northDeg: 0 });
    const dir = mkdtempSync(join(tmpdir(), "noor-powercut-leap-"));
    let hours = 0;
    const engine = async (input: EnergyRunInput): Promise<EnergyRun> => {
      const out = writeIdf(input);
      writeFileSync(join(dir, "in.idf"), out.idf);
      for (const f of out.files) writeFileSync(join(dir, f.name), f.text);
      writeFileSync(join(dir, "weather.epw"), input.epwText);
      await exec(EP!, ["-w", "weather.epw", "in.idf"], { cwd: dir, maxBuffer: 64 << 20 });
      const err = readFileSync(join(dir, "eplusout.err"), "utf8");
      expect(err).toMatch(/EnergyPlus Completed Successfully/);
      const series = readEso(readFileSync(join(dir, "eplusout.eso"), "utf8"));
      hours = series.hours;
      const result = buildResult({ model: input.model, options: input.options, series, envelope: [], err,
        stamp: { modelSha: "0", climateRelease: "leap", materialsLibrary: "", engine: "energyplus", engineVersion: "25.2", engineSha256: "unpinned", noorVersion: "test", inputSha: "test" } });
      return { result, notes: out.notes, cached: false, seconds: 0 };
    };
    // 1-7 March, so the 14 lead-in days include 29 February of the weather file.
    const s = { ...defaultSettings(), window: "date" as const, month: 3, day: 1, days: 7, baseline: false };
    const r = await simulatePowerCut(s, {
      rooms: async () => rooms, modelSha: () => "0".repeat(64), northDeg: () => 0, weatherText: async () => epwText,
      climateRelease: () => "leap", engine: engine as never, thermal: () => libraryThermal(),
    }, { signal: new AbortController().signal });
    // EnergyPlus (RunPeriod without a year) skips the weather file's 29 February: 21 days, as asked.
    expect(hours).toBe(21 * 24);
    // The outdoor temperature EnergyPlus reports lines up with the file's own 1-7 March: the mean
    // difference is smallest with no shift (EnergyPlus interpolates the weather between hours, so the
    // hourly values differ a little), and a day or an hour of shift is clearly worse.
    const epw = parseEpw(epwText);
    const meanDiff = (sh: number) => {
      const fw = sliceWindow(epw.dryBulb, { start: r.window.start + sh, hours: r.window.hours }).subarray(1);
      return r.outdoor.subarray(1).reduce((m, v, i) => m + Math.abs(v - fw[i]), 0) / r.window.hours;
    };
    const d = Object.fromEntries([-24, -1, 0, 1, 24].map((sh) => [sh, meanDiff(sh)]));
    console.log(`leap-year file: ${hours} hours simulated; mean |EnergyPlus outdoor - file| by shift (h): ${JSON.stringify(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, +v.toFixed(2)])))}`);
    expect(d[0]).toBeLessThan(0.6);
    for (const sh of [-24, -1, 1, 24]) expect(d[0]).toBeLessThan(d[sh]);
    rmSync(dir, { recursive: true, force: true });
  }, 600_000);
});
