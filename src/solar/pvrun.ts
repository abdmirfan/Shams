/**
 * A PV (or solar hot-water) run on the model: the steps between the analysis
 * grids and the result, on the worker pool. The UI thread only slices arrays
 * and adds up results (no-freeze rule).
 *
 * 1. Setup in every worker: hourly sky (Perez, sun at hh:30, NOAA), sun
 *    directions and weather (pvgrid.ts pvHours).
 * 2. Sky visibility of the chosen cells, two-sided, then each cell's panel
 *    face (the face that sees more sky).
 * 3. Racks on flat roofs (optional): the panel normal becomes the rack's
 *    tilt and azimuth; the sky rays stay valid (every sky direction in front
 *    of a tilted panel is also in front of the roof).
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
import type { PvCellsResult, PvSystemSpec, PvWeather } from "./pvgrid";
import { COLLECTORS, INVERTER, inverterAc, type CollectorType, MODULES, T_NOCT, totalLoss, type CollectorSpec, type Losses, type ModuleType, type Mounting } from "./pvmodel";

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
  mode: "pv" | "thermal";
  module: ModuleType;
  /** Override of the module's STC efficiency (0..1). */
  efficiency?: number;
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
  seconds: number;
}

let nextKey = 1;

function abortError(): Error {
  return new DOMException("The run was cancelled", "AbortError");
}

/** Ground coverage ratio of rack rows that do not shade each other at solar noon on the winter solstice. */
export function rackCoverage(tiltDeg: number, latDeg: number): number {
  const t = (tiltDeg * Math.PI) / 180;
  const noonAlt = ((90 - Math.abs(latDeg) - 23.44) * Math.PI) / 180;
  if (t <= 1e-6) return 1;
  if (noonAlt <= 0.02) return 0.2;
  return Math.min(1, 1 / (Math.cos(t) + Math.sin(t) / Math.tan(noonAlt)));
}

export async function runPv(input: PvRunInput): Promise<PvRunResult> {
  const t0 = Date.now();
  const { pool, grids, signal } = input;
  const progress = input.onProgress ?? (() => {});
  const mod = MODULES[input.module];
  const efficiency = input.efficiency ?? mod.efficiency;
  const spec: PvSystemSpec = {
    mode: input.mode, efficiency, gamma: mod.gamma, tNoct: T_NOCT[input.mounting],
    // PV: AR-coated module glass. Collectors: plain glass cover, none when unglazed.
    arIndex: input.mode === "pv" ? mod.arIndex : undefined,
    noCover: input.mode === "thermal" && input.collectorType === "unglazed",
    collector: input.mode === "thermal" ? (input.collector ?? COLLECTORS[input.collectorType ?? "glazedFlatPlate"]) : undefined,
    tFluid: input.tFluid ?? (input.mode === "thermal" ? COLLECTORS[input.collectorType ?? "glazedFlatPlate"].tFluid : undefined),
  };
  const key = nextKey++;
  const setup = { fn: "pvSetup", args: { key, weather: input.weather, density: input.density, north: input.north, albedo: input.albedo, spec } };

  // ---- 1. setup (also gives the sun directions)
  progress("setup", 0);
  const sun = await pool.call<{ sunDirs: Float32Array; sunCount: number; hours: number }>("pvSetup", setup.args, { signal });
  if (signal?.aborted) throw abortError();

  // Cells taking part, gathered over the grids.
  const sel: { g: number; c: number }[] = [];
  grids.forEach((g, gi) => {
    const e = input.eligible?.[gi];
    for (let c = 0; c < g.count; c++) if (e ? e[c] : g.kind === "surface") sel.push({ g: gi, c });
  });
  const N = sel.length;
  const points = new Float32Array(3 * N), normals = new Float32Array(3 * N), heights = new Float32Array(N);
  sel.forEach(({ g, c }, i) => {
    const gr = grids[g];
    for (let k = 0; k < 3; k++) { points[3 * i + k] = gr.centroids[3 * c + k]; normals[3 * i + k] = gr.normals[3 * c + k]; }
    heights[i] = Math.max(0, gr.centroids[3 * c + 2]);
  });

  // ---- 2. sky visibility (two-sided) and panel faces
  const P = input.density === 2 ? 577 : 145;
  const dirsCount = 2 * P;
  const dirVectors = await skyDirections(pool, key, setup.args, signal);
  const skyBits = await pool.runVisibility({ points, normals, dirs: { count: dirsCount, vectors: dirVectors }, twoSided: true, offset: input.offset },
    { signal, onProgress: (f) => progress("sky", f) });
  const Wsky = wordsPerCell(dirsCount);
  const chunk = Math.max(256, Math.ceil(N / (pool.size * 8)));
  const ranges: [number, number][] = [];
  for (let s = 0; s < N; s += chunk) ranges.push([s, Math.min(N, s + chunk)]);
  const oriented = await pool.mapChunks<Float32Array>(setup, "pvOrient",
    ranges.map(([s, e]) => ({ args: { key, normals: normals.slice(3 * s, 3 * e), skyBits: skyBits.slice(s * Wsky, e * Wsky) } })), { signal });
  const panel = new Float32Array(3 * N);
  ranges.forEach(([s], i) => panel.set(oriented[i], 3 * s));

  // ---- 3. racks on flat roofs
  const rackGcr = input.rack ? rackCoverage(input.rack.tilt, input.weather.location.lat) : 1;
  const coverage = new Float32Array(N).fill(1);
  if (input.rack) {
    const tr = (input.rack.tilt * Math.PI) / 180, ar = (input.rack.azimuth * Math.PI) / 180;
    const a0 = (input.north * Math.PI) / 180;
    const x = Math.sin(tr) * Math.sin(ar), y = Math.sin(tr) * Math.cos(ar), z = Math.cos(tr);
    const rx = x * Math.cos(a0) - y * Math.sin(a0), ry = x * Math.sin(a0) + y * Math.cos(a0);
    const flat = Math.cos((10 * Math.PI) / 180);
    for (let i = 0; i < N; i++) {
      if (panel[3 * i + 2] >= flat) {
        panel[3 * i] = rx; panel[3 * i + 1] = ry; panel[3 * i + 2] = z;
        coverage[i] = rackGcr;
      }
    }
  }

  // ---- 4. sun visibility from the panel face
  const sunBits = await pool.runVisibility({ points, normals: panel, dirs: { count: sun.sunCount, vectors: sun.sunDirs }, twoSided: false, offset: input.offset },
    { signal, onProgress: (f) => progress("sun", f) });
  const Wsun = wordsPerCell(sun.sunCount);

  // ---- 6 first (cheap, one worker): unshaded sweep, needed for the usable threshold
  progress("sweep", 0);
  const sweep = await pool.call<{ tilts: number[]; azimuths: number[]; specific: Float32Array; poa: Float32Array; best: PvRunResult["sweep"]["best"] }>(
    "pvSweep", { key, north: input.north }, { signal });

  // ---- 5. kernel. Capacity per cell: kWp (pv: area x coverage x efficiency) or aperture m2 (thermal).
  const capacityOf = (i: number) => {
    const { g, c } = sel[i];
    const a = grids[g].areas[c] * coverage[i];
    return input.mode === "pv" ? a * efficiency : a;
  };
  const minSpecific = 0.8 * sweep.best.specific;
  const parts = await pool.mapChunks<PvCellsResult>(setup, "pvChunk", ranges.map(([s, e]) => {
    const cap = new Float32Array(e - s);
    for (let i = s; i < e; i++) cap[i - s] = capacityOf(i);
    const args = {
      key, minSpecific, normals: panel.slice(3 * s, 3 * e), heights: heights.slice(s, e), capacity: cap,
      skyBits: skyBits.slice(s * Wsky, e * Wsky), sunBits: sunBits.slice(s * Wsun, e * Wsun),
    };
    return { args, transfer: [args.normals.buffer, args.heights.buffer, args.capacity.buffer, args.skyBits.buffer, args.sunBits.buffer] };
  }), { signal, onProgress: (f) => progress("yield", f) });

  // ---- results per cell
  const lossFraction = input.mode === "pv" ? totalLoss(input.losses) : 0;
  const keep = 1 - lossFraction;
  const specific = grids.map((g) => new Float32Array(g.count).fill(NaN));
  const perArea = grids.map((g) => new Float32Array(g.count).fill(NaN));
  const poa = grids.map((g) => new Float32Array(g.count).fill(NaN));
  const usable = grids.map((g) => new Uint8Array(g.count));
  const monthly = grids.map((g) => new Float32Array(12 * g.count).fill(NaN));
  const systemSeries = new Float64Array(sun.hours);
  let kWp = 0, area = 0;
  ranges.forEach(([s], ci) => {
    const r = parts[ci];
    for (let h = 0; h < r.systemHourly.length; h++) systemSeries[h] += r.systemHourly[h];
    for (let i = 0; i < r.specific.length; i++) {
      const { g, c } = sel[s + i];
      specific[g][c] = r.specific[i];
      poa[g][c] = r.poa[i];
      for (let m = 0; m < 12; m++) monthly[g][12 * c + m] = r.monthly[12 * i + m];
      if (r.inSystem[i]) {
        usable[g][c] = 1;
        kWp += capacityOf(s + i);
        area += grids[g].areas[c] * coverage[s + i];
      }
    }
  });

  // ---- system: losses, inverter, hourly to 8760
  const hoys = await hourIndex(pool, key, setup.args, signal);
  const hourly = new Float32Array(8760);
  const dcAc = input.dcAcRatio ?? INVERTER.dcAcRatio;
  const invRating = kWp / dcAc;
  let annual = 0, dcAfterLoss = 0;
  const monthlySys = new Array(12).fill(0);
  for (let h = 0; h < systemSeries.length; h++) {
    const dc = systemSeries[h] * keep;
    const out = input.mode === "pv" ? inverterAc(dc, invRating) : dc;
    hourly[hoys.hoy[h]] = out;
    annual += out;
    dcAfterLoss += dc;
    monthlySys[hoys.month[h]] += out;
  }
  const inverterMean = input.mode === "pv" ? (dcAfterLoss > 0 ? annual / dcAfterLoss : INVERTER.nominal) : 1;

  // Per-cell AC: DC x (1 - losses) x the system's mean inverter efficiency.
  const toAc = input.mode === "pv" ? keep * inverterMean : 1;
  const covOf = new Map<number, number>();
  sel.forEach(({ g, c }, i) => covOf.set(g * 1e9 + c, coverage[i]));
  grids.forEach((gr, g) => {
    for (let c = 0; c < gr.count; c++) {
      if (!Number.isFinite(specific[g][c])) continue;
      specific[g][c] *= toAc;
      for (let m = 0; m < 12; m++) monthly[g][12 * c + m] *= toAc;
      const cov = covOf.get(g * 1e9 + c) ?? 1;
      perArea[g][c] = specific[g][c] * (input.mode === "pv" ? efficiency * cov : cov);
    }
  });
  const sweepAc = Float32Array.from(sweep.specific, (v) => v * toAc);

  return {
    perArea, specific, poa, usable, monthly,
    system: { kWp: input.mode === "pv" ? kWp : 0, area, annual, monthly: monthlySys, specificYield: input.mode === "pv" && kWp > 0 ? annual / kWp : 0, hourly },
    sweep: { tilts: sweep.tilts, azimuths: sweep.azimuths, specific: sweepAc, best: { ...sweep.best, specific: sweep.best.specific * toAc } },
    coverage: { flush: 1, rack: rackGcr },
    lossFraction, inverterMean, hoursUsed: sun.hours, seconds: (Date.now() - t0) / 1000,
  };
}

/** Sky/ground patch directions of the run, in model axes (from a worker: no sky maths on the UI thread). */
async function skyDirections(pool: SunHoursPool, key: number, setupArgs: unknown, signal?: AbortSignal): Promise<Float32Array> {
  const r = await pool.mapChunks<Float32Array>({ fn: "pvSetup", args: setupArgs }, "pvDirections", [{ args: { key } }], { signal });
  return r[0];
}

/** Hour of year and month of each kept hour of the run. */
async function hourIndex(pool: SunHoursPool, key: number, setupArgs: unknown, signal?: AbortSignal): Promise<{ hoy: Uint16Array; month: Uint8Array }> {
  const r = await pool.mapChunks<{ hoy: Uint16Array; month: Uint8Array }>({ fn: "pvSetup", args: setupArgs }, "pvHourIndex", [{ args: { key } }], { signal });
  return r[0];
}
