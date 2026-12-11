/**
 * Annual daylight with Radiance daylight coefficients (stage R2).
 *
 * Method (the "two-phase plus direct sun" scheme used by Honeybee's annual
 * daylight recipe and described by Subramaniam 2017, "Daylighting
 * simulations with Radiance using matrix-based methods", LBNL):
 *
 *   E(s,h) = 179 · Σ_c w_c [ Σ_p DCtot(s,p,c)·Stot(p,h,c) − Σ_p DCdir(s,p,c)·Sdir(p,h,c) + SUN(s,h,c) ]
 *
 *   DCtot  rcontrib, all bounces (-ab N), sensor irradiance per unit radiance of each
 *          sky patch (Reinhart MF:1 = Tregenza 145 + ground; reinhart.cal);
 *   Stot   gendaymtx -O0 -m 1: visible sky radiance per patch and hour, sun included
 *          (the sun shared among patch centres);
 *   DCdir  direct sky view: rcontrib -ab 1 in the same scene with black opaque
 *          surfaces (glass kept), Sdir = gendaymtx -d (sun in patches only): their
 *          product is the patch-smeared direct sun, taken out ...
 *   SUN    ... and put back exactly: rcontrib -ab 0 with one solar source per daylight
 *          hour at the true sun position (gendaymtx -D/-M), so sharp sun patches and
 *          direct-sun metrics (ASE) are right. rcontrib gives coefficients per unit
 *          source radiance; each sun's is scaled by its radiance from gendaymtx -D.
 *   w      photopic weights (0.265, 0.670, 0.065); 179 lm/W (Radiance's white efficacy).
 *
 * Direct sun alone (for ASE, IES LM-83: direct sunlight, no reflections) is
 * 179 Σ_c w_c SUN(s,h,c).
 *
 * Hours: gendaymtx's (EPW records hh:00–hh+1:00, sun at hh:30 local standard
 * time). Solar sources are named solar<minute of year>; hour = ⌊minute / 60⌋.
 *
 * Sensors run in chunks of SENSOR_CHUNK (rcontrib output for 4 000+ suns is large); each chunk
 * is combined into hourly illuminance and handed to `onChunk`, so callers
 * compute metrics without the whole sensors × 8760 matrix in memory.
 */
import { sensorText, modifierText, type RadModifier } from "./radscene";
import { cleanupJob, step, writeScene, type RadExec, type RadExecResult } from "./run";
import { groupModifierText, type GroupState } from "./blinds";
import type { BlindsSummary } from "./reduce";

export type AnnualQuality = "standard" | "high";

/**
 * rcontrib ambient parameters (sky coefficients, all bounces). No ambient cache in rcontrib, so -ad
 * sets the hemisphere samples per sensor; -lw is kept well below 1/ad so deeper bounces are not cut
 * by Russian roulette. Chosen by measurement (6 × 5 × 3 m room, Baghdad, three sensors, winter noon,
 * summer noon and the cloudiest hour). At these values, over 48 runs: the hour with the winter sun at
 * the window edge as seen from the sensor (the worst case for the sun-patch subtraction) spreads ±8 %
 * run to run (3012–3528 lx; ±12 % at -ad 8192), −6.9 % to +9.3 % from a high-quality point-in-time
 * run; every other hour and sensor spreads at most ±2.6 % and is within 6.1 % of point-in-time. The
 * residual at the window edge is DCtot's sampling of the sun patch. About 0.5 s per sensor on one core.
 */
export const RCONTRIB_PARAMS: Record<AnnualQuality, string[]> = {
  standard: ["-ab", "6", "-ad", "32768", "-lw", "1e-6", "-lr", "-12", "-dt", "0", "-dc", "1", "-ds", "0.05", "-dr", "3", "-dp", "512", "-st", "0.15", "-ss", "1"],
  high: ["-ab", "8", "-ad", "65536", "-lw", "1e-7", "-lr", "-16", "-dt", "0", "-dc", "1", "-ds", "0.02", "-dr", "4", "-dp", "1024", "-st", "0.05", "-ss", "1"],
};
/**
 * Direct sky view (DCdir): one ambient bounce in a black scene, so a sensor sees only the sky patches it
 * views directly or through glass. The sky is a glow (not a light source), so -ab 0 would give zero.
 * DCtot·Stot − DCdir·Sdir cancels the patch-smeared sun only as well as both runs agree on the sun
 * patch, so DCdir is sampled much more densely (cheap: one bounce, black surfaces).
 */
export const SKY_DIRECT_PARAMS: Record<AnnualQuality, string[]> = {
  standard: ["-ab", "1", "-ad", "262144", "-lw", "1e-7", "-dt", "0", "-dc", "1", "-ds", "0.05", "-st", "0.15", "-ss", "1"],
  high: ["-ab", "1", "-ad", "524288", "-lw", "1e-8", "-dt", "0", "-dc", "1", "-ds", "0.02", "-st", "0.05", "-ss", "1"],
};
/** Exact suns: no ambient bounces, exact direct with no jitter. */
export const SUN_PARAMS = ["-ab", "0", "-dt", "0", "-dc", "1", "-dj", "0", "-ds", "0", "-dr", "3", "-dp", "512", "-st", "0", "-lw", "1e-4"];

/**
 * Sensors per rcontrib run. The sun coefficients of a chunk come back whole: 250 sensors × 4 400 suns ×
 * RGB float32 is 13 MB per answer (1 000 sensors were 53 MB), and the worker's combine holds 250 ×
 * 8 760 hours (18 MB) at a time. rcontrib's start (reading the octree) is repeated per chunk, which is
 * small against about 2 minutes of tracing per chunk at standard quality.
 */
export const SENSOR_CHUNK = 250;

/** xyz triples [first, first + count) of an array-like, as a Float64Array (no copy of the whole array). */
function slice3(a: ArrayLike<number>, first: number, count: number): Float64Array {
  if (ArrayBuffer.isView(a)) return Float64Array.from((a as unknown as Float64Array).subarray(3 * first, 3 * (first + count)));
  const out = new Float64Array(3 * count);
  for (let i = 0; i < 3 * count; i++) out[i] = a[3 * first + i];
  return out;
}

const W = [0.265, 0.67, 0.065];
const HOURS = 8760;

const SKY_DOME = [
  "void glow sky_glow 0 0 4 1 1 1 0",
  "sky_glow source sky 0 0 4 0 0 1 180",
  "sky_glow source ground 0 0 4 0 0 -1 180",
].join("\n") + "\n";

/** A Radiance matrix read as float32 (header off), checked against the expected size. */
function floats(r: RadExecResult, name: string, expected: number): Float32Array {
  const f = r.files.find((x) => x.name === name)?.bytes;
  if (!f) throw new Error(`${name} was not produced`);
  if (f.byteLength !== expected * 4) throw new Error(`${name}: ${f.byteLength} bytes, expected ${expected * 4}`);
  // A view when the bytes are aligned (no copy of a 15 MB sky matrix); else a copy into an aligned buffer.
  if (f.byteOffset % 4 === 0) return new Float32Array(f.buffer, f.byteOffset, expected);
  return new Float32Array(f.slice().buffer);
}

/** Sky matrices in hour-major layout [h][p][c], with the list of hours that have any light. */
export interface SkyMatrices {
  patches: number;
  total: Float32Array;
  direct: Float32Array;
  /** Hours (0..8759) where total or direct is non-zero. */
  lit: Int32Array;
}

/** gendaymtx output (row = patch, then hours, then RGB) to hour-major. */
export function toHourMajor(m: Float32Array, patches: number): Float32Array {
  const out = new Float32Array(m.length);
  for (let p = 0; p < patches; p++) for (let h = 0; h < HOURS; h++) {
    const a = 3 * (p * HOURS + h), b = 3 * (h * patches + p);
    out[b] = m[a]; out[b + 1] = m[a + 1]; out[b + 2] = m[a + 2];
  }
  return out;
}

/** Hour index of each solar source from suns.txt ("solar<minute>" per line). */
export function sunHours(mod: string): Int32Array {
  const ids = mod.split("\n").map((l) => l.trim()).filter(Boolean);
  return Int32Array.from(ids.map((id) => {
    const m = /^solar(\d+)$/.exec(id);
    if (!m) throw new Error(`unexpected sun modifier "${id}"`);
    const h = Math.floor(Number(m[1]) / 60);
    if (h < 0 || h >= HOURS) throw new Error(`sun ${id} outside the year`);
    return h;
  }));
}

/**
 * Radiance of each solar source (RGB, W·sr⁻¹·m⁻²) in suns.txt order, from gendaymtx -D output.
 * rcontrib reports coefficients per unit source radiance, so each sun's column is scaled by this.
 */
export function sunRadiance(sunsRad: string, mod: string): Float32Array {
  const byName = new Map<string, number[]>();
  for (const m of sunsRad.matchAll(/void\s+light\s+(solar\d+)\s+0\s+0\s+3\s+(\S+)\s+(\S+)\s+(\S+)/g)) byName.set(m[1], [+m[2], +m[3], +m[4]]);
  const ids = mod.split("\n").map((l) => l.trim()).filter(Boolean);
  const out = new Float32Array(ids.length * 3);
  ids.forEach((id, k) => {
    const v = byName.get(id);
    if (!v || !v.every(Number.isFinite)) throw new Error(`no radiance for sun ${id}`);
    out.set(v, 3 * k);
  });
  return out;
}

export interface CombineInput {
  sensors: number;
  sky: SkyMatrices;
  dcTotal: Float32Array; // sensors × P × 3
  dcDirect: Float32Array; // sensors × P × 3
  sun: Float32Array; // sensors × K × 3, coefficients per unit sun radiance
  sunHour: Int32Array; // K
  sunRad: Float32Array; // K × 3, radiance of each sun
  /** Photopic luminance skies (skyLuminance), made once per run; made here when absent. */
  lum?: SkyLuminance;
}

/** The sky matrices weighted to photopic luminance per hour and patch (the grey fast path's skies, 2 × 10 MB). */
export interface SkyLuminance { total: Float64Array; direct: Float64Array }

export function skyLuminance(sky: SkyMatrices): SkyLuminance {
  const n = HOURS * sky.patches;
  const total = new Float64Array(n), direct = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    total[i] = W[0] * sky.total[3 * i] + W[1] * sky.total[3 * i + 1] + W[2] * sky.total[3 * i + 2];
    direct[i] = W[0] * sky.direct[3 * i] + W[1] * sky.direct[3 * i + 1] + W[2] * sky.direct[3 * i + 2];
  }
  return { total, direct };
}

/**
 * Hourly illuminance (lux) for a chunk of sensors: total and direct-sun-only, each sensors × 8760 (Float32).
 * Uses one luminance sky per hour when a sensor's coefficients are grey (equal RGB, as for Noor's grey
 * materials), which is exact for grey coefficients; otherwise the full RGB sum.
 */
export function combineHourly(c: CombineInput): { total: Float32Array; sun: Float32Array } {
  const P = c.sky.patches, n = c.sensors, K = c.sunHour.length;
  const total = new Float32Array(n * HOURS), sunOnly = new Float32Array(n * HOURS);
  // Luminance skies (photopic weights) for the grey path: the run's, or made here.
  const { total: lumT, direct: lumD } = c.lum ?? skyLuminance(c.sky);
  const greyT = new Float64Array(P), greyD = new Float64Array(P);
  for (let s = 0; s < n; s++) {
    const oT = s * P * 3;
    let grey = true;
    for (let p = 0; p < P && grey; p++) {
      for (const dc of [c.dcTotal, c.dcDirect]) {
        const r = dc[oT + 3 * p], g = dc[oT + 3 * p + 1], b = dc[oT + 3 * p + 2];
        const m = Math.max(Math.abs(r), Math.abs(g), Math.abs(b));
        if (m > 0 && (Math.abs(r - g) > 1e-5 * m || Math.abs(r - b) > 1e-5 * m)) grey = false;
      }
    }
    const row = s * HOURS;
    if (grey) {
      for (let p = 0; p < P; p++) { greyT[p] = c.dcTotal[oT + 3 * p + 1]; greyD[p] = c.dcDirect[oT + 3 * p + 1]; }
      for (const h of c.sky.lit) {
        let e = 0;
        const o = h * P;
        for (let p = 0; p < P; p++) e += greyT[p] * lumT[o + p] - greyD[p] * lumD[o + p];
        total[row + h] = 179 * e;
      }
    } else {
      for (const h of c.sky.lit) {
        let e = 0;
        const o = 3 * h * P;
        for (let p = 0; p < P; p++) for (let k = 0; k < 3; k++)
          e += W[k] * (c.dcTotal[oT + 3 * p + k] * c.sky.total[o + 3 * p + k] - c.dcDirect[oT + 3 * p + k] * c.sky.direct[o + 3 * p + k]);
        total[row + h] = 179 * e;
      }
    }
    const oS = s * K * 3;
    for (let k = 0; k < K; k++) {
      const v = 179 * (W[0] * c.sun[oS + 3 * k] * c.sunRad[3 * k] + W[1] * c.sun[oS + 3 * k + 1] * c.sunRad[3 * k + 1] + W[2] * c.sun[oS + 3 * k + 2] * c.sunRad[3 * k + 2]);
      if (v === 0) continue;
      sunOnly[row + c.sunHour[k]] += v;
      total[row + c.sunHour[k]] += v;
    }
    // Monte Carlo noise can make the difference of the two sky terms slightly negative in the dark.
    for (const h of c.sky.lit) if (total[row + h] < 0) total[row + h] = 0;
  }
  return { total, sun: sunOnly };
}

export interface AnnualInput {
  exec: RadExec;
  jobId: string;
  modifiers: RadModifier[];
  scene: string[];
  /** The scene's files when they are already in the job folder (writeScene); the scene is not written again. */
  sceneFiles?: string[];
  points: ArrayLike<number>;
  normals: ArrayLike<number>;
  northDeg: number;
  /** EPW text of the climate (8760 records). */
  epw: string;
  groundReflectance?: number;
  quality?: AnnualQuality;
  /** Sensors per rcontrib run (default SENSOR_CHUNK). */
  chunk?: number;
  signal?: AbortSignal;
  onProgress?: (stage: "sky" | "octree" | "blinds" | "coefficients" | "sun" | "combine", done: number, total: number) => void;
  /**
   * Operable blinds (IES LM-83, blinds.ts): the glass written per window group (`glassText`, replacing
   * the model's glass pieces, which start at scene index `glassFrom`), the groups present and the
   * closed shade's diffuse transmittance. Needs a reducer.
   */
  blinds?: { glassText: string; glassFrom: number; groups: number[]; shade: number };
  /** Receives each chunk's hourly illuminance (sensors × 8760, lux): total and direct sun only. Required without a reducer. */
  onChunk?: (first: number, count: number, hourly: { total: Float32Array; sun: Float32Array }) => void;
  /**
   * Does the sky tables, the combine and the metrics somewhere else (a worker), so this function only
   * moves bytes: with a reducer, onChunk is not called and nothing of sensors × 8760 is made here.
   */
  reducer?: AnnualReducer;
}

/** The raw sky and sun files of the run (gendaymtx output as read; matrices are patch-major, float32). */
export interface SkyFiles { total: Float32Array; direct: Float32Array; sunsMod: string; sunsRad: string }

/** The coefficients of one sensor chunk, as rcontrib wrote them. */
export interface ChunkCoefficients {
  dcTotal: Float32Array; dcDirect: Float32Array; sun: Float32Array;
  /** With blinds: per window group (order of the run's groups), clear glass (open) and the closed blind's sky coefficients. */
  groups?: { dcTotal: Float32Array; dcDirect: Float32Array; sun: Float32Array; dcClosed: Float32Array }[];
}

export interface AnnualReducer {
  setup(sky: SkyFiles): Promise<{ sunCount: number; litHours: number }>;
  /** Called once per chunk, in order, and awaited before the next chunk is traced. */
  chunk(first: number, count: number, c: ChunkCoefficients): Promise<void>;
  /** Blinds, pass A: a chunk's sun coefficients per window group, for the trigger counts. */
  trigger?(first: number, count: number, sun: Float32Array[]): Promise<void>;
  /** Blinds: ends pass A and sets the schedule. */
  schedule?(): Promise<BlindsSummary[]>;
}

/** Hour-major sky tables, lit hours, sun hours and sun radiance from the raw files. */
export function buildSky(raw: SkyFiles): { sky: SkyMatrices; sunHour: Int32Array; sunRad: Float32Array } {
  const P = 146;
  const total = toHourMajor(raw.total, P);
  const direct = toHourMajor(raw.direct, P);
  const lit: number[] = [];
  for (let h = 0; h < HOURS; h++) {
    let any = false;
    for (let i = 3 * h * P; i < 3 * (h + 1) * P && !any; i++) any = total[i] !== 0 || direct[i] !== 0;
    if (any) lit.push(h);
  }
  const sunHour = sunHours(raw.sunsMod);
  const sunRad = sunRadiance(raw.sunsRad, raw.sunsMod);
  return { sky: { patches: P, total, direct, lit: Int32Array.from(lit) }, sunHour, sunRad };
}

export interface AnnualRun {
  commands: string[];
  sunCount: number;
  litHours: number;
  /** With blinds: per window group, its area and how often its blinds were closed. */
  blinds?: BlindsSummary[];
}

export async function runAnnual(a: AnnualInput): Promise<AnnualRun> {
  const n = a.points.length / 3;
  if (!(n >= 1) || a.normals.length !== a.points.length) throw new Error("sensors: points and normals must be xyz triples of equal length");
  // The job folder holds 30 MB of sky matrices, three octrees and the scene: removed however the run ends.
  try {
    return await annual(a, n);
  } finally {
    await cleanupJob(a.exec, a.jobId);
  }
}

async function annual(a: AnnualInput, n: number): Promise<AnnualRun> {
  if (a.blinds?.groups.length) return annualWithBlinds(a, n);
  const g = String(a.groundReflectance ?? 0.2);
  const log: string[] = [];
  const ctx = { exec: a.exec, jobId: a.jobId, signal: a.signal };
  const P = 146;

  // 1. Skies and suns.
  a.onProgress?.("sky", 0, 3);
  const gmtx = ["-h", "-of", "-O0", "-m", "1", "-g", g, g, g];
  const st = await step(ctx, { program: "gendaymtx", args: [...gmtx, "weather.epw"], files: [{ name: "weather.epw", text: a.epw }], stdoutFile: "sky_total.smx", readBinary: ["sky_total.smx"], keep: true }, log);
  a.onProgress?.("sky", 1, 3);
  const sd = await step(ctx, { program: "gendaymtx", args: [...gmtx, "-d", "weather.epw"], stdoutFile: "sky_direct.smx", readBinary: ["sky_direct.smx"], keep: true }, log);
  a.onProgress?.("sky", 2, 3);
  const su = await step(ctx, { program: "gendaymtx", args: ["-n", "-D", "suns.rad", "-M", "suns.txt", "-O0", "weather.epw"], read: ["suns.txt", "suns.rad"], keep: true }, log);
  a.onProgress?.("sky", 3, 3);
  const raw: SkyFiles = {
    total: floats(st, "sky_total.smx", P * HOURS * 3), direct: floats(sd, "sky_direct.smx", P * HOURS * 3),
    sunsMod: su.files.find((f) => f.name === "suns.txt")?.text ?? "", sunsRad: su.files.find((f) => f.name === "suns.rad")?.text ?? "",
  };
  // Hour-major tables, lit hours and suns: here, or (reducer) in the reducer's worker so the UI thread never walks 3.8 M values.
  let sky: SkyMatrices | null = null, sunHour: Int32Array = new Int32Array(0), sunRad: Float32Array = new Float32Array(0), K: number, litHours: number;
  if (a.reducer) {
    ({ sunCount: K, litHours } = await a.reducer.setup(raw));
  } else {
    ({ sky, sunHour, sunRad } = buildSky(raw));
    K = sunHour.length; litHours = sky.lit.length;
  }

  // 2. Octrees: sky dome + scene; scene + suns. The scene goes into the job folder one piece per request.
  a.onProgress?.("octree", 0, 3);
  const sceneNames = a.sceneFiles ?? await writeScene(ctx, a.scene);
  await step(ctx, {
    program: "oconv", args: ["skydome.rad", "materials.rad", ...sceneNames],
    files: [{ name: "skydome.rad", text: SKY_DOME }, { name: "materials.rad", text: modifierText(a.modifiers) }],
    stdoutFile: "sky.oct", keep: true,
  }, log);
  await step(ctx, {
    program: "oconv", args: ["skydome.rad", "black.rad", ...sceneNames],
    files: [{ name: "black.rad", text: modifierText(a.modifiers, { black: true }) }], stdoutFile: "skyblack.oct", keep: true,
  }, log);
  // The exact suns see the black scene (glass kept), as the direct-sun phase does: SUN is direct light only.
  await step(ctx, { program: "oconv", args: ["black.rad", ...sceneNames, "suns.rad"], stdoutFile: "sun.oct", keep: true }, log);
  a.onProgress?.("octree", 3, 3);

  // 3. Coefficients per sensor chunk, combined at once.
  const chunk = Math.max(1, a.chunk ?? SENSOR_CHUNK);
  const params = RCONTRIB_PARAMS[a.quality ?? "standard"];
  const binArgs = ["-e", "MF:1", "-f", "reinhart.cal", "-b", "rbin", "-bn", "Nrbins", "-m", "sky_glow"];
  for (let first = 0; first < n; first += chunk) {
    const count = Math.min(chunk, n - first);
    const stdin = sensorText(slice3(a.points, first, count), slice3(a.normals, first, count), a.northDeg);
    a.onProgress?.("coefficients", first, n);
    const dt = await step(ctx, { program: "rcontrib", args: ["-I+", "-h-", "-faf", ...params, ...binArgs, "sky.oct"], stdin, stdoutFile: "dc_total.dmx", readBinary: ["dc_total.dmx"], keep: true }, log);
    const dd = await step(ctx, { program: "rcontrib", args: ["-I+", "-h-", "-faf", ...SKY_DIRECT_PARAMS[a.quality ?? "standard"], ...binArgs, "skyblack.oct"], stdin, stdoutFile: "dc_direct.dmx", readBinary: ["dc_direct.dmx"], keep: true }, log);
    a.onProgress?.("sun", first, n);
    // The last step of the last chunk removes the job folder.
    const ds = await step(ctx, { program: "rcontrib", args: ["-I+", "-h-", "-faf", ...SUN_PARAMS, "-M", "suns.txt", "sun.oct"], stdin, stdoutFile: "sun.dmx", readBinary: ["sun.dmx"], keep: first + count < n }, log);
    a.onProgress?.("combine", first, n);
    const dcTotal = floats(dt, "dc_total.dmx", count * P * 3), dcDirect = floats(dd, "dc_direct.dmx", count * P * 3), sun = floats(ds, "sun.dmx", count * K * 3);
    if (a.reducer) await a.reducer.chunk(first, count, { dcTotal, dcDirect, sun });
    else a.onChunk!(first, count, combineHourly({ sensors: count, sky: sky!, dcTotal, dcDirect, sun, sunHour, sunRad }));
  }
  return { commands: log, sunCount: K, litHours };
}

/**
 * Annual daylight with operable blinds (IES LM-83; docs/daylight-lm83-blinds.md):
 *   E = base + Σ_g [closed_g(h) ? DCclosed_g·Stot : DCtot_g·Stot − DCdir_g·Sdir + SUN_g]
 * The base run has every window group's glass black (light through openings and base glass); run g
 * has only group g's glass clear (or, for DCclosed_g, a closed blind) and the others black. Pass A
 * traces only the groups' suns to set the schedule; pass B traces everything and combines.
 */
async function annualWithBlinds(a: AnnualInput, n: number): Promise<AnnualRun> {
  const b = a.blinds!;
  if (!a.reducer?.trigger || !a.reducer.schedule) throw new Error("annual daylight with blinds needs a reducer with trigger and schedule");
  const g = String(a.groundReflectance ?? 0.2);
  const log: string[] = [];
  const ctx = { exec: a.exec, jobId: a.jobId, signal: a.signal };
  const P = 146;
  const quality = a.quality ?? "standard";

  // 1. Skies and suns (as without blinds).
  a.onProgress?.("sky", 0, 3);
  const gmtx = ["-h", "-of", "-O0", "-m", "1", "-g", g, g, g];
  const st = await step(ctx, { program: "gendaymtx", args: [...gmtx, "weather.epw"], files: [{ name: "weather.epw", text: a.epw }], stdoutFile: "sky_total.smx", readBinary: ["sky_total.smx"], keep: true }, log);
  a.onProgress?.("sky", 1, 3);
  const sd = await step(ctx, { program: "gendaymtx", args: [...gmtx, "-d", "weather.epw"], stdoutFile: "sky_direct.smx", readBinary: ["sky_direct.smx"], keep: true }, log);
  a.onProgress?.("sky", 2, 3);
  const su = await step(ctx, { program: "gendaymtx", args: ["-n", "-D", "suns.rad", "-M", "suns.txt", "-O0", "weather.epw"], read: ["suns.txt", "suns.rad"], keep: true }, log);
  a.onProgress?.("sky", 3, 3);
  const raw: SkyFiles = {
    total: floats(st, "sky_total.smx", P * HOURS * 3), direct: floats(sd, "sky_direct.smx", P * HOURS * 3),
    sunsMod: su.files.find((f) => f.name === "suns.txt")?.text ?? "", sunsRad: su.files.find((f) => f.name === "suns.rad")?.text ?? "",
  };
  const { sunCount: K, litHours } = await a.reducer.setup(raw);

  // 2. Octrees: one materials file per state; the opaque scene pieces and the grouped glass are shared.
  const sceneNames = a.sceneFiles ?? await writeScene(ctx, a.scene);
  const opaque = sceneNames.slice(0, b.glassFrom);
  const states: { tag: string; st: GroupState; dome: boolean; suns: boolean }[] = [
    { tag: "base", st: { open: -1 }, dome: true, suns: false },
    { tag: "baseblack", st: { open: -1, black: true }, dome: true, suns: false },
    { tag: "basesun", st: { open: -1, black: true }, dome: false, suns: true },
  ];
  for (const k of b.groups) {
    states.push(
      { tag: `g${k}`, st: { open: k }, dome: true, suns: false },
      { tag: `g${k}black`, st: { open: k, black: true }, dome: true, suns: false },
      { tag: `g${k}sun`, st: { open: k, black: true }, dome: false, suns: true },
      { tag: `g${k}closed`, st: { open: k, closedShade: b.shade }, dome: true, suns: false },
    );
  }
  a.onProgress?.("octree", 0, states.length);
  // The dome and the grouped glass go into the job folder once (write-only request).
  const w = await a.exec({ jobId: a.jobId, files: [{ name: "skydome.rad", text: SKY_DOME }, { name: "glassg.rad", text: b.glassText }], keep: true }, { signal: a.signal });
  if (w.code !== 0) throw new Error(`writing the window groups failed (${w.code}): ${w.stderr.trim().split("\n").slice(-3).join(" | ")}`);
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    const mat = `mat_${s.tag}.rad`;
    const text = modifierText(a.modifiers, { black: s.st.black }) + groupModifierText(a.modifiers, b.groups, s.st);
    const args = [...(s.dome ? ["skydome.rad"] : []), mat, ...opaque, "glassg.rad", ...(s.suns ? ["suns.rad"] : [])];
    await step(ctx, { program: "oconv", args, files: [{ name: mat, text }], stdoutFile: `${s.tag}.oct`, keep: true }, log);
    a.onProgress?.("octree", i + 1, states.length);
  }

  const chunk = Math.max(1, a.chunk ?? SENSOR_CHUNK);
  const binArgs = ["-e", "MF:1", "-f", "reinhart.cal", "-b", "rbin", "-bn", "Nrbins", "-m", "sky_glow"];
  const sky = (stdin: string, oct: string, out: string, params: string[], count: number) =>
    step(ctx, { program: "rcontrib", args: ["-I+", "-h-", "-faf", ...params, ...binArgs, oct], stdin, stdoutFile: out, readBinary: [out], keep: true }, log)
      .then((r) => floats(r, out, count * P * 3));
  const suns = (stdin: string, oct: string, out: string, count: number) =>
    step(ctx, { program: "rcontrib", args: ["-I+", "-h-", "-faf", ...SUN_PARAMS, "-M", "suns.txt", oct], stdin, stdoutFile: out, readBinary: [out], keep: true }, log)
      .then((r) => floats(r, out, count * K * 3));
  const stdinOf = (first: number, count: number) => sensorText(slice3(a.points, first, count), slice3(a.normals, first, count), a.northDeg);

  // 3. Pass A: the groups' direct sun only, for the schedule.
  for (let first = 0; first < n; first += chunk) {
    const count = Math.min(chunk, n - first), stdin = stdinOf(first, count);
    a.onProgress?.("blinds", first, n);
    const perGroup: Float32Array[] = [];
    for (const k of b.groups) perGroup.push(await suns(stdin, `g${k}sun.oct`, "sun_a.dmx", count));
    await a.reducer.trigger(first, count, perGroup);
  }
  a.onProgress?.("blinds", n, n);
  const summary = await a.reducer.schedule();

  // 4. Pass B: every coefficient, combined with the schedule.
  const params = RCONTRIB_PARAMS[quality], direct = SKY_DIRECT_PARAMS[quality];
  for (let first = 0; first < n; first += chunk) {
    const count = Math.min(chunk, n - first), stdin = stdinOf(first, count);
    a.onProgress?.("coefficients", first, n);
    const dcTotal = await sky(stdin, "base.oct", "dc_total.dmx", params, count);
    const dcDirect = await sky(stdin, "baseblack.oct", "dc_direct.dmx", direct, count);
    a.onProgress?.("sun", first, n);
    const sun = await suns(stdin, "basesun.oct", "sun.dmx", count);
    const groups: NonNullable<ChunkCoefficients["groups"]> = [];
    for (const k of b.groups) {
      a.onProgress?.("coefficients", first, n);
      groups.push({
        dcTotal: await sky(stdin, `g${k}.oct`, "dc_total.dmx", params, count),
        dcDirect: await sky(stdin, `g${k}black.oct`, "dc_direct.dmx", direct, count),
        sun: await suns(stdin, `g${k}sun.oct`, "sun.dmx", count),
        dcClosed: await sky(stdin, `g${k}closed.oct`, "dc_closed.dmx", params, count),
      });
    }
    a.onProgress?.("combine", first, n);
    await a.reducer.chunk(first, count, { dcTotal, dcDirect, sun, groups });
  }
  return { commands: log, sunCount: K, litHours, blinds: summary };
}
