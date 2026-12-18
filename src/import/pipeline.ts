/**
 * The light part of the import pipeline: format detection, size checks, the
 * shared finishing step (up-axis detection, unit guess, report) and the
 * synchronous OBJ path. parse.ts adds the other formats.
 */
import { PartCollector } from "./parts";
import { disableTextureLoading, readObj, type ReadResult } from "./scene";
import type { Format, ImportReport, ParsedModel, ProgressFn } from "./types";
import { baseReport, defaultRole, ImportError, MAX_COMPANION_TOTAL, MAX_COMPANIONS, MAX_FILE_BYTES } from "./types";
import { detectUpAxis, guessUnitsFromStats } from "./units";

export interface ParseInput {
  name: string;
  bytes: Uint8Array;
  /** Companion files, e.g. the .mtl next to an .obj (name -> text). */
  companions?: Record<string, string>;
  /** The same companions as bytes, for the combined model hash (hash.ts). */
  companionBytes?: Record<string, Uint8Array>;
}

export const FORMATS: Record<string, Format> = {
  obj: "obj", "3dm": "3dm", gltf: "gltf", glb: "glb", fbx: "fbx", stl: "stl", dae: "dae", "3ds": "3ds", ply: "ply", ifc: "ifc",
  noorlink: "noorlink",
};
/** For the file dialog. */
export const ACCEPT = Object.keys(FORMATS).map((e) => `.${e}`).join(",");

/** Default up axis per format, and whether the file itself says so. */
const AXIS: Record<Format, { up: "y" | "z"; fromFile: boolean; units?: "guess" }> = {
  obj: { up: "y", fromFile: false, units: "guess" },
  stl: { up: "z", fromFile: false, units: "guess" },
  ply: { up: "z", fromFile: false, units: "guess" },
  "3ds": { up: "z", fromFile: false, units: "guess" },
  "3dm": { up: "z", fromFile: true },
  gltf: { up: "y", fromFile: true },
  glb: { up: "y", fromFile: true },
  fbx: { up: "y", fromFile: true }, // overwritten from GlobalSettings
  dae: { up: "y", fromFile: true }, // overwritten from <up_axis>
  ifc: { up: "z", fromFile: true },
  noorlink: { up: "z", fromFile: true }, // metres, Z-up by definition (src/link/format.ts)
};

export function formatOf(fileName: string): Format {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (ext === "skp") throw new ImportError("skp");
  if (ext === "blend") throw new ImportError("blend");
  if (ext === "dwg" || ext === "dxf") throw new ImportError("dwg");
  const f = FORMATS[ext];
  if (!f) throw new ImportError("unsupported", { ext });
  return f;
}

/** Refuses files that are empty or too big, before reading them. */
export function checkSize(bytes: number) {
  if (bytes === 0) throw new ImportError("empty");
  if (bytes > MAX_FILE_BYTES) throw new ImportError("tooBig", { gb: (MAX_FILE_BYTES / 1024 ** 3).toFixed(1) });
}

/** Refuses too many or too large files opened with a model, from their sizes, before reading any. */
export function checkCompanions(sizes: number[]) {
  if (sizes.length > MAX_COMPANIONS || sizes.reduce((a, b) => a + b, 0) > MAX_COMPANION_TOTAL) {
    throw new ImportError("companionsTooBig", { mb: MAX_COMPANION_TOTAL / 1024 ** 2, n: MAX_COMPANIONS });
  }
}

export function start(name: string) {
  const format = formatOf(name);
  disableTextureLoading();
  const ax = AXIS[format];
  const report = baseReport(name, format, ax.up);
  report.unitsGuessed = ax.units === "guess";
  report.upAxisGuessed = !ax.fromFile;
  return { format, report, collector: new PartCollector() };
}

/** The .mtl named by `mtllib`, else any .mtl among the companions. */
export function findMtl(objText: string, companions: Record<string, string> = {}) {
  const lib = /^mtllib[ \t]+(.+?)\s*$/m.exec(objText)?.[1];
  const byName = lib ? (companions[lib] ?? companions[lib.split(/[\\/]/).pop()!]) : undefined;
  return byName ?? Object.entries(companions).find(([n]) => n.toLowerCase().endsWith(".mtl"))?.[1];
}

/** OBJ without a worker or wasm (synchronous; used by tests and small files). */
export function parseObjText(text: string, name: string, companions?: Record<string, string>): ParsedModel {
  if (!text.trim()) throw new ImportError("empty");
  const { report, collector } = start(name);
  const res = readObj(text, collector, report, findMtl(text, companions));
  return finishParse(report, collector, res);
}

export function finishParse(report: ImportReport, collector: PartCollector, res: ReadResult, onProgress?: ProgressFn): ParsedModel {
  const out = collector.finish(onProgress);
  if (out.triangles === 0) {
    if (report.skippedNoMesh > 0) throw new ImportError("noMesh", { n: report.skippedNoMesh });
    throw new ImportError("noGeometry", { other: report.skippedOther });
  }
  if (report.upAxisGuessed) {
    // No axis in the file: detect it from the geometry (the format's usual axis if unclear).
    // Too close to call by area: the model's proportions (review IMP-5), else the format's usual axis.
    const det = detectUpAxis(out.axisArea, report.upAxis, out.size);
    report.upAxis = det.up;
    report.upAxisGuessed = true;
    if (det.bySize) report.warnings.push("axisBySize");
    else if (det.ambiguous) report.warnings.push("axisAmbiguous");
  }
  if (report.unitsGuessed) report.units = guessUnitsFromStats({ size: out.size, up: report.upAxis, feature: out.feature });

  report.sourceOrigin = [0, 1, 2].map((k) => res.preOffset[k] + out.origin[k]) as [number, number, number];
  report.triangles = out.triangles;
  report.degenerateRemoved = out.degenerate;
  if (out.nonFinite) report.nonFiniteRemoved = out.nonFinite;
  report.edgesOff = out.edgesOff;
  report.layers = out.layers.map((l) => l.name || "default");
  out.layers.forEach((l) => (l.name ||= "default"));
  for (const l of out.layers) {
    report.layerRoles[l.name] = res.layerRoles?.[l.name] ?? defaultRole(l.name);
    report.layerTriangles[l.name] = l.index.length / 3;
  }
  return { report, layers: out.layers };
}
