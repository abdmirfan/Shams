/**
 * Finding tree meshes in an imported model (urban track U3): objects or layers whose names say they
 * are trees or palms. Each gets a suggested parametric tree at its footprint centre, sized from its
 * bounding box. Read-only: nothing in the model is changed.
 */
import * as THREE from "three";
import { layerWorldMatrix, objectCount, objectGeometry, objectInfo, sourceLayers } from "../import/objectroles";
import { newTree, presetById, presetParams, type TreeParams } from "./treeplace";
import type { PlacedTree } from "./treestore";

/** Names that mean a tree: English and Arabic (tree, palm, date palm). */
/** Arabic words matched anywhere in a name (Arabic has no case or camel-case words to split). */
const TREE_AR = /شجر|شجار|نخل/;
const TREE_WORDS = new Set(["tree", "trees", "palm", "palms"]);

/**
 * True when a layer or object name names a tree: a whole word "tree(s)" or "palm(s)" (words split at
 * anything that is not a letter and at camel-case humps, so "BigTreeGrove" and "tree_01" match but
 * "Streets", "STREET_LIGHTS" and "Palmyra Ave" do not), or an Arabic word for tree or palm.
 */
export function isTreeName(name: string): boolean {
  if (TREE_AR.test(name)) return true;
  const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[^A-Za-z]+/);
  return words.some((w) => TREE_WORDS.has(w.toLowerCase()));
}
export const PALM_NAME = /نخلة|نخيل|palm/i;
/** A bounding box wider than this is more likely a whole grove or a layer of many trees than one tree. */
export const MAX_ONE_TREE_RADIUS = 12;
export const MAX_CANDIDATES = 5000;

export interface TreeCandidate {
  layer: string;
  index: number;
  name: string;
  /** Footprint centre and the lowest point of the object, world metres. */
  x: number; y: number; z: number;
  height: number;
  /** Half the larger plan extent of the bounding box. */
  radius: number;
  palm: boolean;
  /** Too big to be one tree: listed, not placed. */
  tooLarge: boolean;
}

export interface TreeSearch {
  candidates: TreeCandidate[];
  /** More matches than MAX_CANDIDATES: the rest were not looked at. */
  truncated: boolean;
}

export async function findTreeMeshes(root: THREE.Object3D, signal?: AbortSignal, yielder: () => Promise<void> = () => new Promise((r) => setTimeout(r, 0))): Promise<TreeSearch> {
  const out: TreeCandidate[] = [];
  const m = layerWorldMatrix(root);
  const corner = new THREE.Vector3();
  let sliceStart = performance.now();
  for (const layer of sourceLayers(root)) {
    const layerMatch = isTreeName(layer);
    const n = objectCount(root, layer);
    for (let i = 0; i < n; i++) {
      if (performance.now() - sliceStart > 25) {
        await yielder();
        if (signal?.aborted) throw new DOMException("Run cancelled", "AbortError");
        sliceStart = performance.now();
      }
      const info = objectInfo(root, layer, i);
      if (!info) continue;
      const name = info.name || "";
      if (!layerMatch && !isTreeName(name)) continue;
      if (out.length >= MAX_CANDIDATES) return { candidates: out, truncated: true };
      const g = objectGeometry(root, layer, i);
      if (!g) continue;
      const pos = g.getAttribute("position");
      const idx = g.getIndex();
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      const count = idx ? idx.count : pos.count;
      for (let k = 0; k < count; k++) {
        const v = idx ? idx.getX(k) : k;
        const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      g.setIndex(null); // the position attribute is the layer's: only the index is ours
      g.dispose();
      if (!Number.isFinite(x0)) continue;
      const box = new THREE.Box3();
      for (const cx of [x0, x1]) for (const cy of [y0, y1]) for (const cz of [z0, z1]) box.expandByPoint(corner.set(cx, cy, cz).applyMatrix4(m));
      const radius = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 2;
      out.push({
        layer, index: i, name: name || layer,
        x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: box.min.z,
        height: box.max.z - box.min.z, radius, palm: PALM_NAME.test(name) || PALM_NAME.test(layer),
        tooLarge: radius > MAX_ONE_TREE_RADIUS,
      });
    }
  }
  return { candidates: out, truncated: false };
}

/**
 * The tree object for a candidate: preset broad-dense (palm-mature for palm names) with the height and crown
 * radius of the bounding box; the crown base keeps the preset's share of the height. Null when it would be invalid.
 */
export function candidateTree(c: TreeCandidate, id: number): PlacedTree | null {
  const presetId = c.palm ? "palm-mature" : "broad-dense";
  const base: TreeParams = presetParams(presetId);
  const p = presetById(presetId)!.tree;
  const height = Math.max(c.height, 0.5);
  const crownRadius = Math.max(c.radius, 0.25);
  const crownBase = Math.min((p.crownBase / p.height) * height, height * 0.95);
  const trunkRadius = Math.min(base.trunkRadius, crownRadius * 0.5);
  const t = newTree({ ...base, height, crownBase, crownRadius, trunkRadius }, presetId, c.x, c.y, c.z, id);
  return Number.isFinite(t.x + t.y + t.z) ? t : null;
}
