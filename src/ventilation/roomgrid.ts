/**
 * Rooms as a result grid for drawing and export: every face of a room is one cell, drawn a little
 * outside the room (so it shows over the model's own surfaces), and each cell takes its room's value.
 * Faces are triangulated on their own plane (ear clipping: room faces are hole-free but may be
 * concave). No smoothing data: these grids are always drawn flat.
 */
import * as THREE from "three";
import type { AnalysisGrid } from "../analysis/grid";
import type { EnergyRoom } from "../energy/model";
import { polygonArea, unitNormal } from "../energy/model";

/** Distance the drawn faces stand outside the room (m). */
export const ROOM_DRAW_OFFSET = 0.03;

export interface RoomGrid {
  grid: AnalysisGrid;
  /** Room index (into the rooms given) of every cell. */
  roomOf: Uint32Array;
}

export function roomGrid(rooms: EnergyRoom[], offset = ROOM_DRAW_OFFSET): RoomGrid {
  const verts: number[] = [], faces: number[] = [], triCell: number[] = [];
  const cent: number[] = [], nrm: number[] = [], areas: number[] = [], roomOf: number[] = [];
  rooms.forEach((room, ri) => {
    for (const f of room.faces) {
      const p = f.polygon;
      if (p.length < 3) continue;
      const area = polygonArea(p);
      if (!(area > 1e-8)) continue;
      const n = unitNormal(p);
      // Plane axes u, v (any pair perpendicular to n).
      const a = Math.abs(n[2]) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
      const N = new THREE.Vector3(n[0], n[1], n[2]);
      const u = new THREE.Vector3().crossVectors(a, N).normalize(), v = new THREE.Vector3().crossVectors(N, u);
      const pts2 = p.map((q) => new THREE.Vector2(q[0] * u.x + q[1] * u.y + q[2] * u.z, q[0] * v.x + q[1] * v.y + q[2] * v.z));
      const tris = THREE.ShapeUtils.triangulateShape(pts2, []);
      if (!tris.length) continue;
      const cell = areas.length, base = verts.length / 3;
      let cx = 0, cy = 0, cz = 0;
      for (const q of p) {
        verts.push(q[0] + n[0] * offset, q[1] + n[1] * offset, q[2] + n[2] * offset);
        cx += q[0]; cy += q[1]; cz += q[2];
      }
      // (u, v, n) is right-handed, so the triangles come back counter-clockwise seen from outside when
      // ShapeUtils keeps the polygon's winding; check each against n.
      for (const t of tris) {
        const [i, j, k] = t;
        const A = p[i], B = p[j], C = p[k];
        const cr = [(B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]), (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]), (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])];
        const out = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] >= 0;
        faces.push(base + i, base + (out ? j : k), base + (out ? k : j));
        triCell.push(cell);
      }
      cent.push(cx / p.length + n[0] * offset, cy / p.length + n[1] * offset, cz / p.length + n[2] * offset);
      nrm.push(n[0], n[1], n[2]);
      areas.push(area);
      roomOf.push(ri);
    }
  });
  const count = areas.length, nv = verts.length / 3;
  const grid: AnalysisGrid = {
    kind: "surface", count,
    centroids: Float32Array.from(cent), normals: Float32Array.from(nrm), areas: Float32Array.from(areas),
    vertices: Float32Array.from(verts), faces: Uint32Array.from(faces), triangleCell: Uint32Array.from(triCell),
    vertexNodes: new Int32Array(4 * nv).fill(-1), vertexWeights: new Float32Array(4 * nv),
    cellNodes: new Int32Array(4 * count).fill(-1), nodeCount: 0,
    // No input layer behind a room face: an index no layer list has (the export's layer column stays empty).
    source: new Uint32Array(count).fill(0xffffffff), requestedSize: 0, size: 0, coarsened: false, droppedDegenerate: 0, regions: count,
  };
  return { grid, roomOf: Uint32Array.from(roomOf) };
}

/** Cell values from one value per room. */
export function cellValues(rg: RoomGrid, perRoom: ArrayLike<number>): Float32Array {
  const out = new Float32Array(rg.roomOf.length);
  for (let c = 0; c < out.length; c++) out[c] = perRoom[rg.roomOf[c]];
  return out;
}
