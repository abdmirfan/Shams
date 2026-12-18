/**
 * What Export needs from an analysis result, whichever analysis made it
 * (Sun Hours, Radiation, later Daylight): the grids and values, the legend,
 * statistics, and the words for the sheet, file names and CSV, already in
 * the UI language.
 */
import type * as THREE from "three";
import { DEFAULT_COLORSET, type AnalysisGrid, type Legend } from "../analysis";
import { fmt, t } from "../i18n";
import type { SunFormula } from "./repro";
import type { Cell } from "../export/csv";

export type ResultKind = "sunHours" | "radiation" | "pv" | "svf" | "vsc" | "envelope" | "daylight" | "groundTemp" | "outdoorComfort" | "crossVent" | "skyDomes";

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
  /** A second scale shown on screen above `legend` (sky dome 0-80 with a radiation dome): exports draw both. */
  skyLegend?: { legend: Legend & { ticks: number[] }; title: string };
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
  /** The calculation uses the materials, glass with its own transmittance (daylight), not the model's glass setting. */
  materialsUsed?: boolean;
  /** Ray start offset actually used, metres. */
  rayOffset: number;
  /** File-name word, e.g. "Sun hours". */
  fileWord: string;
  /** Headline results listed first in the sheet's statistics block (PV: kWp, energy per year, specific yield ...), [label, value]. */
  headline?: [string, string][];
  /** Leave out the generic average / minimum / maximum / cells rows (results that are not a map of cells: the sky domes). */
  noGenericStats?: boolean;
  sheet: { title: string; map: string; stats: string; unitsValue: string; method: string };
  /** `table`: rows written as they are instead of one row per grid cell (results without a grid: the domes). */
  csv: { title: string; columns: string[]; digits: number; comments: string[]; normals: string; table?: Cell[][] };
}

/** Sun Hours' export data (SunHoursTool.exportData) in the common form. */
export function sunHoursExport(d: {
  grids: AnalysisGrid[]; values: Float32Array[]; legend: Legend & { ticks: number[] };
  stats: ResultExport["stats"]; label: string; period: string; timestep: number; rayOffset: number; root: THREE.Object3D; shown: boolean;
  /** Trees in the run (U3): the values are then equivalent sun hours (time × crown transmittance). */
  trees?: number;
} | null, sizeText: (m: number) => string): ResultExport | null {
  if (!d) return null;
  const L = t();
  const S = L.export.sheet;
  const fx = (v: number) => Number(v.toFixed(3));
  const trees = d.trees ?? 0;
  const method = fmt(S.methodSunHours, { n: d.timestep, s: sizeText(d.stats.size), o: sizeText(d.rayOffset) });
  return {
    kind: "sunHours",
    grids: d.grids, values: d.values, legend: d.legend, stats: d.stats, label: d.label, period: d.period, root: d.root, shown: d.shown,
    legendTitle: trees ? L.sunHours.legendTitleTrees : L.sunHours.legendTitle, zeroLabel: L.sunHours.zero, unit: S.hUnit, decimals: 1, climateUsed: false,
    sunFormula: "noaa", colourSet: d.legend.palette ?? DEFAULT_COLORSET, rayOffset: d.rayOffset,
    fileWord: L.export.fileSunHours,
    sheet: { title: S.title, map: S.map, stats: S.stats, unitsValue: S.unitsValue, method: trees ? `${method} ${fmt(L.sunHours.treesNote, { n: trees })}` : method },
    csv: {
      title: trees ? "equivalent sun hours with trees (sun time x crown transmittance), one row per grid cell" : "direct sun hours, one row per grid cell",
      columns: ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", trees ? "equivalent_sun_hours" : "sun_hours"],
      digits: 2,
      comments: [
        `Period: ${d.period}`, `Timestep: ${d.timestep} per hour (each sample = ${fx(1 / d.timestep)} h)`, `Rays: from ${fx(d.rayOffset)} m off each cell along its normal towards the sun`,
        ...(trees ? [`Trees: ${trees}; a sample through crowns counts its time x the product of their transmittances (leafless value in leaf-off months); two-sided surface cells add both faces`] : []),
      ],
      normals: "Normals: unit vectors; surface cells count sun on both sides, ground cells on the upper side",
    },
  };
}
