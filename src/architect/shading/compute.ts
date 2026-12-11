/**
 * The shading designer's heavy work as plain jobs (no DOM, no i18n): the period summary, the
 * cut-off check, the shading mask and sun-path chart, the "where shade helps" grid and sizing.
 * worker.ts runs them in a Web Worker so the panel never blocks the UI thread (review B1,
 * standing rule "the app never freezes"); client.ts falls back to running them in place where
 * there are no workers (Node tests).
 */
import { toLocalDir } from "./frame";
import { coverageLocal } from "./coverage";
import { checkCutoff, cutoffSamples, type CutoffCheck, type Site } from "./period";
import { designSummary, type DesignSummary } from "./summary";
import { shadingMask } from "./mask";
import { shadingChartSvg, type ChartLabels } from "./chart";
import { shadeBenefit } from "./benefit";
import { benefitPlanes, elementsOf, frameOf, normalizeSettings, siteOf, sizeDevice, trueFacing, type BenefitPlane, type ShadingSettings, type SizeOutcome } from "./settings";

export interface UpdateJob {
  op: "update";
  settings: ShadingSettings;
  /** The host's site (northDeg = model north). */
  base: Site;
  climate: { dni: ArrayLike<number>; dryBulb: ArrayLike<number> } | null;
  labels: ChartLabels;
  chartSize: number;
}

export interface SizeJob {
  op: "size";
  settings: ShadingSettings;
  base: Site;
}

export type Job = UpdateJob | SizeJob;

export interface BenefitView {
  cu: number;
  cv: number;
  planes: { plane: BenefitPlane; net: Float64Array }[];
  /** Unwanted (hot) and wanted (cool) beam on the glass, Wh, and the parts that miss every plane. */
  totalHot: number;
  totalCool: number;
  missHot: number;
  missCool: number;
}

export interface UpdateResult {
  summary: DesignSummary | null;
  cutoff: CutoffCheck;
  /** Sun-path chart with the mask, theme-neutral SVG (currentColor). */
  chartSvg: string;
  benefit: BenefitView | null;
  /** True facing of the window (deg from north). */
  facing: number;
}

export function runUpdate(job: UpdateJob): UpdateResult {
  const s = normalizeSettings(job.settings);
  const frame = frameOf(s), elements = elementsOf(s);
  const site = siteOf(s, job.base);
  let summary: DesignSummary | null = null, cutoff: CutoffCheck;
  if (job.climate) {
    summary = designSummary(frame, elements, site, job.climate.dni, s.periods.cutoff, s.periods.winter);
    cutoff = summary.cutoff;
  } else cutoff = checkCutoff(frame, elements, cutoffSamples(site, s.periods.cutoff));
  // Chart dots: every 30 min on every 7th day is enough to read the pattern (the check itself uses every sample).
  const samples = cutoffSamples(site, { ...s.periods.cutoff, stepMinutes: 30 }).filter((x) => Math.floor(x.hoy / 24) % 7 === 0).map((sample) => ({
    sample, sunlit: coverageLocal(elements, toLocalDir(frame, sample.vec), frame.width, frame.height).sunlit,
  }));
  const mask = shadingMask(frame, elements, 2, site.northDeg ?? 0);
  const facing = trueFacing(s, job.base);
  const chartSvg = shadingChartSvg(site, mask, job.labels, { samples, facing, neutral: true, size: job.chartSize });
  let benefit: BenefitView | null = null;
  if (s.thresholds.showBenefit && job.climate) {
    const planes = benefitPlanes(s);
    const r = shadeBenefit(frame, site, job.climate.dni, job.climate.dryBulb, {
      quad: planes[0].quad, more: planes.slice(1).map((p) => p.quad), cu: s.thresholds.cu, cv: s.thresholds.cv, hot: s.thresholds.hot, cool: s.thresholds.cool,
    });
    let totalHot = r.missHot, totalCool = r.missCool;
    for (const p of r.planes) for (let c = 0; c < p.hot.length; c++) { totalHot += p.hot[c]; totalCool += p.cool[c]; }
    benefit = { cu: r.cu, cv: r.cv, planes: planes.map((plane, i) => ({ plane, net: r.planes[i].net })), totalHot, totalCool, missHot: r.missHot, missCool: r.missCool };
  }
  return { summary, cutoff, chartSvg, benefit, facing };
}

export function runSize(job: SizeJob): SizeOutcome {
  return sizeDevice(normalizeSettings(job.settings), job.base);
}

/** Error passed back from the worker: RangeErrors are input problems the panel shows inline. */
export interface JobError { message: string; range: boolean }

export function runJob(job: Job): UpdateResult | SizeOutcome {
  return job.op === "update" ? runUpdate(job) : runSize(job);
}
