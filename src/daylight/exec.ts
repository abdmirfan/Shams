/**
 * Host adapter: where the daylight panel gets its Radiance runner (a RadExec, run.ts).
 *
 * The desktop engine will expose `runEngine` (same request and result shape as RadExec); until it
 * lands on main the adapter looks for `window.__noorEngine.runEngine` and otherwise for a runner set
 * with setRadianceExec (tests and tools set a fake or the node runner). With neither, the panel says
 * "Radiance engine not available in this build" and disables Run.
 */
import type { RadExec } from "./run";

interface EngineHost { runEngine?: RadExec }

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
  return typeof run === "function" ? (req, opts) => run.call(engine, req, opts) : null;
}

export const radianceAvailable = (): boolean => getRadianceExec() !== null;
