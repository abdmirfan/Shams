/**
 * Outdoor comfort panel (urban track U1): how hot it feels at 1.1 m over the site on one day, as
 * UTCI, with the mean radiant temperature of a standing person from the sun, the sky and the
 * surface temperatures of the ground, walls, roofs and glass around it (src/urban/comfortrun.ts).
 *
 * Persons stand on the ground cells of the ground-temperature panel (U4): the model's ground
 * surfaces and the ground grid, inside buildings left out. Every other surface cell of the model
 * (context too) is a wall, roof or soffit cell with its construction from the material library.
 */
import { ltr } from "../lengths";
import { gridErrorText } from "../griderror";
import * as THREE from "three";
import { analysisPool, filterGrid, isColorSetName, niceRange, paletteFor, USER_COLORSETS, type AnalysisGrid, type ColorSetName, type Legend, type SunHoursPool } from "../../analysis";
import { STACKED_FACES } from "../../analysis/context";
import { collectMeshInputs, drawGeometry, type MeshInput, modelGroundZ } from "../../analysis/prepare";
import { loadBuiltinClimate } from "../../climate/builtin";
import { UTCI_CATEGORY_BOUNDS, UTCI_CATEGORY_COUNT, utciCategory } from "../../climate/utci";
import type { Cell } from "../../export/csv";
import { fmt, t } from "../../i18n";
import { getMaterial } from "../../materials/library";
import { materialTrianglesWhere } from "../../materials/scene";
import { BUILDING_SPINUP_DAYS, hourMeans, PERSON_HEIGHT, runComfort, UTCI_HOT_AIR, type ComfortCells, type ComfortRunResult } from "../../urban/comfortrun";
import { runPet } from "../../urban/comfortpet";
import { cleanPetBounds, parsePetBounds, pet, PET_CLASS_BOUNDS, PET_STANDARD_PERSON, petBody, petClass, windAtBodyHeight, type PetPerson } from "../../climate/pet";
import { dayOfYear } from "../../solar/time";
import { lowUpwardFilter } from "../../urban/groundmaterial";
import { buildingProfile, GROUND_MATERIAL_IDS, groundProfile, solarTransmittance, type BuildingSurfaceKind } from "../../urban/groundprofiles";
import { GROUND_SPINUP_DAYS } from "../../urban/groundrun";
import { runSurfaceClasses, SURFACE_ENCLOSED, SURFACE_SHEET } from "../../urban/surfaceclass";
import { leafOffMask, onTreesChanged, trees } from "../../urban/treestore";
import { resultMaterial } from "../../viewport/resultmaterial";
import { h } from "../dom";
import { methodsLink } from "../methods";
import type { TaskHandle } from "../progress";
import type { ResultExport } from "../results";
import { GROUND_MAX_ABOVE, GROUND_MAX_TILT, groundCellSet, materialName } from "./groundtemp";
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "./index";
import { abortErr, drawLegend, fnum, int, num, oneOf, rnd, row, saveCsv, selectEl, tick, tickLabels, numberEl } from "./urbancommon";

// ------------------------------------------------------------------ settings

/** UTCI at an hour, daily maximum UTCI, hours of strong heat stress, UTCI minus the open reference, T_mrt at an hour, daily maximum T_mrt. */
export type ComfortShow = "utci" | "utciMax" | "heatHours" | "vsOpen" | "mrt" | "mrtMax" | "pet" | "petMax";
export type ComfortTerrain = "open" | "suburbs" | "city";
const SHOWS: ComfortShow[] = ["utci", "utciMax", "heatHours", "vsOpen", "mrt", "mrtMax", "pet", "petMax"];
/** Map choices that show one hour. */
/** CSV value column per result, with its unit (EXP-8). */
export const CSV_COLUMN: Record<ComfortShow, string> = {
  utci: "utci_c", utciMax: "utci_max_c", heatHours: "strong_heat_stress_hours", vsOpen: "utci_minus_open_ground_c",
  mrt: "mrt_c", mrtMax: "mrt_max_c", pet: "pet_c", petMax: "pet_max_c",
};
const HOURLY: ComfortShow[] = ["utci", "mrt", "vsOpen", "pet"];
const TERRAINS: ComfortTerrain[] = ["open", "suburbs", "city"];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/**
 * Upper edge of "strong heat stress" (32–38 °C, Błażejczyk et al. 2013): hours above it are very
 * strong (38–46) or extreme (above 46) heat stress. utciCategory puts 38 itself in "strong".
 */
export const STRONG_HEAT = 38;
/** A surface facing up (down) within 45° is a roof (soffit); otherwise a wall. */
const ROOF_COS = Math.SQRT1_2;
/** Upward within GROUND_MAX_TILT: could be ground. */
const GROUND_COS = Math.cos((GROUND_MAX_TILT * Math.PI) / 180) - 1e-6;

export interface ComfortSettings {
  month: number;
  day: number;
  show: ComfortShow;
  /** Hour 0–23 (the mean of hh:00 to hh+1:00). */
  hour: number;
  openGround: string;
  /** Indoor air behind walls, roofs and glass °C. */
  indoorT: number;
  spinupDays: number;
  terrain: ComfortTerrain;
  /** Cell size m; 0 = automatic. */
  cellSize: number;
  /** PET person: clothing (clo) and activity heat (W added to the basal metabolism). */
  petClo: number;
  petActivity: number;
  /** PET class lower bounds of a local scale (8 rising values, °C); null = Matzarakis & Mayer 1996. Display only. */
  petBounds: number[] | null;
  /** Where the local scale comes from (shown with the results). */
  petBoundsSource: string;
}

export function defaultComfortSettings(): ComfortSettings {
  return { month: 7, day: 21, show: "utci", hour: 14, openGround: "ground-soil-dry", indoorT: 25, spinupDays: GROUND_SPINUP_DAYS, terrain: "suburbs", cellSize: 0, petClo: PET_STANDARD_PERSON.clo, petActivity: PET_STANDARD_PERSON.activityW, petBounds: null, petBoundsSource: "" };
}

export function cleanComfortSettings(raw: unknown): ComfortSettings {
  const d = defaultComfortSettings();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const month = int(o.month, 1, 12, d.month);
  return {
    month,
    day: int(o.day, 1, MONTH_DAYS[month - 1], Math.min(d.day, MONTH_DAYS[month - 1])),
    show: oneOf(o.show, SHOWS, d.show),
    hour: int(o.hour, 0, 23, d.hour),
    openGround: oneOf(o.openGround, GROUND_MATERIAL_IDS, d.openGround),
    indoorT: num(o.indoorT, 10, 40, d.indoorT),
    spinupDays: int(o.spinupDays, 3, 60, d.spinupDays),
    terrain: oneOf(o.terrain, TERRAINS, d.terrain),
    cellSize: num(o.cellSize, 0, 1000, 0),
    petClo: num(o.petClo, 0.1, 2, d.petClo),
    petActivity: num(o.petActivity, 0, 400, d.petActivity),
    petBounds: cleanPetBounds(o.petBounds),
    petBoundsSource: typeof o.petBoundsSource === "string" ? o.petBoundsSource.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 200) : "",
  };
}

// ------------------------------------------------------------------ result helpers

/** The PET person of the settings: Höppe's standard person with the chosen clothing and activity. */
export function petPersonOf(s: Pick<ComfortSettings, "petClo" | "petActivity">): PetPerson {
  return { ...PET_STANDARD_PERSON, clo: s.petClo, activityW: s.petActivity };
}

/**
 * Map value per person for a display choice (NaN where UTCI is outside its range, or PET has no steady
 * state). Hours with air above 50 °C (UTCI_HOT_AIR) carry their value at the 50 °C limit, always very
 * strong heat stress or worse: they count in the strong-heat hours and the day's maximum (where the real
 * value is higher; the panel says so), but have no difference from open ground. A day with an hour
 * outside the range for any other reason has no maximum or hour count (as PET's maximum).
 */
export function comfortValues(r: Pick<ComfortRunResult, "utci" | "tmrt" | "invalid" | "open" | "pet">, n: number, show: ComfortShow, hour: number): Float32Array {
  const out = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const o = 24 * p;
    const u = (k: number) => (r.invalid[o + k] === 2 ? NaN : r.utci[o + k]);
    switch (show) {
      case "utci": out[p] = u(hour); break;
      case "vsOpen": {
        const hot = r.invalid[o + hour] === UTCI_HOT_AIR || r.open.invalid[hour] === UTCI_HOT_AIR;
        out[p] = hot ? NaN : u(hour) - (r.open.invalid[hour] === 2 ? NaN : r.open.utci[hour]);
        break;
      }
      case "mrt": out[p] = r.tmrt[o + hour]; break;
      case "heatHours": {
        let c = 0;
        for (let k = 0; k < 24; k++) { const v = u(k); if (Number.isNaN(v)) { c = NaN; break; } if (v > STRONG_HEAT) c++; }
        out[p] = c;
        break;
      }
      case "utciMax": {
        let m = -Infinity;
        for (let k = 0; k < 24; k++) { const v = u(k); if (Number.isNaN(v)) { m = NaN; break; } if (v > m) m = v; }
        out[p] = Number.isFinite(m) ? m : NaN;
        break;
      }
      case "mrtMax": { let m = -Infinity; for (let k = 0; k < 24; k++) m = Math.max(m, r.tmrt[o + k]); out[p] = m; break; }
      case "pet": out[p] = r.pet ? r.pet[o + hour] : NaN; break;
      case "petMax": {
        // A day with an hour beyond the steady model has no maximum to show.
        let m = -Infinity;
        if (r.pet) for (let k = 0; k < 24; k++) { const v = r.pet[o + k]; m = Number.isFinite(v) ? Math.max(m, v) : NaN; if (Number.isNaN(m)) break; }
        out[p] = Number.isFinite(m) ? m : NaN;
        break;
      }
    }
  }
  return out;
}

/** Hours (0-23) of the day with air above UTCI's 50 °C limit (UTCI_HOT_AIR at any person or the open reference). */
export function hotAirHours(r: Pick<ComfortRunResult, "invalid" | "open">): number[] {
  const hot = new Array<boolean>(24).fill(false);
  for (let k = 0; k < 24; k++) if (r.open.invalid[k] === UTCI_HOT_AIR) hot[k] = true;
  for (let i = 0; i < r.invalid.length; i++) if (r.invalid[i] === UTCI_HOT_AIR) hot[i % 24] = true;
  return hot.flatMap((v, k) => (v ? [k] : []));
}

/** Hours as clock ranges, consecutive hours joined: [13, 14, 15, 16] gives "13:00–17:00". */
export function hourRanges(hours: number[]): string {
  const hh = (k: number) => `${String(k).padStart(2, "0")}:00`;
  const parts: string[] = [];
  for (let i = 0; i < hours.length; ) {
    let j = i;
    while (j + 1 < hours.length && hours[j + 1] === hours[j] + 1) j++;
    parts.push(`${hh(hours[i])}–${hh(hours[j] + 1)}`);
    i = j + 1;
  }
  return parts.join(", ");
}

/** Area share per UTCI stress category (0 extreme cold … 9 extreme heat) of the values given; NaN left out. */
export function categoryShares(values: Float32Array, areas: Float32Array): number[] {
  const acc = new Array<number>(UTCI_CATEGORY_COUNT).fill(0);
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    const c = utciCategory(values[i]);
    if (c < 0) continue;
    acc[c] += areas[i]; total += areas[i];
  }
  return acc.map((a) => (total > 0 ? a / total : 0));
}

/** Area share per PET class (0 extreme cold stress … 8 extreme heat stress, Matzarakis & Mayer 1996); NaN left out. */
export function petClassShares(values: Float32Array, areas: Float32Array, bounds: readonly number[] = PET_CLASS_BOUNDS): number[] {
  const acc = new Array<number>(bounds.length + 1).fill(0);
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    const c = petClass(values[i], bounds);
    if (c < 0) continue;
    acc[c] += areas[i]; total += areas[i];
  }
  return acc.map((a) => (total > 0 ? a / total : 0));
}

const hh2 = (h: number) => String(h).padStart(2, "0");
export const COMFORT_COLUMNS = ["cell", "x_m", "y_m", "z_m", "area_m2", "ground", "sky_view",
  ...Array.from({ length: 24 }, (_, h) => `utci_${hh2(h)}_c`), ...Array.from({ length: 24 }, (_, h) => `tmrt_${hh2(h)}_c`), ...Array.from({ length: 24 }, (_, h) => `pet_${hh2(h)}_c`)];

/**
 * The model's glass meshes (glass.ts detection or marks: userData.glass), context glass that lets
 * sunlight through included, as surfaces that get cells but do not block (comfort traces them apart).
 */
export function glassMeshInputs(root: THREE.Object3D): MeshInput[] {
  root.updateMatrixWorld(true);
  const out: MeshInput[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    const pos = m.isMesh && m.userData.glass ? m.geometry?.getAttribute("position") : null;
    if (!pos) return;
    let position: Float32Array;
    if ((pos as THREE.BufferAttribute).isBufferAttribute && pos.array instanceof Float32Array && pos.itemSize === 3) position = pos.array;
    else {
      position = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) { position[3 * i] = pos.getX(i); position[3 * i + 1] = pos.getY(i); position[3 * i + 2] = pos.getZ(i); }
    }
    const idx = m.geometry.getIndex();
    const index = idx ? (idx.array instanceof Uint32Array || idx.array instanceof Uint16Array ? idx.array : Uint32Array.from(idx.array as ArrayLike<number>)) : null;
    out.push({ position, index, matrix: m.matrixWorld.elements.slice(), blocker: false, analysis: true });
  });
  return out;
}

/** World triangles (9 floats each) of mesh inputs, `between()` awaited every 20,000 triangles. */
export async function worldTriangles(meshes: MeshInput[], between: () => Promise<void>): Promise<Float32Array> {
  const count = meshes.reduce((k, m) => k + Math.floor((m.index ? m.index.length : m.position.length / 3) / 3), 0);
  const out = new Float32Array(9 * count), e = new Float64Array(16);
  let at = 0, since = 0;
  for (const m of meshes) {
    e.set(m.matrix);
    const n = Math.floor((m.index ? m.index.length : m.position.length / 3) / 3);
    for (let t = 0; t < n; t++) {
      for (let c = 0; c < 3; c++) {
        const v = m.index ? m.index[3 * t + c] : 3 * t + c, x = m.position[3 * v], y = m.position[3 * v + 1], z = m.position[3 * v + 2];
        out[at++] = e[0] * x + e[4] * y + e[8] * z + e[12];
        out[at++] = e[1] * x + e[5] * y + e[9] * z + e[13];
        out[at++] = e[2] * x + e[6] * y + e[10] * z + e[14];
      }
      if (++since === 20000) { since = 0; await between(); }
    }
  }
  return out;
}

// ------------------------------------------------------------------ the module

export const comfortMapModule: AnalysisModule = {
  id: "outdoorComfort",
  tab: "urban",
  title: () => t().outdoorComfort.title,
  create: (host) => new ComfortMapPanel(host),
};

interface Result {
  /** Ground grids with persons only (indoor cells dropped); persons numbered in this order. */
  grids: AnalysisGrid[];
  offsets: number[];
  areas: Float32Array;
  /** Ground material slot per person, and the ids. */
  profileOf: Uint8Array;
  ids: string[];
  run: ComfortRunResult;
  persons: number;
  buildingCells: number;
  buildingDefaulted: string[];
  /** Building cells with outdoor air behind them (free-standing elements), of which single sheets. */
  freeCells: number;
  sheetCells: number;
  /** Upward faces above the lowest ground taken as ground (persons), and the ground-material area left as roofs. */
  raisedGround: { cells: number; area: number };
  raisedRoofArea: number;
  used: ComfortSettings;
  climateLabel: string;
  trees: number;
  seconds: number;
  values: Float32Array;
  size: number;
  coarsened: boolean;
  legend: Legend & { ticks: number[] };
}

export class ComfortMapPanel implements AnalysisPanel {
  private s: ComfortSettings = defaultComfortSettings();
  private result: Result | null = null;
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
    const c = localStorage.getItem("shams.comfortColours");
    return c && isColorSetName(c) ? c : paletteFor("comfortMap");
  })();
  private resultsRoot = new THREE.Group();
  private legendEl: HTMLElement;
  private pool: SunHoursPool | null = null;
  private drawToken = 0;
  private saving = false;
  private offTrees: () => void;

  constructor(private host: AnalysisHost) {
    this.resultsRoot.name = "outdoor-comfort-results";
    this.resultsRoot.userData.directDraw = true;
    host.viewport.scene.add(this.resultsRoot);
    this.legendEl = h("div", { class: "legend", hidden: true });
    host.viewport.container.parentElement?.append(this.legendEl);
    this.offTrees = onTreesChanged(() => {
      if (!this.running && !this.result) return;
      this.running?.abort();
      this.clearResults();
      this.host.rerenderPanel();
    });
  }

  // ---------------------------------------------------------------- AnalysisPanel

  isRunning(): boolean { return this.running !== null; }
  getSettings(): ComfortSettings { return { ...this.s }; }
  applySettings(raw: unknown) { this.s = cleanComfortSettings(raw); }
  onModelChange() { this.running?.abort(); this.clearResults(); }
  setActive(on: boolean) { this.active = on; this.applyVisibility(); this.host.requestRender(); }

  dispose() {
    this.offTrees();
    this.running?.abort();
    this.drawToken++;
    this.disposeMeshes();
    this.host.viewport.scene.remove(this.resultsRoot);
    this.legendEl.remove();
    this.task?.done();
    this.task = null;
    this.result = null;
  }

  headerLabel(): string | null { return this.result ? this.resultLabel(this.result) : null; }

  exportData(): ResultExport | null {
    const r = this.result;
    if (!r) return null;
    const T = t().outdoorComfort, S = T.sheet;
    let min = Infinity, max = -Infinity, sum = 0, area = 0;
    for (let c = 0; c < r.values.length; c++) {
      const v = r.values[c];
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v; if (v > max) max = v;
      sum += v * r.areas[c]; area += r.areas[c];
    }
    if (!Number.isFinite(min)) { min = 0; max = 0; }
    const unit = r.used.show === "heatHours" ? "h" : "°C";
    return {
      kind: "outdoorComfort",
      grids: r.grids, values: this.perGrid(r), legend: r.legend,
      stats: { min, max, mean: area ? sum / area : 0, groundMean: area ? sum / area : 0, cells: r.persons, size: r.size, coarsened: r.coarsened },
      label: this.resultLabel(r), period: this.dateLabel(r.used), root: this.resultsRoot, shown: this.showResults && this.active,
      legendTitle: T.legendNames[r.used.show], unit, decimals: r.used.show === "heatHours" ? 0 : 1, climateUsed: true,
      sunFormula: "noaa", colourSet: r.legend.palette ?? "original", rayOffset: 0.1,
      fileWord: T.fileWord,
      sheet: {
        title: S.title, map: S.map, stats: T.legendNames[r.used.show], unitsValue: fmt(S.unitsValue, { u: "{u}", v: unit }),
        method: fmt(S.method, { d: this.dateLabel(r.used), c: `${fnum(r.size, 2)} m` })
          + (r.used.show === "pet" || r.used.show === "petMax" ? ` ${fmt(S.petMethod, { clo: fnum(r.used.petClo, 2), w: fnum(r.used.petActivity, 0) })} ${this.petScaleText()}` : ""),
      },
      csv: {
        title: `outdoor comfort, ${this.resultLabel(r)}, one row per person point (${PERSON_HEIGHT} m above the ground cell)`,
        columns: ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", CSV_COLUMN[r.used.show]],
        digits: 2,
        comments: this.csvComments(r),
        normals: "Normals: of the ground cell under each person",
      },
    };
  }

  // ---------------------------------------------------------------- helpers

  private perGrid(r: Result): Float32Array[] {
    return r.grids.map((g, i) => r.values.slice(r.offsets[i], r.offsets[i] + g.count));
  }

  private dateLabel(s: ComfortSettings): string { return `${s.day} ${t().months[s.month - 1]}`; }

  private hourLabel(hh: number): string { return `${String(hh).padStart(2, "0")}:00–${String(hh + 1).padStart(2, "0")}:00`; }

  private resultLabel(r: Result): string {
    const T = t().outdoorComfort;
    const atHour = HOURLY.includes(r.used.show);
    return `${this.dateLabel(r.used)} · ${T.showNames[r.used.show]}${atHour ? ` · ${this.hourLabel(r.used.hour)}` : ""}`;
  }

  /** Legend caveat when the map uses hours with air above UTCI's 50 °C limit. */
  private hotLegendNote(r: Result): string | undefined {
    const T = t().outdoorComfort, show = r.used.show;
    const hot = hotAirHours(r.run);
    if (!hot.length) return undefined;
    const hours = hourRanges(hot);
    if (show === "heatHours") return fmt(T.hotAirCounted, { hours });
    if (show === "utciMax") return fmt(T.hotAirValue, { hours });
    if (show === "utci" && hot.includes(r.used.hour)) return fmt(T.hotAirValue, { hours: hourRanges([r.used.hour]) });
    if (show === "vsOpen" && hot.includes(r.used.hour)) return fmt(T.hotAirBlank, { hours: hourRanges([r.used.hour]) });
    return undefined;
  }

  private csvComments(r: Result): string[] {
    const air = r.run.air;
    let aMin = Infinity, aMax = -Infinity;
    for (const v of air) { if (v < aMin) aMin = v; if (v > aMax) aMax = v; }
    return [
      `Climate file: ${r.climateLabel}; day ${r.used.day}/${r.used.month}; air ${fnum(aMin, 1)} to ${fnum(aMax, 1)} C; UTCI with the file's 10 m wind (calm hours at 0.5 m/s) and humidity`,
      `Standing person at ${PERSON_HEIGHT} m: six directions facing the compass points, absorptance 0.70, emissivity 0.97, weights 0.22 sides and 0.06 up and down, direct sun on a cylinder (projected-area factor 0.28) and on the up plane; 290 directions traced per person`,
      `Ground: open ground ${r.used.openGround}, ${r.used.spinupDays} days of the file's weather first; walls, roofs and glass: ${r.buildingCells} cells, ${BUILDING_SPINUP_DAYS} days first, indoor air ${fnum(r.used.indoorT, 1)} C${r.buildingDefaulted.length ? `; default construction for: ${r.buildingDefaulted.join(", ")}` : ""}`,
      `Raised ground (upward faces above the lowest ground with no room or open space under them, persons on them): ${r.raisedGround.cells} cells, ${fnum(r.raisedGround.area, 0)} m2; ground materials left as roofs: ${fnum(r.raisedRoofArea, 0)} m2`,
      `Free-standing elements (outdoor air behind them, outside film on both faces): ${r.freeCells} cells, of which ${r.sheetCells} on single sheets (seen from both sides)`,
      `Surfaces seen without a cell (taken at air temperature): ${fnum(100 * r.run.unmatchedShare, 1)} % of rays; trees: ${r.trees || "none"}`,
      ...(() => { const hot = hotAirHours(r.run); return hot.length ? [`Air above 50 C at ${hourRanges(hot)}: beyond the UTCI formula (valid to 50 C); UTCI there is evaluated at 50 C air with the hour's own T_mrt, wind and vapour pressure, and the real value is higher (always very strong heat stress or worse)`] : []; })(),
    ];
  }

  /** The PET class scale in words: the published one, or the custom limits and their source. */
  private petScaleText(): string {
    const T = t().outdoorComfort;
    const b = this.s.petBounds;
    return b ? fmt(T.petScaleCustom, { list: b.map((x) => fnum(x, Number.isInteger(x) ? 0 : 1)).join(", "), src: this.s.petBoundsSource || T.petSourceNone }) : T.petScaleDefault;
  }

  /** Advanced: the PET class scale (published, or custom limits from a local field study). */
  private petBoundsEls(busy: boolean): HTMLElement[] {
    const T = t().outdoorComfort, s = this.s;
    const custom = s.petBounds !== null;
    const out: HTMLElement[] = [
      h("label", { class: "field" }, T.petScale, selectEl(busy, custom ? "custom" : "published", [["published", T.petScaleNames.published], ["custom", T.petScaleNames.custom]] as ["published" | "custom", string][],
        (v) => { s.petBounds = v === "custom" ? (s.petBounds ?? [...PET_CLASS_BOUNDS]) : null; }, this.after)),
    ];
    if (custom) {
      const bad = h("p", { class: "warn small", hidden: true }, T.petLimitsBad);
      out.push(
        h("label", { class: "field" }, T.petLimits, h("input", {
          type: "text", dir: "ltr", disabled: busy, value: s.petBounds!.join(", "),
          onchange: (e: Event) => {
            const v = parsePetBounds((e.target as HTMLInputElement).value);
            if (!v) { bad.hidden = false; return; }
            s.petBounds = v; this.after();
          },
        })),
        bad,
        h("label", { class: "field" }, T.petSource, h("input", {
          type: "text", disabled: busy, value: s.petBoundsSource, maxLength: 200,
          onchange: (e: Event) => { s.petBoundsSource = (e.target as HTMLInputElement).value.trim().slice(0, 200); this.after(); },
        })),
        h("p", { class: "muted small" }, T.petLimitsHint),
      );
    }
    return out;
  }

  private autoCell(): number {
    const rad = this.host.viewport.sceneRadius;
    // At most 2 m: a coarser cell averages a street's shade and sun into one temperature.
    const raw = Math.min(Math.max(rad / 60, 0.5), 2);
    return Math.max(0.5, Math.round(raw * 2) / 2);
  }

  private after = () => { this.host.markDirty(); this.host.rerenderPanel(); };

  private setShow(show: ComfortShow, hour: number) {
    this.s.show = show;
    this.s.hour = hour;
    const r = this.result;
    if (r) {
      r.used = { ...r.used, show, hour };
      r.values = comfortValues(r.run, r.persons, show, hour);
      r.legend = this.legendFor(r.values, show);
      this.redraw();
    }
    this.after();
  }

  private legendFor(values: Float32Array, show: ComfortShow): Legend & { ticks: number[] } {
    if (show === "heatHours") return { min: 0, max: 24, ticks: [0, 4, 8, 12, 16, 20, 24], palette: "harm" };
    let mn = Infinity, mx = -Infinity;
    for (const v of values) { if (!Number.isFinite(v)) continue; if (v < mn) mn = v; if (v > mx) mx = v; }
    if (!Number.isFinite(mn)) { mn = 0; mx = 1; }
    if (show === "vsOpen") {
      // Symmetric about 0: cooler than the open ground blue, hotter red.
      const a = Math.max(1, Math.abs(mn), Math.abs(mx));
      const nr = niceRange(-a, a, 7);
      const m = Math.max(Math.abs(nr.min), Math.abs(nr.max));
      return { min: -m, max: m, ticks: nr.ticks, palette: "shade_benefit_harm" };
    }
    if (mx - mn < 1) { mn -= 0.5; mx += 0.5; }
    const nr = niceRange(mn, mx, 7);
    return { min: nr.min, max: nr.max, ticks: nr.ticks, palette: this.colorSet };
  }

  // ---------------------------------------------------------------- panel

  render(el: HTMLElement) {
    const T = t().outdoorComfort;
    if (!this.host.model()) {
      el.append(h("p", { class: "muted" }, T.needModel));
      return;
    }
    const busy = !!this.running;
    const s = this.s;
    const months = t().months.map((m, i) => [i + 1, m] as [number, string]);
    const days = Array.from({ length: MONTH_DAYS[s.month - 1] }, (_, i) => [i + 1, String(i + 1)] as [number, string]);
    const grounds = GROUND_MATERIAL_IDS.map((id) => [id, materialName(id)] as [string, string]);
    el.append(
      h("p", { class: "muted small" }, T.intro),
      h("h4", {}, T.day),
      h("label", { class: "field" }, T.month, selectEl(busy, s.month, months, (v) => { s.month = v; s.day = Math.min(s.day, MONTH_DAYS[v - 1]); }, this.after)),
      h("label", { class: "field" }, T.dayOfMonth, selectEl(busy, s.day, days, (v) => (s.day = v), this.after)),
      h("label", { class: "field" }, T.openGround, selectEl(busy, s.openGround, grounds, (v) => (s.openGround = v), this.after)),
      h("p", { class: "muted small" }, T.materialsHint),
      this.advanced(busy), methodsLink("outdoorComfort"),
    );
    if (busy) el.append(...this.busyEls());
    else el.append(h("button", { class: "btn primary wide", onclick: () => void this.run() }, this.result ? T.rerun : T.run));
    if (this.error) el.append(h("p", { class: "error" }, this.error));
    if (this.result) el.append(...this.resultsEl(this.result, busy));
    if (this.message) el.append(h("p", { class: this.message.ok ? "export-done" : "error" }, h("bdi", {}, this.message.text)));
  }

  private busyEls(): HTMLElement[] {
    return [
      h("p", { class: "muted small pv-stage", role: "status" }, this.stage),
      h("div", { class: "progress" }, h("div", { class: "bar", style: `width:${Math.round(this.progress * 100)}%` })),
      h("button", { class: "btn wide", onclick: () => this.running?.abort() }, t().outdoorComfort.cancel),
    ];
  }

  private advanced(busy: boolean): HTMLElement {
    const T = t().outdoorComfort;
    const s = this.s;
    const d = h("details", { class: "pv-advanced" }, h("summary", {}, T.advanced));
    d.open = this.advancedOpen;
    d.addEventListener("toggle", () => { this.advancedOpen = d.open; });
    d.append(
      h("label", { class: "field" }, T.indoor, numberEl(busy, s.indoorT, { min: 10, max: 40, step: 0.5 }, (v) => (s.indoorT = Math.min(40, Math.max(10, v ?? 25))), this.after)),
      h("p", { class: "muted small" }, T.indoorHint),
      h("label", { class: "field" }, T.spinup, numberEl(busy, s.spinupDays, { min: 3, max: 60, step: 1 }, (v) => (s.spinupDays = Math.round(Math.min(60, Math.max(3, v ?? GROUND_SPINUP_DAYS)))), this.after)),
      h("label", { class: "field" }, T.terrain, selectEl(busy, s.terrain, TERRAINS.map((k) => [k, T.terrainNames[k]] as [ComfortTerrain, string]), (v) => (s.terrain = v), this.after)),
      h("label", { class: "field" }, T.cell, numberEl(busy, s.cellSize || null, { min: 0, max: 1000, step: 0.5, placeholder: `${T.auto} (${ltr(fnum(this.autoCell(), 1))})` }, (v) => (s.cellSize = v ?? 0), this.after)),
      h("h4", {}, T.petPerson),
      h("label", { class: "field" }, T.petClo, numberEl(busy, s.petClo, { min: 0.1, max: 2, step: 0.05 }, (v) => (s.petClo = Math.min(2, Math.max(0.1, v ?? PET_STANDARD_PERSON.clo))), this.after)),
      h("label", { class: "field" }, T.petActivity, numberEl(busy, s.petActivity, { min: 0, max: 400, step: 5 }, (v) => (s.petActivity = Math.min(400, Math.max(0, v ?? PET_STANDARD_PERSON.activityW))), this.after)),
      h("p", { class: "muted small" }, T.petHint),
      ...this.petBoundsEls(busy),
    );
    return d;
  }

  private resultsEl(r: Result, busy: boolean): HTMLElement[] {
    const T = t().outdoorComfort;
    const out: HTMLElement[] = [h("h3", {}, T.results), h("p", { class: "muted small" }, this.resultLabel(r))];
    const showChoices = SHOWS.map((k) => [k, T.showNames[k]] as [ComfortShow, string]);
    out.push(h("label", { class: "field" }, T.show, selectEl(busy, r.used.show, showChoices, (v) => this.setShow(v, r.used.hour), () => undefined)));
    const hourly = HOURLY.includes(r.used.show);
    if (hourly) {
      const hours = Array.from({ length: 24 }, (_, k) => [k, this.hourLabel(k)] as [number, string]);
      out.push(h("label", { class: "field" }, T.hour, selectEl(busy, r.used.hour, hours, (v) => this.setShow(r.used.show, v), () => undefined)));
    }
    const hh = r.used.hour, run = r.run;
    const isPet = r.used.show === "pet" || r.used.show === "petMax";
    // Stress categories of the hour shown (UTCI at that hour, or PET for the PET maps).
    const utciAt = comfortValues(run, r.persons, isPet ? "pet" : "utci", hh);
    // PET classes are display only: the current settings' scale applies without a new run.
    const bounds = this.s.petBounds ?? PET_CLASS_BOUNDS;
    const shares = isPet ? petClassShares(utciAt, r.areas, bounds) : categoryShares(utciAt, r.areas);
    const names = isPet ? T.petClasses : T.categories;
    const body = shares.map((sh, c) => (sh > 0 ? h("tr", {}, h("th", {}, names[c]), h("td", {}, h("bdi", { dir: "ltr" }, `${fnum(100 * sh, 1)} %`))) : null)).filter((x) => x !== null).reverse() as HTMLElement[];
    out.push(h("p", { class: "muted small" }, fmt(T.categoriesAt, { h: this.hourLabel(hh) })), h("table", { class: "kv sky-stats" }, ...body));
    let uSum = 0, aSum = 0, cooler = 0;
    // The open reference outside UTCI's range has no value: no "cooler by" either.
    const openOk = run.open.invalid[hh] !== 2;
    const openVal = isPet ? (run.open.pet?.[hh] ?? NaN) : openOk ? run.open.utci[hh] : NaN;
    for (let p = 0; p < r.persons; p++) {
      const v = utciAt[p];
      if (!Number.isFinite(v)) continue;
      uSum += v * r.areas[p]; aSum += r.areas[p];
      if (Number.isFinite(openVal)) cooler += (openVal - v) * r.areas[p];
    }
    let aMin = Infinity, aMax = -Infinity;
    for (const v of run.air) { if (v < aMin) aMin = v; if (v > aMax) aMax = v; }
    let calm = 0, bad = 0;
    for (const v of run.invalid) { if (v === 1) calm++; else if (v === 2) bad++; }
    out.push(h("table", { class: "kv" },
      row(fmt(isPet ? T.meanPet : T.meanUtci, { h: this.hourLabel(hh) }), `${fnum(aSum ? uSum / aSum : NaN, 1)} °C`),
      row(isPet ? T.openPet : T.openUtci, Number.isFinite(openVal) ? `${fnum(openVal, 1)} °C · ${(isPet ? T.petClasses[petClass(openVal, bounds)] : T.categories[utciCategory(openVal)]) ?? "–"}` : "–"),
      row(T.coolerBy, Number.isFinite(openVal) && aSum ? `${fnum(cooler / aSum, 1)} °C` : "–"),
      row(T.openMrt, `${fnum(run.open.tmrt[hh], 1)} °C`),
      row(T.air, `${fnum(run.air[hh], 1)} °C · ${fmt(T.airValue, { min: fnum(aMin, 1), max: fnum(aMax, 1) })}`),
      row(T.wind, `${fnum(run.wind[hh], 1)} m/s · ${fnum(run.rh[hh], 0)} %`),
      row(T.persons, `${fnum(r.persons)} · ${fnum(r.size, 2)} m`),
      row(T.surfaces, fnum(r.buildingCells)),
      row(T.time, `${fnum(r.seconds, 1)} s`)));
    if (calm) out.push(h("p", { class: "muted small" }, fmt(T.calmNote, { p: fnum((100 * calm) / run.invalid.length, 0) })));
    if (bad && !isPet) out.push(h("p", { class: "warn" }, fmt(T.outOfRange, { p: fnum((100 * bad) / run.invalid.length, 1) })));
    const hot = hotAirHours(run);
    if (hot.length && !isPet) out.push(h("p", { class: "warn" }, fmt(T.hotAir, { hours: hourRanges(hot) })));
    if (isPet && run.pet) {
      let none = 0;
      for (const v of run.pet) if (!Number.isFinite(v)) none++;
      if (none) out.push(h("p", { class: "warn" }, fmt(T.petNoSteady, { p: fnum((100 * none) / run.pet.length, 1) })));
      out.push(h("p", { class: "muted small" }, fmt(T.petPersonNote, { clo: fnum(r.used.petClo, 2), w: fnum(r.used.petActivity, 0) })));
      out.push(h("p", { class: this.s.petBounds ? "warn small" : "muted small" }, this.petScaleText()));
    }
    if (run.unmatchedShare > 0.05) out.push(h("p", { class: "warn" }, fmt(T.unmatched, { p: fnum(100 * run.unmatchedShare, 0) })));
    if (r.raisedRoofArea > 0.5) out.push(h("p", { class: "warn" }, fmt(T.raisedDropped, { a: fnum(r.raisedRoofArea, 0) })));
    if (r.buildingDefaulted.length) out.push(h("p", { class: "muted small" }, fmt(T.defaulted, { list: r.buildingDefaulted.map(materialName).join(", ") })));
    if (r.trees) out.push(h("p", { class: "muted small" }, fmt(T.treesNote, { n: fnum(r.trees) })));
    if (r.coarsened) out.push(h("p", { class: "warn" }, fmt(t().sky.coarsened, { s: `${fnum(r.size, 2)} m` })));
    out.push(h("p", { class: "muted small" }, T.windNote));
    const sel = (value: string, choices: [string, string][], f: (v: string) => void) =>
      h("select", { class: "rad-select", onchange: (e: Event) => f((e.target as HTMLSelectElement).value) }, ...choices.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
    out.push(
      h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: this.showResults, onchange: (e: Event) => { this.showResults = (e.target as HTMLInputElement).checked; this.applyVisibility(); this.host.requestRender(); } }), T.show3d),
    );
    if (r.used.show !== "heatHours" && r.used.show !== "vsOpen") {
      out.push(h("label", { class: "field" }, T.colours,
        sel(r.legend.palette ?? "original", USER_COLORSETS.map((n) => [n, t().pv.colourNames[n as keyof ReturnType<typeof t>["pv"]["colourNames"]] ?? n] as [string, string]), (c) => {
          if (isColorSetName(c)) { this.colorSet = c; localStorage.setItem("shams.comfortColours", c); r.legend.palette = c; this.redraw(); this.host.rerenderPanel(); }
        })));
    }
    out.push(h("button", { class: "btn wide", disabled: busy || this.saving, onclick: () => void this.downloadCsv() }, T.downloadCsv));
    return out;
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

  async run() {
    const model = this.host.model();
    if (!model || this.running) return;
    const T = t().outdoorComfort, TT = t().tasks;
    const s = this.getSettings();
    const ctrl = new AbortController();
    this.running = ctrl;
    this.error = null;
    this.message = null;
    this.stage = T.stageClimate;
    this.progress = 0;
    this.host.rerenderPanel();
    this.task = this.host.startTask(T.task, { onCancel: () => ctrl.abort() });
    this.task.update(T.stageClimate, null);
    const t0 = Date.now();
    try {
      const { site, north, release } = this.host.site();
      const climate = await loadBuiltinClimate(site.id, release ?? undefined);
      if (ctrl.signal.aborted) throw abortErr();
      const pool = (this.pool ??= analysisPool());
      // Every surface, context included, gets cells (persons see them all). Glass, context glass too,
      // is a surface (opaque to longwave, at its own temperature) left out of the occluder: sun and sky
      // rays pass it at τ_sol in the workers (urban/glass.ts), as through tree crowns.
      const opaque = collectMeshInputs(model, (m) => !m.userData.glass).map((m) => ({ ...m, analysis: true, blocker: true }));
      const glassMeshes = glassMeshInputs(model);
      const meshes = [...opaque, ...glassMeshes];
      if (!meshes.length) throw new Error(T.noGeometry);
      const glassPos = await worldTriangles(glassMeshes, async () => { await tick(); if (ctrl.signal.aborted) throw abortErr(); });
      this.setStage(T.stageGrid, 0.02);
      const stageLabel = { blockers: TT.stageBlockers, grid: TT.stageGrid, ground: T.stageGrid };
      const size = s.cellSize || this.autoCell();
      const prep = await pool.prepare({ meshes, cellSize: size, ground: true, groundZ: modelGroundZ(model) }, { signal: ctrl.signal, onStage: (st) => this.setStage(stageLabel[st], null) });
      // Upward faces above the lowest ground stay ground (persons) unless they lie on a volume that can
      // hold a room or over open space (raised plazas, steps, sloping terrain; urban/surfaceclass.ts).
      const set = await groundCellSet(model, prep.grids, { openGround: s.openGround, useModel: true }, ctrl.signal, () => this.setStage(T.stageMaterials, 0.05),
        (pts, z) => runSurfaceClasses(pool, pts, new Float32Array(pts.length), "column", ctrl.signal, glassPos, z));
      const ng = set.grids.reduce((k, g) => k + g.count, 0);
      if (!ng) throw new Error(T.noGround);
      const gPoints = new Float32Array(3 * ng), gNormals = new Float32Array(3 * ng), gAreas = new Float32Array(ng), gProf = new Uint8Array(ng), gOffsets: number[] = [];
      let at = 0;
      set.grids.forEach((g, i) => {
        gOffsets.push(at);
        gPoints.set(g.centroids, 3 * at); gNormals.set(g.normals, 3 * at); gAreas.set(g.areas, at); gProf.set(set.profs[i], at);
        at += g.count;
      });
      const ground: ComfortCells = { points: gPoints, normals: gNormals, profile: gProf, profiles: set.ids.map((id) => groundProfile(id).profile) };
      // Walls, roofs, soffits and glass: the material of the face each cell lies on.
      const { cells: building, defaulted, free, sheets, raisedRoofArea, glassTau } = await this.buildingCells(model, pool, set.rest, set.groundZ, s.indoorT, ctrl.signal, glassPos);
      const treeList = trees();
      const e = climate.data;
      const run = await runComfort({
        // The largest cell size: the match radius must cover a hit on the coarsest grid.
        pool, ground, openProfile: 0, building, cellSize: Math.max(...prep.grids.map((g) => g.size)),
        weather: { location: e.location, dryBulb: e.dryBulb, rh: e.rh, pressure: e.pressure, windSpeed: e.windSpeed, windDir: e.windDir, horIR: e.horIR, dni: e.dni, dhi: e.dhi, ghi: e.ghi },
        north, month: s.month, day: s.day, groundZ: set.groundZ, spinupDays: s.spinupDays, terrain: s.terrain,
        trees: treeList.length ? treeList : undefined, leafOff: leafOffMask(), maxAbs: prep.maxAbs, signal: ctrl.signal,
        glass: glassPos.length ? { positions: glassPos, tau: glassTau } : null,
        onProgress: (st, f) => {
          if (st === "ground") this.setStage(T.stageGround, 0.1 + 0.3 * f);
          else if (st === "building") this.setStage(T.stageWalls, 0.4 + 0.15 * f);
          else if (st === "coupling") this.setStage(T.stageCoupling, 0.55 + 0.15 * f);
          else this.setStage(T.stageMrt, 0.7 + 0.27 * f);
        },
      });
      if (ctrl.signal.aborted) throw abortErr();
      // PET of every person-hour, in the workers (~14 µs each), and of the open reference.
      this.setStage(T.stagePet, 0.97);
      const doy = dayOfYear({ month: s.month, day: s.day });
      const pHpa = hourMeans(e.pressure, doy).map((v) => (Number.isFinite(v) && v > 0 ? v / 100 : 1013.25));
      const person = petPersonOf(s);
      run.pet = await runPet({ pool, tmrt: run.tmrt, air: run.air, wind10: run.wind, rh: run.rh, pHpa, person, signal: ctrl.signal });
      const body = petBody(person);
      run.open.pet = Float32Array.from({ length: 24 }, (_, k) => pet(run.air[k], run.open.tmrt[k], windAtBodyHeight(run.wind[k]), run.rh[k], pHpa[k], body));
      if (ctrl.signal.aborted) throw abortErr();
      // The displayed grids: ground cells with a person (cells indoors dropped).
      const hasPerson = new Uint8Array(ng);
      for (const c of run.personCell) hasPerson[c] = 1;
      const grids: AnalysisGrid[] = [], offsets: number[] = [];
      let k = 0;
      set.grids.forEach((g, gi) => {
        const keep = Array.from({ length: g.count }, (_, j) => hasPerson[gOffsets[gi] + j] === 1);
        const kg = keep.every(Boolean) ? g : filterGrid(g, keep);
        if (!kg.count) return;
        grids.push(kg); offsets.push(k); k += kg.count;
      });
      const persons = run.personCell.length;
      const areas = Float32Array.from(run.personCell, (c) => gAreas[c]);
      const profileOf = Uint8Array.from(run.personCell, (c) => gProf[c]);
      const values = comfortValues(run, persons, s.show, s.hour);
      this.result = {
        grids, offsets, areas, profileOf, ids: set.ids, run, persons, buildingCells: building?.profile.length ?? 0, buildingDefaulted: defaulted, freeCells: free, sheetCells: sheets, raisedGround: set.raised, raisedRoofArea,
        used: s, climateLabel: climate.label, trees: treeList.length, seconds: (Date.now() - t0) / 1000,
        values, size: Math.min(...grids.map((g) => g.size)), coarsened: prep.grids.some((g) => g.coarsened),
        legend: this.legendFor(values, s.show),
      };
      this.setStage(TT.stageColours, null);
      await this.draw(ctrl.signal);
    } catch (err) {
      this.fail(err);
    } finally {
      this.task?.done();
      this.task = null;
      this.running = null;
      this.host.rerenderPanel();
    }
  }

  /** Profiles of the non-ground surface cells, from the material of the face each lies on (a worker finds it). */
  private async buildingCells(model: THREE.Object3D, pool: SunHoursPool, rest: AnalysisGrid | null, groundZ: number, indoorT: number, signal: AbortSignal,
    glassPos: Float32Array): Promise<{ cells: ComfortCells | null; defaulted: string[]; free: number; sheets: number; raisedRoofArea: number; glassTau: Float32Array }> {
    // τ_sol per glass triangle, from the material of the face it is (found with the cells below);
    // glass that is not found keeps the default glass's.
    const nGlass = glassPos.length / 9, glassTau = new Float32Array(nGlass).fill(solarTransmittance("generic-window"));
    if (!rest || !rest.count) return { cells: null, defaulted: [], free: 0, sheets: 0, raisedRoofArea: 0, glassTau };
    const between = async () => { await tick(); if (signal.aborted) throw abortErr(); };
    const isGround = lowUpwardFilter(groundZ, GROUND_MAX_ABOVE, GROUND_MAX_TILT);
    const tris = await materialTrianglesWhere(model, between, (c) => !isGround(c));
    const material = tris.material, palette = tris.palette;
    // Faces looking down at the ground level (a building's underside on the ground) are never seen
    // by a person: no cells, no 1-D runs.
    const use: number[] = [];
    for (let c = 0; c < rest.count; c++) {
      const under = rest.normals[3 * c + 2] <= -ROOF_COS && rest.centroids[3 * c + 2] < groundZ + GROUND_MAX_ABOVE;
      if (!under) use.push(c);
    }
    if (!use.length) return { cells: null, defaulted: [], free: 0, sheets: 0, raisedRoofArea: 0, glassTau };
    const nc = use.length;
    const centroids = new Float32Array(3 * nc), normals = new Float32Array(3 * nc);
    use.forEach((c, i) => { for (let k = 0; k < 3; k++) { centroids[3 * i + k] = rest.centroids[3 * c + k]; normals[3 * i + k] = rest.normals[3 * c + k]; } });
    // The cells' centres, then the glass triangles' centroids: one lookup of the face each lies on.
    const points = new Float32Array(3 * (nc + nGlass));
    points.set(centroids);
    for (let g = 0; g < nGlass; g++) for (let k = 0; k < 3; k++) points[3 * (nc + g) + k] = (glassPos[9 * g + k] + glassPos[9 * g + 3 + k] + glassPos[9 * g + 6 + k]) / 3;
    const found = tris.count
      ? await pool.call<Int32Array>("nearestTriangles", { positions: tris.positions, points, maxDist: 0.05 }, { signal, transfer: [tris.positions.buffer, points.buffer] })
      : new Int32Array(nc + nGlass).fill(-1);
    const tri = found.subarray(0, nc);
    const tauOf = new Map<number, number>();
    for (let g = 0; g < nGlass; g++) {
      const t = found[nc + g];
      if (t < 0) continue;
      let v = tauOf.get(material[t]);
      if (v === undefined) { v = solarTransmittance(palette[material[t]]); tauOf.set(material[t], v); }
      glassTau[g] = v;
    }
    // What is behind each cell: a room, or outdoor air (a free-standing element, a single sheet).
    const behind = await runSurfaceClasses(pool, centroids, normals, "back", signal, glassPos);
    const twoSided = Uint8Array.from(behind, (b) => (b === SURFACE_SHEET ? 1 : 0));
    let free = 0, sheets = 0, raisedRoofArea = 0;
    for (const b of behind) { if (b !== SURFACE_ENCLOSED) free++; if (b === SURFACE_SHEET) sheets++; }
    const keyOf = new Map<string, number>(), profiles: ComfortCells["profiles"] = [], defaulted = new Set<string>();
    const profile = new Uint8Array(nc);
    // The default constructions first: the fallback once 255 material x kind slots are taken.
    for (const kind of ["wall", "roof", "soffit"] as BuildingSurfaceKind[]) { keyOf.set(`|${kind}|0`, profiles.length); profiles.push(buildingProfile("", kind, indoorT).profile); }
    for (let c = 0; c < nc; c++) {
      const nz = normals[3 * c + 2];
      const kind: BuildingSurfaceKind = nz >= ROOF_COS ? "roof" : nz <= -ROOF_COS ? "soffit" : "wall";
      const id = tri[c] >= 0 ? palette[material[tri[c]]] : "";
      // A ground material on an upward face left as a roof: reported (review S6).
      if (nz >= GROUND_COS && (getMaterial(id)?.category === "ground" || id === "generic-ground")) raisedRoofArea += rest.areas[use[c]];
      const out = behind[c] === SURFACE_ENCLOSED ? 0 : 1;
      const key = `${id}|${kind}|${out}`;
      let slot = keyOf.get(key);
      if (slot === undefined) {
        if (profiles.length >= 255) {
          // Out of profile slots: the default construction of this kind (made once), reported.
          slot = keyOf.get(`|${kind}|0`)!;
          defaulted.add(id || "—");
        }
        else {
          const bp = buildingProfile(id, kind, indoorT, out === 1);
          slot = profiles.length; profiles.push(bp.profile); keyOf.set(key, slot);
          if (!getMaterial(id) || bp.defaulted.some((d) => !d.endsWith(": optics"))) defaulted.add(id || "—");
        }
      }
      profile[c] = slot;
    }
    return { cells: { points: centroids, normals, profile, profiles, ...(sheets ? { twoSided } : {}) }, defaulted: [...defaulted], free, sheets, raisedRoofArea, glassTau };
  }

  private fail(err: unknown) {
    if ((err as Error)?.name === "AbortError") return;
    const msg = (err as Error)?.message ?? String(err);
    this.error = msg === STACKED_FACES ? t().radiation.stackedFaces : gridErrorText(msg) ?? (/infrared/i.test(msg) ? t().outdoorComfort.noIR : msg);
  }

  // ---------------------------------------------------------------- drawing

  private clearResults() {
    this.result = null;
    this.message = null;
    this.drawToken++;
    this.disposeMeshes();
    this.legendEl.hidden = true;
    this.host.requestRender();
  }

  private disposeMeshes() {
    this.resultsRoot.traverse((o) => {
      (o as THREE.Mesh).geometry?.dispose();
      ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose?.();
    });
    this.resultsRoot.clear();
  }

  private applyVisibility() {
    this.resultsRoot.visible = this.showResults && this.active;
    this.legendEl.hidden = !this.result || !this.showResults || !this.active;
  }

  private redraw() {
    this.draw().catch((e) => {
      if ((e as Error)?.name === "AbortError") return;
      this.error = (e as Error)?.message ?? String(e);
      this.host.rerenderPanel();
    });
  }

  private async draw(signal?: AbortSignal) {
    const r = this.result;
    if (!r) return;
    const pool = (this.pool ??= analysisPool());
    const token = ++this.drawToken;
    const arrays = await pool.draw(r.grids, this.perGrid(r), this.smooth, { signal });
    if (token !== this.drawToken || r !== this.result) return;
    this.disposeMeshes();
    for (const a of arrays) {
      const mesh = new THREE.Mesh(drawGeometry(a), resultMaterial(r.legend));
      mesh.userData.noAO = true;
      this.resultsRoot.add(mesh);
    }
    this.applyVisibility();
    this.renderLegend();
    this.host.requestRender();
  }

  private renderLegend() {
    const r = this.result;
    if (!r) { this.legendEl.hidden = true; return; }
    const T = t().outdoorComfort;
    drawLegend(this.legendEl, { title: T.legendNames[r.used.show], sub: this.resultLabel(r), palette: r.legend.palette ?? "original", ticks: tickLabels(r.legend.ticks), note: this.hotLegendNote(r) });
    this.legendEl.hidden = !this.showResults || !this.active;
  }

  // ---------------------------------------------------------------- CSV

  private async downloadCsv() {
    const r = this.result;
    if (!r || this.saving) return;
    const T = t().outdoorComfort;
    this.saving = true;
    this.host.rerenderPanel();
    try {
      const { site, north } = this.host.site();
      const label = await saveCsv(T.fileCells, T.saveTitle, [
        `Noor - outdoor comfort, one row per person point (${PERSON_HEIGHT} m above a ground cell); hour HH is the mean of HH:00 to HH+1:00 local standard time`,
        `Site: ${site.name.en}, north angle ${north} deg`,
        ...this.csvComments(r),
        `UTCI stress categories (upper bounds, C): ${UTCI_CATEGORY_BOUNDS.join(", ")}; empty UTCI: outside the polynomial's range`,
        `PET (Walther & Goestchel 2018 steady MEMI), person: 35 y, male, 1.75 m, 75 kg, standing, ${fnum(r.used.petClo, 2)} clo, ${fnum(r.used.petActivity, 0)} W activity; wind: the file's 10 m wind at 1.1 m (log profile, z0 0.03 m); class lower bounds (C): ${(this.s.petBounds ?? PET_CLASS_BOUNDS).join(", ")}${this.s.petBounds ? ` (custom scale; source: ${this.s.petBoundsSource || "not given"})` : " (Matzarakis & Mayer 1996)"}; empty PET: no steady state`,
        "Coordinates: metres, Noor model axes, of the ground cell; sky_view: open share of the upper hemisphere (trees as transmittance)",
      ], COMFORT_COLUMNS, comfortRows(r));
      if (label) this.message = { ok: true, text: fmt(T.saved, { f: label }) };
    } catch (e) {
      this.message = { ok: false, text: fmt(T.saveFailed, { e: (e as Error)?.message ?? String(e) }) };
    } finally {
      this.saving = false;
      this.host.rerenderPanel();
    }
  }
}

function* comfortRows(r: Result): Generator<Cell[]> {
  const run = r.run;
  for (let gi = 0; gi < r.grids.length; gi++) {
    const g = r.grids[gi], o = r.offsets[gi];
    for (let j = 0; j < g.count; j++) {
      const p = o + j;
      const row: Cell[] = [g.kind === "surface" ? "model" : "open", rnd(g.centroids[3 * j], 3), rnd(g.centroids[3 * j + 1], 3), rnd(g.centroids[3 * j + 2], 3), rnd(r.areas[p], 4), r.ids[r.profileOf[p]], rnd(run.skyView[p], 4)];
      for (let k = 0; k < 24; k++) row.push(run.invalid[24 * p + k] === 2 ? "" : rnd(run.utci[24 * p + k], 2));
      for (let k = 0; k < 24; k++) row.push(rnd(run.tmrt[24 * p + k], 2));
      for (let k = 0; k < 24; k++) { const v = run.pet?.[24 * p + k]; row.push(v !== undefined && Number.isFinite(v) ? rnd(v, 2) : ""); }
      yield row;
    }
  }
}
