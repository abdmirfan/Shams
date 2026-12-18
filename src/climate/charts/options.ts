import type { ClimateSource } from "../builtin";
import type { GivoniZoneId } from "../givoni";
import type { PmvInput } from "../comfort";
import type { HourFilter } from "../stats";

export type ChartKind = "windrose" | "psychro" | "monthly" | "comfort";
export const CHART_KINDS: ChartKind[] = ["windrose", "psychro", "monthly", "comfort"];
export type ColorBy = "month" | "hour" | "rh" | "ghi" | "windSpeed" | "none";

export interface ChartOptions {
  /** Climate data; defaults to the last loaded built-in file. */
  source?: ClimateSource;
  /** Period and hours (wind rose, psychrometric chart). Default: whole year, all hours. */
  filter?: HourFilter;
  /** Wind rose: sectors (default 16) and calm threshold m/s (default 0.5). */
  sectors?: number;
  calm?: number;
  /** Psychrometric chart: point colours and Givoni zones shown/counted (default all). */
  colorBy?: ColorBy;
  zones?: GivoniZoneId[];
  /** Psychrometric chart: the colour key and strategy table beside the chart (default) or under it, in two columns (narrow, tall panels). */
  psyTable?: "beside" | "below";
  /** Comfort chart: PMV inputs and adaptive acceptability. */
  pmv?: PmvInput;
  acceptability?: 80 | 90;
  /** Interface language for labels (default: current UI language). */
  lang?: "en" | "ar";
  /** Leave the background transparent (PNG export). Legends then get a light backing card. */
  transparent?: boolean;
  /**
   * Credit printed in the footer instead of the source's short one (exports
   * print the full CC-BY text); wrapped onto as many lines as it needs.
   */
  credit?: string;
}

export const DEFAULT_PMV: PmvInput = { ta: 25, tr: 25, vel: 0.1, rh: 50, met: 1.1, clo: 0.61 };
