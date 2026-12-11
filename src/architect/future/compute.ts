/**
 * The numbers of the future-climate panel (no DOM): morph the base file and compare it with
 * the base, hour by hour. Everything shown is computed from the two files, so the summary
 * always agrees with the file the user can save.
 */
import { parseEpw, MONTH_START, type EpwData } from "../../climate/epw";
import { ensembleDeltas, morphLabel, type DeltaFile } from "./cmip6";
import { morphEpw } from "./morph";
import type { FutureSettings } from "./settings";

export interface FutureResult {
  /** Site id of the delta file used. */
  city: string;
  models: string[];
  description: string;
  attribution: string;
  /** Monthly mean dry bulb, base and future (12 values). */
  baseT: number[];
  futureT: number[];
  dT: number[];
  annual: {
    dTmean: number;
    baseHottest: number; futureHottest: number; dHottest: number;
    /** Hours with dry bulb above 35 / 40 C: base, future, change. */
    h35: [number, number, number];
    h40: [number, number, number];
    /** Mean relative-humidity change in percentage points. */
    dRH: number;
    /** Annual global horizontal radiation, future / base. */
    solarRatio: number;
    /** Mean wind speed, future / base. */
    windRatio: number;
  };
  text: string;
  fileName: string;
}

export function hasCity(f: DeltaFile, siteId: string): boolean {
  return f.cities.some((c) => c.key === siteId);
}

function monthMeans(a: Float32Array): number[] {
  return Array.from({ length: 12 }, (_, m) => {
    let s = 0, n = 0;
    for (let i = MONTH_START[m]; i < MONTH_START[m + 1]; i++) if (Number.isFinite(a[i])) { s += a[i]; n++; }
    return n ? s / n : NaN;
  });
}
function mean(a: Float32Array): number {
  let s = 0, n = 0;
  for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i])) { s += a[i]; n++; }
  return n ? s / n : NaN;
}
function sum(a: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i])) s += a[i];
  return s;
}
function hoursAbove(a: Float32Array, limit: number): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] > limit) n++;
  return n;
}

const SC_CODE = { ssp245: "SSP245", ssp585: "SSP585" } as const;

/** File name of the saved future file, e.g. IRQ_Baghdad_ERA5-Shams_2026.2_SSP245-2050.epw. */
export function futureFileName(base: EpwData, s: FutureSettings): string {
  const rel = base.comments.join(" ").match(/climate data release\s+(\d{4}\.\d+[a-z]?)/i)?.[1];
  const loc = base.location;
  const stem = [loc.country, loc.city, loc.source, rel].filter(Boolean).join("_").replace(/[^A-Za-z0-9._-]+/g, "-");
  return `${stem}_${SC_CODE[s.scenario]}-${s.horizon}.epw`;
}

export function computeFuture(baseText: string, file: DeltaFile, siteId: string, s: FutureSettings): FutureResult {
  const { deltas, models } = ensembleDeltas(file, siteId, s.scenario, s.horizon, s.ensemble);
  const label = morphLabel(file, s.scenario, s.horizon, models, s.ensemble);
  const base = parseEpw(baseText);
  const out = morphEpw(baseText, deltas, label);
  const fut = parseEpw(out.text);
  const baseT = monthMeans(base.dryBulb), futureT = monthMeans(fut.dryBulb);
  const hot = (a: number[]) => Math.max(...a);
  const h35 = [hoursAbove(base.dryBulb, 35), hoursAbove(fut.dryBulb, 35)], h40 = [hoursAbove(base.dryBulb, 40), hoursAbove(fut.dryBulb, 40)];
  return {
    city: siteId, models, description: label.description, attribution: label.credits[0],
    baseT, futureT, dT: futureT.map((v, i) => v - baseT[i]),
    annual: {
      dTmean: mean(fut.dryBulb) - mean(base.dryBulb),
      baseHottest: hot(baseT), futureHottest: hot(futureT), dHottest: hot(futureT) - hot(baseT),
      h35: [h35[0], h35[1], h35[1] - h35[0]], h40: [h40[0], h40[1], h40[1] - h40[0]],
      dRH: mean(fut.rh) - mean(base.rh),
      solarRatio: sum(fut.ghi) / sum(base.ghi),
      windRatio: mean(fut.windSpeed) / mean(base.windSpeed),
    },
    text: out.text,
    fileName: futureFileName(base, s),
  };
}
