/**
 * Cross-ventilation in the analysis workers (src/analysis/worker-core.ts CALLS): ventSetup keeps the
 * run's flow setup, weather and hour masks in the worker; ventChunk runs the year of some rooms.
 */
import type { Block } from "./airflow";
import { ventPrepare, ventRoomYear, type VentPrep, type VentRoom, type VentRoomResult, type VentSettings, type VentWeather } from "./annual";

let cache: { key: number; prep: VentPrep } | null = null;

export interface VentSetupMessage { key: number; block: Block; weather: VentWeather; settings: VentSettings }

export const ventWorkerCalls = {
  ventSetup: (a: VentSetupMessage) => { cache = { key: a.key, prep: ventPrepare(a.block, a.weather, a.settings) }; return true; },
  ventChunk: (a: { key: number; rooms: VentRoom[] }): VentRoomResult[] => {
    if (!cache || cache.key !== a.key) throw new Error("ventChunk: run setup not in this worker");
    return a.rooms.map((r) => ventRoomYear(cache!.prep, r));
  },
  /** Drops the run's setup; with a key, only that run's (a later run may already have set up). */
  ventRelease: (a?: { key?: number }) => { if (a?.key === undefined || cache?.key === a.key) cache = null; return true; },
};
