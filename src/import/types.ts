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

/** Words that make a layer name default to context (matched anywhere in the name, any case). */
export const CONTEXT_WORDS = ["context", "surround", "site", "existing", "neighbo", "terrain", "tree", "vegetation", "planting", "محيط", "موقع", "أشجار", "اشجار", "سياق"];
const CONTEXT_NAME = new RegExp(CONTEXT_WORDS.join("|"), "i");
/**
 * Default role for a layer: context if its name says so, otherwise analysis.
 * Trees and planting count as context: they cast shadows but get no results.
 */
export function defaultRole(layer: string): Role {
  return CONTEXT_NAME.test(layer) ? "context" : "analysis";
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
