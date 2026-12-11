/**
 * The engine runner (desktop app only): runs one program of a bundled
 * engine (Radiance, EnergyPlus, later OpenStudio, OpenFOAM, URBANopt,
 * OpenDSS, OpenModelica) through the Rust commands in src-tauri/src/engines.rs
 * and the noor-engines crate.
 *
 * What the runner guarantees, for every engine:
 * - jobs run in an ASCII-only folder (Settings, or a default such as D:\Shams\app\work\jobs\<job>), never under
 *   %TEMP% (Arabic Windows user names break the engines there);
 * - one CPU/RAM budget for all runs: a run may wait its turn ("queued");
 * - cancel kills the program and everything it started;
 * - the computer stays awake while a run is going;
 * - every result carries a stamp: engine, version and the pack's SHA-256
 *   ("unpinned" for development builds);
 * - with `cache: true`, an identical earlier run (same pinned pack, program,
 *   arguments and inputs) returns its stored outputs (`cached: true`).
 */
import { isTauri } from "../project/storage";

export type EngineId = "radiance" | "energyplus";

export interface EngineDemand {
  /** CPU threads the run uses (EnergyPlus: 1). */
  threads: number;
  /** Peak memory estimate, MB. */
  memMb: number;
  /** Needs the whole machine (CFD). */
  exclusive?: boolean;
}

export type EngineFile = { name: string; text: string } | { name: string; bytes: Uint8Array };

export interface EngineRequest {
  engine: EngineId;
  /** Letters, digits, '-' and '_': the job's folder. */
  jobId: string;
  program: string;
  args?: string[];
  /** Files written into the job folder first. */
  files?: EngineFile[];
  stdin?: string;
  /** stdout goes to this file in the job folder instead of `stdout`. */
  stdoutFile?: string;
  /** Text files read back afterwards. */
  read?: string[];
  /** Binary files read back afterwards (result `bytes`). */
  readBinary?: string[];
  /** Keep the job folder for a following program in the same job (then call engineCleanup). */
  keep?: boolean;
  /** Return an identical earlier run's outputs (pinned packs only). */
  cache?: boolean;
  /** Share of the machine; default 1 thread, 512 MB. */
  demand?: EngineDemand;
  /** A specific engine version, e.g. to re-run an old project exactly. */
  version?: string;
  /**
   * Post-processing after a successful run. "eso" (EnergyPlus): the hourly
   * results become `noor-series.bin` (read it with readBinary; decode with
   * decodeSeries in src/energy/read-results.ts).
   */
  post?: "eso";
}

export interface EngineStamp {
  engine: EngineId;
  version: string;
  /** SHA-256 of the engine pack's manifest, or "unpinned". */
  sha256: string;
}

export interface EngineResult {
  code: number | null;
  stdout: string;
  stderr: string;
  files: { name: string; text?: string; bytes?: Uint8Array }[];
  seconds: number;
  cached: boolean;
  stamp: EngineStamp;
}

export interface EnginePack {
  engine: EngineId;
  dir: string;
  version: string;
  sha256: string;
  programs: string[];
}

export interface EngineInfo {
  engine: EngineId;
  name: string;
  available: boolean;
  error: string | null;
  pack: EnginePack | null;
}

export interface EngineStatus {
  /** The engine root, e.g. "D:\\Shams\\app\\work"; null with `error` when no ASCII folder could be used. */
  root: string | null;
  /** True when the user chose the folder in Settings (else a default). */
  chosen: boolean;
  error: string | null;
  usage: { total: { threads: number; memMb: number }; used: { threads: number; memMb: number }; running: number; queued: number } | null;
}

export type EngineProgress =
  | { kind: "queued"; position: number }
  | { kind: "started" }
  | { kind: "line"; line: string };

export interface RunEngineOptions {
  signal?: AbortSignal;
  /** Progress lines from the program (stderr), at most ~10 a second. */
  onProgress?: (line: string) => void;
  /** Every runner event, including waiting for other runs. */
  onEvent?: (e: EngineProgress) => void;
}

let jobSeq = 0;
/** A fresh job id. */
export const newEngineJobId = (prefix = "job") => `${prefix}-${Date.now().toString(36)}-${(jobSeq++).toString(36)}`;

/** Runner state; null in the browser. */
export async function engineStatus(): Promise<EngineStatus | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<EngineStatus>("engine_status").catch(() => null);
}

/** What is installed for one engine; null in the browser. */
export async function engineInfo(engine: EngineId): Promise<EngineInfo | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<EngineInfo>("engine_info", { engine }).catch((e) => ({ engine, name: engine, available: false, error: String(e), pack: null }));
}

/**
 * Goes back to the default folder for engine runs (Settings, "Use default"). The page never names
 * a folder itself: pickEngineRoot opens the system folder dialog in the app. Rejects while runs are
 * going on. Resolves to the folder now in use.
 */
export async function setEngineRoot(path: null): Promise<string> {
  if (!isTauri()) throw new Error("Engine runs need the desktop app");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("engine_set_root", { path });
}

/**
 * Opens the system folder dialog (in the app, not the page) and makes the picked folder the one for
 * engine runs. It must be a full local path, ASCII-only, without spaces, at most 64 characters, not a
 * drive's root; it is created and tested first. Resolves to the folder now in use, or null when the
 * dialog was cancelled; rejects with the reason the folder cannot be used, or while runs are going on.
 */
export async function pickEngineRoot(title: string): Promise<string | null> {
  if (!isTauri()) throw new Error("Engine runs need the desktop app");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string | null>("engine_pick_root", { title });
}

/** Part size for writeEngineFile / readEngineFile (raw binary IPC, no base64). */
export const ENGINE_PART = 16 << 20;

/**
 * Writes a big input file into a job's folder before its run, in parts
 * (a scene of a 2 GB model never becomes one string). The file is checked
 * like any input when the job runs; the job counts as kept until
 * engineCleanup (or a run with keep: false) removes it.
 */
export async function writeEngineFile(engine: EngineId, jobId: string, name: string, data: Uint8Array | Blob, opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<void> {
  if (!isTauri()) throw new Error("Simulation engines need the desktop app");
  const { invoke } = await import("@tauri-apps/api/core");
  const total = data instanceof Blob ? data.size : data.byteLength;
  let offset = 0;
  do {
    if (opts.signal?.aborted) throw abortError();
    const end = Math.min(total, offset + ENGINE_PART);
    const part = data instanceof Blob ? new Uint8Array(await data.slice(offset, end).arrayBuffer()) : data.subarray(offset, end);
    await invoke("engine_write", part, { headers: { "noor-engine": engine, "noor-job": jobId, "noor-name": name, "noor-offset": String(offset) } });
    offset = end;
    opts.onProgress?.(offset, total);
  } while (offset < total);
}

/** Reads a file a kept job left in its folder, in raw binary parts. */
export async function readEngineFile(jobId: string, name: string, opts: { signal?: AbortSignal } = {}): Promise<Uint8Array> {
  if (!isTauri()) throw new Error("Simulation engines need the desktop app");
  const { invoke } = await import("@tauri-apps/api/core");
  const size = await invoke<number>("engine_file_size", { jobId, name });
  const out = new Uint8Array(size);
  for (let offset = 0; offset < size; offset += ENGINE_PART) {
    if (opts.signal?.aborted) throw abortError();
    const part = await invoke<ArrayBuffer>("engine_read", { jobId, name, offset, length: Math.min(ENGINE_PART, size - offset) });
    out.set(new Uint8Array(part), offset);
  }
  return out;
}

/**
 * Starts kept job `newJobId` from copies of `names` in kept job `jobId`, so
 * several steps can run at once (one job per sensor chunk against one frozen
 * octree). Octrees oconv made in `jobId` stay trusted in the copy. Clean up
 * every job, parent and copies, with engineCleanup.
 */
export async function forkEngineJob(jobId: string, newJobId: string, names: string[]): Promise<void> {
  if (!isTauri()) throw new Error("Simulation engines need the desktop app");
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("engine_fork", { jobId, newJobId, names });
}

export async function engineCleanup(jobId: string): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("engine_cleanup", { jobId });
}

/** Base64 without building one huge string of char codes per call (chunked). */
export function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The request as the Rust command takes it. */
export function wireRequest(req: EngineRequest) {
  return {
    ...req,
    files: req.files?.map((f) => ("bytes" in f ? { name: f.name, base64: toBase64(f.bytes) } : { name: f.name, text: f.text })),
  };
}

/**
 * Runs one engine program. Rejects with Error("cancelled") (name
 * AbortError) when the signal aborts, with the program's stderr tail when it
 * fails, and in the browser, where there are no engines.
 */
export async function runEngine(req: EngineRequest, opts: RunEngineOptions = {}): Promise<EngineResult> {
  if (!isTauri()) throw new Error("Simulation engines need the desktop app");
  // Set by an abort at any moment, also while the imports below are still loading.
  let cancelled = !!opts.signal?.aborted;
  let invoked = false;
  let cancelSent = false;
  let invokeFn: typeof import("@tauri-apps/api/core").invoke | null = null;
  const sendCancel = () => {
    // The Rust side keeps a cancel that arrives before the run registers, so sending right after invoke is safe.
    if (invoked && invokeFn && !cancelSent) { cancelSent = true; void invokeFn("engine_cancel", { jobId: req.jobId }); }
  };
  const onAbort = () => { cancelled = true; sendCancel(); };
  opts.signal?.addEventListener("abort", onAbort);
  let unlisten: (() => void) | null = null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const { listen } = await import("@tauri-apps/api/event");
    invokeFn = invoke;
    if (opts.onProgress || opts.onEvent) {
      unlisten = await listen<{ jobId: string; kind: EngineProgress["kind"]; position?: number; line?: string }>("engine-progress", (e) => {
        const p = e.payload;
        if (p.jobId !== req.jobId) return;
        if (p.kind === "line" && p.line !== undefined) { opts.onProgress?.(p.line); opts.onEvent?.({ kind: "line", line: p.line }); }
        else if (p.kind === "queued") opts.onEvent?.({ kind: "queued", position: p.position ?? 0 });
        else if (p.kind === "started") opts.onEvent?.({ kind: "started" });
      });
    }
    if (cancelled) throw abortError(); // aborted before the run was sent: nothing to cancel
    const run = invoke<Omit<EngineResult, "files"> & { files: { name: string; text?: string; base64?: string }[] }>("engine_run", { req: wireRequest(req) });
    invoked = true;
    if (cancelled) sendCancel(); // aborted between the check and the call
    const result = await run;
    if (cancelled) throw abortError(); // finished just as the user cancelled: the result is not wanted
    return { ...result, files: result.files.map((f) => (f.base64 !== undefined ? { name: f.name, bytes: fromBase64(f.base64) } : { name: f.name, text: f.text })) };
  } catch (e) {
    if (cancelled || String(e) === "cancelled") throw abortError();
    throw e instanceof Error ? e : new Error(String(e));
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
    unlisten?.();
  }
}

function abortError() {
  const e = new Error("cancelled");
  e.name = "AbortError";
  return e;
}
