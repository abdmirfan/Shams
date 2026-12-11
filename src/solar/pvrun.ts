/**
 * A PV (or solar hot-water) run on the model: the steps between the analysis
 * grids and the result, on the worker pool. The UI thread only slices arrays
 * and adds up results (no-freeze rule): big arrays are cut into chunks only
 * when a worker takes them (moved, not copied) and long loops give the UI a turn.
 *
 * 1. Setup in every worker: hourly sky (Perez, sun at hh:30, NOAA), sun
 *    directions and weather (pvgrid.ts pvHours).
 * 2. Sky visibility of the chosen cells, two-sided, then each cell's panel
 *    face (the face that sees more sky).
 * 3. Racks on flat roofs (optional): the panel normal becomes the rack's
 *    tilt and azimuth; the sky rays stay valid (every sky direction in front
 *    of a tilted panel is also in front of the roof). Rack cells are flagged
 *    for the kernel, which adds the row-to-row shading and the roof reflection.
 * 4. Sun visibility: one ray per cell and sun hour, from the panel face.
 * 5. Hourly kernel per cell (pvgrid.ts pvCells) and the system total per
 *    hour, then losses and the inverter (pvmodel.ts) on the system total.
 * 6. Unshaded tilt x azimuth sweep: the optimum, the "usable" threshold
 *    (cells reaching 80 % of the unshaded optimum, research spec U9) and
 *    the tilt-and-orientation chart.
 */
import type { AnalysisGrid } from "../analysis/grid";
import type { SunHoursPool } from "../analysis/pool";
import { wordsPerCell } from "../analysis/radiation";
import { effectiveRayOffset } from "../analysis/sunhours";
import type { Tree } from "../urban/trees";
import type { PvCellsResult, PvSystemSpec, PvWeather } from "./pvgrid";
import { COLLECTORS, INVERTER, inverterAc, inverterDcRating, type CollectorType, MODULES, T_NOCT, totalLoss, WIND_TWO_STORY_M, type CollectorSpec, type Losses, type ModuleType, type Mounting } from "./pvmodel";

export interface PvRunInput {
  pool: SunHoursPool;
  grids: AnalysisGrid[];
  /** Per grid, 1 for cells that may carry panels (others are skipped: value NaN). Default: every surface cell. */
  eligible?: Uint8Array[];
  weather: PvWeather;
  /** Degrees counter-clockwise from model +Y to north. */
  north: number;
  density: 1 | 2;
  albedo: number;
  /** Reflectance of the roof under racks (default: `albedo`). */
  roofAlbedo?: number;
  /** Which oriented panel faces may carry panels: "roofs" keeps faces pointing up (nz >= 0.5), "roofsFacades" also walls, "all" every face. Default: no filter. */
  panelFilter?: "roofs" | "roofsFacades" | "all";
  mode: "pv" | "thermal";
  module: ModuleType;
  /** Override of the module's STC efficiency (0..1). */
  efficiency?: number;
  /** Mounting of the flush (non-rack) cells; rack cells are always open rack. */
  mounting: Mounting;
  /** Flat roofs (slope <= 10°) get racks at this tilt and azimuth (degrees; azimuth clockwise from true north). */
  rack?: { tilt: number; azimuth: number };
  losses: Losses;
  dcAcRatio?: number;
  collectorType?: CollectorType;
  /** Overrides the collector type's coefficients. */
  collector?: CollectorSpec;
  /** Mean fluid temperature, °C (default from the collector type). */
  tFluid?: number;
  /** Ray start offset (m), default 0.1. */
  offset?: number;
  /**
   * Largest |coordinate| of the whole scene (prepare's maxAbs): the sky and sun passes and the
   * tree tracing then all start their rays at the same offset, however far the context reaches.
   */
  maxAbs?: number;
  /** Trees (U3): crowns filter the sky and the sun seen by each panel; trunks block. */
  trees?: readonly Tree[];
  /** Months 1–12 in which deciduous crowns are leafless (default none). */
  leafOffMonths?: number[];
  signal?: AbortSignal;
  onProgress?: (stage: PvStage, fraction: number) => void;
}

export type PvStage = "setup" | "sky" | "sun" | "yield" | "sweep";

export interface PvRunResult {
  /** Per grid and cell: AC energy per m2 of surface per year (pv) or useful heat kWh/m2 (thermal); NaN = not eligible. */
  perArea: Float32Array[];
  /** Per grid and cell: AC kWh per kWp per year (pv) or kWh per m2 of aperture (thermal); NaN = not eligible. */
  specific: Float32Array[];
  /** Per grid and cell: plane-of-array irradiance, kWh/m2 per year. */
  poa: Float32Array[];
  /** Per grid and cell: 1 when the cell reaches the usable threshold. */
  usable: Uint8Array[];
  /** Per grid: 12 monthly values per cell of `specific`. */
  monthly: Float32Array[];
  /** System of all usable cells. */
  system: {
    kWp: number; area: number;
    /** pv: AC kWh per year; thermal: kWh heat per year. */
    annual: number;
    monthly: number[];
    /** AC kWh per kWp per year (pv). */
    specificYield: number;
    /** Hourly AC output, kW (8760). */
    hourly: Float32Array;
  };
  /** Unshaded sweep: tilt x azimuth -> AC kWh/kWp (pv) or kWh/m2 (thermal), and the best orientation. */
  sweep: { tilts: number[]; azimuths: number[]; specific: Float32Array; best: { tilt: number; azimuth: number; specific: number; poa: number } };
  /** Panel area per m2 of surface (racks: ground coverage ratio; flush: 1). */
  coverage: { flush: number; rack: number };
  /** Totals of the loss chain actually used (fraction), and the inverter's mean efficiency over the year. */
  lossFraction: number;
  inverterMean: number;
  hoursUsed: number;
  /** Eligible cells dropped because their panel face points down (soffits, undersides). */
  excluded: number;
  seconds: number;
}

let nextKey = 1;

function abortError(): Error {
  return new DOMException("The run was cancelled", "AbortError");
}

/**
 * Ground coverage ratio of rack rows that do not shade each other at the winter solstice: slope length over
 * row pitch, 1 / (cos t + sin t / tan(theta_p)), where theta_p is the sun's profile angle (its elevation seen
 * along the rows) at the design hour.
 * - Design hour: solar noon when the sun is within 60° of the direction the rack faces
 *   (tan theta_p = tan h / cos(gamma_s - gamma_rack)); for racks turned more than 60° from the noon sun
 *   (east or west facing) the 9:00 or 15:00 solar hour, whichever has the sun nearer the rack's front.
 * - Racks facing away from the sun all day (cos < 0.3 even then) use the plain noon altitude, the cautious
 *   rule of the first version.
 * Azimuth in degrees clockwise from true north; default: facing the noon sun of the winter solstice.
 */
export function rackCoverage(tiltDeg: number, latDeg: number, azimuthDeg?: number): number {
  const t = (tiltDeg * Math.PI) / 180;
  if (t <= 1e-6) return 1;
  const noonAlt = ((90 - Math.abs(latDeg) - 23.44) * Math.PI) / 180;
  if (noonAlt <= 0.02) return 0.2;
  const phi = (latDeg * Math.PI) / 180, delta = ((latDeg >= 0 ? -23.44 : 23.44) * Math.PI) / 180;
  const at = (hourAngleDeg: number) => {
    const H = (hourAngleDeg * Math.PI) / 180;
    const sinH = Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(H);
    const alt = Math.asin(sinH);
    const gammaS = Math.atan2(-Math.cos(delta) * Math.sin(H), Math.sin(delta) * Math.cos(phi) - Math.cos(delta) * Math.sin(phi) * Math.cos(H));
    return { alt, gammaS };
  };
  let noon = at(0);
  const gammaR = azimuthDeg === undefined ? noon.gammaS : (azimuthDeg * Math.PI) / 180;
  let c = Math.cos(noon.gammaS - gammaR);
  let sun = noon;
  if (c < 0.5) {
    const m = at(-45), e = at(45);
    const cm = Math.cos(m.gammaS - gammaR), ce = Math.cos(e.gammaS - gammaR);
    if (Math.max(cm, ce) > c) { sun = cm >= ce ? m : e; c = Math.max(cm, ce); }
  }
  if (c < 0.3) return Math.min(1, 1 / (Math.cos(t) + Math.sin(t) / Math.tan(noonAlt)));
  const tanP = Math.tan(sun.alt) / c;
  return Math.min(1, 1 / (Math.cos(t) + Math.sin(t) / tanP));
}

/** Gives the browser a turn (and checks the cancel signal) when `limitMs` of work have passed: no long UI-thread blocks. */
function breather(signal?: AbortSignal, limitMs = 8): () => Promise<void> {
  let t = performance.now();
  return async () => {
    if (performance.now() - t < limitMs) return;
    await new Promise<void>((r) => setTimeout(r, 0));
    if (signal?.aborted) throw abortError();
    t = performance.now();
  };
}

export async function runPv(input: PvRunInput): Promise<PvRunResult> {
  const { pool, signal } = input;
  try {
    return await runPvInner(input);
  } finally {
    // Free the run tables (hourly sky, diffuse cache: tens of MB per worker), also after a cancel: a cancel
    // caught between worker requests leaves the workers alive with their tables; on workers a cancel
    // already ended, callAll does nothing.
    await pool.callAll("pvRelease", {}).catch(() => undefined);
  }
}

async function runPvInner(input: PvRunInput): Promise<PvRunResult> {
  const t0 = Date.now();
  const { pool, grids, signal } = input;
  const progress = input.onProgress ?? (() => {});
  const breathe = breather(signal);
  const mod = MODULES[input.module];
  const efficiency = input.efficiency ?? mod.efficiency;
  const thermal = input.mode === "thermal";
  const rackGcr = input.rack ? rackCoverage(input.rack.tilt, input.weather.location.lat, input.rack.azimuth) : 1;
  const spec: PvSystemSpec = {
    mode: input.mode, efficiency, gamma: mod.gamma,
    // Flush cells use the mounting's T_NOCT, rack cells the open-rack one (SAM / PVWatts v8).
    tNoct: T_NOCT[input.mounting], tNoctRack: T_NOCT.openRack, rackGcr: input.rack ? rackGcr : undefined,
    // PV: AR-coated module glass. Collectors: plain glass cover, none when unglazed.
    arIndex: !thermal ? mod.arIndex : undefined,
    noCover: thermal && input.collectorType === "unglazed",
    collector: thermal ? (input.collector ?? COLLECTORS[input.collectorType ?? "glazedFlatPlate"]) : undefined,
    tFluid: input.tFluid ?? (thermal ? COLLECTORS[input.collectorType ?? "glazedFlatPlate"].tFluid : undefined),
    // Dust on the collector cover lowers its transmittance: the optical term only (pvmodel.ts collectorHeat).
    soiling: thermal ? input.losses.soiling / 100 : undefined,
  };
  const key = nextKey++;
  // Trees: the tracing uses the visibility passes' ray offset (raised far from the origin as they do).
  let treeArgs: { list: Tree[]; leafOff: Uint8Array; offset: number } | undefined;
  if (input.trees?.length) {
    let maxAbs = input.maxAbs ?? 0;
    for (const g of input.grids) for (let i = 0; i < g.centroids.length; i++) { const v = Math.abs(g.centroids[i]); if (v > maxAbs) maxAbs = v; }
    const leafOff = new Uint8Array(12);
    for (const m of input.leafOffMonths ?? []) if (m >= 1 && m <= 12) leafOff[m - 1] = 1;
    treeArgs = { list: input.trees.map((t) => ({ ...t })), leafOff, offset: effectiveRayOffset(input.offset ?? 0.1, maxAbs) };
  }
  const setup = { fn: "pvSetup", args: { key, weather: input.weather, density: input.density, north: input.north, albedo: input.albedo, roofAlbedo: input.roofAlbedo ?? input.albedo, spec, trees: treeArgs } };

  // ---- 1. setup (also gives the sun directions)
  progress("setup", 0);
  const sun = await pool.call<{ sunDirs: Float32Array; sunCount: number; hours: number }>("pvSetup", setup.args, { signal });
  if (signal?.aborted) throw abortError();

  // Cells taking part, gathered over the grids (typed arrays; the UI thread gets a turn every few ms).
  let N = 0;
  for (let gi = 0; gi < grids.length; gi++) {
    const g = grids[gi], e = input.eligible?.[gi];
    if (e) for (let c = 0; c < g.count; c++) N += e[c] ? 1 : 0;
    else if (g.kind === "surface") N += g.count;
  }
  const selGrid = new Uint32Array(N), selCell = new Uint32Array(N);
  const points = new Float32Array(3 * N), normals = new Float32Array(3 * N), heights = new Float32Array(N);
  // Lowest point of the model: wind heights are above it (the model may sit at the site's elevation).
  let zMin = Infinity;
  for (const g of grids) {
    for (let c = 0; c < g.count; c++) {
      const z = g.centroids[3 * c + 2];
      if (z < zMin) zMin = z;
      if ((c & 32767) === 32767) await breathe();
    }
    await breathe();
  }
  if (!Number.isFinite(zMin)) zMin = 0;
  let n = 0;
  for (let gi = 0; gi < grids.length; gi++) {
    const g = grids[gi], e = input.eligible?.[gi];
    for (let c = 0; c < g.count; c++) {
      if (!(e ? e[c] : g.kind === "surface")) continue;
      selGrid[n] = gi; selCell[n] = c;
      for (let k = 0; k < 3; k++) { points[3 * n + k] = g.centroids[3 * c + k]; normals[3 * n + k] = g.normals[3 * c + k]; }
      heights[n] = Math.max(0, g.centroids[3 * c + 2] - zMin);
      n++;
      if ((n & 16383) === 0) await breathe();
    }
  }

  // ---- 2. sky visibility (two-sided) and panel faces
  const P = input.density === 2 ? 577 : 145;
  const dirsCount = 2 * P;
  const dirVectors = await skyDirections(pool, key, setup.args, signal);
  const skyBits = await pool.runVisibility({ points, normals, dirs: { count: dirsCount, vectors: dirVectors }, twoSided: true, offset: input.offset, maxAbs: input.maxAbs },
    { signal, onProgress: (f) => progress("sky", f) });
  const Wsky = wordsPerCell(dirsCount);
  const chunk = Math.max(256, Math.ceil(N / (pool.size * 8)));
  const ranges: [number, number][] = [];
  for (let s = 0; s < N; s += chunk) ranges.push([s, Math.min(N, s + chunk)]);
  // Chunks are cut from the big arrays only when a worker takes them, and moved: no model-sized copy is made on this thread.
  const oriented = await pool.mapChunks<Float32Array>(setup, "pvOrient", ranges.map(([s, e]) => () => {
    const args = { key, normals: normals.slice(3 * s, 3 * e), skyBits: skyBits.slice(s * Wsky, e * Wsky) };
    return { args, transfer: [args.normals.buffer, args.skyBits.buffer] };
  }), { signal });
  const panel = new Float32Array(3 * N);
  ranges.forEach(([s], i) => panel.set(oriented[i], 3 * s));
  await breathe();

  // Panel faces that may not carry panels: face-down ones left after orientation (soffits, undersides).
  const skip = new Uint8Array(N);
  let excluded = 0;
  if (input.panelFilter) {
    for (let i = 0; i < N; i++) {
      const nz = panel[3 * i + 2];
      const ok = nz >= 0.5 || (input.panelFilter === "roofsFacades" && Math.abs(nz) <= 0.3) || input.panelFilter === "all";
      if (!ok) { skip[i] = 1; excluded++; }
      if ((i & 32767) === 32767) await breathe();
    }
  }

  // ---- 3. racks on flat roofs
  const coverage = new Float32Array(N).fill(1);
  const rackFlag = new Uint8Array(N);
  if (input.rack) {
    const tr = (input.rack.tilt * Math.PI) / 180, ar = (input.rack.azimuth * Math.PI) / 180;
    const a0 = (input.north * Math.PI) / 180;
    const x = Math.sin(tr) * Math.sin(ar), y = Math.sin(tr) * Math.cos(ar), z = Math.cos(tr);
    const rx = x * Math.cos(a0) - y * Math.sin(a0), ry = x * Math.sin(a0) + y * Math.cos(a0);
    const flat = Math.cos((10 * Math.PI) / 180);
    for (let i = 0; i < N; i++) {
      if (!skip[i] && panel[3 * i + 2] >= flat) {
        panel[3 * i] = rx; panel[3 * i + 1] = ry; panel[3 * i + 2] = z;
        coverage[i] = rackGcr;
        rackFlag[i] = 1;
      }
    }
  }

  // ---- 4. sun visibility from the panel face
  const sunBits = await pool.runVisibility({ points, normals: panel, dirs: { count: sun.sunCount, vectors: sun.sunDirs }, twoSided: false, offset: input.offset, maxAbs: input.maxAbs },
    { signal, onProgress: (f) => progress("sun", f) });
  const Wsun = wordsPerCell(sun.sunCount);

  // ---- 6 first (cheap, one worker): unshaded sweep, needed for the usable threshold.
  // Run like the other steps (tables rebuilt first when the workers were recreated since the setup).
  // Wind class of the sweep: that of most of the cells.
  progress("sweep", 0);
  let tall = 0;
  for (let i = 0; i < N; i++) if (!skip[i] && heights[i] > WIND_TWO_STORY_M) tall++;
  const sweepHeight = 2 * tall > N - excluded ? 2 * WIND_TWO_STORY_M : 0;
  const sweep = (await pool.mapChunks<{ tilts: number[]; azimuths: number[]; specific: Float32Array; poa: Float32Array; best: PvRunResult["sweep"]["best"] }>(
    setup, "pvSweep", [{ args: { key, north: input.north, windHeight: sweepHeight, openRack: !!input.rack } }], { signal }))[0];

  // ---- 5. kernel. Capacity per cell: kWp (pv: area x coverage x efficiency) or aperture m2 (thermal).
  const capacityOf = (i: number) => {
    if (skip[i]) return 0;
    const a = grids[selGrid[i]].areas[selCell[i]] * coverage[i];
    return !thermal ? a * efficiency : a;
  };
  const minSpecific = 0.8 * sweep.best.specific;
  const parts = await pool.mapChunks<PvCellsResult>(setup, "pvChunk", ranges.map(([s, e]) => () => {
    const cap = new Float32Array(e - s);
    for (let i = s; i < e; i++) cap[i - s] = capacityOf(i);
    const args = {
      key, minSpecific, normals: panel.slice(3 * s, 3 * e), heights: heights.slice(s, e), capacity: cap, rack: rackFlag.slice(s, e),
      skyBits: skyBits.slice(s * Wsky, e * Wsky), sunBits: sunBits.slice(s * Wsun, e * Wsun),
      ...(treeArgs ? { points: points.slice(3 * s, 3 * e) } : {}),
    };
    const transfer: Transferable[] = [args.normals.buffer, args.heights.buffer, args.capacity.buffer, args.rack.buffer, args.skyBits.buffer, args.sunBits.buffer];
    if (args.points) transfer.push(args.points.buffer);
    return { args, transfer };
  }), { signal, onProgress: (f) => progress("yield", f) });

  // ---- results per cell
  // PV: the loss chain on the system total. Thermal: dust acts inside the kernel on the optical term (spec.soiling).
  const lossFraction = !thermal ? totalLoss(input.losses) : input.losses.soiling / 100;
  const keep = !thermal ? 1 - lossFraction : 1;
  const specific = grids.map((g) => new Float32Array(g.count).fill(NaN));
  const perArea = grids.map((g) => new Float32Array(g.count).fill(NaN));
  const poa = grids.map((g) => new Float32Array(g.count).fill(NaN));
  const usable = grids.map((g) => new Uint8Array(g.count));
  const monthly = grids.map((g) => new Float32Array(12 * g.count).fill(NaN));
  const covGrid = grids.map((g) => new Float32Array(g.count).fill(1));
  const systemSeries = new Float64Array(sun.hours);
  let kWp = 0, area = 0;
  for (let ci = 0; ci < ranges.length; ci++) {
    const [s] = ranges[ci];
    const r = parts[ci];
    for (let h = 0; h < r.systemHourly.length; h++) systemSeries[h] += r.systemHourly[h];
    for (let i = 0; i < r.specific.length; i++) {
      if (skip[s + i]) continue;
      const g = selGrid[s + i], c = selCell[s + i];
      specific[g][c] = r.specific[i];
      poa[g][c] = r.poa[i];
      covGrid[g][c] = coverage[s + i];
      for (let m = 0; m < 12; m++) monthly[g][12 * c + m] = r.monthly[12 * i + m];
      if (r.inSystem[i]) {
        usable[g][c] = 1;
        kWp += capacityOf(s + i);
        area += grids[g].areas[c] * coverage[s + i];
      }
    }
    await breathe();
  }

  // ---- system: losses, inverter, hourly to 8760
  const hoys = await hourIndex(pool, key, setup, signal);
  const hourly = new Float32Array(8760);
  const dcAc = input.dcAcRatio ?? INVERTER.dcAcRatio;
  // PVWatts: P_dc0 = P_ac0 / eta_nom, P_ac0 = kWp / (DC-AC ratio).
  const invRating = inverterDcRating(kWp, dcAc);
  let annual = 0, dcAfterLoss = 0;
  const monthlySys = new Array(12).fill(0);
  for (let h = 0; h < systemSeries.length; h++) {
    const dc = systemSeries[h] * keep;
    const out = !thermal ? inverterAc(dc, invRating) : dc;
    hourly[hoys.hoy[h]] = out;
    annual += out;
    dcAfterLoss += dc;
    monthlySys[hoys.month[h]] += out;
  }
  const inverterMean = !thermal ? (dcAfterLoss > 0 ? annual / dcAfterLoss : INVERTER.nominal) : 1;

  // Per-cell AC: DC x (1 - losses) x the system's mean inverter efficiency.
  const toAc = !thermal ? keep * inverterMean : 1;
  for (let g = 0; g < grids.length; g++) {
    const count = grids[g].count;
    for (let c = 0; c < count; c++) {
      if (!Number.isFinite(specific[g][c])) continue;
      specific[g][c] *= toAc;
      for (let m = 0; m < 12; m++) monthly[g][12 * c + m] *= toAc;
      perArea[g][c] = specific[g][c] * (!thermal ? efficiency * covGrid[g][c] : covGrid[g][c]);
      if ((c & 16383) === 16383) await breathe();
    }
    await breathe();
  }
  const sweepAc = Float32Array.from(sweep.specific, (v) => v * toAc);

  return {
    perArea, specific, poa, usable, monthly,
    system: { kWp: !thermal ? kWp : 0, area, annual, monthly: monthlySys, specificYield: !thermal && kWp > 0 ? annual / kWp : 0, hourly },
    sweep: { tilts: sweep.tilts, azimuths: sweep.azimuths, specific: sweepAc, best: { ...sweep.best, specific: sweep.best.specific * toAc } },
    coverage: { flush: 1, rack: rackGcr },
    lossFraction, inverterMean, hoursUsed: sun.hours, excluded, seconds: (Date.now() - t0) / 1000,
  };
}

/** Sky/ground patch directions of the run, in model axes (from a worker: no sky maths on the UI thread). */
async function skyDirections(pool: SunHoursPool, key: number, setupArgs: unknown, signal?: AbortSignal): Promise<Float32Array> {
  const r = await pool.mapChunks<Float32Array>({ fn: "pvSetup", args: setupArgs }, "pvDirections", [{ args: { key } }], { signal });
  return r[0];
}

/** Hour of year and month of each kept hour of the run. */
async function hourIndex(pool: SunHoursPool, key: number, setup: { fn: string; args: unknown }, signal?: AbortSignal): Promise<{ hoy: Uint16Array; month: Uint8Array }> {
  const r = await pool.mapChunks<{ hoy: Uint16Array; month: Uint8Array }>(setup, "pvHourIndex", [{ args: { key } }], { signal });
  return r[0];
}
