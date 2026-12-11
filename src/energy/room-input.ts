/**
 * Builds the input of makeRooms (rooms.ts) from the imported scene: one entry
 * per object the caller classifies, with its own compact vertex list in world
 * metres (the same layer-to-world matrix as the analyses, so units and
 * placement match the viewport) and its triangles. Glass objects that also
 * hold frame triangles ("some" glass) give only their glass triangles.
 *
 * Objects the caller calls "room+glass" give a room and, separately, their glass
 * triangles. The work is sliced so the UI thread is never blocked for long.
 *
 * Every array is a fresh typed array, listed in `transfer`, so the worker
 * call moves them instead of copying (never one big JSON).
 */
import type * as THREE from "three";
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

/**
 * Decides what each object is for room making (the "room" role and click-to-assign live in the caller).
 * "room+glass": a room whose own faces carry glass (face-level glass marks, "some" glass): the object
 * is sent twice, as a room with all its triangles and as glass with only its glass triangles.
 */
export type KindOf = (o: RoomObjectRef) => RoomSourceKind | "room+glass";

/** Work between two yields to the UI thread, ms (the app's no-freeze rule is 100 ms). */
const SLICE_MS = 12;

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Gathers the objects in slices, yielding to the UI thread every ~12 ms, so a multi-million-triangle
 * model never blocks it; `signal` stops it between slices (AbortError).
 */
export async function collectRoomInput(root: THREE.Object3D, kindOf: KindOf, northDeg: number, signal?: AbortSignal): Promise<{ input: RoomInput; transfer: ArrayBuffer[] }> {
  const m = layerWorldMatrix(root);
  const e = m.elements;
  const objects: RoomSourceObject[] = [];
  const transfer: ArrayBuffer[] = [];
  let sliceStart = performance.now();
  const maybeYield = async () => {
    if (performance.now() - sliceStart < SLICE_MS) return;
    await nextTask();
    if (signal?.aborted) throw new DOMException("Cancelled.", "AbortError");
    sliceStart = performance.now();
  };
  if (signal?.aborted) throw new DOMException("Cancelled.", "AbortError");
  for (const layer of sourceLayers(root)) {
    const st = layerStructure(root, layer);
    if (!st) continue;
    const ids = objectIds(root, layer);
    const pos = st.mesh.geometry.getAttribute("position").array as ArrayLike<number>;
    const idx = st.mesh.geometry.getIndex()!.array as ArrayLike<number>;
    // Layer vertex -> object-local vertex (-1 = not yet used by this object); reset after each object.
    const remap = new Int32Array(pos.length / 3).fill(-1);
    let glassTri: Uint8Array | null | undefined; // read once per layer, only when needed
    for (let i = 0; i < st.count; i++) {
      const info = objectInfo(root, layer, i);
      if (!info) continue;
      const ref: RoomObjectRef = { layer, index: i, id: ids?.[i] ?? `${layer}#part${i}`, name: info.name, role: info.role, glass: info.glass };
      const kind = kindOf(ref);
      if (kind === "ignore") continue;
      const parts: { kind: RoomSourceKind; id: string; onlyGlass: boolean }[] =
        kind === "room+glass" ? [{ kind: "room", id: ref.id, onlyGlass: false }, ...(info.glass !== "none" ? [{ kind: "glass" as const, id: `${ref.id}#glass`, onlyGlass: true }] : [])]
        : [{ kind, id: ref.id, onlyGlass: kind === "glass" && info.glass === "some" }];
      for (const part of parts) {
        if (part.onlyGlass && glassTri === undefined) glassTri = layerTriangleGlass(root, layer);
        const used: number[] = [];
        const tris: number[] = [];
        let n = 0;
        for (const r of st.ranges(i) ?? []) {
          for (let k = r.start; k + 2 < r.start + r.count; k += 3) {
            if (++n % 4096 === 0) await maybeYield();
            if (part.onlyGlass && glassTri && !glassTri[k / 3]) continue;
            for (let c = 0; c < 3; c++) {
              const g = idx[k + c];
              let local = remap[g];
              if (local < 0) { local = remap[g] = used.length; used.push(g); }
              tris.push(local);
            }
          }
        }
        const positions = new Float32Array(used.length * 3);
        for (let l = 0; l < used.length; l++) {
          const g = 3 * used[l], x = pos[g], y = pos[g + 1], z = pos[g + 2];
          const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
          positions[3 * l] = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
          positions[3 * l + 1] = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
          positions[3 * l + 2] = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
          remap[used[l]] = -1;
          if (l % 16384 === 16383) await maybeYield();
        }
        if (!tris.length) continue;
        const index = Uint32Array.from(tris);
        objects.push({ id: part.id, name: ref.name, layer, positions, index, kind: part.kind });
        transfer.push(positions.buffer, index.buffer);
      }
    }
    await maybeYield();
  }
  return { input: { objects, northDeg }, transfer };
}
