/**
 * Builds the input of makeRooms (rooms.ts) from the imported scene: one entry
 * per object the caller classifies, with its own compact vertex list in world
 * metres (the same layer-to-world matrix as the analyses, so units and
 * placement match the viewport) and its triangles. Glass objects that also
 * hold frame triangles ("some" glass) give only their glass triangles.
 *
 * Every array is a fresh typed array, listed in `transfer`, so the worker
 * call moves them instead of copying (never one big JSON).
 */
import * as THREE from "three";
import type { Role } from "../import/types";
import { layerStructure, layerTriangleGlass, layerWorldMatrix, objectIds, objectInfo, sourceLayers, type GlassState } from "../import/objectroles";
import type { RoomInput, RoomSourceKind, RoomSourceObject } from "./rooms";

export interface RoomObjectRef {
  layer: string;
  /** Object index on its layer (as the click tools number them). */
  index: number;
  /** Stable id: the source object id, or "<layer>#part<k>" for layers split into connected pieces. */
  id: string;
  name: string;
  role: Role;
  glass: GlassState;
}

/** Decides what each object is for room making (the "room" role and click-to-assign live in the caller). */
export type KindOf = (o: RoomObjectRef) => RoomSourceKind;

export function collectRoomInput(root: THREE.Object3D, kindOf: KindOf, northDeg: number): { input: RoomInput; transfer: ArrayBuffer[] } {
  const m = layerWorldMatrix(root);
  const v = new THREE.Vector3();
  const objects: RoomSourceObject[] = [];
  const transfer: ArrayBuffer[] = [];
  for (const layer of sourceLayers(root)) {
    const st = layerStructure(root, layer);
    if (!st) continue;
    const ids = objectIds(root, layer);
    const pos = st.mesh.geometry.getAttribute("position").array as ArrayLike<number>;
    const idx = st.mesh.geometry.getIndex()!.array as ArrayLike<number>;
    let glassTri: Uint8Array | null | undefined; // read once per layer, only when needed
    for (let i = 0; i < st.count; i++) {
      const info = objectInfo(root, layer, i);
      if (!info) continue;
      const ref: RoomObjectRef = { layer, index: i, id: ids?.[i] ?? `${layer}#part${i}`, name: info.name, role: info.role, glass: info.glass };
      const kind = kindOf(ref);
      if (kind === "ignore") continue;
      const onlyGlass = kind === "glass" && info.glass === "some";
      if (onlyGlass && glassTri === undefined) glassTri = layerTriangleGlass(root, layer);
      // Triangles of this object, then a compact vertex list.
      const remap = new Map<number, number>();
      const tris: number[] = [];
      for (const r of st.ranges(i) ?? []) {
        for (let k = r.start; k + 2 < r.start + r.count; k += 3) {
          if (onlyGlass && glassTri && !glassTri[k / 3]) continue;
          for (let c = 0; c < 3; c++) {
            const g = idx[k + c];
            let local = remap.get(g);
            if (local === undefined) { local = remap.size; remap.set(g, local); }
            tris.push(local);
          }
        }
      }
      if (!tris.length) continue;
      const positions = new Float32Array(remap.size * 3);
      for (const [g, l] of remap) {
        v.set(pos[3 * g], pos[3 * g + 1], pos[3 * g + 2]).applyMatrix4(m);
        positions[3 * l] = v.x; positions[3 * l + 1] = v.y; positions[3 * l + 2] = v.z;
      }
      const index = Uint32Array.from(tris);
      objects.push({ id: ref.id, name: ref.name, layer, positions, index, kind });
      transfer.push(positions.buffer, index.buffer);
    }
  }
  return { input: { objects, northDeg }, transfer };
}
