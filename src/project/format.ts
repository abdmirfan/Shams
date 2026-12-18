/**
 * The .noor project file (older files: .shams, same contents): a ZIP (like .docx) holding
 *   project.json      settings (schema version, site, time, camera, layer roles ...)
 *   model/<name>      the original model bytes, so the project re-imports exactly
 *   thumbnail.png     512 x 320 preview for the project browser
 * Pure functions: no DOM, no storage, so they run the same in tests and the app.
 */
import { unzipSync, zipSync, strFromU8, strToU8, type Zippable } from "fflate";
import { unzipInWorker, zipInWorker, type ZipLane } from "./zip";
import type { ZipEntry } from "./zip-core";
import type { CachedFile, ModelBytes } from "../native/modelcache";
import type { NativeEntry } from "./nativefile";
import { cleanProjectMaterials, type ProjectMaterials } from "../materials/project";
import { cleanSavedFutureClimate, type SavedFutureClimate } from "./futurerecipe";
import { isColorSetName } from "../analysis/colorsets";
import { cleanLegendRange, type LegendRangeSetting } from "../analysis/legendrange";

/** Range of the sun-path size slider (multiple of the auto fit). */
export const SUN_PATH_SCALE_MIN = 0.5;
export const SUN_PATH_SCALE_MAX = 4;

/** Wind rose on the site and climate on the sun path (ui/siteoverlays.ts). */
export interface SiteOverlaySettings {
  wind: boolean;
  /** Climate-chart period: "year", a season or "m1".."m12". */
  windPeriod: "year" | "winter" | "spring" | "summer" | "autumn" | `m${number}`;
  windSectors: 8 | 16 | 36;
  /** Rose radius as a multiple of the sun path's 100 % radius. */
  windScale: number;
  sun: boolean;
  sunVar: "dryBulb" | "dni" | "ghi" | "rh";
  sunPeriod: "year" | "hot" | "custom";
  /** Custom period, months 1..12 inclusive (may wrap over the new year). */
  sunFrom: number;
  sunTo: number;
  /** Air temperature above which hours are marked, °C. */
  hotT: number;
}
export const WIND_SCALE_MIN = 0.8, WIND_SCALE_MAX = 5, WIND_SCALE_DEFAULT = 2;
export const SITE_OVERLAY_DEFAULTS: SiteOverlaySettings = {
  wind: false, windPeriod: "year", windSectors: 16, windScale: WIND_SCALE_DEFAULT,
  sun: false, sunVar: "dryBulb", sunPeriod: "year", sunFrom: 5, sunTo: 9, hotT: 28,
};
const WIND_PERIODS = ["year", "winter", "spring", "summer", "autumn", ...Array.from({ length: 12 }, (_, i) => `m${i + 1}`)];

/** Site overlay settings from a file or storage: unknown values fall back to the defaults field by field; undefined when not an object. */
export function cleanSiteOverlays(raw: unknown): SiteOverlaySettings | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const d = SITE_OVERLAY_DEFAULTS;
  const num = (v: unknown, lo: number, hi: number, def: number, int = false) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, int ? Math.round(v) : v)) : def;
  return {
    wind: typeof o.wind === "boolean" ? o.wind : d.wind,
    windPeriod: typeof o.windPeriod === "string" && WIND_PERIODS.includes(o.windPeriod) ? (o.windPeriod as SiteOverlaySettings["windPeriod"]) : d.windPeriod,
    windSectors: o.windSectors === 8 || o.windSectors === 16 || o.windSectors === 36 ? o.windSectors : d.windSectors,
    windScale: num(o.windScale, WIND_SCALE_MIN, WIND_SCALE_MAX, d.windScale),
    sun: typeof o.sun === "boolean" ? o.sun : d.sun,
    sunVar: o.sunVar === "dryBulb" || o.sunVar === "dni" || o.sunVar === "ghi" || o.sunVar === "rh" ? o.sunVar : d.sunVar,
    sunPeriod: o.sunPeriod === "year" || o.sunPeriod === "hot" || o.sunPeriod === "custom" ? o.sunPeriod : d.sunPeriod,
    sunFrom: num(o.sunFrom, 1, 12, d.sunFrom, true),
    sunTo: num(o.sunTo, 1, 12, d.sunTo, true),
    hotT: num(o.hotT, 0, 50, d.hotT),
  };
}

export const SCHEMA_VERSION = 4;
/** Semantic version (MAJOR.MINOR.PATCH) from package.json; see vite.config.ts. */
export const APP_VERSION: string = __APP_VERSION__;
export const EXTENSION = ".noor";
/** Older extension (the app was called Shams); still opened, never written. */
export const LEGACY_EXTENSIONS = [".shams"];
/** True for a Noor project file name (.noor, or the older .shams). */
export const isProjectFile = (name: string) => /\.(noor|shams)$/i.test(name);

export type Vec3 = [number, number, number];

export interface ProjectCamera {
  position: Vec3;
  target: Vec3;
  ortho: boolean;
  zoom: number;
  /** Parallel view only: half the visible height (model units, before zoom). */
  orthoHalfHeight?: number;
}

export interface ProjectState {
  name: string;
  created: string;
  modified: string;
  site: { id: string; lat: number; lon: number; tz: number; elevation: number };
  /** Degrees counter-clockwise from +Y (Rhino / Ladybug convention). */
  north: number;
  moment: { month: number; day: number; minutes: number };
  timeOptions: { clock: "24" | "12"; base: "local" | "solar"; step: number; speed: number };
  display: string;
  showSunPath: boolean;
  /** Sun-path dome and compass size relative to the auto fit (1 = fit); absent = 1. */
  sunPathScale?: number;
  /** Wind rose on the site and climate dots on the sun path (Sun & Shadows panel); absent = both off, defaults. */
  siteOverlays?: SiteOverlaySettings;
  showShadows: boolean;
  camera: ProjectCamera;
  /** Layer name -> "analysis" | "context" (the context/analysis split). */
  layerRoles?: Record<string, "analysis" | "context">;
  /** Objects set to analysis/context by clicking, where that differs from their layer: layer -> object index -> role. */
  objectRoles?: Record<string, Record<string, "analysis" | "context">>;
  /**
   * Number of objects on each layer of `objectRoles` when it was saved. Where a
   * layer was split into pieces by Noor (no objects in the file), a later
   * version may split differently; a different count means the indices no
   * longer match and that layer's roles are not applied.
   */
  objectCounts?: Record<string, number>;
  /** v3: objects grouped as one building ("Group as one building"): lists of [layer, object index]. */
  objectGroups?: [string, number][][];
  /** v3: glass marks set by clicking, where they differ from the automatic detection: layer -> object index -> glass. */
  objectGlass?: Record<string, Record<string, boolean>>;
  /** v3: "Glass lets sunlight through" (default off: glass blocks sun like Ladybug). */
  glassTransmits?: boolean;
  /** v3: the "stacked floors look like one building" hint was dismissed. */
  groupHintDismissed?: boolean;
  /** v4: materials (library version, per-layer and clicked materials, custom materials). */
  materials?: ProjectMaterials;
  /** File name of the embedded model (also the entry name under model/). */
  modelName?: string;
  importReport?: {
    fileName: string;
    format?: string;
    units?: string;
    upAxis?: string;
    triangles?: number;
    objects?: number;
    layers?: string[];
    size?: Vec3;
    /** Ground level the user set in the Model panel (file units along the file's up axis, absolute; ImportReport.groundUser). */
    groundUser?: number;
  };
  climateRelease?: string;
  /**
   * The release the project was first made with, when it is not installed on the machine that
   * saved it (that machine used `climateRelease` instead). Opening prefers it when it is installed.
   */
  climateReleaseRequested?: string;
  /** SHA-256 (hex) of the imported model file, also printed in exports. */
  modelSha256?: string;
  /** Model + companion files (import/hash.ts combinedSha256); absent when the model was opened alone (and in older files). */
  modelSha256Combined?: string;
  /** Analysis panel settings (added after v3 as optional fields: older files simply have none). */
  radiationSettings?: RadiationSettings;
  sunHoursSettings?: SunHoursSettings;
  /** Options the model was read with (e.g. IFC furniture and services included), so re-opening reads it the same way. */
  importOptions?: { ifcIncludeServices?: boolean };
  /**
   * The future weather file the project uses instead of the present-day one: its recipe (CMIP6
   * morph of climateRelease) and the SHA-256 of the file it gave. Rebuilt on open (futureclimate.ts).
   */
  futureClimate?: SavedFutureClimate;
  /** Ground level for room making, world metres (absent: the lowest floor). Floors at or below it touch the ground. */
  roomGroundZ?: number;
  /** Settings of the V2 analysis panels (src/ui/analyses), by module id; each panel validates its own. */
  analyses?: Record<string, unknown>;
}

/** Date and hour window of a custom period (month 1-12, day 1-31, hours 0-23). */
export interface PeriodWindow { startMonth: number; startDay: number; endMonth: number; endDay: number; startHour: number; endHour: number }
/** Radiation panel settings, saved so a project reopens with the same study set up (results are recomputed, not stored). */
export interface RadiationSettings {
  preset: "year" | "summer" | "hotSeason" | "winter" | "month" | "custom";
  month: number;
  custom: PeriodWindow;
  /** Sky patches: 1 = Tregenza 145, 2 = Reinhart 577. */
  density: 1 | 2;
  /** Cell size in metres; 0 = automatic. */
  cellSize: number;
  ground: boolean;
  reflectance: number;
  output: "total" | "average";
  part: "total" | "direct" | "diffuse";
  /** Legend range of the result map (absent = automatic). */
  legendRange?: LegendRangeSetting;
}
/** Sun Hours panel settings. */
export interface SunHoursSettings {
  preset: "dec21" | "jun21" | "mar21" | "winter" | "summer" | "hotSeason" | "year" | "custom";
  custom: PeriodWindow;
  timestep: 1 | 2 | 4 | 6;
  cellSize: number;
  ground: boolean;
  /** Legend range of the result map (absent = automatic). */
  legendRange?: LegendRangeSetting;
  /** Colour set of the result map (absent = the app default); saved so a project looks the same on another machine. */
  colourSet?: string;
}

export type ShamsErrorCode = "notZip" | "missingProject" | "badProject" | "newer" | "tooOld" | "missingModel";

/** Error with a code the UI can translate. */
export class ShamsFileError extends Error {
  constructor(public code: ShamsErrorCode, message: string) {
    super(message);
    this.name = "ShamsFileError";
  }
}

interface ProjectJson extends ProjectState {
  schemaVersion: number;
  appVersion: string;
}

/** A file opened together with the model, e.g. the .mtl of an .obj. Stored under companions/. */
export interface CompanionFile { name: string; bytes: Uint8Array }

export function writeShams(state: ProjectState, modelBytes: Uint8Array | null, thumbnailPng: Uint8Array | null, companions: CompanionFile[] = []): Uint8Array {
  return zipSync(shamsEntries(state, modelBytes, thumbnailPng, companions));
}

/** A file kept as a Blob (the File the user opened, or a part of an opened project): never copied on the UI thread. */
export interface BlobFile { name: string; data: Blob | Uint8Array }

/**
 * writeShams in a worker (project/zip-worker.ts): the model and companions go in
 * as Blobs by reference, so a project with a big embedded model saves without
 * freezing the UI (500k-triangle OBJ: 1.6 s of deflate on the UI thread before;
 * 300 MB OBJ: 1.1 s of CRC with fflate's own async zip). Same bytes as writeShams.
 */
export function writeShamsAsync(state: ProjectState, model: Blob | Uint8Array | null, thumbnailPng: Uint8Array | null, companions: BlobFile[] = [], signal?: AbortSignal, lane: ZipLane = "user"): Promise<Uint8Array> {
  const entries: ZipEntry[] = [{ path: "project.json", data: projectJson(state), level: 6 }];
  if (model && state.modelName) {
    entries.push({ path: `model/${safeEntry(state.modelName)}`, data: model, level: 6 });
    for (const c of companions) entries.push({ path: `companions/${safeEntry(c.name)}`, data: c.data, level: 6 });
  }
  if (thumbnailPng) entries.push({ path: "thumbnail.png", data: thumbnailPng, level: 0 });
  return zipInWorker(entries, signal, lane);
}

/**
 * The entries of a project file for the native writer (nativefile.ts): the
 * same names, order and levels as writeShamsAsync, with the model and
 * companions named by their model-cache files. `modelLevel` is the model's
 * deflate level (lossless at any level; see project.ts MODEL_LEVEL).
 */
export function nativeEntries(state: ProjectState, model: CachedFile | null, thumbnailPng: Uint8Array | null, companions: { name: string; data: CachedFile }[] = [], modelLevel = 6): NativeEntry[] {
  const entries: NativeEntry[] = [{ path: "project.json", data: projectJson(state), level: 6 }];
  if (model && state.modelName) {
    entries.push({ path: `model/${safeEntry(state.modelName)}`, data: model, level: modelLevel });
    for (const c of companions) entries.push({ path: `companions/${safeEntry(c.name)}`, data: c.data, level: 6 });
  }
  if (thumbnailPng) entries.push({ path: "thumbnail.png", data: thumbnailPng, level: 0 });
  return entries;
}

function projectJson(state: ProjectState): Uint8Array {
  const json: ProjectJson = { schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION, ...state };
  return strToU8(JSON.stringify(json, null, 2));
}

function shamsEntries(state: ProjectState, modelBytes: Uint8Array | null, thumbnailPng: Uint8Array | null, companions: CompanionFile[]): Zippable {
  const files: Record<string, [Uint8Array, { level: 0 | 6 }]> = {
    "project.json": [projectJson(state), { level: 6 }],
  };
  if (modelBytes && state.modelName) files[`model/${safeEntry(state.modelName)}`] = [modelBytes, { level: 6 }];
  if (modelBytes && state.modelName) for (const c of companions) files[`companions/${safeEntry(c.name)}`] = [c.bytes, { level: 6 }];
  if (thumbnailPng) files["thumbnail.png"] = [thumbnailPng, { level: 0 }];
  return files;
}

export interface ShamsContents {
  state: ProjectState;
  modelName: string | null;
  modelBytes: Uint8Array | null;
  companions: CompanionFile[];
  thumbnail: Uint8Array | null;
}

export function readShams(bytes: Uint8Array): ShamsContents {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch (e) {
    throw notZip();
  }
  return shamsContents(files);
}

/**
 * An opened project with the model and companions as Blobs (readShamsAsync),
 * or as model-cache files (the native reader, nativefile.ts).
 */
export interface ShamsFiles {
  state: ProjectState;
  modelName: string | null;
  model: ModelBytes | null;
  companions: { name: string; data: ModelBytes }[];
  thumbnail: Uint8Array | null;
}

/** readShams in a worker (project/zip-worker.ts); the model comes back as a Blob, never copied on the UI thread. */
export async function readShamsAsync(bytes: Uint8Array, signal?: AbortSignal): Promise<ShamsFiles> {
  let parts: Awaited<ReturnType<typeof unzipInWorker>>;
  try {
    parts = await unzipInWorker(bytes, signal);
  } catch (e) {
    // Only an unzip error says the file is damaged; a cancel, a crashed worker or running out of
    // memory is reported as itself (review N4).
    if ((e as { zipError?: boolean })?.zipError || !(e instanceof Error)) throw notZip();
    throw e;
  }
  return shamsFiles(parts.small, parts.blobs);
}

/** ShamsFiles from the small entries (bytes) and the large ones (Blobs or cache files). */
export function shamsFiles(small: Record<string, Uint8Array>, large: Record<string, ModelBytes>): ShamsFiles {
  const names: Record<string, Uint8Array> = { ...small };
  // Only the names matter to shamsContents for the large entries.
  for (const k of Object.keys(large)) names[k] = EMPTY;
  const c = shamsContents(names);
  return {
    state: c.state,
    modelName: c.modelName,
    model: c.modelName != null ? large[`model/${c.modelName}`] ?? null : null,
    companions: c.companions.map((x) => ({ name: x.name, data: large[`companions/${x.name}`] ?? new Blob([x.bytes as BlobPart]) })),
    thumbnail: small["thumbnail.png"] ?? null,
  };
}
const EMPTY = new Uint8Array(0);

const notZip = () => new ShamsFileError("notZip", "This file is damaged or is not a Noor project (it could not be unzipped).");

function shamsContents(files: Record<string, Uint8Array>): ShamsContents {
  const raw = files["project.json"];
  if (!raw) throw new ShamsFileError("missingProject", "This file has no project.json, so it is not a Noor project.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(raw));
  } catch {
    throw new ShamsFileError("badProject", "The project settings (project.json) are damaged and cannot be read.");
  }
  const state = migrate(parsed);
  const modelEntry = Object.keys(files).find((k) => k.startsWith("model/") && k.length > 6);
  const modelName = modelEntry ? modelEntry.slice(6) : null;
  if (state.modelName && !modelEntry) throw new ShamsFileError("missingModel", "The model stored in this project is missing from the file.");
  const companions = Object.keys(files)
    .filter((k) => k.startsWith("companions/") && k.length > 11)
    .map((k) => ({ name: k.slice(11), bytes: files[k] }));
  return { state, modelName, modelBytes: modelEntry ? files[modelEntry] : null, companions, thumbnail: files["thumbnail.png"] ?? null };
}

/** Reads only project.json and the thumbnail (for lists), skipping the model. */
export function readShamsPreview(bytes: Uint8Array): Pick<ShamsContents, "state" | "thumbnail"> {
  const r = readShams(bytes);
  return { state: r.state, thumbnail: r.thumbnail };
}

/** Upgrades older schema versions to the current one and validates the fields. */
export function migrate(input: unknown): ProjectState {
  if (!input || typeof input !== "object") throw new ShamsFileError("badProject", "The project settings are not valid.");
  const o = input as Record<string, any>;
  const v = o.schemaVersion;
  if (!Number.isInteger(v) || v < 1) throw new ShamsFileError("tooOld", "The project settings have no valid schema version.");
  if (v > SCHEMA_VERSION) {
    throw new ShamsFileError("newer", `This project was saved by a newer version of Noor (format ${v}). Update Noor to open it.`);
  }
  // v1 -> v2: per-object roles (click-to-assign) were added; older files have none.
  if (v < 2) {
    o.objectRoles = {};
    o.schemaVersion = 2;
  }
  // v2 -> v3: groups ("one building") and glass marks were added; older files have none.
  if (o.schemaVersion < 3) {
    delete o.objectGroups;
    delete o.objectGlass;
    delete o.glassTransmits;
    o.schemaVersion = 3;
  }
  // v3 -> v4: materials were added; older files have none (automatic mapping applies).
  if (o.schemaVersion < 4) {
    delete o.materials;
    o.schemaVersion = 4;
  }
  return validate(o);
}

const num = (x: unknown, name: string): number => {
  if (typeof x !== "number" || !Number.isFinite(x)) throw new ShamsFileError("badProject", `Project setting "${name}" is missing or not a number.`);
  return x;
};
const vec3 = (x: unknown, name: string): Vec3 => {
  if (!Array.isArray(x) || x.length !== 3) throw new ShamsFileError("badProject", `Project setting "${name}" must have 3 numbers.`);
  return [num(x[0], name), num(x[1], name), num(x[2], name)];
};
const str = (x: unknown, fallback: string) => (typeof x === "string" && x ? x : fallback);
const bool = (x: unknown, fallback: boolean) => (typeof x === "boolean" ? x : fallback);

function validate(o: Record<string, any>): ProjectState {
  const site = o.site ?? {};
  const m = o.moment ?? {};
  const month = Math.round(num(m.month, "moment.month"));
  const day = Math.round(num(m.day, "moment.day"));
  const minutes = num(m.minutes, "moment.minutes");
  if (month < 1 || month > 12 || day < 1 || day > 31 || minutes < 0 || minutes > 1440) {
    throw new ShamsFileError("badProject", "The date or time in the project is out of range.");
  }
  const lat = num(site.lat, "site.lat");
  const lon = num(site.lon, "site.lon");
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new ShamsFileError("badProject", "The site latitude/longitude is out of range.");
  const to = o.timeOptions ?? {};
  const cam = o.camera ?? {};
  const state: ProjectState = {
    name: str(o.name, "Untitled"),
    created: str(o.created, new Date().toISOString()),
    modified: str(o.modified, new Date().toISOString()),
    site: { id: str(site.id, "custom"), lat, lon, tz: num(site.tz, "site.tz"), elevation: typeof site.elevation === "number" ? site.elevation : 0 },
    north: typeof o.north === "number" && Number.isFinite(o.north) ? o.north : 0,
    moment: { month, day, minutes },
    timeOptions: {
      clock: to.clock === "12" ? "12" : "24",
      base: to.base === "solar" ? "solar" : "local",
      step: typeof to.step === "number" ? to.step : 5,
      speed: typeof to.speed === "number" ? to.speed : 60,
    },
    display: str(o.display, "shaded"),
    showSunPath: bool(o.showSunPath, true),
    showShadows: bool(o.showShadows, true),
    camera: {
      position: vec3(cam.position, "camera.position"),
      target: vec3(cam.target, "camera.target"),
      ortho: bool(cam.ortho, false),
      zoom: typeof cam.zoom === "number" && cam.zoom > 0 ? cam.zoom : 1,
      ...(typeof cam.orthoHalfHeight === "number" && cam.orthoHalfHeight > 0 ? { orthoHalfHeight: cam.orthoHalfHeight } : {}),
    },
  };
  if (o.layerRoles && typeof o.layerRoles === "object") {
    const roles: Record<string, "analysis" | "context"> = {};
    for (const [k, r] of Object.entries(o.layerRoles)) roles[k] = r === "context" ? "context" : "analysis";
    state.layerRoles = roles;
  }
  if (o.objectRoles && typeof o.objectRoles === "object") {
    const clean: Record<string, Record<string, "analysis" | "context">> = {};
    for (const [layer, map] of Object.entries(o.objectRoles as Record<string, unknown>)) {
      if (!map || typeof map !== "object") continue;
      const roles: Record<string, "analysis" | "context"> = {};
      for (const [k, r] of Object.entries(map as Record<string, unknown>)) {
        if (Number.isInteger(Number(k)) && Number(k) >= 0 && (r === "analysis" || r === "context")) roles[k] = r;
      }
      if (Object.keys(roles).length) clean[layer] = roles;
    }
    if (Object.keys(clean).length) state.objectRoles = clean;
  }
  if (o.objectCounts && typeof o.objectCounts === "object") {
    const counts: Record<string, number> = {};
    for (const [layer, n] of Object.entries(o.objectCounts as Record<string, unknown>)) {
      if (typeof n === "number" && Number.isInteger(n) && n >= 0) counts[layer] = n;
    }
    if (Object.keys(counts).length) state.objectCounts = counts;
  }
  if (Array.isArray(o.objectGroups)) {
    const groups: [string, number][][] = [];
    for (const g of o.objectGroups as unknown[]) {
      if (!Array.isArray(g)) continue;
      const members = g.filter((m): m is [string, number] => Array.isArray(m) && typeof m[0] === "string" && Number.isInteger(m[1]) && m[1] >= 0)
        .map((m) => [m[0], m[1]] as [string, number]);
      if (members.length >= 2) groups.push(members);
    }
    if (groups.length) state.objectGroups = groups;
  }
  if (o.groupHintDismissed === true) state.groupHintDismissed = true;
  if (o.objectGlass && typeof o.objectGlass === "object") {
    const clean: Record<string, Record<string, boolean>> = {};
    for (const [layer, map] of Object.entries(o.objectGlass as Record<string, unknown>)) {
      if (!map || typeof map !== "object") continue;
      const marks: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(map as Record<string, unknown>)) if (Number.isInteger(Number(k)) && Number(k) >= 0 && typeof v === "boolean") marks[k] = v;
      if (Object.keys(marks).length) clean[layer] = marks;
    }
    if (Object.keys(clean).length) state.objectGlass = clean;
  }
  if (o.glassTransmits === true) state.glassTransmits = true;
  const materials = cleanProjectMaterials(o.materials);
  if (materials) state.materials = materials;
  if (typeof o.modelName === "string") state.modelName = o.modelName;
  if (o.importReport && typeof o.importReport === "object") state.importReport = o.importReport;
  if (typeof o.climateRelease === "string") state.climateRelease = o.climateRelease;
  if (typeof o.climateReleaseRequested === "string") state.climateReleaseRequested = o.climateReleaseRequested;
  const future = cleanSavedFutureClimate(o.futureClimate);
  if (future) state.futureClimate = future;
  if (typeof o.sunPathScale === "number" && Number.isFinite(o.sunPathScale)) state.sunPathScale = Math.min(SUN_PATH_SCALE_MAX, Math.max(SUN_PATH_SCALE_MIN, o.sunPathScale));
  const overlays = cleanSiteOverlays(o.siteOverlays);
  if (overlays) state.siteOverlays = overlays;
  if (typeof o.roomGroundZ === "number" && Number.isFinite(o.roomGroundZ) && Math.abs(o.roomGroundZ) < 1e5) state.roomGroundZ = o.roomGroundZ;
  if (typeof o.modelSha256 === "string" && /^[0-9a-f]{64}$/.test(o.modelSha256)) state.modelSha256 = o.modelSha256;
  if (typeof o.modelSha256Combined === "string" && /^[0-9a-f]{64}$/.test(o.modelSha256Combined)) state.modelSha256Combined = o.modelSha256Combined;
  const rad = cleanRadiation(o.radiationSettings);
  if (rad) state.radiationSettings = rad;
  const sun = cleanSunHours(o.sunHoursSettings);
  if (sun) state.sunHoursSettings = sun;
  if (o.analyses && typeof o.analyses === "object" && !Array.isArray(o.analyses)) {
    const a: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o.analyses as Record<string, unknown>)) if (/^[\w.-]{1,64}$/.test(k) && v !== undefined) a[k] = v;
    if (Object.keys(a).length) state.analyses = a;
  }
  if (o.importOptions && typeof o.importOptions === "object" && typeof o.importOptions.ifcIncludeServices === "boolean") {
    state.importOptions = { ifcIncludeServices: o.importOptions.ifcIncludeServices };
  }
  return state;
}

const oneOf = <T extends string>(x: unknown, list: readonly T[], fallback: T): T => (list.includes(x as T) ? (x as T) : fallback);
const clampInt = (x: unknown, lo: number, hi: number, fallback: number) => (typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : fallback);
const clampNum = (x: unknown, lo: number, hi: number, fallback: number) => (typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fallback);

function cleanWindow(x: unknown, d: PeriodWindow): PeriodWindow {
  const w = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  return {
    startMonth: clampInt(w.startMonth, 1, 12, d.startMonth), startDay: clampInt(w.startDay, 1, 31, d.startDay),
    endMonth: clampInt(w.endMonth, 1, 12, d.endMonth), endDay: clampInt(w.endDay, 1, 31, d.endDay),
    startHour: clampInt(w.startHour, 0, 23, d.startHour), endHour: clampInt(w.endHour, 0, 23, d.endHour),
  };
}

function cleanRadiation(x: unknown): RadiationSettings | undefined {
  if (!x || typeof x !== "object") return undefined;
  const r = x as Record<string, unknown>;
  return {
    preset: oneOf(r.preset, ["year", "summer", "hotSeason", "winter", "month", "custom"] as const, "year"),
    month: clampInt(r.month, 1, 12, 7),
    custom: cleanWindow(r.custom, { startMonth: 6, startDay: 1, endMonth: 8, endDay: 31, startHour: 0, endHour: 23 }),
    density: r.density === 2 ? 2 : 1,
    cellSize: clampNum(r.cellSize, 0, 1000, 0),
    ground: bool(r.ground, true),
    reflectance: clampNum(r.reflectance, 0, 1, 0.2),
    output: oneOf(r.output, ["total", "average"] as const, "total"),
    part: oneOf(r.part, ["total", "direct", "diffuse"] as const, "total"),
    ...savedLegendRange(r.legendRange),
  };
}

/** Only a non-default legend range is saved, so projects without one stay as they were. */
function savedLegendRange(x: unknown): { legendRange?: LegendRangeSetting } {
  const l = cleanLegendRange(x);
  return l.mode === "fixed" || l.steps > 0 ? { legendRange: l } : {};
}

function cleanSunHours(x: unknown): SunHoursSettings | undefined {
  if (!x || typeof x !== "object") return undefined;
  const r = x as Record<string, unknown>;
  return {
    preset: oneOf(r.preset, ["dec21", "jun21", "mar21", "winter", "summer", "hotSeason", "year", "custom"] as const, "dec21"),
    custom: cleanWindow(r.custom, { startMonth: 12, startDay: 1, endMonth: 2, endDay: 28, startHour: 0, endHour: 23 }),
    timestep: ([1, 2, 4, 6] as const).includes(r.timestep as 1) ? (r.timestep as 1 | 2 | 4 | 6) : 4,
    cellSize: clampNum(r.cellSize, 0, 1000, 0),
    ground: bool(r.ground, true),
    ...savedLegendRange(r.legendRange),
    ...(typeof r.colourSet === "string" && isColorSetName(r.colourSet) ? { colourSet: r.colourSet } : {}),
  };
}

/** A zip entry name must not contain path separators. */
function safeEntry(name: string) {
  return name.replace(/[\\/]/g, "_");
}

/** File-system safe project name (no reserved characters). */
export function safeFileName(name: string) {
  const s = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "");
  return s || "Untitled";
}
