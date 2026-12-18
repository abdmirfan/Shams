/**
 * Rhino .3dm via rhino3dm (MIT). rhino3dm cannot mesh Breps, so Breps and
 * extrusions use the render meshes Rhino stored in the file. Without them
 * (Save Small, files written by scripts) a Brep or extrusion whose faces are
 * all planar is meshed from its trim loops (rhinomesh.ts, review IMP-14);
 * curved ones are counted as without a mesh.
 *
 * - Precision: the model's bounding box is found from the Rhino geometry in
 *   double precision, and each mesh is moved by it inside Rhino (double
 *   vertices where the file has them) before conversion to 32-bit floats.
 *   Block placements stay as double matrices for the collector.
 * - Memory: every rhino3dm wrapper is deleted (try/finally), since wasm
 *   objects are not garbage collected.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { DEFAULT_SOURCE_MATERIAL, PartCollector } from "./parts";
import type { ImportReport, SourceMaterial, Units } from "./types";
import { ImportError } from "./types";
import { meshPlanarBrep } from "./rhinomesh";

const RHINO_UNITS: Record<string, Units> = { Millimeters: "mm", Centimeters: "cm", Meters: "m", Inches: "in", Feet: "ft" };
const MAX_DEPTH = 8;

export function enumName(enumObj: any, value: any): string {
  if (value == null) return "";
  for (const k of Object.keys(enumObj)) if (enumObj[k] === value) return k;
  for (const k of Object.keys(enumObj)) if (enumObj[k]?.value !== undefined && enumObj[k]?.value === value?.value) return k;
  return String(value);
}

/** Tracks wasm wrappers so they can all be deleted. */
class Owned {
  private list: any[] = [];
  own<T>(x: T): T {
    if (x && typeof (x as any).delete === "function") this.list.push(x);
    return x;
  }
  free() {
    for (let i = this.list.length - 1; i >= 0; i--) {
      try {
        this.list[i].delete();
      } catch {
        /* already deleted */
      }
    }
    this.list = [];
  }
}

type M4 = number[]; // column-major, doubles

function xformToArray(x: any): M4 {
  // Rhino's mRC is row r, column c; three/collector use column-major.
  return [x.m00, x.m10, x.m20, x.m30, x.m01, x.m11, x.m21, x.m31, x.m02, x.m12, x.m22, x.m32, x.m03, x.m13, x.m23, x.m33];
}
function mul(a: M4, b: M4): M4 {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function applyPoint(m: M4 | null, p: number[]): number[] {
  if (!m) return p;
  const [x, y, z] = p;
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

function colorHex(c: any): number {
  return c ? ((c.r & 255) << 16) | ((c.g & 255) << 8) | (c.b & 255) : DEFAULT_SOURCE_MATERIAL.color;
}

export function meshToBuffers(rm: any): { position: Float32Array; normal: Float32Array | null; index: Uint32Array | null } | null {
  const b = rm.toThreejsBuffers ? rm.toThreejsBuffers(false) : null;
  if (b && b.position && b.position.length) {
    return {
      position: b.position,
      normal: b.normal && b.normal.length === b.position.length ? b.normal : null,
      index: b.index && b.index.length ? b.index : null,
    };
  }
  const json = rm.toThreejsJSON ? rm.toThreejsJSON(false) : null;
  const attrs = json?.data?.attributes;
  if (!attrs?.position?.array?.length) return null;
  return {
    position: Float32Array.from(attrs.position.array),
    normal: attrs.normal?.array ? Float32Array.from(attrs.normal.array) : null,
    index: json.data.index?.array ? Uint32Array.from(json.data.index.array) : null,
  };
}

export function readRhino(rhino: any, bytes: Uint8Array, collector: PartCollector, report: ImportReport): { preOffset: [number, number, number] } {
  const doc = rhino.File3dm.fromByteArray(bytes);
  if (!doc) throw new ImportError("badFile", { detail: "Save it again from Rhino 7 or 8 and retry." });
  const top = new Owned();
  try {
    try {
      const settings = top.own(doc.settings());
      const unitName = enumName(rhino.UnitSystem, settings.modelUnitSystem);
      report.units = RHINO_UNITS[unitName] ?? "m";
      if (!RHINO_UNITS[unitName]) report.warnings.push(`rhinoUnits|u=${unitName}`);
    } catch {
      report.units = "m";
    }

    // Render materials: name and transparency (opacity = 1 - transparency), for glass detection and display.
    const mats = new Map<number, { name: string; opacity: number }>();
    try {
      const table = top.own(doc.materials());
      for (let i = 0; i < table.count; i++) {
        const mt = top.own(table.get(i));
        if (!mt) continue;
        const t = Number(mt.transparency);
        const idx = Number.isInteger(mt.index) ? mt.index : i;
        mats.set(idx, { name: String(mt.name ?? ""), opacity: Number.isFinite(t) ? Math.max(0, Math.min(1, 1 - t)) : 1 });
      }
    } catch {
      /* older files or builds without a material table: opaque */
    }
    const layerTable = top.own(doc.layers());
    const layers: { name: string; visible: boolean; color: number; material: number }[] = [];
    for (let i = 0; i < layerTable.count; i++) {
      const l = top.own(layerTable.get(i));
      layers.push({ name: l.fullPath || l.name, visible: l.visible !== false, color: colorHex(l.color), material: Number.isInteger(l.renderMaterialIndex) ? l.renderMaterialIndex : -1 });
    }
    const objects = top.own(doc.objects());
    const idefs = top.own(doc.instanceDefinitions());
    const T = rhino.ObjectType;

    /** Visits every piece of geometry, expanding blocks with double-precision matrices. */
    const walk = (own: Owned, geo: any, matrix: M4 | null, depth: number, visit: (geo: any, matrix: M4 | null) => void) => {
      if (geo.objectType === T.InstanceReference) {
        if (depth >= MAX_DEPTH) return;
        const idef = own.own(idefs.findId(geo.parentIdefId));
        if (!idef) return;
        const xf = xformToArray(own.own(geo.xform));
        const m = matrix ? mul(matrix, xf) : xf;
        for (const id of idef.getObjectIds() as string[]) {
          const child = own.own(objects.findId(id));
          if (child) walk(own, own.own(child.geometry()), m, depth + 1, visit);
        }
        return;
      }
      visit(geo, matrix);
    };

    // Which objects are drawn.
    const drawn: number[] = [];
    for (let i = 0; i < objects.count; i++) {
      const own = new Owned();
      try {
        const obj = own.own(objects.get(i));
        const attr = own.own(obj.attributes());
        if (attr.isInstanceDefinitionObject) continue; // drawn through its block references
        if (attr.visible === false || layers[attr.layerIndex]?.visible === false) continue;
        if (enumName(rhino.ObjectMode, attr.mode) === "Hidden") continue;
        drawn.push(i);
      } finally {
        own.free();
      }
    }

    // Pass 1: bounding box in double precision.
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const i of drawn) {
      const own = new Owned();
      try {
        const geo = own.own(own.own(objects.get(i)).geometry());
        walk(own, geo, null, 0, (g, m) => {
          const t = g.objectType;
          if (t !== T.Mesh && t !== T.Brep && t !== T.Extrusion && t !== T.SubD) return;
          const bb = own.own(g.getBoundingBox(false));
          if (!bb || !bb.isValid) return;
          for (let c = 0; c < 8; c++) {
            const p = applyPoint(m, [c & 1 ? bb.max[0] : bb.min[0], c & 2 ? bb.max[1] : bb.min[1], c & 4 ? bb.max[2] : bb.min[2]]);
            for (let k = 0; k < 3; k++) {
              if (p[k] < lo[k]) lo[k] = p[k];
              if (p[k] > hi[k]) hi[k] = p[k];
            }
          }
        });
      } catch {
        /* reported in pass 2 */
      } finally {
        own.free();
      }
    }
    const origin: [number, number, number] = lo[0] <= hi[0] ? [0, 1, 2].map((k) => Math.round((lo[k] + hi[k]) / 2)) as [number, number, number] : [0, 0, 0];
    const far = Math.max(...origin.map(Math.abs)) > 1000;
    if (!far) origin.fill(0);

    // Pass 2: meshes.
    for (const i of drawn) {
      const own = new Owned();
      try {
        const obj = own.own(objects.get(i));
        const attr = own.own(obj.attributes());
        const layer = attr.layerIndex;
        const layerInfo = layers[layer];
        const colorFromObject = enumName(rhino.ObjectColorSource, attr.colorSource) === "ColorFromObject";
        // Render material of the object or of its layer (Rhino: object, layer or parent block).
        const fromObject = enumName(rhino.ObjectMaterialSource, attr.materialSource) === "MaterialFromObject";
        const rm = mats.get(fromObject ? attr.materialIndex : (layerInfo?.material ?? -1));
        const material: SourceMaterial = {
          color: colorFromObject ? colorHex(attr.objectColor) : (layerInfo?.color ?? DEFAULT_SOURCE_MATERIAL.color),
          opacity: rm ? rm.opacity : 1,
        };
        if (rm?.name) material.name = rm.name;
        else if (layerInfo?.name) material.name = layerInfo.name;
        const objectId = String(attr.id ?? `o${i}`);
        const name = String(attr.name ?? "");
        report.objects++;
        let partial = false;
        walk(own, own.own(obj.geometry()), null, 0, (geo, matrix) => {
          const type = geo.objectType;
          const meshes: any[] = [];
          /** A Brep without render meshes, meshed here when its faces are planar (doubles, 9 per triangle). */
          let planar: Float64Array | null = null;
          const ownMesh = (brep: any) => {
            planar = brep ? meshPlanarBrep(rhino, brep, own) : null;
            if (!planar) partial = true;
          };
          if (type === T.Mesh) meshes.push(geo);
          else if (type === T.Brep) {
            const faces = own.own(geo.faces());
            const found: any[] = [];
            for (let f = 0; f < faces.count; f++) {
              const m = own.own(own.own(faces.get(f)).getMesh(rhino.MeshType.Any));
              if (m) found.push(m);
            }
            if (found.length === faces.count) meshes.push(...found);
            else ownMesh(geo);
          } else if (type === T.Extrusion) {
            const m = own.own(geo.getMesh(rhino.MeshType.Any));
            if (m) meshes.push(m);
            else {
              let brep: any = null;
              try {
                brep = own.own(geo.toBrep(true));
              } catch {
                brep = null;
              }
              ownMesh(brep);
            }
          } else if (type === T.SubD) {
            let m: any = null;
            try {
              geo.subdivide(2);
              m = own.own(rhino.Mesh.createFromSubDControlNet(geo, true));
            } catch {
              m = null;
            }
            if (m) meshes.push(m);
            else partial = true;
          } else {
            // Curves, points, text, lights: not part of the analysis model.
            if (!matrix) report.skippedOther++;
            return;
          }
          const tris = planar as Float64Array | null;
          if (tris) {
            // Doubles in the object's coordinates: a far top-level object is moved before 32-bit, as the meshes below.
            const position = new Float32Array(tris.length);
            const shift = !matrix && far ? origin : [0, 0, 0];
            for (let k = 0; k < tris.length; k++) position[k] = tris[k] - shift[k % 3];
            let m4 = matrix;
            if (matrix && far) {
              m4 = matrix.slice();
              m4[12] -= origin[0];
              m4[13] -= origin[1];
              m4[14] -= origin[2];
            }
            collector.add({ layer: layerInfo?.name ?? "", objectId, name, position, normal: null, index: null, matrix: m4, material });
          }
          for (const rm of meshes) {
            let m4 = matrix;
            if (!matrix && far) {
              // Top-level mesh: move it inside Rhino, in double precision (the document is discarded afterwards).
              rm.translate([-origin[0], -origin[1], -origin[2]]);
            } else if (matrix && far) {
              m4 = matrix.slice();
              m4[12] -= origin[0];
              m4[13] -= origin[1];
              m4[14] -= origin[2];
            }
            const b = meshToBuffers(rm);
            if (!b) continue;
            collector.add({ layer: layerInfo?.name ?? "", objectId, name, position: b.position, normal: b.normal, index: b.index, matrix: m4, material });
          }
        });
        if (partial) report.skippedNoMesh++;
      } catch (e) {
        report.skippedOther++;
        console.warn("3dm object skipped", e);
      } finally {
        own.free();
      }
    }
    return { preOffset: origin };
  } finally {
    top.free();
    try {
      doc.delete();
    } catch {
      /* ignore */
    }
  }
}
