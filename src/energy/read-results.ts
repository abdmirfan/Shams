/**
 * EnergyPlus results into Noor's EnergyResult (results.ts). The runner turns
 * eplusout.eso and eplusout.mtr into one binary file, noor-series.bin
 * (noor-engines/src/eso.rs): a JSON header and Float32 series. Here the
 * series are matched to rooms, windows and meters by the names idf.ts wrote
 * (EnergyPlus reports names in upper case), converted to kWh / Wh, and
 * summarised.
 */
import { roomFloorArea, type EnergyModel } from "./model";
import { runningMeanOutdoor } from "./comfort-inputs";
import { safeName } from "./idf";
import { deliveredVariables } from "./hvac";
import { runPeriodDays, type EndUseTotal, type EnergyResult, type ResultStamp, type RunOptions, type SurfaceSummary, type WindowSeries, type ZoneSeries } from "./results";

export interface RawSeries { key: string; name: string; units: string; source: "eso" | "mtr"; values: Float32Array }
export interface SeriesFile { environment: string; hours: number; series: RawSeries[] }

/** Reads noor-series.bin. */
export function decodeSeries(bytes: Uint8Array): SeriesFile {
  const magic = new TextDecoder().decode(bytes.subarray(0, 8));
  if (magic !== "NOORSER1") throw new Error("not a Noor series file");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hl = dv.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + hl))) as { environment: string; hours: number; series: Omit<RawSeries, "values">[] };
  const start = 12 + hl;
  const n = header.hours;
  if (bytes.byteLength !== start + header.series.length * n * 4) throw new Error("series file has the wrong length");
  // One aligned copy, then views into it (the input may not be 4-byte aligned).
  const data = new Float32Array(bytes.slice(start).buffer);
  return { environment: header.environment, hours: n, series: header.series.map((s, i) => ({ ...s, values: data.subarray(i * n, (i + 1) * n) })) };
}

const J_PER_KWH = 3.6e6;

/** EnergyPlus warnings and severe errors from eplusout.err, one line each (with their first detail line). */
export function errWarnings(err: string): string[] {
  const out: string[] = [];
  const lines = err.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*\*\* (Warning|Severe|\s*Fatal)\s*\*\* (.*)$/.exec(lines[i]);
    if (!m) continue;
    const detail = /^\s*\*\*\s+~~~\s+\*\* (.*)$/.exec(lines[i + 1] ?? "");
    out.push(`${m[1].trim()}: ${m[2].trim()}${detail ? ` (${detail[1].trim()})` : ""}`);
  }
  return out;
}

export interface BuildInput {
  model: EnergyModel;
  options: RunOptions;
  series: SeriesFile;
  stamp: ResultStamp;
  envelope: SurfaceSummary[];
  err: string;
}

export function buildResult({ model, options, series, stamp, envelope, err }: BuildInput): EnergyResult {
  // A part-year run: its hours are placed at their place in the year, NaN elsewhere; totals count only the window.
  const period = runPeriodDays(options.runPeriod);
  const simulated = (period.last - period.first + 1) * 24;
  if (series.hours !== simulated) throw new Error(`expected ${simulated} hourly values, got ${series.hours}`);
  const w0 = period.windowStart * 24, w1 = period.windowEnd * 24;
  const placed = new Map<Float32Array, Float32Array>();
  const place = (v: Float32Array) => {
    if (simulated === 8760) return v;
    let out = placed.get(v);
    if (!out) { out = new Float32Array(8760).fill(NaN); out.set(v, period.first * 24); placed.set(v, out); }
    return out;
  };
  // Totals and peaks over the window only (the lead-in days are for the building's thermal state).
  const sum = (v: Float32Array) => { let t = 0; for (let i = w0; i < w1; i++) t += v[i]; return t; };
  // One index of the output series (a linear search per lookup was quadratic in rooms x windows).
  const index = new Map<string, Float32Array>();
  const meters = new Map<string, Float32Array>();
  for (const s of series.series) {
    if (s.source === "mtr") { if (!meters.has(s.name)) meters.set(s.name, s.values); continue; }
    const k = `${s.key.toUpperCase()}\n${s.name}`;
    if (!index.has(k)) index.set(k, s.values);
  }
  const find = (key: string, name: string) => {
    const v = index.get(`${key.toUpperCase()}\n${name}`);
    return v && place(v);
  };
  const need = (key: string, name: string) => {
    const v = find(key, name);
    if (!v) throw new Error(`EnergyPlus output missing: ${name} for ${key}`);
    return v;
  };
  const meter = (name: string) => { const v = meters.get(name); return v && place(v); };
  // Plain loops: Float32Array.from with a map function is an order of magnitude slower.
  const scale = (v: Float32Array, k: number) => { const o = new Float32Array(v.length); for (let i = 0; i < v.length; i++) o[i] = v[i] * k; return o; };
  const conditioned = options.mode !== "free-running";
  // Sum of hourly series; an empty list (no heater) gives zeros, a missing series makes the whole sum missing.
  const sumOf = (vs: (Float32Array | undefined)[]): Float32Array | undefined => {
    if (vs.some((v) => !v)) return undefined;
    const o = new Float32Array(8760);
    for (const v of vs as Float32Array[]) for (let i = 0; i < o.length; i++) o[i] += v[i];
    return o;
  };
  const wanted = options.hourlyRooms ? new Set(options.hourlyRooms) : null;

  const zones: ZoneSeries[] = [];
  const peakH = new Float64Array(8760), peakC = new Float64Array(8760);
  // Facility unmet time per hour: the largest not-met fraction of any conditioned room (EnergyPlus's
  // "Time Setpoint Not Met" counts the same way), only while the system may run (power cuts excluded).
  const unmetH = new Float32Array(8760), unmetC = new Float32Array(8760);
  for (const r of model.rooms) {
    const z: ZoneSeries = { roomId: r.id, airTemp: need(r.id, "Zone Mean Air Temperature"), operativeTemp: need(r.id, "Zone Operative Temperature"), relativeHumidity: need(r.id, "Zone Air Relative Humidity") };
    // Heat delivered to the room: by the ideal system, or by the room's real unit (run mode "hvac").
    let h: Float32Array | undefined, c: Float32Array | undefined;
    if (conditioned && options.mode === "hvac") {
      const sys = (model.hvacSystems ?? []).find((x) => x.id === r.hvacSystemId);
      if (r.conditioned && sys) {
        const d = deliveredVariables(sys, safeName(r.id));
        h = sumOf(d.heating.map(([k, v]) => find(k, v)));
        c = sumOf(d.cooling.map(([k, v]) => find(k, v)));
        // No heater: zero heat delivered, NaN outside the run period like every other series.
        if (!d.heating.length && c) { const z = new Float32Array(c.length); for (let i = 0; i < z.length; i++) z[i] = Number.isNaN(c[i]) ? NaN : 0; h = z; }
      }
    } else if (conditioned) {
      h = find(`${r.id}_ideal_loads`, "Zone Ideal Loads Zone Total Heating Energy");
      c = find(`${r.id}_ideal_loads`, "Zone Ideal Loads Zone Total Cooling Energy");
    }
    if (h && c) {
      // Per room as simulated; the building totals count the zone multiplier.
      z.heatingLoad = scale(h, 1 / J_PER_KWH);
      z.coolingLoad = scale(c, 1 / J_PER_KWH);
      for (let i = w0; i < w1; i++) { peakH[i] += (h[i] * r.multiplier) / J_PER_KWH; peakC[i] += (c[i] * r.multiplier) / J_PER_KWH; }
      const nh = find(r.id, "Zone Heating Setpoint Not Met Time"), nc = find(r.id, "Zone Cooling Setpoint Not Met Time");
      for (let i = w0; i < w1; i++) {
        if (options.availability && !options.availability[i]) continue;
        if (nh) unmetH[i] = Math.max(unmetH[i], nh[i]);
        if (nc) unmetC[i] = Math.max(unmetC[i], nc[i]);
      }
    }
    if (!wanted || wanted.has(r.id)) zones.push(z);
  }

  const net = (g: Float32Array, l: Float32Array) => { const o = new Float32Array(g.length); for (let i = 0; i < g.length; i++) o[i] = (g[i] - l[i]) / 3600; return o; };
  const windows: WindowSeries[] = [];
  for (const r of model.rooms) for (const f of r.faces) for (const a of f.apertures) {
    const t = find(a.id, "Surface Window Transmitted Solar Radiation Energy");
    const g = find(a.id, "Surface Window Heat Gain Energy"), l = find(a.id, "Surface Window Heat Loss Energy");
    if (!t || !g || !l) continue;
    windows.push({ apertureId: a.id, roomId: r.id, transmittedSolar: scale(t, 1 / 3600), netHeatGain: net(g, l) });
  }

  const endUses: EndUseTotal[] = [];
  const total = (v: Float32Array | undefined) => (v ? sum(v) / J_PER_KWH : 0);
  const add = (endUse: EndUseTotal["endUse"], carrier: EndUseTotal["carrier"], v: Float32Array | undefined) => { const a = total(v); if (a > 0) endUses.push({ endUse, carrier, annual: a }); };
  add("interiorLighting", "electricity", meter("InteriorLights:Electricity"));
  add("interiorEquipment", "electricity", meter("InteriorEquipment:Electricity"));
  if (options.mode === "hvac") {
    // Real systems: electricity bought for heating, cooling and fans.
    add("heating", "electricity", meter("Heating:Electricity"));
    add("cooling", "electricity", meter("Cooling:Electricity"));
    add("fans", "electricity", meter("Fans:Electricity"));
  } else if (conditioned) {
    // Ideal loads report delivered heat on the district meters: loads, not fuel.
    add("heating", "districtHeating", meter("DistrictHeatingWater:Facility"));
    add("cooling", "districtCooling", meter("DistrictCooling:Facility"));
  }
  const hvacPeak = () => {
    const e = options.mode === "hvac" ? meter("Electricity:HVAC") : undefined;
    if (!e) return {};
    let m = 0;
    for (let i = w0; i < w1; i++) m = Math.max(m, e[i] / J_PER_KWH);
    return { hvacElectricity: m };
  };
  // Evaporative coolers' water (m³ per hour on the meter), over the window. The Cooling:Water meter holds every
  // water-using cooling component; today only the coolers use water (a later system that does must split it out).
  const waterMeter = options.mode === "hvac" ? meter("Cooling:Water") : undefined;
  let water: EnergyResult["water"];
  if (waterMeter) { let t = 0; for (let i = w0; i < w1; i++) t += waterMeter[i]; water = { evaporativeCoolers: t }; }
  const floorArea = model.rooms.reduce((s, r) => s + roomFloorArea(r) * r.multiplier, 0);
  const conditionedArea = model.rooms.filter((r) => r.conditioned).reduce((s, r) => s + roomFloorArea(r) * r.multiplier, 0);
  const annual = endUses.reduce((s, e) => s + e.annual, 0);
  const dryBulb = need("Environment", "Site Outdoor Air Drybulb Temperature");
  return {
    stamp, options, conditionedArea, floorArea, zones,
    outdoor: { dryBulb, runningMean: place(runningMeanOutdoor(dryBulb.subarray(period.first * 24, (period.last + 1) * 24))) },
    endUses,
    eui: annual / (conditionedArea || floorArea || 1),
    peaks: { heating: peakH.reduce((m, x) => Math.max(m, x), 0), cooling: peakC.reduce((m, x) => Math.max(m, x), 0), ...hvacPeak() },
    ...(water ? { water } : {}),
    unmetHours: { heating: unmetH.reduce((s, x) => s + x, 0), cooling: unmetC.reduce((s, x) => s + x, 0) },
    envelope, windows,
    warnings: errWarnings(err),
  };
}
