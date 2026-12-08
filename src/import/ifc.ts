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
 * - IfcSpace and IfcOpeningElement are skipped.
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
import type { ImportReport, ParseOptions, ProgressFn, SourceMaterial, Units } from "./types";
import { ImportError } from "./types";
import { GLASS_OPACITY } from "./glass";

// Type codes from web-ifc's schema (stable across versions; checked in tests).
export const IFC = {
  SPACE: 3856911033,
  OPENING: 3588315303,
  SIUNIT: 448429030,
  CONVERSIONUNIT: 2889183280,
  REL_CONTAINED: 3242617779,
  REL_AGGREGATES: 160246688,
  REL_ASSOCIATES_MATERIAL: 2655215786,
};
export const SKIPPED_IFC_TYPES = new Set([IFC.SPACE, IFC.OPENING]);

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
): { preOffset: [number, number, number] } {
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
    if (!units) report.warnings.push("IFC length unit not found; read as metres.");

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
    return { preOffset: [t[0], -t[2], t[1]] };
  } finally {
    api.CloseModel(model);
  }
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
