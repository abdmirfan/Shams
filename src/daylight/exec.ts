/**
 * Host adapter: where the daylight panel gets its Radiance runner (a RadExec, run.ts).
 *
 * The desktop engine will expose `runEngine` (same request and result shape as RadExec) and
 * `cleanupEngine(jobId)` (RadExec.cleanup: removes the job folder, the Rust `radiance_cleanup`); until it
 * lands on main the adapter looks for `window.__noorEngine.runEngine` and otherwise for a runner set
 * with setRadianceExec (tests and tools set a fake or the node runner). With neither, the panel says
 * "Radiance engine not available in this build" and disables Run.
 */
import type { RadExec, RadExecRequest, RadExecResult } from "./run";

type RunFn = (req: RadExecRequest, opts: { signal?: AbortSignal; onProgress?: (line: string) => void }) => Promise<RadExecResult>;
interface EngineHost { runEngine?: RunFn; cleanupEngine?: (jobId: string) => Promise<void> }

let injected: RadExec | null = null;

/** Sets (or with null removes) the runner the panel uses; wins over the engine on `window`. */
export function setRadianceExec(exec: RadExec | null) {
  injected = exec;
}

/** The runner to use now, or null when this build has none. Looked up on every call, so a late engine is found. */
export function getRadianceExec(): RadExec | null {
  if (injected) return injected;
  const engine = (globalThis as { __noorEngine?: EngineHost }).__noorEngine;
  const run = engine?.runEngine;
  if (typeof run !== "function") return null;
  const exec = ((req, opts) => run.call(engine, req, opts)) as RadExec;
  // An engine without cleanupEngine still removes a folder on a request with keep false (the last step of a
  // finished run); cancelled and failed runs then leave theirs behind.
  exec.cleanup = async (jobId) => { if (typeof engine?.cleanupEngine === "function") await engine.cleanupEngine.call(engine, jobId); };
  return exec;
}

export const radianceAvailable = (): boolean => getRadianceExec() !== null;
