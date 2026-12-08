/**
 * Format readers built on the Three.js loaders: STL, glTF/GLB, FBX, Collada
 * (DAE), 3DS and PLY (OBJ is in scene.ts). Each one fills a PartCollector
 * with parts in the file's own units and axes and describes its units/axis in
 * the report. Runs in the import worker (and in Node for tests).
 */
import type { Object3D } from "three";
import { ColladaLoader } from "three/examples/jsm/loaders/ColladaLoader.js";
import type { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { TDSLoader } from "three/examples/jsm/loaders/TDSLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { DEFAULT_SOURCE_MATERIAL, PartCollector } from "./parts";
import { collectScene, decoder, NO_OFFSET, stem, unitsFromMetres, type ReadResult } from "./scene";
import type { ImportReport } from "./types";
import { ImportError } from "./types";

// ------------------------------------------------------------------ STL

export function isBinaryStl(bytes: Uint8Array) {
  if (bytes.length < 84) return false;
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
  if (84 + n * 50 === bytes.length) return true;
  const head = decoder.decode(bytes.subarray(0, Math.min(bytes.length, 512))).trimStart();
  return !/^solid[\s\S]*facet/.test(head);
}

/** STL: binary through the loader; ASCII with our own reader (double-precision recentring, one layer per solid). */
export function readStl(bytes: Uint8Array, fileName: string, collector: PartCollector, report: ImportReport): ReadResult {
  if (isBinaryStl(bytes)) {
    const g = new STLLoader().parse(bytes.slice().buffer);
    const pos = g.getAttribute("position");
    if (pos && pos.count) {
      report.objects++;
      collector.add({ layer: stem(fileName), objectId: "o0", position: pos.array as Float32Array, normal: g.getAttribute("normal")?.array as Float32Array, material: DEFAULT_SOURCE_MATERIAL });
    }
    return NO_OFFSET();
  }
  const text = decoder.decode(bytes);
  const solids: { name: string; v: number[] }[] = [];
  let cur: { name: string; v: number[] } | null = null;
  const re = /\b(endsolid|solid|vertex)\b[ \t]*([^\r\n]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1] === "solid") {
      cur = { name: m[2].trim() || stem(fileName), v: [] };
      solids.push(cur);
    } else if (m[1] === "vertex") {
      if (!cur) solids.push((cur = { name: stem(fileName), v: [] }));
      const p = m[2].trim().split(/\s+/);
      cur.v.push(+p[0], +p[1], +p[2]);
    } else cur = null;
  }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const s of solids) for (let i = 0; i < s.v.length; i++) {
    const k = i % 3;
    if (!Number.isFinite(s.v[i])) continue; // only finite values count (review S3)
    if (s.v[i] < lo[k]) lo[k] = s.v[i];
    if (s.v[i] > hi[k]) hi[k] = s.v[i];
  }
  const pre: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 3; k++) if (lo[k] <= hi[k]) pre[k] = Math.round((lo[k] + hi[k]) / 2);
  solids.forEach((s, i) => {
    const n = s.v.length - (s.v.length % 9);
    if (!n) return;
    const pos = new Float32Array(n);
    for (let j = 0; j < n; j++) pos[j] = s.v[j] - pre[j % 3];
    report.objects++;
    collector.add({ layer: s.name, objectId: `o${i}`, name: s.name, position: pos, material: DEFAULT_SOURCE_MATERIAL });
  });
  return { preOffset: pre };
}

// ------------------------------------------------------------------ glTF / GLB

interface GltfJson {
  buffers?: { uri?: string }[];
  images?: unknown[];
  textures?: unknown[];
  samplers?: unknown[];
  materials?: Record<string, unknown>[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

/** Removes images and texture references so no image decoding is attempted (textures are not used yet). */
function stripTextures(json: GltfJson) {
  delete json.images;
  delete json.textures;
  delete json.samplers;
  for (const m of json.materials ?? []) {
    const pbr = m.pbrMetallicRoughness as Record<string, unknown> | undefined;
    if (pbr) {
      delete pbr.baseColorTexture;
      delete pbr.metallicRoughnessTexture;
    }
    delete m.normalTexture;
    delete m.occlusionTexture;
    delete m.emissiveTexture;
    if (m.extensions) delete m.extensions;
  }
  const tex = /texture|KHR_materials/i;
  json.extensionsUsed = json.extensionsUsed?.filter((e) => !tex.test(e) || e === "KHR_materials_unlit");
  json.extensionsRequired = json.extensionsRequired?.filter((e) => !tex.test(e));
}

interface GltfFull extends GltfJson {
  buffers?: { uri?: string; byteLength: number }[];
  bufferViews?: { buffer: number; byteOffset?: number }[];
}

function decodeDataUri(uri: string): Uint8Array {
  const comma = uri.indexOf(",");
  const meta = uri.slice(5, comma);
  const data = uri.slice(comma + 1);
  if (/;base64$/i.test(meta)) {
    const bin = atob(data);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new TextEncoder().encode(decodeURIComponent(data));
}

function buildGlb(json: GltfJson, bin: Uint8Array | null): ArrayBuffer {
  let text = JSON.stringify(json);
  while (text.length % 4) text += " ";
  const jsonBytes = new TextEncoder().encode(text);
  const binLen = bin ? Math.ceil(bin.length / 4) * 4 : 0;
  const total = 12 + 8 + jsonBytes.length + (bin ? 8 + binLen : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  if (bin) {
    const o = 20 + jsonBytes.length;
    dv.setUint32(o, binLen, true);
    dv.setUint32(o + 4, 0x004e4942, true);
    out.set(bin, o + 8);
  }
  return out.buffer;
}

/**
 * Returns the model as GLB bytes with textures stripped. A .gltf with
 * embedded (data:) buffers is repacked into one binary chunk, so the loader
 * never fetches anything; external .bin files are refused (use .glb).
 */
export function prepareGltf(bytes: Uint8Array, isGlb: boolean): ArrayBuffer {
  if (!isGlb) {
    const json = JSON.parse(decoder.decode(bytes)) as GltfFull;
    if (json.buffers?.some((b) => b.uri && !b.uri.startsWith("data:"))) throw new ImportError("gltfExternal");
    stripTextures(json);
    const chunks: Uint8Array[] = [];
    const offsets: number[] = [];
    let len = 0;
    for (const b of json.buffers ?? []) {
      const data = b.uri ? decodeDataUri(b.uri) : new Uint8Array(b.byteLength);
      offsets.push(len);
      chunks.push(data);
      len += Math.ceil(data.length / 4) * 4;
    }
    let bin: Uint8Array | null = null;
    if (chunks.length) {
      bin = new Uint8Array(len);
      chunks.forEach((c, i) => bin!.set(c, offsets[i]));
      for (const v of json.bufferViews ?? []) {
        v.byteOffset = (v.byteOffset ?? 0) + offsets[v.buffer];
        v.buffer = 0;
      }
      json.buffers = [{ byteLength: len }];
    }
    return buildGlb(json, bin);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new ImportError("badFile");
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(decoder.decode(bytes.subarray(20, 20 + jsonLen))) as GltfFull;
  if (json.buffers?.some((b) => b.uri && !b.uri.startsWith("data:"))) throw new ImportError("gltfExternal");
  stripTextures(json);
  const restStart = 20 + jsonLen;
  let bin: Uint8Array | null = null;
  if (restStart + 8 <= bytes.length && dv.getUint32(restStart + 4, true) === 0x004e4942) {
    bin = bytes.subarray(restStart + 8, restStart + 8 + dv.getUint32(restStart, true));
  }
  return buildGlb(json, bin);
}

/** glTF: metres, Y-up by definition. Node transforms are applied in double precision. */
export async function readGltf(bytes: Uint8Array, fileName: string, collector: PartCollector, report: ImportReport, draco?: DRACOLoader | null): Promise<ReadResult> {
  const isGlb = bytes.length >= 4 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46;
  report.format = isGlb ? "glb" : "gltf";
  const data = prepareGltf(bytes, isGlb);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  if (draco) loader.setDRACOLoader(draco);
  try {
    const gltf = await loader.parseAsync(data, "");
    collectScene(gltf.scene, collector, report, { defaultLayer: stem(fileName) });
  } catch (e) {
    if (e instanceof ImportError) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    if (/DRACO/i.test(msg)) throw new ImportError("badFile", { detail: "Draco-compressed glTF could not be decoded." });
    throw new ImportError("badFile", { detail: msg });
  }
  return NO_OFFSET();
}

// ------------------------------------------------------------------ FBX

/** Reads a numeric GlobalSettings property (e.g. UnitScaleFactor, UpAxis) from a binary or ASCII FBX. */
export function fbxProperty(bytes: Uint8Array, name: string): number | null {
  const isBinary = decoder.decode(bytes.subarray(0, 18)) === "Kaydara FBX Binary";
  if (!isBinary) {
    const text = decoder.decode(bytes.subarray(0, Math.min(bytes.length, 4 << 20)));
    const m = new RegExp(`"${name}"\\s*,\\s*"[^"]*"\\s*,\\s*"[^"]*"\\s*,\\s*"[^"]*"\\s*,\\s*(-?[\\d.eE+-]+)`).exec(text);
    return m ? parseFloat(m[1]) : null;
  }
  const needle = new TextEncoder().encode(name);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  outer: for (let i = 5; i + needle.length < bytes.length; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    if (bytes[i - 5] !== 0x53 /* S */ || dv.getUint32(i - 4, true) !== needle.length) continue;
    let p = i + needle.length;
    for (let k = 0; k < 6 && p < bytes.length; k++) {
      const type = String.fromCharCode(bytes[p++]);
      if (type === "S" || type === "R") {
        p += 4 + dv.getUint32(p, true);
        continue;
      }
      switch (type) {
        case "D": return dv.getFloat64(p, true);
        case "F": return dv.getFloat32(p, true);
        case "I": return dv.getInt32(p, true);
        case "L": return Number(dv.getBigInt64(p, true));
        case "Y": return dv.getInt16(p, true);
        case "C": return bytes[p];
        default: return null;
      }
    }
  }
  return null;
}

/** FBX: units and up axis from GlobalSettings (UnitScaleFactor is centimetres per unit). */
export function readFbx(bytes: Uint8Array, fileName: string, collector: PartCollector, report: ImportReport): ReadResult {
  const scale = fbxProperty(bytes, "UnitScaleFactor");
  const up = fbxProperty(bytes, "UpAxis");
  report.units = scale && scale > 0 ? unitsFromMetres(scale / 100, report) : "cm";
  if (!scale) report.warnings.push("FBX has no unit setting; read as centimetres (the FBX default).");
  report.upAxis = up === 2 ? "z" : "y";
  report.upAxisGuessed = up == null;
  if (up === 0) report.warnings.push("FBX up axis is X; read as Y-up. Check the up axis.");
  let group: Object3D;
  try {
    group = new FBXLoader().parse(bytes.slice().buffer, "");
  } catch (e) {
    throw new ImportError("badFile", { detail: e instanceof Error ? e.message : String(e) });
  }
  // The loader rotates Z-up files to Y-up; keep the file's own axes (the report carries the axis).
  if (up === 2) group.rotation.set(0, 0, 0);
  collectScene(group, collector, report, { defaultLayer: stem(fileName) });
  return NO_OFFSET();
}

// ------------------------------------------------------------------ Collada

let xmlReady: Promise<void> | null = null;
async function ensureDomParser() {
  if (typeof (globalThis as { DOMParser?: unknown }).DOMParser !== "undefined") return;
  xmlReady ??= import("@xmldom/xmldom").then((m) => {
    (globalThis as { DOMParser?: unknown }).DOMParser = m.DOMParser;
  });
  await xmlReady;
}

/** Collada: `<unit meter>` and `<up_axis>` from the file. */
export async function readDae(bytes: Uint8Array, fileName: string, collector: PartCollector, report: ImportReport): Promise<ReadResult> {
  const text = decoder.decode(bytes);
  const unit = /<unit\b[^>]*\bmeter\s*=\s*"([^"]+)"/.exec(text);
  const up = /<up_axis>\s*([XYZ])_UP\s*<\/up_axis>/i.exec(text);
  report.units = unit ? unitsFromMetres(parseFloat(unit[1]), report) : "m";
  const axis = up ? up[1].toUpperCase() : "Y";
  report.upAxis = axis === "Z" ? "z" : "y";
  if (axis === "X") report.warnings.push("Collada up axis is X; read as Y-up. Check the up axis.");
  await ensureDomParser();
  const result = new ColladaLoader().parse(text, "");
  if (!result?.scene) throw new ImportError("badFile");
  // The loader converts units and rotates Z-up to Y-up; undo both, the report carries them.
  result.scene.scale.set(1, 1, 1);
  result.scene.rotation.set(0, 0, 0);
  collectScene(result.scene, collector, report, { defaultLayer: stem(fileName) });
  return NO_OFFSET();
}

// ------------------------------------------------------------------ 3DS / PLY

export function readTds(bytes: Uint8Array, fileName: string, collector: PartCollector, report: ImportReport): ReadResult {
  let group: Object3D;
  try {
    group = new TDSLoader().parse(bytes.slice().buffer, "");
  } catch (e) {
    throw new ImportError("badFile", { detail: e instanceof Error ? e.message : String(e) });
  }
  // 3DS has no layers: each named mesh is a group.
  collectScene(group, collector, report, { defaultLayer: stem(fileName), layerOf: (m) => m.name || stem(fileName) });
  return NO_OFFSET();
}

export function readPly(bytes: Uint8Array, fileName: string, collector: PartCollector, report: ImportReport): ReadResult {
  const header = decoder.decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  const faces = /element\s+face\s+(\d+)/.exec(header);
  if (!faces || +faces[1] === 0) {
    report.skippedOther++; // a point cloud, not a mesh
    return NO_OFFSET();
  }
  const g = new PLYLoader().parse(bytes.slice().buffer);
  const pos = g.getAttribute("position");
  if (pos && pos.count) {
    report.objects++;
    collector.add({
      layer: stem(fileName), objectId: "o0", position: pos.array as Float32Array,
      normal: g.getAttribute("normal")?.array as Float32Array, index: g.getIndex()?.array ?? null, material: DEFAULT_SOURCE_MATERIAL,
    });
  }
  return NO_OFFSET();
}
