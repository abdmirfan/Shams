/**
 * What Export needs from an analysis result, whichever analysis made it
 * (Sun Hours, Radiation, later Daylight): the grids and values, the legend,
 * statistics, and the words for the sheet, file names and CSV, already in
 * the UI language.
 */
import type * as THREE from "three";
import type { AnalysisGrid, Legend } from "../analysis";
import { fmt, t } from "../i18n";
import type { SunFormula } from "./repro";

export type ResultKind = "sunHours" | "radiation" | "pv" | "svf" | "vsc" | "envelope" | "daylight" | "groundTemp";

export interface ResultExport {
  kind: ResultKind;
  grids: AnalysisGrid[];
  values: Float32Array[];
  legend: Legend & { ticks: number[] };
  stats: { min: number; max: number; mean: number; surfaceMean?: number; groundMean?: number; cells: number; size: number; coarsened: boolean };
  /** Period and settings, e.g. "21 Dec · 4 per hour" (legend subtitle, header). */
  label: string;
  /** Period only, for file names. */
  period: string;
  root: THREE.Object3D;
  shown: boolean;
  legendTitle: string;
  /** Label of the grey "zero" swatch, when the legend has one. */
  zeroLabel?: string;
  /** Unit of the values for the sheet's statistics ("h", "kWh/m²"). */
  unit: string;
  decimals: number;
  /** True when the values come from the climate file (ERA5 credit on the export). */
  climateUsed: boolean;
  /** Sun-position formula behind the numbers (printed in exports). */
  sunFormula: SunFormula;
  /** Colour set name of the map (printed in exports). */
  colourSet: string;
  /** Ray start offset actually used, metres. */
  rayOffset: number;
  /** File-name word, e.g. "Sun hours". */
  fileWord: string;
  sheet: { title: string; map: string; stats: string; unitsValue: string; method: string };
  csv: { title: string; columns: string[]; digits: number; comments: string[]; normals: string };
}

/** Sun Hours' export data (SunHoursTool.exportData) in the common form. */
export function sunHoursExport(d: {
  grids: AnalysisGrid[]; values: Float32Array[]; legend: Legend & { ticks: number[] };
  stats: ResultExport["stats"]; label: string; period: string; timestep: number; rayOffset: number; root: THREE.Object3D; shown: boolean;
} | null, sizeText: (m: number) => string): ResultExport | null {
  if (!d) return null;
  const L = t();
  const S = L.export.sheet;
  const fx = (v: number) => Number(v.toFixed(3));
  return {
    kind: "sunHours",
    grids: d.grids, values: d.values, legend: d.legend, stats: d.stats, label: d.label, period: d.period, root: d.root, shown: d.shown,
    legendTitle: L.sunHours.legendTitle, zeroLabel: L.sunHours.zero, unit: S.hUnit, decimals: 1, climateUsed: false,
    sunFormula: "noaa", colourSet: d.legend.palette ?? "ecotect", rayOffset: d.rayOffset,
    fileWord: L.export.fileSunHours,
    sheet: { title: S.title, map: S.map, stats: S.stats, unitsValue: S.unitsValue, method: fmt(S.methodSunHours, { n: d.timestep, s: sizeText(d.stats.size), o: sizeText(d.rayOffset) }) },
    csv: {
      title: "direct sun hours, one row per grid cell",
      columns: ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", "sun_hours"],
      digits: 2,
      comments: [`Period: ${d.period}`, `Timestep: ${d.timestep} per hour (each sample = ${fx(1 / d.timestep)} h)`, `Rays: from ${fx(d.rayOffset)} m off each cell along its normal towards the sun`],
      normals: "Normals: unit vectors; surface cells count sun on both sides, ground cells on the upper side",
    },
  };
}
