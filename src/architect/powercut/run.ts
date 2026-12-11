/**
 * One power-cut study, end to end: climate file -> study window and cuts ->
 * energy model (src/energy/assemble.ts) -> EnergyPlus run with the AC
 * availability of the cuts (and optionally a baseline with the AC always
 * available) -> per-room metrics.
 *
 * The engine runs out of process (src/energy/run.ts through the engine
 * runner); the work done here on the UI thread is small (one EPW parse, a few
 * hundred hours per room) and yields between rooms. Everything the app gives
 * comes in through PowerCutDeps, so tests run it with a fake engine.
 */
import { parseEpw, epwLabel } from "../../climate/epw";
import { buildEnergyModel, DEFAULT_CONSTRUCTION_SETS, DEFAULT_PROGRAMS } from "../../energy/assemble";
import { envelopeSummary, type ThermalData } from "../../energy/idf";
import type { EnergyRoom, EnergyShade } from "../../energy/model";
import type { EnergyRun, EnergyRunInput } from "../../energy/run";
import type { RunOptions } from "../../energy/results";
import type { RunEngineOptions } from "../../engines/runner";
import { roomMetrics, worstRoom, type RoomMetrics } from "./metrics";
import { buildAvailability, cutsFor, studyWindow, type Cut, type PowerCutSettings, type StudyWindow } from "./scenario";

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
  window: StudyWindow & { hottestMeanC?: number };
  cuts: Cut[];
  rooms: { id: string; name: string }[];
  scenario: Map<string, Float32Array>;
  baseline: Map<string, Float32Array> | null;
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

/** "Continuing Simulation at 07/15 for ..." -> fraction of the year done (EnergyPlus progress lines), or null. */
export function progressOfLine(line: string): number | null {
  const m = /Simulation at (\d{2})\/(\d{2})/.exec(line);
  if (!m) return null;
  const month = Number(m[1]), day = Number(m[2]);
  if (!(month >= 1 && month <= 12)) return null;
  const starts = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  return Math.min(1, (starts[month - 1] + day - 1) / 365);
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

  stage("model", 0.04);
  const built = buildEnergyModel(input, { northDeg: deps.northDeg(), modelSha, programId: s.programId, constructionSetId: s.constructionSetId });
  const thermal = deps.thermal();
  const envelope = envelopeSummary(built.model, thermal);
  const site = { name: epw.location.city || "Site", latitude: epw.location.lat, longitude: epw.location.lon, timeZone: epw.location.tz, elevation: epw.location.elevation };
  const common = { model: built.model, thermal, site, epwText, climateRelease: deps.climateRelease(), envelope };
  const free = s.pattern === "freeRunning";
  const scenarioOptions: RunOptions = free ? { mode: "free-running" } : { mode: "ideal-loads", availability: buildAvailability(window, cuts) };

  const runOne = async (st: Stage, options: RunOptions, from: number, to: number) => {
    stage(st, from);
    return deps.engine({ ...common, options }, {
      signal,
      onProgress: (line) => { const f = progressOfLine(line); if (f !== null && !signal.aborted) opts.onStage?.(st, from + (to - from) * f); },
    });
  };
  const scen = await runOne("scenario", scenarioOptions, 0.05, s.baseline ? 0.5 : 0.95);
  const base = s.baseline ? await runOne("baseline", { mode: "ideal-loads" }, 0.5, 0.95) : null;

  stage("results", 0.96);
  const byId = (r: EnergyRun | null) => (r ? new Map(r.result.zones.map((z) => [z.roomId, z.operativeTemp])) : null);
  const scenario = byId(scen)!;
  const baseline = byId(base);
  const rooms = built.model.rooms.map((r) => ({ id: r.id, name: r.name }));
  const metrics: RoomMetrics[] = [];
  const baseMetrics = baseline ? new Map<string, RoomMetrics>() : null;
  const missing: string[] = [];
  const shown: { id: string; name: string }[] = [];
  for (let i = 0; i < rooms.length; i++) {
    if (i && i % 20 === 0) { await yieldNow(); if (signal.aborted) throw abortError(); }
    const r = rooms[i];
    const t = scenario.get(r.id);
    if (!t) { missing.push(r.name); continue; }
    shown.push(r);
    metrics.push(roomMetrics(r.id, r.name, t, window, cuts, s.thresholds));
    const b = baseline?.get(r.id);
    if (b) baseMetrics!.set(r.id, roomMetrics(r.id, r.name, b, window, cuts, s.thresholds));
  }
  const notes = [...built.notes, ...scen.notes, ...(base?.notes ?? []), ...(thermal.defaulted?.() ?? []).map((d) => `Default surface property used: ${d}`), ...scen.result.warnings.slice(0, 20)];
  return {
    settings: structuredClone(s), window, cuts, rooms: shown, scenario, baseline, outdoor: scen.result.outdoor?.dryBulb?.length === 8760 ? scen.result.outdoor.dryBulb : epw.dryBulb,
    metrics, baseMetrics, worst: worstRoom(metrics), missing, notes: [...new Set(notes)],
    climateLabel: epwLabel(epw), engineVersion: scen.result.stamp.engineVersion, roomsVersion: input.version,
  };
}

export class NoRoomsError extends Error {
  constructor() { super("There are no rooms to simulate."); this.name = "NoRoomsError"; }
}
