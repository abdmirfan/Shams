/**
 * One power-cut study, end to end: climate file -> study window and cuts ->
 * energy model (src/energy/assemble.ts) -> EnergyPlus run with the AC
 * availability of the cuts (and optionally a baseline with the AC always
 * available) -> per-room metrics.
 *
 * EnergyPlus simulates only the study window and the 14 days before it
 * (RunOptions.runPeriod), not the whole year. The engine runs out of process
 * (src/energy/run.ts through the engine runner, which writes the IDF in a
 * worker; reading the results back is the engines team's code). The work done
 * here on the UI thread is one EPW parse and a few hundred hours per room, and
 * yields between rooms. Each room keeps only a copy of its window (plus the
 * hour before), so the engine's whole-year buffers are freed after the run.
 * Everything the app gives comes in through PowerCutDeps, so tests run it with
 * a fake engine.
 */
import { parseEpw, epwLabel } from "../../climate/epw";
import { buildEnergyModel, DEFAULT_CONSTRUCTION_SETS, DEFAULT_PROGRAMS } from "../../energy/assemble";
import type { ThermalData } from "../../energy/idf";
import type { EnergyRoom, EnergyShade } from "../../energy/model";
import type { EnergyRun, EnergyRunInput } from "../../energy/run";
import type { RunOptions } from "../../energy/results";
import type { RunEngineOptions } from "../../engines/runner";
import { roomMetrics, worstRoom, type RoomMetrics } from "./metrics";
import { buildAvailability, cutsFor, dateOf, LEAD_IN_DAYS, runPeriodOf, sliceWindow, studyWindow, type Cut, type PowerCutSettings, type StudyWindow, EPLUS_TERRAIN } from "./scenario";

export type Stage = "rooms" | "climate" | "model" | "scenario" | "baseline" | "results";

/** The rooms of the model as the room store gives them (RoomSnapshot), with its version if any. */
export interface RoomsInput {
  rooms: readonly EnergyRoom[];
  shades: readonly EnergyShade[];
  version?: number;
}

export interface PowerCutDeps {
  rooms(signal: AbortSignal): Promise<RoomsInput>;
  /** SHA-256 of the imported model (result stamp). */
  modelSha(): string;
  /** Degrees CCW from +Y to true north. */
  northDeg(): number;
  /** The project's climate file as every engine uses it (a future file when the project uses one). */
  weatherText(): Promise<string>;
  /** Its release for the stamp, e.g. "2026.2b" (and the future file's label). */
  climateRelease(): string;
  /** runEnergyPlus (src/energy/run.ts), or a fake in tests. */
  engine(input: EnergyRunInput, opts: RunEngineOptions): Promise<EnergyRun>;
  /** Thermal data from the material library (libraryThermal()), or a stub in tests. */
  thermal(): ThermalData & { defaulted?(): string[] };
}

export interface PowerCutResult {
  settings: PowerCutSettings;
  window: StudyWindow & { hottestMeanC?: number; shiftedFromDay?: number };
  cuts: Cut[];
  rooms: { id: string; name: string }[];
  /** Operative temperature by room id: window slices (scenario.ts sliceWindow, the hour before first). */
  scenario: Map<string, Float32Array>;
  baseline: Map<string, Float32Array> | null;
  /** Outdoor dry-bulb, window slice. */
  outdoor: Float32Array;
  metrics: RoomMetrics[];
  baseMetrics: Map<string, RoomMetrics> | null;
  worst: number;
  /** Rooms the engine gave no series for (names). */
  missing: string[];
  notes: string[];
  climateLabel: string;
  engineVersion: string;
  roomsVersion?: number;
}

export const PROGRAM_IDS = DEFAULT_PROGRAMS.map((p) => p.id);
export const CONSTRUCTION_SET_IDS = DEFAULT_CONSTRUCTION_SETS.map((c) => c.id);

const abortError = () => new DOMException("Cancelled.", "AbortError");
const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * "Continuing Simulation at 07/15 for ..." -> fraction done (EnergyPlus progress lines) of a run
 * that simulates days `first` to `last` (0-364; default the whole year), or null.
 */
export function progressOfLine(line: string, first = 0, last = 364): number | null {
  const m = /Simulation at (\d{2})\/(\d{2})/.exec(line);
  if (!m) return null;
  const month = Number(m[1]), day = Number(m[2]);
  if (!(month >= 1 && month <= 12)) return null;
  const starts = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  return Math.min(1, Math.max(0, (starts[month - 1] + day - 1 - first) / (last - first + 1)));
}

export async function simulatePowerCut(
  s: PowerCutSettings,
  deps: PowerCutDeps,
  opts: { signal: AbortSignal; onStage?(stage: Stage, fraction: number | null): void },
): Promise<PowerCutResult> {
  const { signal } = opts;
  const stage = (st: Stage, f: number | null) => { if (signal.aborted) throw abortError(); opts.onStage?.(st, f); };

  stage("rooms", 0);
  const input = await deps.rooms(signal);
  if (!input.rooms.length) throw new NoRoomsError();
  const modelSha = deps.modelSha();

  stage("climate", 0.02);
  const epwText = await deps.weatherText();
  const epw = parseEpw(epwText);
  const window = studyWindow(s, epw.dryBulb);
  const cuts = cutsFor(s, window.hours);
  const runPeriod = runPeriodOf(window);
  const firstDay = Math.max(0, runPeriod.startDay - LEAD_IN_DAYS), lastDay = runPeriod.startDay + runPeriod.days - 1;

  stage("model", 0.04);
  const built = buildEnergyModel(input, { northDeg: deps.northDeg(), modelSha, programId: s.programId, constructionSetId: s.constructionSetId });
  const thermal = deps.thermal();
  const site = { name: epw.location.city || "Site", latitude: epw.location.lat, longitude: epw.location.lon, timeZone: epw.location.tz, elevation: epw.location.elevation };
  const common = { model: built.model, thermal, site, epwText, climateRelease: deps.climateRelease(), terrain: EPLUS_TERRAIN[s.terrain] };
  const free = s.pattern === "freeRunning";
  const scenarioOptions: RunOptions = free ? { mode: "free-running", runPeriod } : { mode: "ideal-loads", availability: buildAvailability(window, cuts), runPeriod };

  // Progress (and so the "time left" estimate) is reported only once it measures something. The
  // first EnergyPlus run spends a long, unmeasured time on start-up, shading and warm-up days, and
  // its day lines come only at month starts; a fixed 5 % during that time made the estimate
  // elapsed × 19 (laptop check: "about 29 min left" for a 5 min study). So the first run reports
  // no fraction until a day line past its first day; a later run starts at the measured share.
  let measured = false;
  const runOne = async (st: Stage, options: RunOptions, from: number, to: number) => {
    stage(st, measured ? from : null);
    const out = await deps.engine({ ...common, options }, {
      signal,
      onProgress: (line) => {
        const f = progressOfLine(line, firstDay, lastDay);
        if (f === null || signal.aborted || (!measured && !(f > 0))) return;
        opts.onStage?.(st, from + (to - from) * f);
      },
    });
    measured = true;
    return out;
  };
  // Each run is reduced to its window slices at once; the run itself (whole-year buffers) is not kept.
  const byId = (r: EnergyRun) => new Map(r.result.zones.map((z) => [z.roomId, sliceWindow(z.operativeTemp, window)]));
  const kept = (r: EnergyRun) => ({ temps: byId(r), notes: r.notes, warnings: r.result.warnings.slice(0, 20), engineVersion: r.result.stamp.engineVersion, outdoor: r.result.outdoor?.dryBulb as Float32Array | undefined });
  const scen = kept(await runOne("scenario", scenarioOptions, 0.05, s.baseline ? 0.5 : 0.95));
  const outdoorRun = scen.outdoor?.length === 8760 ? sliceWindow(scen.outdoor, window) : null;
  scen.outdoor = undefined;
  const base = s.baseline ? kept(await runOne("baseline", { mode: "ideal-loads", runPeriod }, 0.5, 0.95)) : null;

  stage("results", 0.96);
  const scenario = scen.temps;
  const baseline = base?.temps ?? null;
  // Rooms the cut does not change: not air-conditioned, or a program without set points (left free-running).
  const noAc = (r: (typeof built.model.rooms)[number]) => !free && (!r.conditioned || !built.model.programs.find((p) => p.id === r.programId)?.setpoint);
  const rooms = built.model.rooms.map((r) => ({ id: r.id, name: r.name, noAc: noAc(r) }));
  const metrics: RoomMetrics[] = [];
  const baseMetrics = baseline ? new Map<string, RoomMetrics>() : null;
  const missing: string[] = [];
  const shown: { id: string; name: string }[] = [];
  for (let i = 0; i < rooms.length; i++) {
    if (i && i % 20 === 0) { await yieldNow(); if (signal.aborted) throw abortError(); }
    const r = rooms[i];
    const t = scenario.get(r.id);
    if (!t) { missing.push(r.name); continue; }
    shown.push({ id: r.id, name: r.name });
    metrics.push(roomMetrics(r.id, r.name, t, window.hours, cuts, s.thresholds, r.noAc));
    const b = baseline?.get(r.id);
    if (b) baseMetrics!.set(r.id, roomMetrics(r.id, r.name, b, window.hours, cuts, s.thresholds, r.noAc));
  }
  const ymd = (d: number) => { const x = dateOf(d); return `${x.day}/${x.month}`; };
  const notes = [
    ...(window.shiftedFromDay !== undefined ? [`The period asked for (from ${ymd(window.shiftedFromDay)}) would run past 31 December; it starts on ${ymd(window.start / 24)} instead.`] : []),
    `EnergyPlus simulated day ${firstDay + 1} to day ${lastDay + 1} of the climate year (the study period and up to ${LEAD_IN_DAYS} days before it${free ? ", all without AC" : ", those days with the AC as usual"}).`,
    ...built.notes, ...scen.notes, ...(base?.notes ?? []), ...(thermal.defaulted?.() ?? []).map((d) => `Default surface property used: ${d}`), ...scen.warnings,
  ];
  return {
    settings: structuredClone(s), window, cuts, rooms: shown, scenario, baseline,
    // EnergyPlus's own outdoor series when it covers the window, else the climate file's.
    outdoor: outdoorRun && outdoorRun.subarray(1).every(Number.isFinite) ? outdoorRun : sliceWindow(epw.dryBulb, window),
    metrics, baseMetrics, worst: worstRoom(metrics), missing, notes: [...new Set(notes)],
    climateLabel: epwLabel(epw), engineVersion: scen.engineVersion, roomsVersion: input.version,
  };
}

export class NoRoomsError extends Error {
  constructor() { super("There are no rooms to simulate."); this.name = "NoRoomsError"; }
}
