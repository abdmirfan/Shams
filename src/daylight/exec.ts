/**
 * Host adapter: where the daylight panel gets its Radiance runner (a RadExec, run.ts).
 *
 * In the desktop app the runner is the engine runner (src/engines/runner.ts): every job runs in the
 * ASCII engine folder, shares the machine's CPU/RAM budget with other engine runs, is cancelled with
 * its whole process tree, and is removed by engineCleanup. Tests and tools set their own runner with
 * setRadianceExec (a fake or Radiance built from source); it wins over the engine. In the browser
 * there is none and the panel says "Radiance engine not available in this build".
 *
 * How RadExec requests map onto the engine runner:
 * - a request without a program only writes files: each goes through writeEngineFile (raw binary IPC
 *   in 16 MB parts), so scene pieces never travel as JSON strings;
 * - binary outputs (readBinary: sky matrices, daylight coefficients; up to tens of MB) are read with
 *   readEngineFile after the program ends, not as base64 in the result: the step runs with keep: true
 *   and, when the caller did not ask to keep the job, the folder is removed after the read;
 * - text outputs (read) come back in the result as before.
 */
import { isTauri } from "../project/storage";
import { engineCleanup, readEngineFile, runEngine, writeEngineFile, type EngineDemand } from "../engines/runner";
import type { RadExec, RadExecRequest, RadExecResult } from "./run";

let injected: RadExec | null = null;

/** Sets (or with null removes) the runner the panel uses; wins over the engine runner. */
export function setRadianceExec(exec: RadExec | null) {
  injected = exec;
}

/** Host functions the adapter uses (the engine runner in the app; replaced in tests). */
export interface EngineHostFns {
  runEngine: typeof runEngine;
  writeEngineFile: typeof writeEngineFile;
  readEngineFile: typeof readEngineFile;
  engineCleanup: typeof engineCleanup;
}

const encoder = new TextEncoder();

/**
 * Share of the machine a Radiance program asks for. The Windows Radiance programs are single-threaded
 * (rtrace/rcontrib -n is not used), so every program takes one thread; rcontrib and rtrace hold the
 * octree and, for rcontrib, one accumulator per sky patch and sensor, so they ask for more memory.
 */
export function radianceDemand(program: string): EngineDemand {
  if (program === "rcontrib" || program === "rtrace") return { threads: 1, memMb: 1024 };
  if (program === "gendaymtx" || program === "oconv") return { threads: 1, memMb: 512 };
  return { threads: 1, memMb: 256 };
}

/** A RadExec on the engine runner (exported for tests with fake host functions). */
export function engineRadExec(host: EngineHostFns): RadExec {
  const exec = (async (req: RadExecRequest, opts: { signal?: AbortSignal; onProgress?: (line: string) => void }): Promise<RadExecResult> => {
    if (!req.program) {
      // Write-only request: the files go straight into the (kept) job folder.
      for (const f of req.files ?? []) await host.writeEngineFile("radiance", req.jobId, f.name, encoder.encode(f.text), { signal: opts.signal });
      return { code: 0, stdout: "", stderr: "", files: [] };
    }
    const binary = req.readBinary ?? [];
    const r = await host.runEngine({
      engine: "radiance", jobId: req.jobId, program: req.program, args: req.args, files: req.files,
      stdin: req.stdin, stdoutFile: req.stdoutFile, read: req.read,
      // Binary outputs are read from the folder afterwards, so the folder must outlive the step.
      keep: req.keep || binary.length > 0,
      demand: radianceDemand(req.program),
    }, { signal: opts.signal, onProgress: opts.onProgress });
    const files: RadExecResult["files"] = r.files.map((f) => ({ ...f }));
    try {
      if (r.code === 0) for (const name of binary) files.push({ name, bytes: await host.readEngineFile(req.jobId, name, { signal: opts.signal }) });
    } finally {
      // The caller did not want the job kept: remove the folder the binary read needed.
      if (!req.keep && binary.length > 0) await host.engineCleanup(req.jobId).catch(() => undefined);
    }
    return { code: r.code, stdout: r.stdout, stderr: r.stderr, files };
  }) as RadExec;
  exec.cleanup = (jobId) => host.engineCleanup(jobId);
  return exec;
}

let engineExec: RadExec | null = null;

/** The runner to use now, or null when this build has none. Looked up on every call. */
export function getRadianceExec(): RadExec | null {
  if (injected) return injected;
  if (!isTauri()) return null;
  return (engineExec ??= engineRadExec({ runEngine, writeEngineFile, readEngineFile, engineCleanup }));
}

export const radianceAvailable = (): boolean => getRadianceExec() !== null;
