/**
 * Plain data types shared by the import worker and the main thread.
 * Nothing here holds THREE objects, so everything can cross postMessage.
 */

import type { DiskFile } from "../native/modelcache";

export type Units = "mm" | "cm" | "m" | "in" | "ft";
export const UNIT_SCALE: Record<Units, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 };

export type Role = "analysis" | "context";

/** "noorlink": a live-link snapshot from Rhino or Revit (src/link/format.ts). */
export type Format = "obj" | "3dm" | "gltf" | "glb" | "fbx" | "stl" | "dae" | "3ds" | "ply" | "ifc" | "noorlink";

/** Colour and finish of the source material, kept for a "Rendered" display mode. */
export interface SourceMaterial {
  name?: string;
  /** sRGB hex, e.g. 0xdcdcd8. */
  color: number;
  opacity: number;
  roughness?: number;
  metalness?: number;
  /** Glass, found automatically (glass.ts rules: IFC class, material or layer name, opacity < 0.9). */
  glass?: boolean;
  /** IFC: names of the element's materials (IfcMaterial, layer-set layers in order, list / constituent / profile materials). */
  ifcMaterials?: string[];
}

export interface ImportReport {
  fileName: string;
  /** SHA-256 of the source file (hex), computed at import. */
  sha256?: string;
  /** When files were opened with the model (e.g. the .obj's .mtl): combinedSha256 (hash.ts) of the model and those files, and their names. */
  sha256Combined?: string;
  companionFiles?: string[];
  format: Format;
  /** Units the file is read in. Files without units (OBJ, STL, PLY, 3DS) are guessed and can be changed. */
  units: Units;
  unitsGuessed: boolean;
  upAxis: "y" | "z";
  /** True when the up axis is only the format's usual convention, not stored in the file. */
  upAxisGuessed: boolean;
  triangles: number;
  objects: number;
  layers: string[];
  /** Role of each layer; analysis geometry gets results, context only casts shadows. */
  layerRoles: Record<string, Role>;
  /** Objects whose role differs from their layer's: layer name -> object index -> role (click-to-assign). */
  objectRoles?: Record<string, Record<string, Role>>;
  /** Objects grouped by the user as one building ("Group as one building"): lists of [layer, object index]. */
  objectGroups?: [string, number][][];
  /** Glass marks set by clicking, where they differ from the automatic detection: layer -> object index -> glass. */
  objectGlass?: Record<string, Record<string, boolean>>;
  /** "Glass lets sunlight through": glass casts no shadow and does not block sun hours (default off). */
  glassTransmits?: boolean;
  /** Material of whole layers set by the user (src/materials/scene.ts): layer -> library material id. */
  layerMaterials?: Record<string, string>;
  /** Materials set by clicking objects: layer -> object index -> library material id. */
  objectMaterials?: Record<string, Record<string, string>>;
  /** The "stacked floors" grouping suggestion was dismissed. */
  groupHintDismissed?: boolean;
  /** Triangles per layer, for the layer list. */
  layerTriangles: Record<string, number>;
  /** Size in metres (x, y, z). */
  size: [number, number, number];
  skippedNoMesh: number;
  skippedOther: number;
  /** Offset applied to bring the model to the origin (metres, model axes). */
  shift: [number, number, number];
  /**
   * Ground reference found in the file (IFC: the ground floor storey, ifc.ts ifcGroundStorey):
   * height in file units along the file's up axis, absolute (sourceOrigin not subtracted).
   * The model is placed with this height at z = 0 (importer.ts applyPlacement).
   */
  groundAuto?: { at: number; storey?: string };
  /** Ground height set by the user in the Model panel (file units, absolute, as groundAuto); wins over groundAuto. Saved with the project. */
  groundUser?: number;
  /** How deep the model goes below its ground (m), set by applyPlacement; 0 when the base is on the ground. */
  belowGround?: number;
  /** True north stored in the file (IFC TrueNorth or IfcMapConversion), as Noor's north angle (degrees counter-clockwise from +Y). */
  northFromFile?: { angle: number; source: "trueNorth" | "mapConversion" };
  /**
   * Point of the file subtracted in double precision before converting to
   * 32-bit floats (file units and file axes). Non-zero for georeferenced files.
   */
  sourceOrigin: [number, number, number];
  /** Degenerate (zero-area) triangles removed. */
  degenerateRemoved: number;
  /** Triangles removed because a corner coordinate was NaN or infinite (parts.ts removeNonFinite). */
  nonFiniteRemoved?: number;
  /** Triangles whose winding was turned round so closed shells face outwards (split.ts). */
  normalsFixed?: number;
  /** Elements left out by the IFC envelope filter, per IFC class (ifc.ts). */
  excluded?: Record<string, number>;
  /** Options the file was read with (saved in the project so re-opening reads it the same way). */
  options?: ParseOptions;
  /** Edge lines were skipped because the model is very large. */
  edgesOff: boolean;
  /**
   * Closed solids among the objects (shells.ts shellCounts, review IMP-13): objects whose every
   * edge is shared by an even number of their triangles, and the others per layer. Unset for
   * models over SHELL_CHECK_LIMIT triangles and for projects saved before the check.
   */
  shells?: { closed: number; open: number; openByLayer: Record<string, number> };
  /**
   * Reader warnings as codes the UI translates (ui/app.ts warningText): "code" or "code|key=value|...",
   * e.g. "mtlMissing", "axisAmbiguous", "ifcNoUnit", "rhinoUnits|u=Parsecs" (review IMP-11).
   */
  warnings: string[];
}

/** One drawable range of a layer that came from one source object. */
/** Connected pieces of a split layer: index ranges in index order; piece i has id `part${i}`, no name. */
export interface LayerParts {
  start: Uint32Array;
  count: Uint32Array;
}

export interface ObjectRange {
  id: string;
  name: string;
  /** First index (in index-buffer units, i.e. 3 per triangle) and count. */
  start: number;
  count: number;
  /** Position of this object in the layer's original object list (set on the split analysis/context parts). */
  index?: number;
}

/** One merged layer: one mesh and one edges object on the main thread. */
export interface LayerData {
  name: string;
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  /** Index ranges per source material (materialIndex into `materials`). */
  groups: { start: number; count: number; materialIndex: number }[];
  materials: SourceMaterial[];
  /** Source objects. Empty when `parts` is set. */
  objects: ObjectRange[];
  /** Connected pieces of a split layer (pieces.ts): typed arrays instead of one object each. */
  parts?: LayerParts;
  /** Edge line segments (pairs of points), or null if edges are off. */
  edges: Float32Array | null;
  /** Set by split.ts (import worker): one-object layers were already split into pieces; never split again. */
  pieces?: boolean;
  /** Picking BVH built in the import worker (serialised three-mesh-bvh, indirect). */
  bvh?: LayerBVH;
}

/** Serialised picking BVH of a layer (three-mesh-bvh SerializedBVH, indirect: the index order is kept). */
export interface LayerBVH {
  roots: ArrayBuffer[];
  indirectBuffer: Uint32Array | Uint16Array | null;
}

export interface ParsedModel {
  report: ImportReport;
  layers: LayerData[];
}

/** Reading options that change what is imported. */
export interface ParseOptions {
  /** IFC: also import furniture and building services (left out by default, ifc.ts). */
  ifcIncludeServices?: boolean;
}

export type ProgressPhase = "read" | "parse" | "mesh" | "edges" | "split" | "bvh";
export type ProgressFn = (phase: ProgressPhase, fraction?: number) => void;

/** Error with a code the UI can translate. */
export class ImportError extends Error {
  /**
   * needsMemoryOk from a disk import: the model cache copies the core already made and hashed,
   * so "Open anyway" imports them ({cached, name}) instead of copying the user's file again.
   */
  retry?: { model: DiskFile; companions: DiskFile[] };
  constructor(public code: ImportErrorCode, public params: Record<string, string | number> = {}, message?: string) {
    super(message ?? code);
    this.name = "ImportError";
  }
}
export type ImportErrorCode =
  | "unsupported" | "skp" | "blend" | "dwg" | "tooBig" | "empty" | "noGeometry" | "noMesh"
  | "badFile" | "gltfExternal" | "aborted" | "workerFailedLarge" | "tooBigMemory" | "stackedFaces" | "diskFull" | "companionsTooBig"
  /** The model needs more memory than the core uses without asking, but fits its hard cap: params {gb, freeGb, mtris}; ask, then import again with `openAnyway`. */
  | "needsMemoryOk";

/** Files above this size are refused before reading (bytes). */
export const MAX_FILE_BYTES = 1.5 * 1024 ** 3;
/**
 * Most files opened with one model, and most bytes of them together (as the
 * native core: import/mod.rs MAX_COMPANIONS, MAX_COMPANION_TOTAL; review NB1).
 * Only an OBJ's .mtl is read; the rest are kept so a saved project holds them.
 */
export const MAX_COMPANIONS = 32;
export const MAX_COMPANION_TOTAL = 256 * 1024 ** 2;
/** Above this many triangles, edge lines are skipped. They are built in the worker, so this only limits memory. */
export const EDGE_TRIANGLE_LIMIT = 1_500_000;

/**
 * Words that make a layer name default to context. Matched as whole words of the name (layerWords:
 * split at spaces, _, -, /, digits and CamelCase; any case), with an English plural or a few
 * endings (Trees, Neighbours, Neighbourhood, Surroundings, Topography); Arabic with or without
 * ال and with any form of alef (أرض = ارض = الأرض), and Arabic feminine/plural endings
 * (مجاورة، مجاورين). Run-together names (NEIGHBOURBUILDINGS, existingbuildings) are split on a curated
 * list (compoundParts). So "Street" is no longer a tree and "Composite" no longer a site (review IMP-7).
 */
export const CONTEXT_WORDS = [
  "context", "surrounding", "site", "existing", "neighbour", "neighbor", "terrain", "ground", "landscape", "topo", "road", "street",
  "tree", "vegetation", "planting",
  "محيط", "موقع", "أشجار", "اشجار", "شجر", "سياق", "أرض", "ارض", "شارع", "شوارع", "طريق", "طرق", "مواقع", "تضاريس", "مجاور",
];
/** "Ground" (أرض) is the site's ground unless the name says it is part of a building: "Ground Floor", "Courtyard_Ground". */
const GROUND_WORDS = new Set(["ground", "ارض"]);
const BUILDING_GROUND = new Set(["floor", "floors", "level", "storey", "story", "flr", "fl", "slab", "courtyard", "court", "patio", "terrace", "حوش", "فناء", "طابق"]);
const EN_ENDINGS = /^(?:s|es|hood|hoods|ing|ings|graphy|graphic|graphical)?$/;
/** Arabic endings: feminine, plurals and nisba (مجاورة، مجاورين، مجاورون، محيطية). ارض takes none: أرضي/أرضية is a floor. */
const AR_ENDINGS = /^(?:ة|ه|ات|ين|ون|ان|ي|ية|يه|يات)?$/;
const AR_STRICT = new Set(["ارض"]);
/**
 * Words that may follow or precede a context word in a run-together name (NEIGHBOURBUILDINGS,
 * existingbuildings, SitePlan): a name word that is wholly context words and these is context.
 * Curated so that "Street" (s+tree), "Treehouse" or "Composite" stay buildings (review IMP-7).
 */
const COMPOUND_FILLERS = new Set([
  "building", "buildings", "bldg", "bldgs", "bld", "blds", "mass", "masses", "massing", "block", "blocks", "area", "areas",
  "plot", "plots", "plan", "model", "models", "surface", "surfaces", "geometry", "object", "objects", "volume", "volumes", "elements",
]);

/** Arabic letters folded for matching: alef forms, no tatweel, no diacritics. */
const foldArabic = (w: string) => w.replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآٱ]/g, "ا");
const isArabic = (w: string) => /[\u0600-\u06FF]/.test(w);

/** Words of a layer name, lower case: CamelCase, digits and every non-letter split them; Arabic folded, without ال. */
export function layerWords(name: string): string[] {
  const spaced = name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  const out: string[] = [];
  for (const raw of spaced.split(/[^\p{L}\p{M}]+/u)) {
    if (!raw) continue;
    let w = raw.toLowerCase();
    if (isArabic(w)) {
      w = foldArabic(w);
      for (const p of ["وال", "بال", "لل", "ال"]) if (w.startsWith(p) && w.length > p.length + 1) { w = w.slice(p.length); break; }
    }
    out.push(w);
  }
  return out;
}

const CONTEXT_KEYS = CONTEXT_WORDS.map((w) => (isArabic(w) ? foldArabic(w) : w.toLowerCase()));

/** The context word a layer word stands for, or null. */
function contextWord(w: string): string | null {
  for (const k of CONTEXT_KEYS) {
    if (!w.startsWith(k)) continue;
    const rest = w.slice(k.length);
    if (isArabic(k) ? (AR_STRICT.has(k) ? rest === "" : AR_ENDINGS.test(rest)) : EN_ENDINGS.test(rest)) return k;
  }
  return null;
}

/**
 * A run-together Latin word split into context words, COMPOUND_FILLERS and building-ground words
 * ("neighbourbuildings" -> neighbour, buildings), or null when it cannot be split wholly so or
 * holds no context word.
 */
export function compoundParts(w: string): string[] | null {
  if (w.length < 6 || isArabic(w)) return null;
  const known = (p: string) => contextWord(p) != null || COMPOUND_FILLERS.has(p) || BUILDING_GROUND.has(p);
  const best: (string[] | null)[] = new Array(w.length + 1).fill(null);
  best[0] = [];
  for (let i = 1; i <= w.length; i++) {
    for (let j = Math.max(0, i - 20); j < i; j++) {
      const prev = best[j];
      if (!prev || i - j < 3) continue;
      const p = w.slice(j, i);
      if (known(p)) { best[i] = [...prev, p]; break; }
    }
  }
  const parts = best[w.length];
  return parts && parts.length > 1 && parts.some((p) => contextWord(p) != null) ? parts : null;
}

/**
 * Default role for a layer: context if its name says so, otherwise analysis.
 * Trees and planting, roads and the ground count as context: they cast shadows but get no results.
 */
export function defaultRole(layer: string): Role {
  const words = layerWords(layer).flatMap((w) => (contextWord(w) ? [w] : compoundParts(w) ?? [w]));
  const buildingGround = words.some((w) => BUILDING_GROUND.has(w));
  for (const w of words) {
    const k = contextWord(w);
    if (k && !(GROUND_WORDS.has(k) && buildingGround)) return "context";
  }
  return "analysis";
}

export function baseReport(fileName: string, format: Format, upAxis: "y" | "z"): ImportReport {
  return {
    fileName, format, units: "m", unitsGuessed: false, upAxis, upAxisGuessed: false,
    triangles: 0, objects: 0, layers: [], layerRoles: {}, layerTriangles: {}, size: [0, 0, 0],
    skippedNoMesh: 0, skippedOther: 0, shift: [0, 0, 0], sourceOrigin: [0, 0, 0],
    degenerateRemoved: 0, edgesOff: false, warnings: [],
  };
}

/**
 * In-memory copies of the bytes that were read and hashed (report.sha256). A Blob made in the import worker (or the native import path) is
 * backed by memory, not by the user's file on disk, and is passed to the UI thread by reference
 * (no copy there). Saving and autosave read these, so they keep working when the source file is
 * changed, moved or deleted after the import, and the saved model always matches its SHA-256.
 */
/** A model's bytes for saving: in memory, or a reference to its copy in the model cache (native/modelcache.ts). */
export type ModelBytes = Blob | { cached: string; size: number; sha256: string };
export type ModelSource = { model: ModelBytes; companions: { name: string; data: ModelBytes }[] };
