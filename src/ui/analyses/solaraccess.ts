/**
 * Solar access panel (urban track U5): vertical sky component (BRE 209) on
 * the analysis surfaces, and the solar envelope of a site drawn by clicking
 * its corners on the ground.
 *
 * VSC: rays in the analysis workers, CIE overcast sky, both faces of a cell
 * tested and the brighter one reported (src/urban/envelope.ts runVsc); the
 * 27 % share is over vertical cells. Envelope: heights exact for each lattice
 * cell (runEnvelope), protected surfaces and obstacles = the context triangles
 * minus those over the site and the ground (contextExclusion), or a shadow
 * fence on the site boundary; only suns at or above the minimum altitude (and
 * inside the cut-off hours) count. Everything on the main thread is sliced (Slicer).
 */
import { ltr } from "../lengths";
import { gridErrorText } from "../griderror";
import * as THREE from "three";
import { analysisPool, isColorSetName, niceRange, paletteFor, USER_COLORSETS, ZERO_GREY, type AnalysisGrid, type ColorSetName, type Legend, type SunHoursPool } from "../../analysis";
import { STACKED_FACES } from "../../analysis/context";
import { collectMeshInputs, drawGeometry, modelGroundZ } from "../../analysis/prepare";
import type { Cell } from "../../export/csv";
import { fmt, t } from "../../i18n";
import {
  ENVELOPE_MIN_ALTITUDE, fenceTriangles, GROUND_TOLERANCE, insidePolygon, runEnvelope, runVsc, usedSunIndices, type EnvelopeResult, type SunFilter,
} from "../../urban/envelope";
import { SVF_RAYS } from "../../urban/svf";
import { resultMaterial } from "../../viewport/resultmaterial";
import { h } from "../dom";
import { methodsLink } from "../methods";
import type { TaskHandle } from "../progress";
import type { ResultExport } from "../results";
import {
  contextTriangles, envelopeMesh, envelopeSuns, fitSpacing, frameBytes, FRAME_BUDGET_BYTES, highestLimited, meshGeometry, nearestPoint, summarize,
  type DateRange, type EnvelopeSuns, type EnvelopeSummary, type PeriodSpec,
} from "./envelopecore";
import { disposeOverlay, GroundPicker, polylineOverlay, type XY } from "./groundpick";
import { setStats, type SetStats } from "./sky";
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "./index";
import { abortErr, bool, drawLegend, fnum, hoyLabel, int, num, numberEl, oneOf, oneOfNum, rnd, row, saveCsv, selectEl, Slicer, tickLabels, toggle } from "./urbancommon";

// ------------------------------------------------------------------ settings

/** BRE 209 guideline: a window with a VSC of at least 27 % still gets enough skylight. */
export const BRE_VSC_PERCENT = 27;
/** Legend range of the VSC map (%). */
export const VSC_LEGEND_MAX = 40;
/** Cells within this |nz| are vertical faces (about 17 degrees from vertical). */
export const VERTICAL_NZ = 0.3;
export const RAY_CHOICES = [1024, 2048, 4096] as const;
export const TIMESTEPS = [1, 2, 4, 6] as const;
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export type EnvelopeType = "rights" | "collection" | "both";
export type PeriodPreset = "winter" | "yearRound" | "custom";

export interface SolarSettings {
  verticalOnly: boolean;
  rays: number;
  cellSize: number;
  envelope: EnvelopeType;
  period: PeriodPreset;
  customStart: { month: number; day: number };
  customEnd: { month: number; day: number };
  hourFrom: number;
  hourTo: number;
  timestep: 1 | 2 | 4 | 6;
  /** Height cap above the base (m). */
  heightCap: number;
  /** Lattice spacing (m). */
  spacing: number;
  /** Ground level of the site (m). */
  baseHeight: number;
  /** Which envelope is drawn. */
  view: EnvelopeType;
  /** Protect the ground around the site too (BRE 209 amenity areas, gardens); default off. */
  protectGround: boolean;
  /** Lowest sun altitude that counts (deg); BRE 209 (2022) §3.3.8: sunlight at 10° or less does not count. */
  minAltitude: number;
  /** Only suns within ± this many hours of apparent solar noon count (Knowles' cut-off times); 0 = no cut-off. */
  cutoffHours: number;
  /** What the rights envelope protects: the context surfaces, or a shadow fence on the site boundary (Knowles). */
  protect: "context" | "fence";
  /** Shadow fence height above the base (m), with protect "fence". */
  fenceHeight: number;
  /** Protect only context faces within 90° of due south, plus horizontal faces (BRE 209 §3.2.2-3.2.3). */
  southFacing: boolean;
  /** The site boundary (model axes, at least 3 corners or empty) and its courtyards: saved with the project. */
  site: XY[];
  holes: XY[][];
}

export function defaultSolarSettings(): SolarSettings {
  return {
    verticalOnly: false, rays: SVF_RAYS, cellSize: 0, envelope: "rights", period: "winter",
    customStart: { month: 12, day: 21 }, customEnd: { month: 12, day: 21 }, hourFrom: 9, hourTo: 15, timestep: 4,
    heightCap: 30, spacing: 1, baseHeight: 0, view: "rights", protectGround: false,
    minAltitude: ENVELOPE_MIN_ALTITUDE, cutoffHours: 0, protect: "context", fenceHeight: 3.7, southFacing: false, site: [], holes: [],
  };
}

function cleanDate(v: unknown, d: { month: number; day: number }): { month: number; day: number } {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const month = int(o.month, 1, 12, d.month);
  return { month, day: int(o.day, 1, DAYS[month - 1], Math.min(d.day, DAYS[month - 1])) };
}

/** Saved settings (any version, any junk) to a complete valid SolarSettings. */
export function cleanSolarSettings(raw: unknown): SolarSettings {
  const d = defaultSolarSettings();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const from = int(o.hourFrom, 0, 23, d.hourFrom);
  const envelope = oneOf(o.envelope, ["rights", "collection", "both"] as const, d.envelope);
  const view = oneOf(o.view, ["rights", "collection", "both"] as const, envelope);
  return {
    verticalOnly: bool(o.verticalOnly, d.verticalOnly),
    rays: oneOfNum(o.rays, RAY_CHOICES, d.rays as 2048),
    cellSize: num(o.cellSize, 0, 1000, 0),
    envelope,
    period: oneOf(o.period, ["winter", "yearRound", "custom"] as const, d.period),
    customStart: cleanDate(o.customStart, d.customStart),
    customEnd: cleanDate(o.customEnd, d.customEnd),
    hourFrom: from,
    hourTo: Math.max(from, int(o.hourTo, 0, 23, d.hourTo)),
    timestep: oneOfNum(o.timestep, TIMESTEPS, d.timestep),
    heightCap: num(o.heightCap, 1, 1000, d.heightCap),
    spacing: num(o.spacing, 0.1, 100, d.spacing),
    baseHeight: num(o.baseHeight, -1000, 10000, d.baseHeight),
    // The drawn envelope must be one that was computed.
    view: envelope === "both" ? view : envelope,
    protectGround: bool(o.protectGround, d.protectGround),
    minAltitude: num(o.minAltitude, 0, 60, d.minAltitude),
    cutoffHours: num(o.cutoffHours, 0, 12, d.cutoffHours),
    protect: oneOf(o.protect, ["context", "fence"] as const, d.protect),
    fenceHeight: num(o.fenceHeight, 0, 1000, d.fenceHeight),
    southFacing: bool(o.southFacing, d.southFacing),
    ...cleanSite(o.site, o.holes),
  };
}

const MAX_SITE_CORNERS = 2000, MAX_HOLES = 100;

/** A ring of [x, y] points (at least 3, all finite), or null. */
function cleanRing(v: unknown): XY[] | null {
  if (!Array.isArray(v) || v.length < 3 || v.length > MAX_SITE_CORNERS) return null;
  const out: XY[] = [];
  for (const p of v) {
    if (!Array.isArray(p) || p.length < 2 || typeof p[0] !== "number" || typeof p[1] !== "number" || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
    out.push([p[0], p[1]]);
  }
  return out;
}

/** The saved site and courtyards: a courtyard must lie inside the site (every corner), else it is dropped. */
export function cleanSite(site: unknown, holes: unknown): { site: XY[]; holes: XY[][] } {
  const ring = cleanRing(site);
  if (!ring) return { site: [], holes: [] };
  const flat = ring.flat();
  const hs: XY[][] = [];
  if (Array.isArray(holes)) for (const h0 of holes.slice(0, MAX_HOLES)) {
    const hr = cleanRing(h0);
    if (hr && holeInside(hr, flat)) hs.push(hr);
  }
  return { site: ring, holes: hs };
}

/** Every corner of the courtyard strictly inside the site's outline. */
export function holeInside(hole: XY[], site: ArrayLike<number>): boolean {
  return hole.every(([x, y]) => insidePolygon(x, y, site));
}

/** The sun filter of the settings: the one predicate the engine and the panel's counts use (isUsableSun). */
export function sunFilterOf(s: SolarSettings, latitude: number, north: number): SunFilter {
  return { minAltitude: s.minAltitude, cutoff: s.cutoffHours > 0 ? { hours: s.cutoffHours, latitude, north } : undefined };
}

/**
 * Knowles shadow fence on the site boundary at base + height: protected segments with their inward
 * normals, so that with sunFacingOnly a segment counts only for suns on the site's side of it (the
 * boundary the site's shadows fall on), and the boundary on the sun's side never caps its own cells.
 */
export function boundaryFence(site: XY[], z: number): { tris: Float32Array; normals: Float32Array } {
  const flat = site.flat();
  const tris = fenceTriangles(flat, z, true);
  let area2 = 0;
  for (let i = 0, j = site.length - 1; i < site.length; j = i++) area2 += site[j][0] * site[i][1] - site[i][0] * site[j][1];
  const sgn = area2 >= 0 ? 1 : -1; // counter-clockwise: the inside is on the left of each edge
  const normals = new Float32Array(3 * site.length);
  for (let i = 0; i < site.length; i++) {
    const a = site[i], b = site[(i + 1) % site.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    normals[3 * i] = (-dy / l) * sgn; normals[3 * i + 1] = (dx / l) * sgn;
  }
  return { tris, normals };
}

export function periodSpec(s: SolarSettings): PeriodSpec {
  const custom: DateRange = { startMonth: s.customStart.month, startDay: s.customStart.day, endMonth: s.customEnd.month, endDay: s.customEnd.day };
  return { preset: s.period, custom, hourFrom: s.hourFrom, hourTo: s.hourTo, timestep: s.timestep };
}

// ------------------------------------------------------------------ results and rows

/** Share of finite cells with VSC at or above the guideline (fraction 0..1) and the counts. */
export function shareAtOrAbove(values: Float32Array[], limit: number): { share: number; n: number; of: number } {
  let n = 0, of = 0;
  for (const v of values) for (let i = 0; i < v.length; i++) { if (!Number.isFinite(v[i])) continue; of++; if (v[i] >= limit - 1e-9) n++; }
  return { share: of ? n / of : 0, n, of };
}

/**
 * The BRE 209 headline: share of window cells, i.e. vertical cells (|nz| ≤ VERTICAL_NZ), with VSC at or
 * above the guideline, whatever the map shows (roofs at ~100 % would inflate it; review S7). §2.2.7
 * applies the 27 % test to windows.
 */
export function vscShare(grids: AnalysisGrid[], vsc: Float32Array[], limit = BRE_VSC_PERCENT): { share: number; n: number; of: number } {
  let n = 0, of = 0;
  for (let g = 0; g < grids.length; g++) {
    const v = vsc[g], nrm = grids[g].normals;
    for (let c = 0; c < v.length; c++) {
      if (!Number.isFinite(v[c]) || Math.abs(nrm[3 * c + 2]) > VERTICAL_NZ) continue;
      of++;
      if (100 * v[c] >= limit - 1e-9) n++;
    }
  }
  return { share: of ? n / of : 0, n, of };
}

/** VSC (0-1) as percent for the map, with cells outside "vertical faces only" hidden (NaN). */
export function shownVsc(grids: AnalysisGrid[], vsc: Float32Array[], verticalOnly: boolean): Float32Array[] {
  return vsc.map((v, g) => {
    const out = new Float32Array(v.length);
    for (let c = 0; c < v.length; c++) {
      const vertical = Math.abs(grids[g].normals[3 * c + 2]) <= VERTICAL_NZ;
      out[c] = verticalOnly && !vertical ? NaN : v[c] * 100;
    }
    return out;
  });
}

export const VSC_COLUMNS = ["kind", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", "vsc_percent"];
export const ENVELOPE_COLUMNS = ["x_m", "y_m", "rights_height_m", "collection_height_m", "rights_binding_time", "collection_binding_time"];

export function* vscRows(grids: AnalysisGrid[], shown: Float32Array[]): Generator<Cell[]> {
  for (let g = 0; g < grids.length; g++) {
    const gr = grids[g];
    for (let c = 0; c < gr.count; c++) {
      yield [gr.kind, rnd(gr.centroids[3 * c], 3), rnd(gr.centroids[3 * c + 1], 3), rnd(gr.centroids[3 * c + 2], 3),
        rnd(gr.normals[3 * c], 4), rnd(gr.normals[3 * c + 1], 4), rnd(gr.normals[3 * c + 2], 4), rnd(gr.areas[c], 4), rnd(shown[g][c], 2)];
    }
  }
}

/** Binding sun time text of lattice point i, "" when the cap or the ground sets the height. */
export function bindingText(r: EnvelopeResult, suns: { hoys: Float64Array }, i: number, which: "rights" | "collection"): string {
  const k = (which === "rights" ? r.rightsSun : r.collectionSun)[i];
  return k >= 0 ? hoyLabel(suns.hoys[k]) : "";
}

/** One row per lattice point: x, y, rights and collection height above the base, and the binding sun times. */
export function* envelopeRows(r: EnvelopeResult, suns: { hoys: Float64Array }): Generator<Cell[]> {
  for (let i = 0; i < r.lattice.count; i++) {
    yield [rnd(r.lattice.points[2 * i], 3), rnd(r.lattice.points[2 * i + 1], 3), rnd(r.rights[i], 3), rnd(r.collection[i], 3), bindingText(r, suns, i, "rights"), bindingText(r, suns, i, "collection")];
  }
}

/** The envelope as one pseudo-grid of points for Export (positions at the shown height; only what the CSV and sheet read). */
export function envelopeGrid(r: EnvelopeResult, heights: Float32Array, baseZ: number): AnalysisGrid {
  const n = r.lattice.count;
  const c = new Float32Array(3 * n), nrm = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { c[3 * i] = r.lattice.points[2 * i]; c[3 * i + 1] = r.lattice.points[2 * i + 1]; c[3 * i + 2] = baseZ + heights[i]; nrm[3 * i + 2] = 1; }
  return {
    kind: "ground", count: n, centroids: c, normals: nrm, areas: new Float32Array(n).fill(r.lattice.spacing ** 2), source: new Uint32Array(n),
    vertices: new Float32Array(0), faces: new Uint32Array(0), triangleCell: new Uint32Array(0), size: r.lattice.spacing, requestedSize: r.lattice.spacing, coarsened: false,
  } as unknown as AnalysisGrid;
}

/** The run's conventions for the CSV comments (English, like the rest of the CSV). */
export function envelopeNotes(e: EnvelopeRun): string[] {
  const u = e.used;
  const out = [
    `Sun positions: ${countedSuns(e)} of ${e.suns.count} count; below ${short(u.minAltitude)} deg they do not (BRE 209 (2022) 3.3.8)` +
      (u.cutoffHours > 0 ? `; only within +-${short(u.cutoffHours)} h of apparent solar noon (cut-off)` : ""),
    `Heights in metres above the base height (${fnum(e.baseZ, 2)} m), capped at ${fnum(e.maxHeight, 1)} m; lattice spacing ${fnum(e.spacing, 2)} m; each height holds for the whole cell, boundary cells counted whole in volumes`,
  ];
  if (u.envelope !== "collection") {
    out.push(u.protect === "fence"
      ? `Rights: protects a shadow fence on the site boundary at ${fnum(e.baseZ + u.fenceHeight, 2)} m (base + ${short(u.fenceHeight)} m), each boundary segment only for suns on the site's side of it`
      : `Rights: every kept context surface is protected at every counted sun position (conservative)${u.southFacing ? "; only faces within 90 deg of due south, and horizontal faces (BRE 209 3.2.2-3.2.3)" : ""}`);
  }
  if (u.envelope !== "rights") out.push("Collection: height 0 where no obstacle rises into the sun's path");
  out.push(`Context left out: ${e.excluded.onSite} triangles over the site, ${e.excluded.ground} ground triangles (near-horizontal, highest point up to ${fnum(e.excluded.groundZ + GROUND_TOLERANCE, 2)} m)` +
    (u.protectGround ? "; the ground around the site is protected" : ""));
  if (e.holes.length) out.push(`Courtyards (holes in the site): ${e.holes.length}`);
  return out;
}

/** A setting for a sentence: at most 2 decimals, no trailing zeros. */
const short = (v: number) => String(Math.round(v * 100) / 100);

/** Sun positions the engine counted (its usedSuns: isUsableSun with the run's filter). */
export function countedSuns(e: { run: EnvelopeResult; suns: EnvelopeSuns }): number {
  return e.run.usedSuns ? e.run.usedSuns.length : e.suns.count;
}

/** Which suns count, in words (panel and CSV): minimum altitude, cut-off hours. */
export function sunRuleText(u: SolarSettings): string {
  const T = t().solarAccess;
  return fmt(T.sunRule, { a: short(u.minAltitude) }) + (u.cutoffHours > 0 ? ` ${fmt(T.sunRuleCutoff, { h: short(u.cutoffHours) })}` : "");
}

// ------------------------------------------------------------------ the module

export const solarAccessModule: AnalysisModule = {
  id: "solarAccess",
  tab: "urban",
  title: () => t().solarAccess.title,
  create: (host) => new SolarAccessPanel(host),
};

interface VscResult {
  grids: AnalysisGrid[];
  /** VSC 0-1 per cell as computed (the shown values follow the vertical-only choice). */
  raw: Float32Array[];
  /** Percent, NaN where hidden. */
  shown: Float32Array[];
  used: SolarSettings;
  size: number;
  coarsened: boolean;
  cells: number;
  sets: SetStats[];
  share: { share: number; n: number; of: number };
  seconds: number;
  legend: Legend & { ticks: number[] };
}

export interface EnvelopeRun {
  run: EnvelopeResult;
  used: SolarSettings;
  polygon: XY[];
  holes: XY[][];
  spacing: number;
  coarsened: boolean;
  suns: EnvelopeSuns;
  baseZ: number;
  maxHeight: number;
  summary: EnvelopeSummary;
  triangles: number;
  /** Context triangles left out: over the site, and ground (with the ground level used). */
  excluded: { onSite: number; ground: number; groundZ: number };
  seconds: number;
  /** Selected lattice point (null = the highest limited one). */
  selected: number | null;
}

export class SolarAccessPanel implements AnalysisPanel {
  private s: SolarSettings = defaultSolarSettings();
  private vsc: VscResult | null = null;
  private env: EnvelopeRun | null = null;
  private lastKind: "vsc" | "envelope" = "vsc";
  private site: XY[] = [];
  private siteDone = false;
  /** Courtyards (holes) of the site, and the one being drawn. */
  private holes: XY[][] = [];
  private holeDraft: XY[] = [];
  private picking: "site" | "hole" | "point" | null = null;
  private running: AbortController | null = null;
  private task: TaskHandle | null = null;
  private stage = "";
  private progress = 0;
  private error: string | null = null;
  private message: { ok: boolean; text: string } | null = null;
  private active = true;
  private showResults = true;
  private advancedOpen = false;
  private smooth = localStorage.getItem("shams.smoothResults") !== "0";
  private colorSet: ColorSetName = (() => {
    const c = localStorage.getItem("shams.solarColours");
    return c && isColorSetName(c) ? c : paletteFor("radiation");
  })();
  private vscRoot = new THREE.Group();
  private envRoot = new THREE.Group();
  private siteRoot = new THREE.Group();
  private legendEl: HTMLElement;
  private pool: SunHoursPool | null = null;
  private picker: GroundPicker | null = null;
  private drawToken = 0;
  private saving = false;

  constructor(private host: AnalysisHost) {
    this.vscRoot.name = "vsc-results";
    this.vscRoot.userData.directDraw = true;
    this.envRoot.name = "envelope-results";
    this.siteRoot.name = "envelope-site";
    host.viewport.scene.add(this.vscRoot, this.envRoot, this.siteRoot);
    this.legendEl = h("div", { class: "legend", hidden: true });
    host.viewport.container.parentElement?.append(this.legendEl);
  }

  // ---------------------------------------------------------------- AnalysisPanel

  /** A run is in progress on the model on screen. */
  isRunning(): boolean { return this.running !== null; }

  getSettings(): SolarSettings {
    return {
      ...this.s, customStart: { ...this.s.customStart }, customEnd: { ...this.s.customEnd },
      site: this.siteDone ? this.site.map((p) => [p[0], p[1]] as XY) : [], holes: this.siteDone ? this.holes.map((r) => r.map((p) => [p[0], p[1]] as XY)) : [],
    };
  }

  applySettings(raw: unknown) {
    this.picker?.stop();
    this.picking = null;
    this.s = cleanSolarSettings(raw);
    this.site = this.s.site.map((p) => [p[0], p[1]]);
    this.siteDone = this.site.length >= 3;
    this.holes = this.s.holes.map((r) => r.map((p) => [p[0], p[1]] as XY));
    this.holeDraft = [];
    this.clearEnvelope();
    this.redrawSite();
  }

  onModelChange() {
    this.running?.abort();
    this.picker?.stop();
    this.picking = null;
    this.clearVsc();
    this.clearEnvelope();
  }

  setActive(on: boolean) {
    this.active = on;
    if (!on) { this.picker?.stop(); this.picking = null; }
    this.applyVisibility();
    this.host.requestRender();
  }

  dispose() {
    this.running?.abort();
    // Runs free the workers' envelope tables when they end; this covers a run cut short by the dispose.
    this.pool?.callAll("envelopeRelease", {}).catch(() => undefined);
    this.drawToken++;
    this.picker?.dispose();
    this.picker = null;
    this.disposeGroup(this.vscRoot);
    this.disposeGroup(this.envRoot);
    this.disposeGroup(this.siteRoot);
    this.host.viewport.scene.remove(this.vscRoot, this.envRoot, this.siteRoot);
    this.legendEl.remove();
    this.task?.done();
    this.task = null;
    this.vsc = null;
    this.env = null;
  }

  exportData(): ResultExport | null {
    const T = t().solarAccess, S = T.sheet;
    if (this.lastKind === "vsc" && this.vsc) {
      const r = this.vsc;
      const st = this.vscStats(r);
      return {
        kind: "vsc",
        grids: r.grids, values: r.shown, legend: r.legend, stats: st,
        label: this.vscLabel(r), period: T.vscShort, root: this.vscRoot, shown: this.showResults && this.active,
        legendTitle: T.legendVsc, zeroLabel: r.used.verticalOnly ? T.legendGrey : undefined, unit: "%", decimals: 1, climateUsed: false,
        sunFormula: "noaa", colourSet: r.legend.palette ?? "original", rayOffset: 0.1, fileWord: T.fileVsc,
        sheet: { title: S.title, map: S.mapVsc, stats: T.legendVsc, unitsValue: fmt(S.unitsValue, { r: "%", u: "{u}" }), method: fmt(S.methodVsc, { n: r.used.rays, g: BRE_VSC_PERCENT }) },
        csv: {
          title: "vertical sky component (BRE 209, CIE overcast sky), one row per grid cell", columns: ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", "vsc_percent"], digits: 1,
          comments: [`Rays per cell: ${r.used.rays}`, `Guideline: ${BRE_VSC_PERCENT} % (BRE 209 2.2.7); share of vertical (window) cells, |nz| <= ${VERTICAL_NZ}, at or above it: ${fnum(100 * r.share.share, 1)} % (${r.share.n} of ${r.share.of})`, "BRE 209 2.2.7: an existing window is affected when its VSC is below 27 % and below 0.8 times its former value; only the 27 % test is shown here", r.used.verticalOnly ? "Vertical faces only: |nz| <= 0.3, other cells are empty" : "All analysis cells"],
          normals: "Normals: unit vectors; each cell sees the sky on the side its normal faces",
        },
      };
    }
    const e = this.env;
    if (!e) return null;
    const shown = this.shownEnvelope(e);
    const nr = this.envelopeRange(e);
    return {
      kind: "envelope",
      grids: [envelopeGrid(e.run, shown, e.baseZ)], values: [shown], legend: { min: 0, max: nr.max, ticks: nr.ticks, palette: this.colorSet }, stats: this.envelopeStats(e, shown),
      label: this.envLabel(e), period: this.periodWord(e.used), root: this.envRoot, shown: this.showResults && this.active,
      legendTitle: T.legendEnvelope, unit: "m", decimals: 1, climateUsed: false, sunFormula: "noaa", colourSet: this.colorSet, rayOffset: 0, fileWord: T.fileEnvelope,
      sheet: { title: S.title, map: S.mapEnvelope, stats: T.legendEnvelope, unitsValue: fmt(S.unitsValue, { r: "m", u: "{u}" }), method: fmt(S.methodEnvelope, { p: this.periodWord(e.used), n: countedSuns(e), a: short(e.used.minAltitude), s: fnum(e.spacing, 2), r: this.protectedWords(e) }) },
      csv: {
        title: "solar envelope heights above the base, one row per lattice point", columns: ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", "height_m"], digits: 2,
        comments: [`Period: ${this.periodWord(e.used)}`, ...envelopeNotes(e), "z_m = base + height (the envelope surface)"],
        normals: "Normals: all (0, 0, 1)",
      },
    };
  }

  // ---------------------------------------------------------------- helpers

  private after = () => { this.host.markDirty(); this.host.rerenderPanel(); };

  private autoCell(): number {
    const rad = this.host.viewport.sceneRadius;
    return Math.max(0.25, Math.round(Math.min(Math.max(rad / 80, 0.25), 2.5) * 4) / 4);
  }

  private vscStats(r: VscResult): ResultExport["stats"] {
    let min = Infinity, max = -Infinity, sum = 0, area = 0;
    for (const s of r.sets) { min = Math.min(min, s.min); max = Math.max(max, s.max); sum += s.mean * s.area; area += s.area; }
    if (!Number.isFinite(min)) { min = 0; max = 0; }
    return { min, max, mean: area ? sum / area : 0, cells: r.cells, size: r.size, coarsened: r.coarsened };
  }

  private vscLabel(r: VscResult) {
    const T = t().solarAccess;
    return `${T.vscShort}${r.used.verticalOnly ? ` · ${T.verticalShort}` : ""}`;
  }

  private periodWord(s: SolarSettings): string {
    const T = t().solarAccess;
    return s.period === "winter" ? T.periodWinterShort : s.period === "yearRound" ? T.periodYearShort : fmt(T.periodCustomShort, { a: `${s.customStart.day}/${s.customStart.month}`, b: `${s.customEnd.day}/${s.customEnd.month}`, f: s.hourFrom, t: s.hourTo });
  }

  private envLabel(e: EnvelopeRun) {
    return `${t().solarAccess.types[e.used.view]} · ${this.periodWord(e.used)}`;
  }

  /** What the rights envelope protected, in words (panel and sheet). */
  private protectedWords(e: EnvelopeRun): string {
    const T = t().solarAccess, u = e.used;
    if (u.protect === "fence") return fmt(T.fenceNote, { f: short(u.fenceHeight) });
    return T.conservative + (u.southFacing ? ` ${T.southNote}` : "");
  }

  /** Heights drawn and exported: rights, collection, or rights when both are drawn. */
  private shownEnvelope(e: EnvelopeRun): Float32Array {
    return e.used.view === "collection" ? e.run.collection : e.run.rights;
  }

  private envelopeMax(e: EnvelopeRun): number {
    let m = 0;
    const v = e.used.view;
    for (let i = 0; i < e.run.lattice.count; i++) {
      if (v !== "collection") m = Math.max(m, e.run.rights[i]);
      if (v !== "rights") m = Math.max(m, e.run.collection[i]);
    }
    return m;
  }

  /** The legend's range: 0 to a nice top above the highest drawn height. */
  envelopeRange(e: EnvelopeRun): { min: number; max: number; ticks: number[] } {
    const m = this.envelopeMax(e);
    return niceRange(0, m > 0 ? m : 1, 6);
  }

  private envelopeStats(e: EnvelopeRun, shown: Float32Array): ResultExport["stats"] {
    let min = Infinity, max = -Infinity, sum = 0;
    for (const v of shown) { min = Math.min(min, v); max = Math.max(max, v); sum += v; }
    const n = shown.length;
    return { min: n ? min : 0, max: n ? max : 0, mean: n ? sum / n : 0, cells: n, size: e.spacing, coarsened: e.coarsened };
  }

  // ---------------------------------------------------------------- site and point picking

  /** Sets the site boundary (at least 3 corners, model axes); its courtyards are cleared. */
  setSite(pts: XY[]) {
    this.site = pts.map((p) => [p[0], p[1]]);
    this.siteDone = pts.length >= 3;
    this.holes = [];
    this.clearEnvelope();
    this.redrawSite();
    this.host.markDirty();
    this.host.rerenderPanel();
  }

  /** Adds a courtyard (a hole in the site); refused unless every corner is inside the site. */
  addHole(pts: XY[]): boolean {
    if (!this.siteDone || pts.length < 3 || !holeInside(pts, this.site.flat())) {
      this.message = { ok: false, text: t().solarAccess.holeOutside };
      this.redrawSite();
      this.host.rerenderPanel();
      return false;
    }
    this.holes.push(pts.map((p) => [p[0], p[1]]));
    this.message = null;
    this.clearEnvelope();
    this.redrawSite();
    this.host.markDirty();
    this.host.rerenderPanel();
    return true;
  }

  private redrawSite() {
    for (const c of [...this.siteRoot.children]) disposeOverlay(c);
    const z = this.s.baseHeight + 0.05;
    if (this.site.length) this.siteRoot.add(polylineOverlay(this.site, z, this.siteDone, 0x2f9d5f));
    for (const r of this.holes) this.siteRoot.add(polylineOverlay(r, z, true, 0x2f9d5f));
    if (this.holeDraft.length) this.siteRoot.add(polylineOverlay(this.holeDraft, z, false, 0x2f9d5f));
    this.host.requestRender();
  }

  private startPickHole() {
    if (this.picking) { this.picker?.stop(); this.picking = null; this.holeDraft = []; this.redrawSite(); this.host.rerenderPanel(); return; }
    this.picker ??= new GroundPicker(this.host.viewport);
    this.picking = "hole";
    this.picker.start({
      mode: "polygon", z: () => this.s.baseHeight,
      onChange: (pts) => { this.holeDraft = pts; this.redrawSite(); this.host.rerenderPanel(); },
      onDone: (pts) => { this.picking = null; this.holeDraft = []; this.addHole(pts); },
      onCancel: () => { this.picking = null; this.holeDraft = []; this.redrawSite(); this.host.rerenderPanel(); },
    });
    this.host.rerenderPanel();
  }

  private startPickSite() {
    if (this.picking) { this.picker?.stop(); this.picking = null; this.host.rerenderPanel(); return; }
    this.picker ??= new GroundPicker(this.host.viewport);
    this.picking = "site";
    this.holes = [];
    this.picker.start({
      mode: "polygon", z: () => this.s.baseHeight,
      onChange: (pts) => { this.site = pts; this.siteDone = false; this.redrawSite(); this.host.rerenderPanel(); },
      onDone: (pts) => { this.picking = null; this.setSite(pts); },
      onCancel: () => { this.picking = null; this.site = []; this.siteDone = false; this.redrawSite(); this.host.rerenderPanel(); },
    });
    this.host.rerenderPanel();
  }

  private startPickPoint() {
    if (this.picking) { this.picker?.stop(); this.picking = null; this.host.rerenderPanel(); return; }
    this.picker ??= new GroundPicker(this.host.viewport);
    this.picking = "point";
    this.picker.start({
      mode: "point", z: () => this.s.baseHeight,
      onDone: (pts) => { this.picking = null; this.selectPoint(pts[0][0], pts[0][1]); },
      onCancel: () => { this.picking = null; this.host.rerenderPanel(); },
    });
    this.host.rerenderPanel();
  }

  /** Explains the lattice point nearest to (x, y): its binding sun times show in the summary. */
  selectPoint(x: number, y: number) {
    const e = this.env;
    if (!e) return;
    e.selected = nearestPoint(e.run.lattice, x, y);
    this.host.rerenderPanel();
  }

  // ---------------------------------------------------------------- panel

  render(el: HTMLElement) {
    const T = t().solarAccess;
    if (!this.host.model()) {
      el.append(h("p", { class: "muted" }, T.needModel));
      return;
    }
    const busy = !!this.running;
    el.append(...this.vscControls(busy));
    if (this.vsc) el.append(...this.vscResults(this.vsc, busy));
    el.append(...this.envelopeControls(busy));
    if (this.env) el.append(...this.envelopeResults(this.env, busy));
    if (this.error) el.append(h("p", { class: "error" }, this.error));
    if (this.message) el.append(h("p", { class: this.message.ok ? "export-done" : "error" }, h("bdi", {}, this.message.text)));
  }

  private busyEls(): HTMLElement[] {
    return [
      h("p", { class: "muted small pv-stage", role: "status" }, this.stage),
      h("div", { class: "progress" }, h("div", { class: "bar", style: `width:${Math.round(this.progress * 100)}%` })),
      h("button", { class: "btn wide", onclick: () => this.running?.abort() }, t().solarAccess.cancel),
    ];
  }

  private vscControls(busy: boolean): HTMLElement[] {
    const T = t().solarAccess;
    const s = this.s;
    const d = h("details", { class: "pv-advanced" }, h("summary", {}, T.advanced));
    d.open = this.advancedOpen;
    d.addEventListener("toggle", () => { this.advancedOpen = d.open; });
    d.append(
      h("label", { class: "field" }, T.rays, selectEl(busy, s.rays, RAY_CHOICES.map((n) => [n, fnum(n)] as [number, string]), (v) => (s.rays = v), this.after)),
      h("label", { class: "field" }, T.cell, numberEl(busy, s.cellSize || null, { min: 0, max: 1000, step: 0.25, placeholder: `${T.auto} (${ltr(fnum(this.autoCell(), 2))})` }, (v) => (s.cellSize = v ?? 0), this.after)),
      ...this.envelopeAdvanced(busy),
    );
    const out: HTMLElement[] = [
      h("h3", {}, T.vscTitle),
      h("p", { class: "muted small" }, T.vscIntro),
      toggle(T.verticalOnly, s.verticalOnly, (v) => { s.verticalOnly = v; this.after(); if (this.vsc) this.refreshVsc(); }, busy),
      h("p", { class: "muted small" }, T.outwardHint),
      d, methodsLink("solarAccess"),
    ];
    if (busy) out.push(...this.busyEls());
    else out.push(h("button", { class: "btn primary wide", onclick: () => void this.runVsc() }, this.vsc ? T.rerun : T.runVsc));
    return out;
  }

  private vscResults(r: VscResult, busy: boolean): HTMLElement[] {
    const T = t().solarAccess;
    const out: HTMLElement[] = [h("h4", {}, T.results), h("p", { class: "muted small" }, this.vscLabel(r))];
    const st = r.sets;
    const area = st.reduce((a, x) => a + x.area, 0);
    const mean = area ? st.reduce((a, x) => a + x.mean * x.area, 0) / area : 0;
    const min = st.length ? Math.min(...st.map((x) => x.min)) : 0, max = st.length ? Math.max(...st.map((x) => x.max)) : 0;
    out.push(h("table", { class: "kv" },
      row(T.mean, `${fnum(mean, 1)} %`), row(T.min, `${fnum(min, 1)} %`), row(T.max, `${fnum(max, 1)} %`),
      row(fmt(T.shareAt, { g: BRE_VSC_PERCENT }), `${fnum(100 * r.share.share, 1)} %`),
      row(T.cellsAtOrAbove, fmt(T.nOfM, { n: fnum(r.share.n), m: fnum(r.share.of) })),
      row(T.cellsSize, `${fnum(r.cells)} · ${fnum(r.size, 2)} m`), row(T.time, `${fnum(r.seconds, 1)} s`)));
    if (!r.share.of) out.push(h("p", { class: "warn" }, T.noVertical));
    out.push(h("p", { class: "muted small" }, fmt(T.breNote, { g: BRE_VSC_PERCENT })));
    if (r.coarsened) out.push(h("p", { class: "warn" }, fmt(T.coarsened, { s: `${fnum(r.size, 2)} m` })));
    out.push(
      toggle(T.show, this.showResults, (on) => { this.showResults = on; this.applyVisibility(); this.host.requestRender(); }, false),
      this.coloursEl(r.legend, () => this.redrawVsc()),
      h("button", { class: "btn wide", disabled: busy || this.saving, onclick: () => void this.downloadVscCsv() }, T.downloadCsv),
      h("button", { class: "btn wide", onclick: () => { this.clearVsc(); this.host.rerenderPanel(); } }, T.clear),
    );
    return out;
  }

  private coloursEl(legend: Legend, redraw: () => void): HTMLElement {
    const T = t().solarAccess;
    return h("label", { class: "field" }, T.colours,
      h("select", {
        class: "rad-select",
        onchange: (e: Event) => {
          const c = (e.target as HTMLSelectElement).value;
          if (isColorSetName(c)) { this.colorSet = c; localStorage.setItem("shams.solarColours", c); legend.palette = c; redraw(); this.host.rerenderPanel(); }
        },
      }, ...USER_COLORSETS.map((n) => h("option", { value: n, selected: n === (legend.palette ?? "original") }, t().pv.colourNames[n as keyof ReturnType<typeof t>["pv"]["colourNames"]] ?? n))));
  }

  private envelopeAdvanced(busy: boolean): HTMLElement[] {
    const T = t().solarAccess;
    const s = this.s;
    const dateEls = (label: string, v: { month: number; day: number }) => h("div", { class: "field" }, label,
      h("span", { class: "pair" },
        selectEl(busy, v.month, t().months.map((m, i) => [i + 1, m] as [number, string]), (m) => { v.month = m; v.day = Math.min(v.day, DAYS[m - 1]); }, this.after),
        numberEl(busy, v.day, { min: 1, max: DAYS[v.month - 1], step: 1 }, (d) => (v.day = Math.round(d ?? 1)), this.after)));
    return [
      h("h4", {}, T.envelopeAdvanced),
      h("label", { class: "field" }, T.spacing, numberEl(busy, s.spacing, { min: 0.1, max: 100, step: 0.5 }, (v) => (s.spacing = v ?? 1), this.after)),
      h("label", { class: "field" }, T.timestep, selectEl(busy, s.timestep, TIMESTEPS.map((n) => [n, fmt(T.minutes, { n: 60 / n })] as [1 | 2 | 4 | 6, string]), (v) => (s.timestep = v), this.after)),
      h("p", { class: "muted small" }, T.customHint),
      dateEls(T.customFrom, s.customStart), dateEls(T.customTo, s.customEnd),
      h("label", { class: "field" }, T.hourFrom, numberEl(busy, s.hourFrom, { min: 0, max: 23, step: 1 }, (v) => { s.hourFrom = Math.round(v ?? 9); s.hourTo = Math.max(s.hourFrom, s.hourTo); }, this.after)),
      h("label", { class: "field" }, T.hourTo, numberEl(busy, s.hourTo, { min: 0, max: 23, step: 1 }, (v) => (s.hourTo = Math.max(s.hourFrom, Math.round(v ?? 15))), this.after)),
      toggle(T.protectGround, s.protectGround, (v) => { s.protectGround = v; this.after(); }, busy),
      h("label", { class: "field" }, T.minAltitude, numberEl(busy, s.minAltitude, { min: 0, max: 60, step: 1 }, (v) => (s.minAltitude = v ?? ENVELOPE_MIN_ALTITUDE), this.after)),
      h("label", { class: "field" }, T.cutoffHours, numberEl(busy, s.cutoffHours || null, { min: 0, max: 12, step: 0.5, placeholder: T.cutoffOff }, (v) => (s.cutoffHours = v ?? 0), this.after)),
      h("label", { class: "field" }, T.protect, selectEl(busy, s.protect, ([["context", T.protectContext], ["fence", T.protectFence]] as ["context" | "fence", string][]), (v) => (s.protect = v), this.after)),
      h("label", { class: "field" }, T.fenceHeight, numberEl(busy || s.protect !== "fence", s.fenceHeight, { min: 0, max: 1000, step: 0.1 }, (v) => (s.fenceHeight = v ?? 0), this.after)),
      toggle(T.southFacing, s.southFacing, (v) => { s.southFacing = v; this.after(); }, busy || s.protect === "fence"),
      h("p", { class: "muted small" }, T.advancedHint),
    ];
  }

  private envelopeControls(busy: boolean): HTMLElement[] {
    const T = t().solarAccess;
    const s = this.s;
    const out: HTMLElement[] = [h("h3", {}, T.envTitle), h("p", { class: "muted small" }, this.picking === "site" || this.picking === "hole" ? T.siteHintPicking : T.envIntro)];
    const n = this.site.length;
    out.push(h("p", { class: "small" }, this.siteDone ? fmt(T.siteSet, { n }) + (this.holes.length ? ` ${fmt(T.holesSet, { n: this.holes.length })}` : "") : n ? fmt(T.siteDrawing, { n }) : T.siteNone));
    out.push(h("button", { class: "btn wide", disabled: busy || (this.picking !== null && this.picking !== "site"), onclick: () => this.startPickSite() }, this.picking === "site" ? T.siteCancel : this.siteDone ? T.siteAgain : T.siteDraw));
    if (this.siteDone) {
      out.push(h("button", { class: "btn wide", disabled: busy || (this.picking !== null && this.picking !== "hole"), onclick: () => this.startPickHole() }, this.picking === "hole" ? T.holeCancel : T.holeAdd));
      if (this.holes.length) out.push(h("button", { class: "btn wide", disabled: busy || this.picking !== null, onclick: () => { this.holes = []; this.clearEnvelope(); this.redrawSite(); this.after(); } }, T.holesClear));
    }
    out.push(
      h("label", { class: "field" }, T.envType, selectEl(busy, s.envelope, (["rights", "collection", "both"] as EnvelopeType[]).map((k) => [k, T.types[k]] as [EnvelopeType, string]), (v) => { s.envelope = v; s.view = v === "both" ? s.view : v; this.clearEnvelope(); }, this.after)),
      h("label", { class: "field" }, T.period, selectEl(busy, s.period, ([["winter", T.periodWinter], ["yearRound", T.periodYear], ["custom", T.periodCustom]] as [PeriodPreset, string][]), (v) => { s.period = v; this.clearEnvelope(); }, this.after)),
      h("label", { class: "field" }, T.heightCap, numberEl(busy, s.heightCap, { min: 1, max: 1000, step: 1 }, (v) => (s.heightCap = v ?? 30), this.after)),
      h("label", { class: "field" }, T.baseHeight, numberEl(busy, s.baseHeight, { min: -1000, max: 10000, step: 0.5 }, (v) => { s.baseHeight = v ?? 0; this.redrawSite(); }, this.after)),
    );
    if (busy) out.push(...this.busyEls());
    else out.push(h("button", { class: "btn primary wide", disabled: !this.siteDone, onclick: () => void this.runEnvelope() }, this.env ? T.rerun : T.runEnvelope));
    return out;
  }

  private envelopeResults(e: EnvelopeRun, busy: boolean): HTMLElement[] {
    const T = t().solarAccess;
    const sm = e.summary, u = e.used;
    const hasR = u.envelope !== "collection", hasC = u.envelope !== "rights";
    const out: HTMLElement[] = [h("h4", {}, T.envResults), h("p", { class: "muted small" }, this.envLabel(e))];
    const rows: HTMLElement[] = [];
    if (hasR) rows.push(
      row(T.volume, `${fnum(sm.rightsVolume, 0)} m³`), row(T.maxHeight, `${fnum(sm.rightsMax, 1)} m`), row(T.meanHeight, `${fnum(sm.rightsMean, 1)} m`),
      row(T.freeCells, fmt(T.nOfM, { n: fnum(sm.rightsFree), m: fnum(sm.points) })));
    if (hasC) rows.push(row(T.collMax, `${fnum(sm.collectionMax, 1)} m`), row(T.collMean, `${fnum(sm.collectionMean, 1)} m`));
    if (hasR && hasC) rows.push(row(T.bandVolume, `${fnum(sm.bandVolume, 0)} m³`), row(T.conflicts, fmt(T.nOfM, { n: fnum(sm.conflicts), m: fnum(sm.points) })));
    rows.push(row(T.sunPositions, fmt(T.nOfM, { n: fnum(countedSuns(e)), m: fnum(e.suns.count) })), row(T.latticeRow, `${fnum(sm.points)} · ${fnum(e.spacing, 2)} m`), row(T.triangles, fnum(e.triangles)),
      row(T.excludedRow, fmt(T.excludedValue, { a: fnum(e.excluded.onSite), b: fnum(e.excluded.ground) })), row(T.time, `${fnum(e.seconds, 1)} s`));
    out.push(h("table", { class: "kv" }, ...rows));
    if (e.excluded.onSite || e.excluded.ground) {
      out.push(h("p", { class: "muted small" }, fmt(u.protectGround ? T.excludedHintGround : T.excludedHint, { z: fnum(e.excluded.groundZ + GROUND_TOLERANCE, 2) })));
    }
    if (hasR && hasC && sm.conflicts > 0) out.push(h("p", { class: "muted small" }, T.conflictsHint));
    if (e.coarsened) out.push(h("p", { class: "warn" }, fmt(T.spacingRaised, { s: `${fnum(e.spacing, 2)} m` })));
    if (e.suns.count === 0) out.push(h("p", { class: "warn" }, T.noSun));
    else if (countedSuns(e) === 0) out.push(h("p", { class: "warn" }, fmt(T.noSunCounts, { a: short(u.minAltitude) })));
    if (e.suns.count > 0) out.push(h("p", { class: "muted small" }, sunRuleText(u)));
    out.push(...this.bindingEls(e));
    if (u.envelope !== "collection") out.push(h("p", { class: "muted small" }, this.protectedWords(e)));
    if (u.envelope === "both") {
      out.push(h("label", { class: "field" }, T.view, selectEl(false, u.view, (["rights", "collection"] as EnvelopeType[]).map((k) => [k, T.types[k]] as [EnvelopeType, string]), (v) => { this.s.view = v; e.used.view = v; this.redrawEnvelope(); }, this.after)));
    }
    out.push(
      toggle(T.show, this.showResults, (on) => { this.showResults = on; this.applyVisibility(); this.host.requestRender(); }, false),
      this.coloursEl({ min: 0, max: 1, palette: this.colorSet }, () => this.redrawEnvelope()),
      h("button", { class: "btn wide", disabled: busy || this.picking === "site", onclick: () => this.startPickPoint() }, this.picking === "point" ? T.pointCancel : T.pointPick),
      h("button", { class: "btn wide", disabled: busy || this.saving, onclick: () => void this.downloadEnvelopeCsv() }, T.downloadCsv),
      h("button", { class: "btn wide", onclick: () => { this.clearEnvelope(); this.host.rerenderPanel(); } }, T.clear),
    );
    return out;
  }

  /** Binding sun time at the selected point, or at the highest point a sun position limits. */
  private bindingEls(e: EnvelopeRun): HTMLElement[] {
    const T = t().solarAccess, r = e.run, u = e.used;
    const which: "rights" | "collection" = u.envelope === "collection" ? "collection" : "rights";
    const i = e.selected ?? highestLimited(r, which);
    if (i < 0) return [h("p", { class: "muted small" }, T.noBinding)];
    const rows: HTMLElement[] = [row(e.selected != null ? T.bindPoint : T.bindHighest, `${fnum(r.lattice.points[2 * i], 1)}, ${fnum(r.lattice.points[2 * i + 1], 1)}`)];
    if (u.envelope !== "collection") rows.push(row(T.bindRights, `${fnum(r.rights[i], 1)} m · ${bindingText(r, e.suns, i, "rights") || T.bindCap}`));
    if (u.envelope !== "rights") rows.push(row(T.bindCollection, `${fnum(r.collection[i], 1)} m · ${bindingText(r, e.suns, i, "collection") || T.bindGround}`));
    return [h("table", { class: "kv" }, ...rows)];
  }

  // ---------------------------------------------------------------- run

  private setStage(stage: string, progress: number | null) {
    this.stage = stage;
    this.task?.update(stage, progress);
    if (progress == null) return;
    this.progress = progress;
    const bar = document.querySelector(".panel .progress .bar") as HTMLElement | null;
    if (bar) bar.style.width = `${Math.round(progress * 100)}%`;
    const st = document.querySelector(".panel .pv-stage");
    if (st) st.textContent = stage;
  }

  private begin(title: string, stage: string): AbortController {
    const ctrl = new AbortController();
    this.running = ctrl;
    this.error = null;
    this.message = null;
    this.stage = stage;
    this.progress = 0;
    this.host.rerenderPanel();
    this.task = this.host.startTask(title, { onCancel: () => ctrl.abort() });
    this.task.update(stage, null);
    return ctrl;
  }

  private end() {
    this.task?.done();
    this.task = null;
    this.running = null;
    this.host.rerenderPanel();
  }

  private fail(err: unknown) {
    if ((err as Error)?.name === "AbortError") return;
    this.error = (err as Error)?.message === STACKED_FACES ? t().radiation.stackedFaces : gridErrorText((err as Error)?.message) ?? (err as Error)?.message ?? String(err);
  }

  async runVsc() {
    const model = this.host.model();
    if (!model || this.running) return;
    const T = t().solarAccess, TT = t().tasks;
    const s = this.getSettings();
    const ctrl = this.begin(T.taskVsc, T.stageGrid);
    try {
      const { north } = this.host.site();
      const pool = (this.pool ??= analysisPool());
      const meshes = collectMeshInputs(model);
      if (!meshes.some((m) => m.blocker)) throw new Error(T.noGeometry);
      const stageLabel = { blockers: TT.stageBlockers, grid: TT.stageGrid, ground: TT.stageGrid };
      const t0 = Date.now();
      const prep = await pool.prepare({ meshes, cellSize: s.cellSize || this.autoCell(), ground: false, groundZ: modelGroundZ(model) }, { signal: ctrl.signal, onStage: (st) => this.setStage(stageLabel[st], null) });
      const grids = prep.grids.filter((g) => g.kind === "surface");
      if (!grids.length) throw new Error(T.noAnalysis);
      const vsc = await runVsc({ pool, grids, north, rays: s.rays, signal: ctrl.signal, onProgress: (f) => this.setStage(T.stageRays, 0.1 + 0.85 * f) });
      if (ctrl.signal.aborted) throw abortErr();
      const shown = shownVsc(grids, vsc, s.verticalOnly);
      const nr = niceRange(0, VSC_LEGEND_MAX, 6);
      this.vsc = {
        grids, raw: vsc, shown, used: s, size: grids[0].size, coarsened: grids.some((g) => g.coarsened), cells: grids.reduce((n, g) => n + g.count, 0),
        sets: setStats(grids, shown), share: vscShare(grids, vsc), seconds: (Date.now() - t0) / 1000,
        legend: { min: 0, max: VSC_LEGEND_MAX, ticks: nr.ticks, palette: this.colorSet, zeroColor: s.verticalOnly ? ZERO_GREY : null },
      };
      this.lastKind = "vsc";
      this.setStage(TT.stageColours, null);
      await this.drawVsc(ctrl.signal);
    } catch (err) {
      this.fail(err);
    } finally {
      this.end();
    }
  }

  /** "Vertical faces only" changed after a run: recompute what is shown from the same VSC values. */
  private refreshVsc() {
    const r = this.vsc;
    if (!r) return;
    r.used = { ...r.used, verticalOnly: this.s.verticalOnly };
    r.shown = shownVsc(r.grids, r.raw, this.s.verticalOnly);
    r.sets = setStats(r.grids, r.shown);
    r.legend = { ...r.legend, zeroColor: this.s.verticalOnly ? ZERO_GREY : null };
    this.redrawVsc();
  }

  async runEnvelope() {
    const model = this.host.model();
    if (!model || this.running || !this.siteDone) return;
    const T = t().solarAccess;
    const s = this.getSettings();
    const polygon = this.site.map((p) => [p[0], p[1]] as XY);
    const ctrl = this.begin(T.taskEnvelope, T.stageSun);
    try {
      const { site, north } = this.host.site();
      const pool = (this.pool ??= analysisPool());
      const slicer = new Slicer();
      const t0 = Date.now();
      const suns = await envelopeSuns({ lat: site.lat, lon: site.lon, tz: site.tz, northDeg: north }, periodSpec(s), slicer, ctrl.signal);
      this.setStage(T.stageContext, 0.1);
      const polyFlat = polygon.flatMap((p) => p);
      const holes = this.holes.map((r) => r.flat());
      const filter = sunFilterOf(s, site.lat, north);
      const counted = usedSunIndices(suns.vectors, filter).length;
      const fence = s.protect === "fence";
      const needContext = !fence || s.envelope !== "rights";
      const context = needContext
        ? await contextTriangles(model, slicer, ctrl.signal, { polygon: polyFlat, holes, baseZ: s.baseHeight, protectGround: s.protectGround })
        : { tris: new Float32Array(0), total: 0, onSite: 0, ground: 0, groundZ: s.baseHeight };
      const ctx = context.tris;
      const fenceSet = fence ? boundaryFence(polygon, s.baseHeight + s.fenceHeight) : null;
      const fit = fitSpacing(polyFlat, s.spacing, undefined, holes);
      const nTri = ctx.length / 9;
      const empty = new Float32Array(0);
      const protectedTris = s.envelope === "collection" ? empty : fenceSet ? fenceSet.tris : ctx;
      const obstacleTris = s.envelope === "rights" ? empty : ctx;
      // One copy per worker: the same array for both sets is cloned once.
      const sentTris = (protectedTris === obstacleTris ? 0 : protectedTris.length / 9) + obstacleTris.length / 9;
      const xs = polygon.map((p) => p[0]), ys = polygon.map((p) => p[1]);
      let ext = 0;
      for (const v of [xs, ys]) { let lo = Infinity, hi = -Infinity; for (const q of v) { if (q < lo) lo = q; if (q > hi) hi = q; } ext = Math.max(ext, hi - lo); }
      if (frameBytes(counted, sentTris, pool.size, ext, fit.spacing) > FRAME_BUDGET_BYTES) {
        throw new Error(fmt(T.tooHeavy, { s: fnum(counted), t: fnum(nTri) }));
      }
      this.setStage(T.stageEnvelope, 0.15);
      const run = await runEnvelope({
        pool, polygon: polyFlat, holes, spacing: fit.spacing, baseZ: s.baseHeight, suns: suns.vectors, ...filter,
        protectedTris, obstacleTris, maxHeight: s.heightCap,
        ...(fenceSet && s.envelope !== "collection" ? { protectedNormals: fenceSet.normals, sunFacingOnly: true } : {}),
        ...(!fence && s.southFacing ? { southFacing: { north } } : {}),
        signal: ctrl.signal, onProgress: (f) => this.setStage(T.stageEnvelope, 0.15 + 0.8 * f),
      });
      if (ctrl.signal.aborted) throw abortErr();
      this.env = {
        run, used: s, polygon, holes: this.holes.map((r) => r.map((p) => [p[0], p[1]] as XY)), spacing: fit.spacing, coarsened: fit.coarsened, suns, baseZ: s.baseHeight, maxHeight: s.heightCap,
        summary: summarize(run), triangles: nTri, excluded: { onSite: context.onSite, ground: context.ground, groundZ: context.groundZ }, seconds: (Date.now() - t0) / 1000, selected: null,
      };
      this.lastKind = "envelope";
      this.setStage(t().tasks.stageColours, null);
      await this.drawEnvelope(slicer, ctrl.signal);
    } catch (err) {
      this.fail(err);
    } finally {
      this.end();
    }
  }

  // ---------------------------------------------------------------- drawing

  private disposeGroup(g: THREE.Object3D) {
    g.traverse((o) => {
      (o as THREE.Mesh).geometry?.dispose();
      ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose?.();
    });
    g.clear();
  }

  private clearVsc() {
    this.vsc = null;
    this.message = null;
    this.drawToken++;
    this.disposeGroup(this.vscRoot);
    this.refreshLegend();
    this.host.requestRender();
  }

  private clearEnvelope() {
    this.env = null;
    this.message = null;
    this.drawToken++;
    this.disposeGroup(this.envRoot);
    this.refreshLegend();
    this.host.requestRender();
  }

  private applyVisibility() {
    this.vscRoot.visible = this.showResults && this.active;
    this.envRoot.visible = this.showResults && this.active;
    this.siteRoot.visible = this.active;
    this.refreshLegend();
  }

  /** The legend of the result drawn last. */
  private refreshLegend() {
    const T = t().solarAccess;
    const show = this.showResults && this.active;
    if (this.lastKind === "vsc" && this.vsc) {
      const r = this.vsc;
      drawLegend(this.legendEl, {
        title: T.legendVsc, sub: this.vscLabel(r), palette: r.legend.palette ?? "original", ticks: tickLabels(r.legend.ticks),
        mark: { at: BRE_VSC_PERCENT / VSC_LEGEND_MAX, label: fmt(T.legendMark, { g: BRE_VSC_PERCENT }) }, grey: r.used.verticalOnly ? T.legendGrey : undefined,
      });
      this.legendEl.hidden = !show;
    } else if (this.env) {
      const e = this.env;
      const nr = this.envelopeRange(e);
      drawLegend(this.legendEl, { title: T.legendEnvelope, sub: this.envLabel(e), palette: this.colorSet, ticks: tickLabels(nr.ticks) });
      this.legendEl.hidden = !show;
    } else this.legendEl.hidden = true;
  }

  private redrawVsc() {
    this.drawVsc().catch((e) => { if ((e as Error)?.name !== "AbortError") { this.error = (e as Error)?.message ?? String(e); this.host.rerenderPanel(); } });
  }

  private redrawEnvelope() {
    this.drawEnvelope(new Slicer()).catch((e) => { if ((e as Error)?.name !== "AbortError") { this.error = (e as Error)?.message ?? String(e); this.host.rerenderPanel(); } });
  }

  private async drawVsc(signal?: AbortSignal) {
    const r = this.vsc;
    if (!r) return;
    const pool = (this.pool ??= analysisPool());
    const token = ++this.drawToken;
    let anyHidden = false;
    const vals = r.shown.map((v) => {
      const o = new Float32Array(v.length);
      for (let i = 0; i < v.length; i++) { if (Number.isFinite(v[i])) o[i] = v[i]; else anyHidden = true; }
      return o;
    });
    const arrays = await pool.draw(r.grids, vals, this.smooth && !anyHidden, { signal });
    if (token !== this.drawToken || r !== this.vsc) return;
    this.disposeGroup(this.vscRoot);
    r.grids.forEach((_, i) => {
      const mesh = new THREE.Mesh(drawGeometry(arrays[i]), resultMaterial(r.legend));
      mesh.userData.noAO = true;
      this.vscRoot.add(mesh);
    });
    this.lastKind = "vsc";
    this.applyVisibility();
    this.host.requestRender();
  }

  private async drawEnvelope(slicer: Slicer, signal?: AbortSignal) {
    const e = this.env;
    if (!e) return;
    const token = ++this.drawToken;
    // Coloured on the legend's scale (0 to its top tick), so a colour means the height the legend gives it (review S3).
    const max = this.envelopeRange(e).max;
    const parts: THREE.Mesh[] = [];
    const which = e.used.view === "both" ? (["rights", "collection"] as const) : ([e.used.view] as const);
    for (const k of which) {
      const data = await envelopeMesh(e.run.lattice, k === "rights" ? e.run.rights : e.run.collection, e.baseZ, max, this.colorSet, slicer, signal);
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false, toneMapped: false });
      const mesh = new THREE.Mesh(meshGeometry(data), mat);
      mesh.userData.noAO = true;
      mesh.renderOrder = 4;
      parts.push(mesh);
    }
    slicer.finish();
    if (token !== this.drawToken || e !== this.env) { for (const p of parts) { p.geometry.dispose(); (p.material as THREE.Material).dispose(); } return; }
    this.disposeGroup(this.envRoot);
    this.envRoot.add(...parts);
    this.lastKind = "envelope";
    this.applyVisibility();
    this.host.requestRender();
  }

  // ---------------------------------------------------------------- CSV

  private async downloadVscCsv() {
    const r = this.vsc;
    if (!r || this.saving) return;
    const T = t().solarAccess;
    this.saving = true;
    this.host.rerenderPanel();
    try {
      const label = await saveCsv(T.fileVsc, T.saveTitle, [
        "Noor - vertical sky component (BRE 209, CIE overcast sky)",
        `Rays per cell: ${r.used.rays}; guideline ${BRE_VSC_PERCENT} % (BRE 209 2.2.7); share of vertical (window) cells, |nz| <= ${VERTICAL_NZ}, at or above it: ${fnum(100 * r.share.share, 1)} % (${r.share.n} of ${r.share.of})`,
        "Each cell reports the face that sees more sky (both faces are tested, so flipped imported normals do no harm)",
        "BRE 209 2.2.7: an existing window is affected when its VSC is below 27 % and below 0.8 times its former value; only the 27 % test is shown here",
        r.used.verticalOnly ? "Vertical faces only (|nz| <= 0.3): other cells are empty" : "All analysis cells",
      ], VSC_COLUMNS, vscRows(r.grids, r.shown));
      if (label) this.message = { ok: true, text: fmt(T.saved, { f: label }) };
    } catch (e) {
      this.message = { ok: false, text: fmt(T.saveFailed, { e: (e as Error)?.message ?? String(e) }) };
    } finally {
      this.saving = false;
      this.host.rerenderPanel();
    }
  }

  private async downloadEnvelopeCsv() {
    const e = this.env;
    if (!e || this.saving) return;
    const T = t().solarAccess;
    this.saving = true;
    this.host.rerenderPanel();
    try {
      const { site, north } = this.host.site();
      const label = await saveCsv(T.fileEnvelope, T.saveTitle, [
        "Noor - solar envelope, one row per lattice cell (the square of the lattice spacing centred on the point)",
        `Site: ${site.name.en}, north angle ${north} deg; ${this.periodWord(e.used)}; envelope: ${e.used.envelope}`,
        ...envelopeNotes(e),
        "Binding time: the sun position (date, local standard time) that sets the height; empty where the cap or the ground sets it",
      ], ENVELOPE_COLUMNS, envelopeRows(e.run, e.suns));
      if (label) this.message = { ok: true, text: fmt(T.saved, { f: label }) };
    } catch (err) {
      this.message = { ok: false, text: fmt(T.saveFailed, { e: (err as Error)?.message ?? String(err) }) };
    } finally {
      this.saving = false;
      this.host.rerenderPanel();
    }
  }
}
