/**
 * Point-in-time daylight with Radiance (stage R2): daylight factor under the
 * CIE standard overcast sky, and illuminance under a CIE sky or the Perez
 * all-weather sky of a weather hour (gendaylit).
 *
 * Recipe (every step one bundled Radiance program, same job folder):
 *   1. sky:   gensky -ang 45 0 -c -B 55.866 -g ρg  (DF)  or
 *             gendaylit M D hh.5 -a lat -o −lon -m −15·tz -W DNI DHI -g ρg (a weather hour: the date
 *             sets the extraterrestrial irradiance of the Perez model, and the sun comes from the same
 *             short formula as gendaymtx's, so the annual and the point-in-time sky of an hour agree)
 *             plus the sky and ground glow sources;
 *   2. oconv  sky.rad materials.rad scene.rad > scene.oct
 *   3. rtrace -I -h <parameters> scene.oct < sensors.pts
 *   E = 179 (0.265 R + 0.670 G + 0.065 B) lux per sensor.
 * Daylight factor: -B 55.866 W/m² is a horizontal diffuse illuminance of
 * 179 × 55.866 = 10 000 lux from the sky alone, so DF (%) = E / 100. The
 * ground below the horizon glows with reflectance ρg (default 0.2), as in
 * gensky's own convention and in Honeybee's daylight-factor recipe.
 *
 * Ambient calculation: no irradiance cache (-aa 0), many ambient divisions
 * and a weight limit, so each sensor is an independent Monte Carlo estimate
 * without interpolation artefacts near windows. Two presets ("standard",
 * "high"); the convergence between them is part of the tests.
 *
 * The engine runner is passed in (RadExec), so the same code runs on the
 * desktop engine runner and, in tests, on Radiance built from source.
 */
import { modifierText, parseIlluminance, sensorText, type RadModifier } from "./radscene";

export interface RadExecRequest {
  jobId: string;
  /** The program to run. A request without one only writes its `files` into the job folder (the scene, one piece per request). */
  program?: string;
  args?: string[];
  files?: { name: string; text: string }[];
  stdin?: string;
  stdoutFile?: string;
  read?: string[];
  /** Binary files read back (result `bytes`). */
  readBinary?: string[];
  keep?: boolean;
}
export interface RadExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
  files: { name: string; text?: string; bytes?: Uint8Array }[];
}
/**
 * The engine runner: runs one request in the job's folder. Every job folder is removed by `cleanup`
 * when its study ends, finished, failed or cancelled (runPointInTime and runAnnual call it in a
 * `finally`), so a cancelled annual run leaves no sky matrices, octrees or scene text behind.
 */
export interface RadExec {
  (req: RadExecRequest, opts: { signal?: AbortSignal; onProgress?: (line: string) => void }): Promise<RadExecResult>;
  /**
   * Removes the job's folder and everything in it, whatever `keep` said. Resolves when the folder is gone
   * or never existed; called after the job's last request has settled (a cancelled program first ends).
   */
  cleanup(jobId: string): Promise<void>;
}

/** Removes the job folder, never throwing (a failed cleanup must not hide the run's own error). */
export async function cleanupJob(exec: RadExec, jobId: string): Promise<void> {
  try { await exec.cleanup(jobId); } catch { /* the folder stays; nothing else to do here */ }
}

export type RadQuality = "standard" | "high";

/** rtrace ambient parameters per preset (no irradiance cache). */
export const RTRACE_PARAMS: Record<RadQuality, string[]> = {
  standard: ["-ab", "6", "-ad", "4096", "-as", "0", "-aa", "0", "-lr", "-12", "-lw", "2.5e-4", "-dt", "0", "-dc", "1", "-ds", "0.05", "-dr", "3", "-dp", "512", "-st", "0.15", "-ss", "1"],
  high: ["-ab", "8", "-ad", "16384", "-as", "0", "-aa", "0", "-lr", "-16", "-lw", "6e-5", "-dt", "0", "-dc", "1", "-ds", "0.02", "-dr", "4", "-dp", "1024", "-st", "0.05", "-ss", "1"],
};

/** Horizontal diffuse irradiance that gives 10 000 lux of sky illuminance (Radiance luminous efficacy 179 lm/W). */
export const DF_SKY_B = 10000 / 179;

const GLOW = [
  "skyfunc glow sky_glow 0 0 4 1 1 1 0",
  "sky_glow source sky 0 0 4 0 0 1 180",
  "skyfunc glow ground_glow 0 0 4 1 1 1 0",
  "ground_glow source ground 0 0 4 0 0 -1 180",
].join("\n");

export type DaylightSky =
  | { kind: "df"; groundReflectance?: number }
  /** CIE sky by gensky: sun altitude/azimuth (deg, azimuth clockwise from north); type: clear with sun (+s), intermediate (+i), overcast (-c). Horizontal diffuse irradiance optional (W/m²). */
  | { kind: "cie"; type: "clear" | "intermediate" | "overcast"; altitude: number; azimuth: number; diffuseHorizontal?: number; groundReflectance?: number }
  /**
   * Perez all-weather sky of one weather hour by gendaylit: direct normal and diffuse horizontal irradiance (W/m²).
   * With `date` (the hour's month, day and middle hour, local standard time, and the weather file's site:
   * latitude, longitude east positive, time zone in hours) gendaylit places the sun itself and uses the
   * day's extraterrestrial irradiance; without it (-ang) it takes the altitude and azimuth given and
   * the irradiance of 1 January.
   */
  | { kind: "perez"; altitude: number; azimuth: number; dni: number; dhi: number; groundReflectance?: number; date?: PerezDate };

export interface PerezDate { month: number; day: number; hour: number; lat: number; lon: number; tz: number }

export interface PointInTimeInput {
  exec: RadExec;
  jobId: string;
  modifiers: RadModifier[];
  /** Scene text pieces from sceneChunks (already in the north-up frame). */
  scene: string[];
  /** The scene's files when they are already in the job folder (writeScene); the scene is not written again. */
  sceneFiles?: string[];
  /** Sensor points and normals, model axes. */
  points: ArrayLike<number>;
  normals: ArrayLike<number>;
  northDeg: number;
  sky: DaylightSky;
  quality?: RadQuality;
  signal?: AbortSignal;
  onProgress?: (stage: "sky" | "octree" | "rays", line?: string) => void;
}

export interface PointInTimeResult {
  /** Illuminance per sensor, lux. */
  lux: Float64Array;
  /** Daylight factor per sensor (%) for the "df" sky; otherwise null. */
  df: Float64Array | null;
  /** The exact commands that ran, for the Methods stamp and reproducibility. */
  commands: string[];
}

/** Radiance azimuth convention for -ang: degrees from south, positive towards west. */
export const radianceAzimuth = (azFromNorthCw: number) => {
  let a = azFromNorthCw - 180;
  while (a <= -180) a += 360;
  while (a > 180) a -= 360;
  return a;
};

/** The sky program and its arguments. */
export function skyCommand(sky: DaylightSky): { program: string; args: string[] } {
  const g = String(sky.groundReflectance ?? 0.2);
  if (sky.kind === "df") return { program: "gensky", args: ["-ang", "45", "0", "-c", "-B", DF_SKY_B.toFixed(4), "-g", g] };
  if (sky.kind === "cie") {
    const flag = sky.type === "clear" ? "+s" : sky.type === "intermediate" ? "+i" : "-c";
    const args = ["-ang", String(sky.altitude), String(radianceAzimuth(sky.azimuth)), flag, "-g", g];
    if (sky.diffuseHorizontal != null) args.push("-B", String(sky.diffuseHorizontal));
    return { program: "gensky", args };
  }
  const d = sky.date;
  const at = d
    ? [String(d.month), String(d.day), String(d.hour), "-a", String(d.lat), "-o", String(-d.lon), "-m", String(-15 * d.tz)]
    : ["-ang", String(sky.altitude), String(radianceAzimuth(sky.azimuth))];
  return { program: "gendaylit", args: [...at, "-W", String(sky.dni), String(sky.dhi), "-g", g] };
}

export async function step(input: { exec: RadExec; jobId: string; signal?: AbortSignal }, req: Omit<RadExecRequest, "jobId">, log: string[], onLine?: (l: string) => void): Promise<RadExecResult> {
  return stepImpl(input, req, log, onLine);
}

/**
 * Writes the scene pieces (about 1 MB each, model.ts) into the job folder, one request per piece, and
 * returns their file names. One request with the whole scene would be serialised on the UI thread in
 * one go (a million triangles is about 140 MB of text: about 370 ms of JSON.stringify); a piece is a
 * few milliseconds. Pieces are written once per job and kept for every program that reads them.
 */
export async function writeScene(input: { exec: RadExec; jobId: string; signal?: AbortSignal }, scene: string[]): Promise<string[]> {
  const names = scene.map((_, i) => `scene${i}.rad`);
  for (let i = 0; i < scene.length; i++) {
    if (input.signal?.aborted) throw Object.assign(new Error("cancelled"), { name: "AbortError" });
    const r = await input.exec({ jobId: input.jobId, files: [{ name: names[i], text: scene[i] }], keep: true }, { signal: input.signal });
    if (r.code !== 0) throw new Error(`writing ${names[i]} failed (${r.code}): ${r.stderr.trim().split("\n").slice(-3).join(" | ")}`);
  }
  return names;
}

async function stepImpl(input: { exec: RadExec; jobId: string; signal?: AbortSignal }, req: Omit<RadExecRequest, "jobId">, log: string[], onLine?: (l: string) => void): Promise<RadExecResult> {
  if (input.signal?.aborted) throw Object.assign(new Error("cancelled"), { name: "AbortError" });
  log.push([req.program, ...(req.args ?? [])].join(" ") + (req.stdoutFile ? ` > ${req.stdoutFile}` : ""));
  const r = await input.exec({ jobId: input.jobId, ...req }, { signal: input.signal, onProgress: onLine });
  if (r.code !== 0) throw new Error(`${req.program} failed (${r.code}): ${r.stderr.trim().split("\n").slice(-3).join(" | ")}`);
  return r;
}

export async function runPointInTime(input: PointInTimeInput): Promise<PointInTimeResult> {
  const n = input.points.length / 3;
  if (!(n >= 1) || input.normals.length !== input.points.length) throw new Error("sensors: points and normals must be xyz triples of equal length");
  try {
    return await pointInTime(input, n);
  } finally {
    await cleanupJob(input.exec, input.jobId);
  }
}

async function pointInTime(input: PointInTimeInput, n: number): Promise<PointInTimeResult> {
  const log: string[] = [];
  input.onProgress?.("sky");
  const sky = skyCommand(input.sky);
  const s = await stepImpl(input, { ...sky, keep: true }, log);
  const skyText = s.stdout + "\n" + GLOW + "\n";
  input.onProgress?.("octree");
  const sceneNames = input.sceneFiles ?? await writeScene(input, input.scene);
  const files = [{ name: "sky.rad", text: skyText }, { name: "materials.rad", text: modifierText(input.modifiers) }];
  await stepImpl(input, { program: "oconv", args: ["sky.rad", "materials.rad", ...sceneNames], files, stdoutFile: "scene.oct", keep: true }, log);
  input.onProgress?.("rays");
  // rtrace reads the sensors (x y z dx dy dz) from its standard input.
  const r = await stepImpl(input, {
    program: "rtrace", args: ["-I", "-h", "-w", ...RTRACE_PARAMS[input.quality ?? "standard"], "scene.oct"],
    stdin: sensorText(input.points, input.normals, input.northDeg), stdoutFile: "illum.txt", read: ["illum.txt"],
  }, log, (line) => input.onProgress?.("rays", line));
  const text = r.files.find((f) => f.name === "illum.txt")?.text ?? r.stdout;
  const lux = parseIlluminance(text, n);
  const df = input.sky.kind === "df" ? lux.map((e) => e / 100) : null;
  return { lux, df, commands: log };
}
