/**
 * The bundled Radiance programs (desktop app only), through the Rust commands
 * in src-tauri/src/radiance.rs. Radiation does not need them: its sky
 * (sky.ts) and rays (radiation.ts) are our own and run in the browser too.
 * They are here for daylight (rcontrib/rtrace, later) and to check our sky
 * against gendaymtx on the user's own machine (gendaymtxSky).
 */
import { isTauri } from "../project/storage";
import { periodHours, skyPatches, type SkyDensity, type SkyMatrix, type SkyPeriod } from "./sky";

export interface RadianceInfo {
  available: boolean;
  dir: string | null;
  version: string | null;
  programs: string[];
}

export interface RadianceRequest {
  /** Letters, digits, '-' and '_': the temp folder of the run. */
  jobId: string;
  program: string;
  args?: string[];
  /** Text files written into the job folder first. */
  files?: { name: string; text: string }[];
  stdin?: string;
  stdoutFile?: string;
  /** Text files read back afterwards. */
  read?: string[];
  keep?: boolean;
}

export interface RadianceResult {
  code: number | null;
  stdout: string;
  stderr: string;
  files: { name: string; text: string }[];
  seconds: number;
}

/** What the desktop app has installed; null in the browser. */
export async function radianceInfo(): Promise<RadianceInfo | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<RadianceInfo>("radiance_info").catch(() => null);
}

let jobSeq = 0;
export const newJobId = (prefix = "job") => `${prefix}-${Date.now().toString(36)}-${(jobSeq++).toString(36)}`;

/**
 * Runs one Radiance program. Rejects with Error("cancelled") (name
 * AbortError) when the signal aborts, with the program's stderr when it fails,
 * and in the browser, where there is no Radiance.
 */
export async function runRadiance(req: RadianceRequest, opts: { signal?: AbortSignal; onProgress?: (line: string) => void } = {}): Promise<RadianceResult> {
  if (!isTauri()) throw new Error("Radiance needs the desktop app");
  // Set by an abort at any moment, also while the imports below are still loading.
  let cancelled = !!opts.signal?.aborted;
  let invoked = false;
  let cancelSent = false;
  let invokeFn: typeof import("@tauri-apps/api/core").invoke | null = null;
  const sendCancel = () => {
    // The Rust side keeps a cancel that arrives before the run registers, so sending right after invoke is safe.
    if (invoked && invokeFn && !cancelSent) { cancelSent = true; void invokeFn("radiance_cancel", { jobId: req.jobId }); }
  };
  const onAbort = () => { cancelled = true; sendCancel(); };
  opts.signal?.addEventListener("abort", onAbort);
  let unlisten: (() => void) | null = null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const { listen } = await import("@tauri-apps/api/event");
    invokeFn = invoke;
    if (opts.onProgress) unlisten = await listen<{ jobId: string; line: string }>("radiance-progress", (e) => { if (e.payload.jobId === req.jobId) opts.onProgress!(e.payload.line); });
    if (cancelled) throw abortError(); // aborted before the run was sent: nothing to cancel
    const run = invoke<RadianceResult>("radiance_run", { req });
    invoked = true;
    if (cancelled) sendCancel(); // aborted between the check and the call
    const result = await run;
    if (cancelled) throw abortError(); // finished just as the user cancelled: the result is not wanted
    return result;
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

/** An EPW with only the period's hour records (gendaymtx -A then averages just those). */
export function epwForPeriod(epwText: string, period: SkyPeriod): string {
  const lines = epwText.replace(/^﻿/, "").split(/\r\n|\n|\r/);
  const header = lines.slice(0, 8);
  const data = lines.slice(8).filter((l) => l.trim() !== "");
  if (data.length !== 8760) throw new Error(`EPW has ${data.length} hour records; 8760 expected`);
  const rows = periodHours(period).map((h) => data[h]);
  // DATA PERIODS names the first and last record, or gendaymtx warns.
  const md = (row: string) => { const f = row.split(","); return `${Number(f[1])}/${Number(f[2])}`; };
  const dp = header[7]?.split(",");
  if (dp && /^DATA PERIODS/i.test(dp[0]) && dp.length >= 7 && rows.length) {
    dp[5] = ` ${md(rows[0])}`;
    dp[6] = md(rows[rows.length - 1]);
    header[7] = dp.join(",");
  }
  return [...header, ...rows].join("\n") + "\n";
}

export interface GendaymtxOutput {
  rows: number;
  averaged: number;
  /** Per row (row 0 = ground), luminance-weighted radiance W/m2/sr. */
  values: Float64Array;
}

/**
 * Parses gendaymtx ASCII output (-O1 -A): header, blank line, one "R G B"
 * row per patch. Channels are combined with Radiance's solar weights
 * 0.265 R + 0.670 G + 0.065 B (equal channels give the value itself).
 */
export function parseGendaymtx(text: string): GendaymtxOutput {
  const lines = text.split(/\r?\n/);
  let i = 0, rows = 0, averaged = 1, ncols = 1;
  if (!lines[0]?.startsWith("#?RADIANCE")) throw new Error("Not Radiance matrix output");
  for (; i < lines.length && lines[i].trim() !== ""; i++) {
    const m = /^(NROWS|NCOLS|NAVERAGED|FORMAT)=\s*(\S+)/.exec(lines[i]);
    if (!m) continue;
    if (m[1] === "NROWS") rows = Number(m[2]);
    else if (m[1] === "NCOLS") ncols = Number(m[2]);
    else if (m[1] === "NAVERAGED") averaged = Number(m[2]);
    else if (m[2] !== "ascii") throw new Error(`gendaymtx output must be ascii (-of none), not ${m[2]}`);
  }
  if (ncols !== 1) throw new Error("gendaymtx output must be cumulative (-A)");
  const values = new Float64Array(rows);
  let r = 0;
  for (i++; i < lines.length && r < rows; i++) {
    const p = lines[i].trim().split(/\s+/).map(Number);
    if (p.length < 3 || p.some((v) => !Number.isFinite(v))) continue;
    values[r++] = 0.265 * p[0] + 0.67 * p[1] + 0.065 * p[2];
  }
  if (r !== rows) throw new Error(`gendaymtx output has ${r} rows, header says ${rows}`);
  return { rows, averaged, values };
}

/**
 * A SkyMatrix from gendaymtx's direct (-d) and diffuse (-s) cumulative runs:
 * patch energy kWh/m2 = average radiance x solid angle x hours / 1000; the
 * ground row (row 0, in the -s run) is the ground's radiance.
 */
export function skyFromGendaymtx(direct: GendaymtxOutput, diffuse: GendaymtxOutput, density: SkyDensity, period: SkyPeriod, groundReflectance: number,
  sums: { ghi: number; dni: number; dhi: number } = { ghi: NaN, dni: NaN, dhi: NaN }): SkyMatrix {
  const patches = skyPatches(density);
  if (direct.rows !== patches.count + 1 || diffuse.rows !== patches.count + 1) throw new Error(`gendaymtx rows ${direct.rows} do not match ${patches.count} patches + ground`);
  const hours = diffuse.averaged;
  const d = new Float64Array(patches.count), s = new Float64Array(patches.count);
  for (let i = 0; i < patches.count; i++) {
    d[i] = (direct.values[i + 1] * patches.solidAngle[i] * hours) / 1000;
    s[i] = (diffuse.values[i + 1] * patches.solidAngle[i] * hours) / 1000;
  }
  return {
    patches, direct: d, diffuse: s,
    // Only the -s run's ground row: with an explicit -g, gendaymtx writes the ground into the -d run too.
    groundRadiance: (diffuse.values[0] * hours) / 1000,
    groundReflectance,
    period: { startHour: 0, endHour: 23, ...period },
    hours,
    ...sums,
  };
}

/** gendaymtx's arguments for one cumulative run (as the parity tests use). */
export function gendaymtxArgs(part: "direct" | "diffuse", density: SkyDensity, groundReflectance: number, epwName: string): string[] {
  const g = String(groundReflectance);
  return ["-m", String(density), "-O1", "-A", part === "direct" ? "-d" : "-s", "-g", g, g, g, epwName];
}

/** The cumulative sky by the bundled gendaymtx (desktop app), for cross-checks with cumulativeSky. */
export async function gendaymtxSky(epwText: string, period: SkyPeriod, density: SkyDensity, groundReflectance = 0.2, signal?: AbortSignal): Promise<SkyMatrix> {
  const epw = epwForPeriod(epwText, period);
  const runPart = async (part: "direct" | "diffuse") => {
    const r = await runRadiance({ jobId: newJobId("gdm"), program: "gendaymtx", args: gendaymtxArgs(part, density, groundReflectance, "weather.epw"), files: [{ name: "weather.epw", text: epw }] }, { signal });
    return parseGendaymtx(r.stdout);
  };
  const [d, s] = await Promise.all([runPart("direct"), runPart("diffuse")]);
  return skyFromGendaymtx(d, s, density, period, groundReflectance);
}
