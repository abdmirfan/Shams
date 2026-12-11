/**
 * Default A4 transport factors: UK DESNZ "Greenhouse gas reporting: conversion factors 2026",
 * full set, kgCO2e per tonne·km (Open Government Licence v3.0). Each default is the
 * tank-to-wheel factor (sheet "Freighting goods") plus the well-to-tank factor of the same
 * vehicle (sheet "WTT- delivery vehs & freight"), because EN 15804 module A4 includes the
 * production of the fuel. Values read from the 2026 spreadsheet on 2026-12-11 (rows below).
 * The 2026 set has no single "HGV all diesel" row: road uses average non-refrigerated HGVs.
 */
import type { TransportMode } from "./types";

export interface TransportDefault {
  mode: TransportMode;
  /** Tank-to-wheel, kgCO2e per tonne·km. */
  ttw: number;
  /** Well-to-tank, kgCO2e per tonne·km. */
  wtt: number;
  /** ttw + wtt, rounded to 5 decimals as in the source. */
  factor: number;
  /** Text written into the leg's "factor source" field. */
  source: string;
}

const r5 = (x: number) => Math.round(x * 1e5) / 1e5;
const mk = (mode: TransportMode, ttw: number, wtt: number, what: string): TransportDefault => ({
  mode, ttw, wtt, factor: r5(ttw + wtt),
  source: `DESNZ 2026, ${what}: ${ttw} + well-to-tank ${wtt} kgCO2e/t·km`,
});

export const DESNZ_2026_TRANSPORT: Record<TransportMode, TransportDefault> = {
  // "Freighting goods" row 63, average laden; WTT row 58.
  road: mk("road", 0.10356, 0.02359, "HGV, average non-refrigerated, all diesel, average laden"),
  // "Freighting goods" row 106; WTT row 101.
  rail: mk("rail", 0.02583, 0.00691, "freight train"),
  // "Freighting goods" row 152, general cargo, average size; WTT row 147.
  sea: mk("sea", 0.01321, 0.003, "cargo ship, general cargo, average"),
};

export const DESNZ_2026_URL = "https://www.gov.uk/government/publications/greenhouse-gas-reporting-conversion-factors-2026";

/** True when the leg's factor is still an unedited DESNZ default (so a mode change may replace it). */
export function isDefaultFactor(factor: number | null, factorSource: string): boolean {
  return Object.values(DESNZ_2026_TRANSPORT).some((d) => d.factor === factor && d.source === factorSource);
}
