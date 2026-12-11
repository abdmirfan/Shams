/**
 * Worker side of the ground surface-temperature run (U4): from each cell's visibility of the sky
 * patches and of the sun at every run hour (and the trees on those rays), the hourly shortwave on
 * the cell and its sky view, then the 1-D model (groundtemp.ts). Cells with the same profile, the
 * same sky view and the same shortwave series share one model run.
 */
import { groundSurfaceTemperature, type GroundOptions, type GroundProfile, type GroundWeather } from "./groundtemp";
import { buildGlassIndex, glassTransmit, type GlassIndex, type GlassSet } from "./glass";
import { traceTrees, type TreeIndex, type TreeRay } from "./trees";

export interface GroundSetup {
  profiles: GroundProfile[];
  weather: GroundWeather;
  options: GroundOptions;
  /** Run hours. */
  hours: number;
  /** Sky patches: unit vectors in model axes (P × 3) and solid angles. */
  patchVectors: Float32Array;
  solidAngle: Float64Array;
  /** Diffuse sky per patch and run hour, W/m² on a surface facing the patch, hour-major (H × P). */
  diffuse: Float32Array;
  /** Sun directions of the hours with sun (model axes, S × 3), their run hour and DNI W/m². */
  sunVectors: Float32Array;
  sunHour: Int32Array;
  dni: Float32Array;
  /** Leaf-off flag per run hour (deciduous crowns). */
  leafOff: Uint8Array;
  /** First run hour returned (the output day) and how many. */
  outStart: number;
  outHours: number;
  /** Ray offset the visibility passes used (m). */
  offset: number;
  /** Per run hour, the direction the wind comes from (horizontal unit vector, model axes; 0,0 calm). */
  windFrom?: Float32Array;
  /** Per run hour, unobstructed global horizontal W/m², and the open ground's albedo: tilted cells get ρ·GHI·(1 − cos Σ)/2. */
  ghi?: Float32Array;
  groundAlbedo?: number;
  /** Ground level (model z): wall and roof cells take the wind at their height above it. */
  groundZ?: number;
  /**
   * The model's glass (not in the visibility occluder): sun and sky rays pass its τ_sol; for the
   * longwave sky view a ray through glass sees no sky (glass is opaque to longwave).
   */
  glass?: GlassSet | null;
}

/** Glass index per run setup, made once per worker. */
const glassOf = new WeakMap<GroundSetup, GlassIndex | null>();

export interface GroundChunk {
  points: Float32Array;
  normals: Float32Array;
  /** Sky-patch visibility bits (P directions) and sun visibility bits (S directions), per cell. */
  skyBits: Uint32Array;
  sunBits: Uint32Array;
  profile: Uint8Array;
  /** Longwave of the surroundings above air temperature per cell, 24 hours of day each (GroundOptions.lwExtra). */
  lwExtra?: Float32Array;
}

/** Hash of a series (FNV-1a over the float32 bits) for sharing runs between identical cells. */
function hashSeries(a: Float64Array, extra: number): string {
  const f = new Float32Array(a.length + 1);
  f.set(a); f[a.length] = extra;
  const u = new Uint32Array(f.buffer);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < u.length; i++) { h1 = Math.imul(h1 ^ u[i], 16777619); h2 = Math.imul(h2 ^ (u[i] >>> 7), 2246822519); }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

export interface GroundCellsResult {
  /** Hour-mean surface temperature °C, cell-major (cells × outHours). */
  surface: Float32Array;
  /** Hour-mean shortwave reaching the cell W/m² (sun, sky, ground-reflected; trees applied), cells × outHours. */
  irradiance: Float32Array;
  /** Sky view per cell (cosine-weighted, trees with leaves of the output day). */
  skyView: Float32Array;
  /** Shortwave absorbed over the output day, kWh/m², per cell. */
  absorbed: Float32Array;
  /** Model runs made (the rest shared). */
  runs: number;
}

export function groundCells(s: GroundSetup, c: GroundChunk, trees: { index: TreeIndex; scratch: TreeRay } | null): GroundCellsResult {
  const n = c.profile.length, P = s.solidAngle.length, S = s.sunHour.length, H = s.hours;
  const Wp = Math.ceil(P / 32), Ws = Math.max(1, Math.ceil(S / 32));
  const surface = new Float32Array(n * s.outHours), irradiance = new Float32Array(n * s.outHours), skyView = new Float32Array(n), absorbed = new Float32Array(n);
  // Full-sky normalisation of the cosine-weighted sky view (open horizontal ground = 1).
  let full = 0;
  for (let p = 0; p < P; p++) full += Math.max(0, s.patchVectors[3 * p + 2]) * s.solidAngle[p];
  const G = new Float64Array(H);
  const windward = new Float64Array(H);
  const memo = new Map<string, { g: Float64Array; sky: number; ww: Float64Array; cos: number; zw: number; out: Float64Array; lw: Float32Array | null }[]>();
  let runs = 0;
  const outMonthLeafOff = s.leafOff[s.outStart] === 1;
  let glass = glassOf.get(s);
  if (glass === undefined) { glass = buildGlassIndex(s.glass); glassOf.set(s, glass); }
  for (let i = 0; i < n; i++) {
    let nx = c.normals[3 * i], ny = c.normals[3 * i + 1], nz = c.normals[3 * i + 2];
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const ox = c.points[3 * i] + nx * s.offset, oy = c.points[3 * i + 1] + ny * s.offset, oz = c.points[3 * i + 2] + nz * s.offset;
    G.fill(0);
    let sv = 0;
    for (let p = 0; p < P; p++) {
      if (!(c.skyBits[i * Wp + (p >>> 5)] & (1 << (p & 31)))) continue;
      const dx = s.patchVectors[3 * p], dy = s.patchVectors[3 * p + 1], dz = s.patchVectors[3 * p + 2];
      const cs = nx * dx + ny * dy + nz * dz;
      if (cs <= 0) continue;
      let on = 1, off = 1;
      if (trees) { traceTrees(trees.index, trees.scratch, ox, oy, oz, dx, dy, dz); on = trees.scratch.on; off = trees.scratch.off; }
      const tg = glassTransmit(glass, ox, oy, oz, dx, dy, dz);
      // Longwave: glass on the way hides the sky. Shortwave: through it at τ_sol.
      if (!glass || glass.hit(ox, oy, oz, dx, dy, dz) === Infinity) sv += cs * s.solidAngle[p] * (outMonthLeafOff ? off : on);
      on *= tg; off *= tg;
      if (on === 0 && off === 0) continue;
      for (let h = 0; h < H; h++) {
        const d = s.diffuse[h * P + p];
        if (d > 0) G[h] += d * cs * (s.leafOff[h] ? off : on);
      }
    }
    for (let k = 0; k < S; k++) {
      if (!(c.sunBits[i * Ws + (k >>> 5)] & (1 << (k & 31)))) continue;
      const dx = s.sunVectors[3 * k], dy = s.sunVectors[3 * k + 1], dz = s.sunVectors[3 * k + 2];
      const cs = nx * dx + ny * dy + nz * dz;
      if (cs <= 0) continue;
      const h = s.sunHour[k];
      let f = glassTransmit(glass, ox, oy, oz, dx, dy, dz);
      if (f > 0 && trees) { traceTrees(trees.index, trees.scratch, ox, oy, oz, dx, dy, dz); f *= s.leafOff[h] ? trees.scratch.off : trees.scratch.on; }
      G[h] += s.dni[k] * cs * f;
    }
    const fSky = full > 0 ? sv / full : 0;
    skyView[i] = fSky;
    const prof = c.profile[i];
    const pr = s.profiles[prof];
    // Orientation: tilt for convection and the sky/air split; tilted cells also get the sunlight
    // reflected by the open ground, and the hourly windward/leeward side.
    const cosT = Math.abs(nz) > 0.999999 ? Math.sign(nz) : nz;
    if (cosT < 1 && s.ghi) {
      const f = ((s.groundAlbedo ?? 0.2) * (1 - cosT)) / 2;
      for (let h = 0; h < H; h++) G[h] += f * s.ghi[h];
    }
    const hl = Math.hypot(nx, ny);
    for (let h = 0; h < H; h++) {
      const wx = s.windFrom ? s.windFrom[2 * h] : 0, wy = s.windFrom ? s.windFrom[2 * h + 1] : 0;
      windward[h] = hl < 1e-9 || (wx === 0 && wy === 0) || nx * wx + ny * wy >= 0 ? 1 : 0;
    }
    // Wind height: ground cells as set (1.1 m); a wall or roof cell at its height above the ground.
    const zw = pr.inner ? Math.max(1, Math.round((c.points[3 * i + 2] - (s.groundZ ?? 0)) * 10) / 10) : (s.options.windHeight ?? 1.1);
    const lw = c.lwExtra ? c.lwExtra.subarray(24 * i, 24 * i + 24) : null;
    const key = `${prof}|${hashSeries(G, fSky)}|${cosT}|${zw}|${hashSeries(windward, 0)}${lw ? `|${hashSeries(Float64Array.from(lw), 0)}` : ""}`;
    // Shared only when everything the model sees is exactly equal (the hash just finds candidates).
    const bucket = memo.get(key) ?? [];
    let out = bucket.find((e) => e.sky === fSky && e.cos === cosT && e.zw === zw && e.g.every((v, h) => v === G[h]) && e.ww.every((v, h) => v === windward[h])
      && (lw ? !!e.lw && e.lw.every((v, h) => v === lw[h]) : !e.lw))?.out;
    if (!out) {
      const r = groundSurfaceTemperature(pr, s.weather, G, fSky, { ...s.options, cosTilt: cosT, windward, windHeight: zw, ...(lw ? { lwExtra: lw } : {}) });
      out = r.surface.subarray(s.outStart, s.outStart + s.outHours);
      bucket.push({ g: Float64Array.from(G), sky: fSky, ww: Float64Array.from(windward), cos: cosT, zw, out, lw: lw ? Float32Array.from(lw) : null });
      memo.set(key, bucket);
      runs++;
    }
    surface.set(out, i * s.outHours);
    for (let h = 0; h < s.outHours; h++) irradiance[i * s.outHours + h] = G[s.outStart + h];
    let abs = 0;
    for (let h = s.outStart; h < s.outStart + s.outHours; h++) abs += G[h];
    absorbed[i] = (abs * s.profiles[prof].solAbs) / 1000;
  }
  return { surface, irradiance, skyView, absorbed, runs };
}
