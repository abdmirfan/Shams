/**
 * The common shape of an analysis result, for code that consumes results
 * without knowing the analysis (reports, comparisons, raw exports).
 *
 * Owned by the V2 analyses thread; the reports thread (src/reports, src/architect)
 * imports these types and never reads an analysis's internals.
 */
import type { AnalysisGrid } from "./grid";

/** Everything needed to reproduce a result (docs/ladybug-parity.md section 11). */
export interface ResultStamp {
  /** SHA-256 of the model file(s). */
  modelSha256?: string;
  /** Climate release, e.g. "Baghdad ERA5 2026.2". */
  weather?: string;
  /** Material library version, e.g. "2026.12-m1.1", when materials were used. */
  materialLibrary?: string;
  /** External engine, e.g. { name: "Radiance", version: "6.1", sha256 }. */
  engine?: { name: string; version: string; sha256?: string };
  /** Noor version that made the result. */
  noorVersion?: string;
  /** ISO time the run finished. */
  finished: string;
}

/** One printable setting: label in the UI language, value as shown, optional unit. */
export interface PrintedSetting { label: string; value: string; unit?: string }

/** Where a cell lies in the model (reports group results by surface, object and room). */
export interface CellOrigin {
  /** Per cell: index of the analysis surface (grid source mesh). */
  surfaceId: Uint32Array;
  /** Per cell: object index within its layer, -1 when unknown. */
  objectId?: Int32Array;
  /** Per cell: room index, -1 outside rooms (when rooms exist). */
  roomId?: Int32Array;
  /** Per cell: 1 when the cell lies on glass. */
  glass?: Uint8Array;
}

export interface AnalysisResult<K extends string = string> {
  kind: K;
  grids: AnalysisGrid[];
  /** Main value per cell, one array per grid. */
  values: Float32Array[];
  /** Further named per-cell layers (e.g. "direct", "diffuse"), one array per grid each. */
  layers?: Record<string, Float32Array[]>;
  origin?: CellOrigin[];
  unit: string;
  settings: PrintedSetting[];
  stamp: ResultStamp;
  stats: { min: number; max: number; mean: number; areaWeightedMean: number; cells: number };
}

/** Min, max, plain mean and area-weighted mean over all grids (NaN cells skipped). */
export function resultStats(grids: AnalysisGrid[], values: Float32Array[]): AnalysisResult["stats"] {
  let min = Infinity, max = -Infinity, sum = 0, n = 0, aSum = 0, a = 0;
  grids.forEach((g, i) => {
    const v = values[i];
    for (let c = 0; c < g.count; c++) {
      const x = v[c];
      if (!Number.isFinite(x)) continue;
      if (x < min) min = x;
      if (x > max) max = x;
      sum += x; n++;
      aSum += x * g.areas[c]; a += g.areas[c];
    }
  });
  return n ? { min, max, mean: sum / n, areaWeightedMean: a > 0 ? aSum / a : sum / n, cells: n } : { min: 0, max: 0, mean: 0, areaWeightedMean: 0, cells: 0 };
}
