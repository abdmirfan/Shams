/**
 * Shared reader helpers (materials, scene-graph walk) and the OBJ reader.
 * Kept light so the main thread can parse OBJ synchronously without pulling
 * in the other loaders. No DOM is used.
 */
import { BufferGeometry, Material, Mesh, Object3D, Texture, TextureLoader } from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { DEFAULT_SOURCE_MATERIAL, PartCollector } from "./parts";
import type { ImportReport, Role, SourceMaterial, Units } from "./types";

/** What a reader returns besides the parts it added. */
export interface ReadResult {
  /** Offset already subtracted from the coordinates, in double precision (file units). */
  preOffset: [number, number, number];
  /** Layer roles the source names itself (live link: Revit site categories are context); others get defaultRole. */
  layerRoles?: Record<string, Role>;
}

export const NO_OFFSET = (): ReadResult => ({ preOffset: [0, 0, 0] });
export const decoder = new TextDecoder();

/** Textures are not used yet; without a DOM the loaders must not try to load images. */
let texturesOff = false;
export function disableTextureLoading() {
  if (texturesOff || typeof document !== "undefined") return;
  texturesOff = true;
  TextureLoader.prototype.load = function () {
    return new Texture();
  };
}

export function stem(fileName: string) {
  return fileName.replace(/\.[^.]+$/, "") || "default";
}

/** Units from a "metres per unit" value; non-standard values go to the closest unit, with a warning. */
export function unitsFromMetres(m: number, report: ImportReport): Units {
  const table: [Units, number][] = [["mm", 0.001], ["cm", 0.01], ["m", 1], ["in", 0.0254], ["ft", 0.3048]];
  let best = table[2];
  for (const t of table) if (Math.abs(Math.log(m / t[1])) < Math.abs(Math.log(m / best[1]))) best = t;
  if (Math.abs(m / best[1] - 1) > 1e-3) report.warnings.push(`unitOdd|m=${m}|u=${best[0]}`);
  return best[0];
}

// ------------------------------------------------------------------ materials

/** Source material of a Three.js material (sRGB colour, opacity, PBR values if any). */
export function sourceMaterial(mat: Material | undefined): SourceMaterial {
  if (!mat) return DEFAULT_SOURCE_MATERIAL;
  const m = mat as Material & { color?: { getHex(): number }; roughness?: number; metalness?: number };
  const out: SourceMaterial = {
    color: m.color ? m.color.getHex() : DEFAULT_SOURCE_MATERIAL.color,
    opacity: m.transparent || m.opacity < 1 ? m.opacity : 1,
  };
  if (mat.name) out.name = mat.name;
  if (typeof m.roughness === "number") out.roughness = m.roughness;
  if (typeof m.metalness === "number") out.metalness = m.metalness;
  return out;
}

/** A minimal .mtl reader: diffuse colour (Kd) and opacity (d, or Tr = 1 - d). */
export function parseMtl(text: string): Map<string, SourceMaterial> {
  const out = new Map<string, SourceMaterial>();
  let cur: SourceMaterial | null = null;
  const hasD = new Set<SourceMaterial>();
  const to255 = (v: string) => Math.max(0, Math.min(255, Math.round(parseFloat(v) * 255)));
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const [key, ...rest] = line.split(/\s+/);
    if (key === "newmtl") {
      cur = { name: rest.join(" "), color: DEFAULT_SOURCE_MATERIAL.color, opacity: 1 };
      out.set(cur.name!, cur);
    } else if (!cur) continue;
    else if (key === "Kd" && rest.length >= 3) cur.color = (to255(rest[0]) << 16) | (to255(rest[1]) << 8) | to255(rest[2]);
    else if (key === "d" && rest.length) {
      cur.opacity = Math.max(0, Math.min(1, parseFloat(rest[0])));
      hasD.add(cur);
    } else if (key === "Tr" && rest.length && !hasD.has(cur)) cur.opacity = 1 - Math.max(0, Math.min(1, parseFloat(rest[0])));
    else if (key === "Pr" && rest.length) cur.roughness = parseFloat(rest[0]);
    else if (key === "Pm" && rest.length) cur.metalness = parseFloat(rest[0]);
  }
  return out;
}

// ------------------------------------------------------------------ scene graphs

export interface CollectOptions {
  /** Layer name for a mesh; default: its top-level group under the root. */
  layerOf?: (mesh: Mesh, top: Object3D | null) => string;
  /** Material override by name (e.g. from an .mtl). */
  materials?: Map<string, SourceMaterial>;
  defaultLayer: string;
}

/**
 * Walks a loaded scene and adds every mesh (split by material group) as parts,
 * with its world matrix in double precision. Returns counts for the report.
 */
export function collectScene(root: Object3D, collector: PartCollector, report: ImportReport, opts: CollectOptions) {
  root.updateMatrixWorld(true);
  // Skip single wrapper nodes ("Scene", "RootNode", "SketchUp") to find meaningful top-level groups.
  let top = root;
  while (top.children.length === 1 && !(top.children[0] as Mesh).isMesh && top.children[0].children.length > 0) top = top.children[0];
  const topOf = (o: Object3D): Object3D | null => {
    let cur: Object3D | null = o;
    while (cur && cur.parent && cur.parent !== top) cur = cur.parent;
    return cur && cur.parent === top ? cur : null;
  };
  let n = 0;
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) {
      if ((o as unknown as { isLine?: boolean; isPoints?: boolean }).isLine || (o as unknown as { isPoints?: boolean }).isPoints) report.skippedOther++;
      return;
    }
    if (!m.visible) return;
    const g = m.geometry as BufferGeometry;
    const pos = g.getAttribute("position");
    if (!pos || pos.count === 0) {
      report.skippedNoMesh++;
      return;
    }
    const t = topOf(m);
    const layer = opts.layerOf ? opts.layerOf(m, t) : (t?.name || m.name || opts.defaultLayer);
    report.objects++;
    const id = `o${n++}`;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const matOf = (i: number) => {
      const mm = mats[i] ?? mats[0];
      return (mm?.name && opts.materials?.get(mm.name)) || sourceMaterial(mm);
    };
    const position = pos.array as Float32Array;
    const normal = (g.getAttribute("normal")?.array as Float32Array) ?? null;
    const index = g.getIndex()?.array ?? null;
    const matrix = m.matrixWorld.elements;
    const groups = Array.isArray(m.material) && g.groups.length ? g.groups : null;
    if (pos.itemSize !== 3 || (pos as unknown as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute) {
      // Rare (interleaved/quantised); de-interleave to plain floats.
      const flat = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        flat[i * 3] = pos.getX(i);
        flat[i * 3 + 1] = pos.getY(i);
        flat[i * 3 + 2] = pos.getZ(i);
      }
      collector.add({ layer, objectId: id, name: m.name, position: flat, index, matrix, material: matOf(0) });
      return;
    }
    if (!groups) {
      collector.add({ layer, objectId: id, name: m.name, position, normal, index, matrix, material: matOf(0) });
      return;
    }
    for (const gr of groups) {
      if (index) {
        const end = Math.min(index.length, gr.start + gr.count);
        collector.add({ layer, objectId: id, name: m.name, position, normal, index: Array.prototype.slice.call(index, gr.start, end), matrix, material: matOf(gr.materialIndex ?? 0) });
      } else {
        const s = gr.start * 3, e = Math.min(position.length, (gr.start + gr.count) * 3);
        collector.add({
          layer, objectId: id, name: m.name, position: position.subarray(s, e), normal: normal ? normal.subarray(s, e) : null,
          index: null, matrix, material: matOf(gr.materialIndex ?? 0),
        });
      }
    }
  });
}

// ------------------------------------------------------------------ OBJ

/**
 * OBJ: no units, no axis. Coordinates are pre-scanned in double precision and,
 * if the model is far from the origin, the `v` lines are rewritten relative to
 * its centre before the loader rounds them to 32-bit floats.
 */
export function readObj(text: string, collector: PartCollector, report: ImportReport, mtl?: string): ReadResult {
  const re = /^v[ \t]+(\S+)[ \t]+(\S+)[ \t]+(\S+)/gm;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let m: RegExpExecArray | null;
  let count = 0;
  while ((m = re.exec(text))) {
    for (let k = 0; k < 3; k++) {
      const v = +m[k + 1];
      // Only finite values count (review S3): one `v nan` or `v 1e309` must not decide the offset.
      if (!Number.isFinite(v)) continue;
      if (v < lo[k]) lo[k] = v;
      if (v > hi[k]) hi[k] = v;
    }
    count++;
  }
  const pre: [number, number, number] = [0, 0, 0];
  let far = 0;
  for (let k = 0; k < 3; k++) if (lo[k] <= hi[k]) far = Math.max(far, Math.abs(lo[k]), Math.abs(hi[k]));
  if (count && far > 1e4) {
    for (let k = 0; k < 3; k++) pre[k] = lo[k] <= hi[k] ? Math.round((lo[k] + hi[k]) / 2) : 0;
    text = text.replace(re, (_s, x: string, y: string, z: string) => `v ${+x - pre[0]} ${+y - pre[1]} ${+z - pre[2]}`);
  }
  const decl = objDeclarations(text);
  const loaded = new OBJLoader().parse(decl ? decl.text : text);
  if (decl) {
    loaded.traverse((o) => {
      const e = decl.entries.get(o.name);
      if (!e) return;
      o.name = e.name;
      o.userData.objLayer = e.layer;
    });
  }
  const materials = mtl ? parseMtl(mtl) : undefined;
  if (/^mtllib\s/m.test(text) && !mtl) report.warnings.push("mtlMissing");
  // OBJ groups (`g`) are the layers; with only objects (`o`), each object is one (objDeclarations).
  collectScene(loaded, collector, report, { defaultLayer: "default", materials, layerOf: (mesh) => (mesh.userData.objLayer !== undefined ? (mesh.userData.objLayer as string) : mesh.name) || "default" });
  return { preOffset: pre };
}

/**
 * Layers of an OBJ that has both `g` and `o` lines (Rhino "layers as groups, objects as objects",
 * Revit and SketchUp exporters, review IMP-1). three's OBJLoader starts a new object on each of
 * them, so `g Walls` followed by `o Wall_N` kept only "Wall_N" and every layer name was lost.
 * Rule (the native core's obj.rs follows it too): the layer of an object is the last `g` name read
 * so far (or its `o` name while no `g` was read), its name the last `o` name (or the `g` name while
 * no `o` was read). With only one of the two kinds this is what the loader did already, so
 * nothing is rewritten. Otherwise each declaration line becomes a unique `o` token that maps back.
 */
export function objDeclarations(text: string): { text: string; entries: Map<string, { layer: string; name: string }> } | null {
  const DECL = /^[^\S\n]*([og])(.*)$/gm;
  if (!/^[^\S\n]*o/m.test(text) || !/^[^\S\n]*g/m.test(text)) return null;
  // The loader's own line clean-up first, so lines are read exactly as it reads them.
  if (text.includes("\r\n")) text = text.replace(/\r\n/g, "\n");
  if (text.includes("\\\n")) text = text.replace(/\\\n/g, "");
  const entries = new Map<string, { layer: string; name: string }>();
  let g: string | null = null, o: string | null = null;
  const out = text.replace(DECL, (_s, kind: string, rest: string) => {
    const name = rest.trim();
    if (kind === "g") g = name;
    else o = name;
    const key = `\u0001${entries.size}\u0001`;
    entries.set(key, { layer: g ?? o ?? "", name: o ?? g ?? "" });
    return `o ${key}`;
  });
  return { text: out, entries };
}

