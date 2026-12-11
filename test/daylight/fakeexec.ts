/**
 * A fake Radiance runner for the panel tests: answers the requests of runPointInTime and runAnnual
 * with synthetic numbers of the right size, and records what it was asked. Fills are done with
 * copyWithin doubling (memcpy speed), so making 20 000 sensors' worth of matrices costs the test's
 * main thread almost nothing, and the measured event-loop delay is the panel's own.
 */
import type { RadExec, RadExecRequest, RadExecResult } from "../../src/daylight/run";

export interface FakeExecOptions {
  /** Number of suns (hours with sun) in the fake year. */
  suns?: number;
  /** Illuminance factor per sensor: RGB value of rtrace is a + b * x. */
  rtrace?: (x: number, y: number, z: number) => number;
  /** Rays with -oL (floor screen, window sides): distance from the ray start (x, y, z) along (dx, dy, dz) to the first surface; Infinity = sky. Default 3 m everywhere. */
  ceiling?: (x: number, y: number, z: number, dx: number, dy: number, dz: number) => number;
  /** Coefficient of every sun in rcontrib's sun answer (default 0: no direct sun). */
  sun?: number;
  /** Delay per request (ms), to let cancel and progress be exercised. */
  delayMs?: number;
  /** Coefficient of every sky patch in rcontrib's answer (default 100: about 1 960 lx in the daylight hours). */
  dc?: number;
  /** Fails this program with a message (exit code 1). */
  failOn?: string;
  /** Called with every request before it is answered (tests use it to disturb a run). */
  onCall?: (req: RadExecRequest) => void;
  /** Serialises every request to JSON on the calling thread and answers in a later task, as the desktop IPC does; records the largest request. */
  ipc?: boolean;
}

/** A Float32Array of `n` values made by repeating `pattern`. */
function pattern(n: number, pat: number[]): Float32Array {
  const a = new Float32Array(n);
  if (!pat.length) return a;
  const k = Math.min(pat.length, n);
  for (let i = 0; i < k; i++) a[i] = pat[i];
  for (let filled = k; filled < n; filled *= 2) a.copyWithin(filled, 0, Math.min(filled, n - filled));
  return a;
}

/** A patch-major sky matrix (146 patches x 8760 hours x RGB) with light in the daylight hours (6:00 to 17:59) only. */
function skyMatrix(v: number): Float32Array {
  const row = new Float32Array(8760 * 3);
  for (let h = 0; h < 8760; h++) if (h % 24 >= 6 && h % 24 < 18) row.fill(v, 3 * h, 3 * h + 3);
  const a = new Float32Array(146 * row.length);
  a.set(row);
  for (let filled = row.length; filled < a.length; filled *= 2) a.copyWithin(filled, 0, Math.min(filled, a.length - filled));
  return a;
}

const bytes = (a: Float32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

export type FakeExec = RadExec & {
  calls: RadExecRequest[];
  /** Job ids passed to cleanup, in order. */
  cleaned: string[];
  /** Job folders that exist now (made by a request, removed by keep: false or cleanup), as the engine runner keeps them. */
  folders: Set<string>;
  /** With `ipc`: the longest request JSON (characters) and the longest time to make it (ms). */
  maxJson: number;
  maxJsonMs: number;
};

export function fakeRadExec(o: FakeExecOptions = {}): FakeExec {
  const suns = o.suns ?? 120;
  // Suns on hours 7..17 of evenly spread days.
  const minutes: number[] = [];
  for (let k = 0; k < suns; k++) minutes.push(Math.floor((k * 365) / suns) * 1440 + (7 + (k % 11)) * 60 + 30);
  const sunsTxt = minutes.map((m) => `solar${m}`).join("\n") + "\n";
  const sunsRad = minutes.map((m) => `void light solar${m} 0 0 3 1000 1000 1000\nsolar${m} source sun${m} 0 0 4 0 0 1 0.533`).join("\n") + "\n";
  const exec = (async (req: RadExecRequest, opts: { signal?: AbortSignal }): Promise<RadExecResult> => {
    exec.calls.push(req);
    o.onCall?.(req);
    if (o.ipc) {
      const t0 = performance.now();
      const n = JSON.stringify(req).length;
      exec.maxJsonMs = Math.max(exec.maxJsonMs, performance.now() - t0);
      exec.maxJson = Math.max(exec.maxJson, n);
    }
    exec.folders.add(req.jobId);
    // The desktop IPC answers in a later task (an event), never in the same microtask run.
    if (o.ipc) await new Promise((r) => setTimeout(r, 0));
    try { return await answer(req, opts); } finally { if (!req.keep) exec.folders.delete(req.jobId); }
  }) as FakeExec;
  const answer = async (req: RadExecRequest, opts: { signal?: AbortSignal }): Promise<RadExecResult> => {
    if (opts.signal?.aborted) throw Object.assign(new Error("cancelled"), { name: "AbortError" });
    if (o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
    if (opts.signal?.aborted) throw Object.assign(new Error("cancelled"), { name: "AbortError" });
    const ok = (r: Partial<RadExecResult> = {}): RadExecResult => ({ code: 0, stdout: "", stderr: "", files: [], ...r });
    if (o.failOn && o.failOn === req.program) return { code: 1, stdout: "", stderr: `${req.program}: fake failure`, files: [] };
    if (!req.program) return ok(); // writes files only
    const sensors = () => (req.stdin ?? "").split("\n").filter(Boolean).map((l) => l.trim().split(/\s+/).map(Number));
    switch (req.program) {
      case "gensky": case "gendaylit": return ok({ stdout: "# fake sky\n", files: [] });
      case "oconv": return ok();
      case "rtrace": {
        if ((req.args ?? []).includes("-oL")) {
          const c = o.ceiling ?? (() => 3);
          const text = sensors().map((p) => { const d = c(p[0], p[1], p[2], p[3], p[4], p[5]); return Number.isFinite(d) ? String(d) : "1.000000e+10"; }).join("\n") + "\n";
          return ok({ files: [{ name: req.stdoutFile ?? "floor.txt", text }] });
        }
        const f = o.rtrace ?? (() => 0.03);
        const text = sensors().map((p) => { const v = f(p[0], p[1], p[2]); return `${v} ${v} ${v}`; }).join("\n") + "\n";
        return ok({ files: [{ name: "illum.txt", text }] });
      }
      case "gendaymtx": {
        const a = req.args ?? [];
        if (a.includes("-D")) return ok({ files: (req.read ?? []).map((name) => ({ name, text: name === "suns.txt" ? sunsTxt : sunsRad })) });
        // Sky matrix: patch-major 146 x 8760 x 3; daylight hours carry light (the hours of the suns' days).
        return ok({ files: [{ name: req.readBinary![0], bytes: bytes(skyMatrix(a.includes("-d") ? 0.00025 : 0.001)) }] });
      }
      case "rcontrib": {
        const n = sensors().length;
        const a = req.args ?? [];
        const per = a.includes("-M") ? minutes.length : 146;
        const grey = pattern(n * per * 3, [o.dc ?? 100, o.dc ?? 100, o.dc ?? 100]);
        if (a.includes("-M")) grey.fill(o.sun ?? 0);
        return ok({ files: [{ name: req.readBinary![0], bytes: bytes(grey) }] });
      }
    }
    return { code: 127, stdout: "", stderr: `fake: unknown program ${req.program}`, files: [] };
  };
  exec.calls = [];
  exec.cleaned = [];
  exec.folders = new Set();
  exec.maxJson = 0;
  exec.maxJsonMs = 0;
  exec.cleanup = async (jobId: string) => { exec.cleaned.push(jobId); exec.folders.delete(jobId); };
  return exec;
}
