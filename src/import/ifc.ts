/**
 * IFC via web-ifc (MPL-2.0, used unmodified; see THIRD_PARTY_NOTICES.md).
 *
 * - Axes and units: IFC is Z-up in its project length unit. web-ifc hands out
 *   Y-up placements; we undo that rotation and ask it not to scale, so the
 *   raw model stays in project units, Z-up, and the units select works as for
 *   other formats.
 * - Precision: web-ifc's COORDINATE_TO_ORIGIN moves georeferenced models to
 *   the origin in double precision; we report the offset as sourceOrigin.
 * - Layers: "<storey> / <IFC class>", e.g. "Ground Floor / IfcWall".
 * - IfcSpace, IfcSpatialZone and openings are skipped: room and zone volumes
 *   are not building parts (an IfcSpatialZone drawn as a transparent box was
 *   taken for opaque glass around the whole house, review IMP-9).
 * - Roles by class, not by the container's name: IfcSite and
 *   IfcGeographicElement start as context, everything else as analysis (a
 *   roof contained in an IfcSite named "house - site" is still the house).
 * - Ground and north (review IMP-2, IMP-3): the ground floor storey (the
 *   lowest storey at or above elevation 0) is the ground reference
 *   (report.groundAuto); true north comes from the model context's TrueNorth,
 *   else from IfcMapConversion's x axis (report.northFromFile).
 * - Envelope filter (default on): furniture and building services
 *   (IfcFurnishingElement, IfcDistributionElement and every subtype: flow
 *   terminals, segments, fittings, controllers, sensors...) are left out: they
 *   sit inside the envelope and do not change the sun on it, but can be most
 *   of a hospital's triangles. Kept on purpose: classes that usually stand on
 *   roofs or outdoors and do cast shade there (solar devices, cooling towers,
 *   chillers, condensers, packaged rooftop units, tanks such as roof water
 *   tanks, generators, signals), and IfcBuildingElementProxy (anything can be
 *   a proxy). Counts per class are reported; ParseOptions.ifcIncludeServices
 *   turns the filter off.
 */
import type { IfcAPI } from "web-ifc";
import { DEFAULT_SOURCE_MATERIAL, PartCollector } from "./parts";
import type { ImportReport, ParseOptions, ProgressFn, Role, SourceMaterial, Units } from "./types";
import { ImportError, UNIT_SCALE } from "./types";
import { northAngle } from "../link/format";
import { GLASS_OPACITY } from "./glass";

// Type codes from web-ifc's schema (stable across versions; checked in tests).
export const IFC = {
  SPACE: 3856911033,
  SPATIAL_ZONE: 463610769,
  OPENING: 3588315303,
  OPENING_STANDARD_CASE: 3079942009,
  STOREY: 3124254112,
  GEOMETRIC_CONTEXT: 3448662350,
  MAP_CONVERSION: 3057273783,
  SIUNIT: 448429030,
  CONVERSIONUNIT: 2889183280,
  REL_CONTAINED: 3242617779,
  REL_AGGREGATES: 160246688,
  REL_ASSOCIATES_MATERIAL: 2655215786,
};
export const SKIPPED_IFC_TYPES = new Set([IFC.SPACE, IFC.SPATIAL_ZONE, IFC.OPENING, IFC.OPENING_STANDARD_CASE]);
/** Classes that start as context (cast shade, get no results). */
export const CONTEXT_IFC_CLASSES = new Set(["IFCSITE", "IFCGEOGRAPHICELEMENT"]);

/**
 * Interior / services classes left out by default (upper case, as IFC files
 * spell them). IfcFurnishingElement and IfcDistributionElement with all their
 * subtypes in IFC2x3, IFC4 and IFC4x3 (from web-ifc's InheritanceDef), minus
 * the outdoor/rooftop classes in IFC_KEPT_SERVICES.
 */
export const IFC_INTERIOR_CLASSES = new Set(
  ("ACTUATOR AIRTERMINAL AIRTERMINALBOX AIRTOAIRHEATRECOVERY ALARM AUDIOVISUALAPPLIANCE BOILER BURNER CABLECARRIERFITTING "
    + "CABLECARRIERSEGMENT CABLEFITTING CABLESEGMENT COIL COMMUNICATIONSAPPLIANCE COMPRESSOR CONTROLLER CONVEYORSEGMENT COOLEDBEAM "
    + "DAMPER DISTRIBUTIONBOARD DISTRIBUTIONCHAMBERELEMENT DISTRIBUTIONCONTROLELEMENT DISTRIBUTIONELEMENT DISTRIBUTIONFLOWELEMENT "
    + "DUCTFITTING DUCTSEGMENT DUCTSILENCER ELECTRICAPPLIANCE ELECTRICDISTRIBUTIONBOARD ELECTRICDISTRIBUTIONPOINT ELECTRICFLOWSTORAGEDEVICE "
    + "ELECTRICFLOWTREATMENTDEVICE ELECTRICMOTOR ELECTRICTIMECONTROL ENERGYCONVERSIONDEVICE ENGINE EVAPORATIVECOOLER EVAPORATOR FAN FILTER "
    + "FIRESUPPRESSIONTERMINAL FLOWCONTROLLER FLOWFITTING FLOWINSTRUMENT FLOWMETER FLOWMOVINGDEVICE FLOWSEGMENT FLOWSTORAGEDEVICE "
    + "FLOWTERMINAL FLOWTREATMENTDEVICE FURNISHINGELEMENT FURNITURE HEATEXCHANGER HUMIDIFIER INTERCEPTOR JUNCTIONBOX LAMP LIGHTFIXTURE "
    + "LIQUIDTERMINAL MEDICALDEVICE MOBILETELECOMMUNICATIONSAPPLIANCE MOTORCONNECTION OUTLET PIPEFITTING PIPESEGMENT PROTECTIVEDEVICE "
    + "PROTECTIVEDEVICETRIPPINGUNIT PUMP SANITARYTERMINAL SENSOR SPACEHEATER STACKTERMINAL SWITCHINGDEVICE SYSTEMFURNITUREELEMENT "
    + "TRANSFORMER TUBEBUNDLE UNITARYCONTROLELEMENT VALVE WASTETERMINAL").split(" ").map((n) => `IFC${n}`),
);
/** Services subtypes that usually stand on roofs or outdoors: never filtered. */
export const IFC_KEPT_SERVICES = ["IFCSOLARDEVICE", "IFCCOOLINGTOWER", "IFCCHILLER", "IFCCONDENSER", "IFCUNITARYEQUIPMENT", "IFCTANK", "IFCELECTRICGENERATOR", "IFCSIGNAL"];

/** True when an element of this class is left out by the envelope filter. */
export function isInteriorIfcClass(className: string): boolean {
  return IFC_INTERIOR_CLASSES.has(className.toUpperCase());
}

/** Layer name for an element: storey and class. */
export function ifcLayerName(storey: string | null | undefined, className: string): string {
  return storey ? `${storey} / ${className}` : className;
}

/** Project length unit from an IfcSIUnit prefix or a conversion-based unit name. */
export function ifcUnits(si: { prefix?: string | null } | null, conversionName?: string | null): Units | null {
  if (conversionName) {
    const n = conversionName.toUpperCase();
    if (n.includes("INCH")) return "in";
    if (n.includes("FOOT") || n.includes("FEET")) return "ft";
  }
  if (si) {
    const p = (si.prefix ?? "").toUpperCase();
    if (p === "MILLI") return "mm";
    if (p === "CENTI") return "cm";
    if (p === "") return "m";
  }
  return null;
}

/** Converts web-ifc's Y-up placement (column-major) to the file's Z-up axes: (x, y, z) -> (x, -z, y). */
export function yUpToZUp(m: ArrayLike<number>): number[] {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++) {
    o[c * 4] = m[c * 4];
    o[c * 4 + 1] = -m[c * 4 + 2];
    o[c * 4 + 2] = m[c * 4 + 1];
    o[c * 4 + 3] = m[c * 4 + 3];
  }
  return o;
}

const val = (x: unknown): unknown => (x && typeof x === "object" && "value" in (x as object) ? (x as { value: unknown }).value : x);

export function readIfc(
  api: IfcAPI, bytes: Uint8Array, collector: PartCollector, report: ImportReport, onProgress?: ProgressFn, opts: ParseOptions = {},
): { preOffset: [number, number, number]; layerRoles: Record<string, Role> } {
  let model: number;
  try {
    model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true });
  } catch (e) {
    throw new ImportError("badFile", { detail: e instanceof Error ? e.message : String(e) });
  }
  if (model < 0) throw new ImportError("badFile");
  try {
    // Units.
    let units: Units | null = null;
    for (const id of iter(api.GetLineIDsWithType(model, IFC.SIUNIT))) {
      const l = api.GetLine(model, id) as Record<string, unknown>;
      if (val(l.UnitType) === "LENGTHUNIT") units ??= ifcUnits({ prefix: (val(l.Prefix) as string) ?? null });
    }
    for (const id of iter(api.GetLineIDsWithType(model, IFC.CONVERSIONUNIT))) {
      const l = api.GetLine(model, id) as Record<string, unknown>;
      if (val(l.UnitType) === "LENGTHUNIT") units = ifcUnits(null, val(l.Name) as string) ?? units;
    }
    report.units = units ?? "m";
    if (!units) report.warnings.push("ifcNoUnit");
    const ground = ifcGroundStorey(api, model, UNIT_SCALE[report.units]);
    if (ground) report.groundAuto = ground;
    const north = ifcNorth(api, model);
    if (north) report.northFromFile = north;

    // Storeys: contained elements, then parts of aggregated elements.
    const storeyOf = new Map<number, string>();
    for (const id of iter(api.GetLineIDsWithType(model, IFC.REL_CONTAINED))) {
      const rel = api.GetLine(model, id) as Record<string, unknown>;
      const structure = val(rel.RelatingStructure) as number;
      const s = api.GetLine(model, structure) as Record<string, unknown>;
      const name = (val(s?.Name) as string) || (val(s?.LongName) as string) || `#${structure}`;
      for (const e of (rel.RelatedElements as unknown[]) ?? []) storeyOf.set(val(e) as number, name);
    }
    const aggs = iter(api.GetLineIDsWithType(model, IFC.REL_AGGREGATES)).map((id) => api.GetLine(model, id) as Record<string, unknown>);
    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      for (const rel of aggs) {
        const parent = storeyOf.get(val(rel.RelatingObject) as number);
        if (!parent) continue;
        for (const e of (rel.RelatedObjects as unknown[]) ?? []) {
          const id = val(e) as number;
          if (!storeyOf.has(id)) {
            storeyOf.set(id, parent);
            changed = true;
          }
        }
      }
      if (!changed) break;
    }

    // Materials (src/materials/mapping.ts): names per element; parts without their own take their parent's.
    const materialsOf = ifcMaterialNames(api, model);

    // Glass (glass.ts): IfcWindow, and IfcPlate that is part of an IfcCurtainWall.
    collector.glassByLayerName = false;
    const parentOf = new Map<number, number>();
    for (const rel of aggs) for (const e of (rel.RelatedObjects as unknown[]) ?? []) parentOf.set(val(e) as number, val(rel.RelatingObject) as number);
    const classNames = new Map<number, string>();
    const seen = new Set<number>();
    const excludedSeen = new Set<number>();
    const layerRoles: Record<string, Role> = {};
    api.StreamAllMeshes(model, (mesh, index, total) => {
      const eid = mesh.expressID;
      const type = api.GetLineType(model, eid) as number;
      if (SKIPPED_IFC_TYPES.has(type)) {
        report.skippedOther++;
        return;
      }
      let cls = classNames.get(type);
      if (!cls) classNames.set(type, (cls = api.GetNameFromTypeCode(type) || "IfcProduct"));
      if (!opts.ifcIncludeServices && isInteriorIfcClass(cls)) {
        if (!excludedSeen.has(eid)) {
          excludedSeen.add(eid);
          const ex = (report.excluded ??= {});
          ex[cls] = (ex[cls] ?? 0) + 1;
        }
        return;
      }
      const layer = ifcLayerName(storeyOf.get(eid), cls);
      layerRoles[layer] ??= CONTEXT_IFC_CLASSES.has(cls.toUpperCase()) ? "context" : "analysis";
      let objectId = `#${eid}`, name = "";
      try {
        const line = api.GetLine(model, eid, false) as Record<string, unknown>;
        objectId = (val(line.GlobalId) as string) || objectId;
        name = (val(line.Name) as string) || "";
      } catch {
        /* keep the express id */
      }
      if (!seen.has(eid)) {
        seen.add(eid);
        report.objects++;
      }
      const geoms = mesh.geometries;
      const upper = cls.toUpperCase();
      let glassRule: "window" | "plate" | null = upper === "IFCWINDOW" ? "window" : null;
      if (upper === "IFCPLATE") {
        const parent = parentOf.get(eid);
        if (parent != null && String(api.GetNameFromTypeCode(api.GetLineType(model, parent)) ?? "").toUpperCase() === "IFCCURTAINWALL") glassRule = "plate";
      }
      // A window with transparent parts: those parts are the glass (not the frame); without any, all of it.
      let ifcMaterials = materialsOf.get(eid);
      for (let p = parentOf.get(eid), k = 0; !ifcMaterials && p != null && k < 4; p = parentOf.get(p), k++) ifcMaterials = materialsOf.get(p);
      let windowHasClear = false;
      if (glassRule === "window") for (let i = 0; i < geoms.size(); i++) if ((geoms.get(i).color?.w ?? 1) < GLASS_OPACITY) windowHasClear = true;
      for (let i = 0; i < geoms.size(); i++) {
        const pg = geoms.get(i);
        if (pg.geomType !== undefined && pg.geomType !== 0) continue; // lines/points
        const g = api.GetGeometry(model, pg.geometryExpressID);
        try {
          const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
          const ix = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
          const n = v.length / 6;
          if (!n || !ix.length) continue;
          const position = new Float32Array(n * 3), normal = new Float32Array(n * 3);
          for (let k = 0; k < n; k++) {
            position[k * 3] = v[k * 6];
            position[k * 3 + 1] = v[k * 6 + 1];
            position[k * 3 + 2] = v[k * 6 + 2];
            normal[k * 3] = v[k * 6 + 3];
            normal[k * 3 + 1] = v[k * 6 + 4];
            normal[k * 3 + 2] = v[k * 6 + 5];
          }
          const c = pg.color;
          let material: SourceMaterial = c
            ? { color: (to255(c.x) << 16) | (to255(c.y) << 8) | to255(c.z), opacity: c.w ?? 1 }
            : DEFAULT_SOURCE_MATERIAL;
          if (glassRule === "plate" || (glassRule === "window" && (!windowHasClear || material.opacity < GLASS_OPACITY))) material = { ...material, glass: true };
          if (ifcMaterials) material = { ...material, ifcMaterials };
          collector.add({
            layer, objectId, name, position, normal, index: Uint32Array.from(ix), // copies out of wasm memory
            matrix: yUpToZUp(pg.flatTransformation), material,
          });
        } finally {
          (g as unknown as { delete?: () => void }).delete?.();
        }
      }
      if (onProgress && index % 50 === 0) onProgress("parse", total ? index / total : undefined);
    }, false);

    const cm = api.GetCoordinationMatrix(model);
    // Applied offset in web-ifc's Y-up frame; what was subtracted, in Z-up file axes.
    const t = [-(cm[12] ?? 0), -(cm[13] ?? 0), -(cm[14] ?? 0)];
    return { preOffset: [t[0], -t[2], t[1]], layerRoles };
  } finally {
    api.CloseModel(model);
  }
}

const num = (x: unknown): number | null => {
  const v = val(x);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

/**
 * The ground reference of an IFC model: the ground floor storey, i.e. the lowest storey whose
 * elevation is at or above 0 (Keller −2.90, Erdgeschoss 0 → Erdgeschoss; T/FDN −1.25, Level 1 0 →
 * Level 1; Kellergeschoss −2.56, Erdgeschoss +0.18 → Erdgeschoss). Its height is the z of its
 * placement in the file (file units, absolute), else its Elevation. Storeys without an Elevation
 * are left out (an Allplan "Dach" with none sits at 0). Null: no such storey (base on the lowest
 * point, as for mesh files).
 */
export function ifcGroundStorey(api: IfcAPI, model: number, metresPerUnit: number): { at: number; storey: string } | null {
  const tol = 0.01 / metresPerUnit; // 1 cm below 0 still counts as 0
  let best: { at: number; storey: string } | null = null;
  for (const id of iter(api.GetLineIDsWithType(model, IFC.STOREY))) {
    let l: Record<string, unknown>;
    try { l = api.GetLine(model, id, false) as Record<string, unknown>; } catch { continue; }
    const elev = num(l.Elevation);
    if (elev == null) continue;
    let z = elev;
    const placement = val(l.ObjectPlacement);
    if (typeof placement === "number") {
      try {
        const m = api.GetWorldTransformMatrix(model, placement);
        if (m && Number.isFinite(m[14])) z = m[14];
      } catch { /* keep the elevation */ }
    }
    if (elev < -tol) continue;
    if (!best || z < best.at) best = { at: z, storey: String(val(l.Name) || val(l.LongName) || `#${id}`) };
  }
  return best;
}

/**
 * True north of an IFC model as Noor's north angle (degrees counter-clockwise from model +Y,
 * link/format.ts northAngle): the TrueNorth of the 3D model context (ContextType "Model" first),
 * else IfcMapConversion, whose x axis (XAxisAbscissa, XAxisOrdinate) is the model's x axis in
 * the map's grid (east, north): grid north is then (ordinate, abscissa) in model axes. A TrueNorth
 * along +Y does not stop the IfcMapConversion fallback; a north along +Y (angle 0) is not reported.
 */
const NORTH_EPS = 0.01;
export function ifcNorth(api: IfcAPI, model: number): { angle: number; source: "trueNorth" | "mapConversion" } | null {
  const line = (id: number) => { try { return api.GetLine(model, id, false) as Record<string, unknown>; } catch { return null; } };
  const contexts = iter(api.GetLineIDsWithType(model, IFC.GEOMETRIC_CONTEXT)).map(line).filter((l): l is Record<string, unknown> => !!l);
  contexts.sort((a, b) => Number(val(b.ContextType) === "Model") - Number(val(a.ContextType) === "Model"));
  for (const c of contexts) {
    const ref = val(c.TrueNorth);
    if (typeof ref !== "number") continue;
    const d = line(ref);
    const r = Array.isArray(d?.DirectionRatios) ? (d!.DirectionRatios as unknown[]).map(num) : [];
    if (r.length < 2 || r[0] == null || r[1] == null) continue;
    const a = northAngle([r[0], r[1]]);
    // A TrueNorth along +Y is many exporters' default (e.g. (6E-17, 1)), not a statement: fall
    // through to IfcMapConversion (review IMP-3).
    if (a != null && Math.abs(a) >= NORTH_EPS) return { angle: a, source: "trueNorth" };
  }
  let maps: number[] = [];
  try { maps = iter(api.GetLineIDsWithType(model, IFC.MAP_CONVERSION)); } catch { /* IFC2x3: none */ }
  for (const id of maps) {
    const m = line(id);
    const ax = num(m?.XAxisAbscissa), ay = num(m?.XAxisOrdinate);
    if (ax == null || ay == null) continue;
    const a = northAngle([ay, ax]);
    if (a != null) return Math.abs(a) < NORTH_EPS ? null : { angle: a, source: "mapConversion" };
  }
  return null;
}

/**
 * Material names of every element with an IfcRelAssociatesMaterial: an
 * IfcMaterial, the layers of an IfcMaterialLayerSet(Usage) in their stored
 * order, an IfcMaterialList, IFC4 constituent and profile sets. Material
 * assigned only through the element's type (IfcRelDefinesByType) is not read.
 */
export function ifcMaterialNames(api: IfcAPI, model: number): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const cache = new Map<number, string[]>();
  const line = (id: number) => { try { return api.GetLine(model, id, false) as Record<string, unknown>; } catch { return null; } };
  const ids = (x: unknown): number[] => (Array.isArray(x) ? x.map((e) => val(e) as number).filter((n) => typeof n === "number") : []);
  const resolve = (id: number, depth = 0): string[] => {
    if (depth > 6) return [];
    const hit = cache.get(id);
    if (hit) return hit;
    const l = line(id);
    let names: string[] = [];
    if (l) {
      const type = String(api.GetNameFromTypeCode(api.GetLineType(model, id)) ?? "").toUpperCase();
      const sub = (x: unknown) => { const n = val(x); return typeof n === "number" ? resolve(n, depth + 1) : []; };
      if (type === "IFCMATERIAL") names = [String(val(l.Name) ?? "")].filter(Boolean);
      else if (type === "IFCMATERIALLAYERSETUSAGE") names = sub(l.ForLayerSet);
      else if (type === "IFCMATERIALPROFILESETUSAGE") names = sub(l.ForProfileSet);
      else if (type === "IFCMATERIALLAYERSET") names = ids(l.MaterialLayers).flatMap((n) => resolve(n, depth + 1));
      else if (type === "IFCMATERIALPROFILESET") names = ids(l.MaterialProfiles).flatMap((n) => resolve(n, depth + 1));
      else if (type === "IFCMATERIALCONSTITUENTSET") names = ids(l.MaterialConstituents).flatMap((n) => resolve(n, depth + 1));
      else if (type === "IFCMATERIALLIST") names = ids(l.Materials).flatMap((n) => resolve(n, depth + 1));
      else if (type === "IFCMATERIALLAYER" || type === "IFCMATERIALPROFILE" || type === "IFCMATERIALCONSTITUENT") {
        names = sub(l.Material);
        const own = String(val(l.Name) ?? "");
        if (own && !names.includes(own)) names = [...names, own];
      }
    }
    cache.set(id, names);
    return names;
  };
  for (const id of iter(api.GetLineIDsWithType(model, IFC.REL_ASSOCIATES_MATERIAL))) {
    const rel = line(id);
    if (!rel) continue;
    const m = val(rel.RelatingMaterial);
    if (typeof m !== "number") continue;
    const names = [...new Set(resolve(m))].slice(0, 12);
    if (!names.length) continue;
    for (const e of ids(rel.RelatedObjects)) if (!out.has(e)) out.set(e, names);
  }
  return out;
}

function to255(x: number) {
  return Math.max(0, Math.min(255, Math.round(x * 255)));
}

function iter(v: { size(): number; get(i: number): number }): number[] {
  const out: number[] = [];
  for (let i = 0; i < v.size(); i++) out.push(v.get(i));
  return out;
}
