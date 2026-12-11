/**
 * The job the future-climate worker runs (worker.ts) and the in-place fallback of client.ts.
 * It loads the delta file itself, so the 1.1 MB JSON never reaches the UI thread.
 */
import type { DeltaFile } from "./cmip6";
import { computeFuture, hasCity, type FutureResult } from "./compute";
import type { FutureSettings } from "./settings";

export interface FutureJob { baseText: string | null; siteId: string; settings: FutureSettings }
export type FutureOutcome = { status: "ok"; result: FutureResult } | { status: "unknownCity" } | { status: "noBase" };

let deltaP: Promise<DeltaFile> | null = null;
const loadDeltas = () => (deltaP ??= import("../../../data/future/cmip6-deltas.json").then((m) => m.default as unknown as DeltaFile));

export async function runFutureJob(job: FutureJob, file?: DeltaFile): Promise<FutureOutcome> {
  const f = file ?? (await loadDeltas());
  if (!hasCity(f, job.siteId)) return { status: "unknownCity" };
  if (job.baseText == null) return { status: "noBase" };
  return { status: "ok", result: computeFuture(job.baseText, f, job.siteId, job.settings) };
}
