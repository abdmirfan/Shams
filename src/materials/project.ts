/**
 * The materials block of a .noor project (schema v4) and its validation.
 * Pure (no THREE), so the project file module can use it.
 */
import { cleanCustomMaterials } from "./library";
import type { Material } from "./types";

/** What a .noor project stores about materials (schema v4). */
export interface ProjectMaterials {
  /** Library version the project was saved with. */
  library: string;
  layers?: Record<string, string>;
  objects?: Record<string, Record<string, string>>;
  /** Object count of each layer in `objects` when saved (indices are dropped if a re-import numbers objects differently). */
  objectCounts?: Record<string, number>;
  /** The project's custom materials (full definitions, so the file opens anywhere). */
  custom?: Material[];
}

/** Validates the materials block of a project file (format.ts); undefined when absent or empty. */
export function cleanProjectMaterials(x: unknown): ProjectMaterials | undefined {
  if (!x || typeof x !== "object") return undefined;
  const o = x as Record<string, any>;
  const out: ProjectMaterials = { library: typeof o.library === "string" ? o.library.slice(0, 40) : "unknown" };
  const idOk = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9-]{1,48}$/.test(v);
  if (o.layers && typeof o.layers === "object") {
    const l: Record<string, string> = {};
    for (const [k, v] of Object.entries(o.layers)) if (idOk(v)) l[k] = v;
    if (Object.keys(l).length) out.layers = l;
  }
  if (o.objects && typeof o.objects === "object") {
    const objs: Record<string, Record<string, string>> = {};
    for (const [layer, map] of Object.entries(o.objects as Record<string, unknown>)) {
      if (!map || typeof map !== "object") continue;
      const m: Record<string, string> = {};
      for (const [k, v] of Object.entries(map as Record<string, unknown>)) if (Number.isInteger(Number(k)) && Number(k) >= 0 && idOk(v)) m[k] = v;
      if (Object.keys(m).length) objs[layer] = m;
    }
    if (Object.keys(objs).length) out.objects = objs;
  }
  if (o.objectCounts && typeof o.objectCounts === "object") {
    const c: Record<string, number> = {};
    for (const [k, v] of Object.entries(o.objectCounts)) if (typeof v === "number" && Number.isInteger(v) && v >= 0) c[k] = v;
    if (Object.keys(c).length) out.objectCounts = c;
  }
  const custom = cleanCustomMaterials(o.custom);
  if (custom.length) out.custom = custom;
  return out;
}
