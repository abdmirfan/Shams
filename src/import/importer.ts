/**
 * Model import: Wavefront OBJ and Rhino .3dm.
 *
 * Everything is converted to metres, Z-up (Rhino axes). The result is one
 * THREE.Group of meshes plus an import report shown to the student.
 */
import * as THREE from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";

export type Units = "mm" | "cm" | "m" | "in" | "ft";
export const UNIT_SCALE: Record<Units, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 };

export interface ImportReport {
  fileName: string;
  format: "obj" | "3dm";
  /** Units the file is read in; OBJ has none, so it is guessed and can be changed. */
  units: Units;
  unitsGuessed: boolean;
  upAxis: "y" | "z";
  triangles: number;
  objects: number;
  layers: string[];
  /** Size in metres (x, y, z). */
  size: [number, number, number];
  skippedNoMesh: number;
  skippedOther: number;
  /** Offset applied to bring the model to the origin (metres, model axes). */
  shift: [number, number, number];
  warnings: string[];
}

export interface ImportedModel {
  root: THREE.Group;
  report: ImportReport;
}

export const MODEL_MATERIAL = new THREE.MeshLambertMaterial({
  color: 0xdcdcd8,
  side: THREE.DoubleSide, // imported models often have flipped faces
  flatShading: true, // crisp faces like Rhino shaded mode, whatever the file's normals
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
});
const EDGE_MATERIAL = new THREE.LineBasicMaterial({ color: 0x2b2f36, transparent: true, opacity: 0.75 });
/** Above this, edge lines are skipped to keep navigation smooth. */
const EDGE_TRIANGLE_LIMIT = 1_500_000;

export async function importFile(file: File): Promise<ImportedModel> {
  const ext = file.name.toLowerCase().split(".").pop();
  if (ext === "obj") return importObj(await file.text(), file.name);
  if (ext === "3dm") return import3dm(new Uint8Array(await file.arrayBuffer()), file.name);
  throw new Error(`Unsupported file type: .${ext}. Use OBJ or Rhino 3DM.`);
}

// ------------------------------------------------------------------ OBJ

export function importObj(text: string, fileName: string): ImportedModel {
  const loaded = new OBJLoader().parse(text);
  const raw = new THREE.Group();
  const layers = new Set<string>();
  loaded.updateMatrixWorld(true);
  loaded.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    const mesh = new THREE.Mesh(g, MODEL_MATERIAL);
    mesh.name = m.name;
    layers.add(m.name || "default");
    raw.add(mesh);
  });
  // Most OBJ exporters (Rhino, SketchUp, Blender) write Y-up by default.
  const report = baseReport(fileName, "obj", "y");
  report.layers = [...layers];
  report.objects = raw.children.length;
  const units = guessUnits(raw, "y");
  report.units = units;
  report.unitsGuessed = true;
  return finish(raw, report);
}

/** Guess OBJ units from the model's size: buildings are rarely over 500 m. */
export function guessUnits(raw: THREE.Object3D, up: "y" | "z"): Units {
  const box = new THREE.Box3().setFromObject(raw);
  if (box.isEmpty()) return "m";
  const s = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(s.x, s.y, s.z);
  const height = up === "y" ? s.y : s.z;
  if (maxDim > 5000 || height > 1000) return "mm";
  if (maxDim > 600 || height > 200) return "cm";
  return "m";
}

// ------------------------------------------------------------------ 3DM

let rhinoPromise: Promise<any> | null = null;
async function rhinoModule(): Promise<any> {
  if (!rhinoPromise) {
    rhinoPromise = (async () => {
      const [{ default: factory }, { default: wasmUrl }] = await Promise.all([
        import("rhino3dm/rhino3dm.module.js"),
        import("rhino3dm/rhino3dm.wasm?url"),
      ]);
      return factory({ locateFile: () => wasmUrl });
    })();
  }
  return rhinoPromise;
}

const RHINO_UNITS: Record<string, Units> = {
  Millimeters: "mm",
  Centimeters: "cm",
  Meters: "m",
  Inches: "in",
  Feet: "ft",
};

export async function import3dm(bytes: Uint8Array, fileName: string): Promise<ImportedModel> {
  const rhino = await rhinoModule();
  const doc = rhino.File3dm.fromByteArray(bytes);
  if (!doc) throw new Error("This .3dm file could not be read. Save it again from Rhino 7 or 8 and retry.");
  const report = baseReport(fileName, "3dm", "z");
  try {
    const unitName = enumName(rhino.UnitSystem, doc.settings().modelUnitSystem);
    report.units = RHINO_UNITS[unitName] ?? "m";
    if (!RHINO_UNITS[unitName]) report.warnings.push(`Rhino units "${unitName}" read as metres.`);
  } catch {
    report.units = "m";
  }

  const layerTable = doc.layers();
  const layerNames: string[] = [];
  const layerVisible: boolean[] = [];
  for (let i = 0; i < layerTable.count; i++) {
    const l = layerTable.get(i);
    layerNames.push(l.fullPath || l.name);
    layerVisible.push(l.visible !== false);
  }
  const usedLayers = new Set<number>();
  const raw = new THREE.Group();
  const objects = doc.objects();
  const T = rhino.ObjectType;

  const addGeometry = (geo: any, layer: number, matrix: THREE.Matrix4 | null, depth: number) => {
    const type = geo.objectType;
    const meshes: any[] = [];
    if (type === T.Mesh) meshes.push(geo);
    else if (type === T.Brep) {
      const faces = geo.faces();
      let missing = false;
      for (let f = 0; f < faces.count; f++) {
        const m = faces.get(f).getMesh(rhino.MeshType.Any);
        if (m) meshes.push(m);
        else missing = true;
      }
      if (missing && meshes.length === 0) report.skippedNoMesh++;
    } else if (type === T.Extrusion) {
      const m = geo.getMesh(rhino.MeshType.Any);
      if (m) meshes.push(m);
      else report.skippedNoMesh++;
    } else if (type === T.SubD) {
      try {
        geo.subdivide(2);
        meshes.push(rhino.Mesh.createFromSubDControlNet(geo, true));
      } catch {
        report.skippedNoMesh++;
      }
    } else if (type === T.InstanceReference) {
      if (depth > 8) return;
      const idef = doc.instanceDefinitions().findId(geo.parentIdefId);
      if (!idef) return;
      const xf = new THREE.Matrix4().fromArray(geo.xform.toFloatArray(false));
      const m = matrix ? matrix.clone().multiply(xf) : xf;
      for (const id of idef.getObjectIds() as string[]) {
        const child = objects.findId(id);
        if (child) addGeometry(child.geometry(), layer, m, depth + 1);
      }
      return;
    } else {
      // Curves, points, text, lights: not part of the analysis model.
      if (depth === 0) report.skippedOther++;
      return;
    }
    for (const rm of meshes) {
      const g = meshToGeometry(rm);
      if (!g) continue;
      if (matrix) g.applyMatrix4(matrix);
      const mesh = new THREE.Mesh(g, MODEL_MATERIAL);
      mesh.userData.layer = layerNames[layer] ?? "";
      raw.add(mesh);
      usedLayers.add(layer);
    }
  };

  for (let i = 0; i < objects.count; i++) {
    const obj = objects.get(i);
    const attr = obj.attributes();
    if (attr.isInstanceDefinitionObject) continue; // drawn through its block references
    const layer = attr.layerIndex;
    if (attr.visible === false || layerVisible[layer] === false) continue;
    const mode = enumName(rhino.ObjectMode, attr.mode);
    if (mode === "Hidden") continue;
    report.objects++;
    try {
      addGeometry(obj.geometry(), layer, null, 0);
    } catch (e) {
      report.skippedOther++;
      console.warn("3dm object skipped", e);
    }
  }
  report.layers = [...usedLayers].map((i) => layerNames[i]).filter(Boolean);
  return finish(raw, report);
}

function meshToGeometry(rm: any): THREE.BufferGeometry | null {
  const b = rm.toThreejsBuffers ? rm.toThreejsBuffers(false) : null;
  const g = new THREE.BufferGeometry();
  if (b && b.position) {
    g.setAttribute("position", new THREE.BufferAttribute(b.position, 3));
    if (b.normal && b.normal.length === b.position.length) g.setAttribute("normal", new THREE.BufferAttribute(b.normal, 3));
    if (b.index) g.setIndex(new THREE.BufferAttribute(b.index, 1));
  } else {
    const json = rm.toThreejsJSON(false);
    const parsed = new THREE.BufferGeometryLoader().parse(json);
    g.copy(parsed);
  }
  if (!g.getAttribute("position") || g.getAttribute("position").count === 0) return null;
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  return g;
}

function enumName(enumObj: any, value: any): string {
  if (value == null) return "";
  if (typeof value === "object" && "constructor" in value && value.constructor?.name) {
    for (const k of Object.keys(enumObj)) if (enumObj[k] === value) return k;
  }
  for (const k of Object.keys(enumObj)) if (enumObj[k] === value || enumObj[k]?.value === value?.value) return k;
  return String(value);
}

// ------------------------------------------------------------------ shared

function baseReport(fileName: string, format: "obj" | "3dm", upAxis: "y" | "z"): ImportReport {
  return {
    fileName, format, units: "m", unitsGuessed: false, upAxis,
    triangles: 0, objects: 0, layers: [], size: [0, 0, 0],
    skippedNoMesh: 0, skippedOther: 0, shift: [0, 0, 0], warnings: [],
  };
}

/**
 * Apply units and up axis, move the model to the origin (ground at z = 0 if it
 * sits far above or below), count triangles, add edge lines, enable shadows.
 * `raw` keeps the file's own coordinates so units/axis can be changed later.
 */
export function finish(raw: THREE.Group, report: ImportReport): ImportedModel {
  const root = new THREE.Group();
  root.name = "model";
  const holder = new THREE.Group(); // carries scale, axis rotation and shift
  holder.add(raw);
  root.add(holder);
  root.userData.raw = raw;
  root.userData.holder = holder;
  applyPlacement(root, report);

  let tris = 0;
  let removed = 0;
  raw.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    removed += removeDegenerate(m.geometry);
    const g = m.geometry;
    // Files without normals (common in OBJ): shadows need them for their bias.
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    tris += g.index ? g.index.count / 3 : g.getAttribute("position").count / 3;
    m.castShadow = true;
    m.receiveShadow = true;
  });
  report.triangles = Math.round(tris);
  if (removed) report.warnings.push(`degenerate:${removed}`);
  if (tris <= EDGE_TRIANGLE_LIMIT) {
    const edges: THREE.Object3D[] = [];
    raw.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) edges.push(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 30), EDGE_MATERIAL));
    });
    edges.forEach((e) => raw.add(e));
  } else report.warnings.push("edgesOff");
  return { root, report };
}

/** (Re)apply units and up axis to an imported model, e.g. after the student corrects them. */
export function applyPlacement(root: THREE.Group, report: ImportReport) {
  const holder = root.userData.holder as THREE.Group;
  const s = UNIT_SCALE[report.units];
  holder.position.set(0, 0, 0);
  holder.scale.setScalar(s);
  // Y-up files: file +Y becomes up (+Z), file -Z becomes north (+Y).
  holder.rotation.set(report.upAxis === "y" ? Math.PI / 2 : 0, 0, 0);
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder);
  if (box.isEmpty()) {
    report.size = [0, 0, 0];
    return box;
  }
  const c = box.getCenter(new THREE.Vector3());
  // Centre on the origin in plan; put the base on z = 0.
  const shift = new THREE.Vector3(-c.x, -c.y, -box.min.z);
  holder.position.copy(shift);
  holder.updateMatrixWorld(true);
  report.shift = [shift.x, shift.y, shift.z];
  const size = box.getSize(new THREE.Vector3());
  report.size = [size.x, size.y, size.z];
  return box.translate(shift);
}

/** Drops zero-area triangles (common in exports); returns how many were removed. */
function removeDegenerate(g: THREE.BufferGeometry): number {
  const pos = g.getAttribute("position");
  const idx = g.index;
  const n = idx ? idx.count / 3 : pos.count / 3;
  if (!idx) return 0; // non-indexed: leave as is (harmless for display and shadows)
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const keep: number[] = [];
  let removed = 0;
  for (let i = 0; i < n; i++) {
    const i0 = idx.getX(i * 3), i1 = idx.getX(i * 3 + 1), i2 = idx.getX(i * 3 + 2);
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    if (i0 === i1 || i1 === i2 || i0 === i2 || b.sub(a).cross(c.sub(a)).lengthSq() < 1e-20) removed++;
    else keep.push(i0, i1, i2);
  }
  if (removed) g.setIndex(keep);
  return removed;
}
