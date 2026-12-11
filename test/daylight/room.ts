/** A room as an imported model (OBJ, layers Floor, Walls, Ceiling, Window), for the daylight panel tests. */
import { importObj } from "../../src/import/importer";

type V = [number, number, number];

/** Quad (world axes, Z up) as two triangles; OBJ is Y-up, so (x, y, z) is written as x z -y. */
function quad(base: { n: number }, ...p: V[]): { v: string; f: string } {
  const v = p.map(([x, y, z]) => `v ${x} ${z} ${-y}`).join("\n");
  const f = `f ${base.n + 1} ${base.n + 2} ${base.n + 3}\nf ${base.n + 1} ${base.n + 3} ${base.n + 4}`;
  base.n += 4;
  return { v, f };
}

export interface RoomSpec {
  /** Room size, m (x east, y north, z up). */
  w?: number; d?: number; h?: number;
  /** South window (y = 0): x range and z range; null for none. */
  window?: { x0: number; x1: number; z0: number; z1: number } | null;
  /** Floor faces up (true) or down (flipped normals). */
  floorUp?: boolean;
  /** Window glass drawn as a solid this thick (m), centred on the wall plane, instead of one face. */
  glassThickness?: number;
  /** Extra layers by name, each a box [x0,x1,y0,y1,z1] on the ground, e.g. a neighbour. */
  boxes?: { name: string; x0: number; x1: number; y0: number; y1: number; z1: number }[];
}

/** OBJ text of the room. The walls' normals are unspecified (Radiance's plastic and glass are two-sided). */
export function roomObj(spec: RoomSpec = {}): { obj: string; mtl: string } {
  const W = spec.w ?? 6, D = spec.d ?? 5, H = spec.h ?? 3;
  const win = spec.window === undefined ? { x0: 1, x1: 5, z0: 0.9, z1: 2.4 } : spec.window;
  const b = { n: 0 };
  const parts: string[] = [];
  const layer = (name: string, quads: V[][]) => {
    parts.push(`o ${name}`);
    for (const q of quads) { const { v, f } = quad(b, ...q); parts.push(v, f); }
  };
  // Floor: counter-clockwise seen from above is up.
  const floor: V[] = [[0, 0, 0], [W, 0, 0], [W, D, 0], [0, D, 0]];
  layer("Floor", [spec.floorUp === false ? floor.slice().reverse() : floor]);
  layer("Ceiling", [[[0, 0, H], [W, 0, H], [W, D, H], [0, D, H]].reverse() as V[]]);
  const walls: V[][] = [
    [[0, D, 0], [W, D, 0], [W, D, H], [0, D, H]],
    [[0, 0, 0], [0, D, 0], [0, D, H], [0, 0, H]],
    [[W, 0, 0], [W, D, 0], [W, D, H], [W, 0, H]],
  ];
  if (win) {
    walls.push(
      [[0, 0, 0], [W, 0, 0], [W, 0, win.z0], [0, 0, win.z0]],
      [[0, 0, win.z1], [W, 0, win.z1], [W, 0, H], [0, 0, H]],
      [[0, 0, win.z0], [win.x0, 0, win.z0], [win.x0, 0, win.z1], [0, 0, win.z1]],
      [[win.x1, 0, win.z0], [W, 0, win.z0], [W, 0, win.z1], [win.x1, 0, win.z1]],
    );
  } else walls.push([[0, 0, 0], [W, 0, 0], [W, 0, H], [0, 0, H]]);
  layer("Walls", walls);
  if (win && spec.glassThickness) {
    const t = spec.glassThickness / 2, { x0, x1, z0, z1 } = win;
    layer("Window", [
      [[x0, -t, z0], [x1, -t, z0], [x1, -t, z1], [x0, -t, z1]], [[x0, t, z0], [x0, t, z1], [x1, t, z1], [x1, t, z0]],
      [[x0, -t, z0], [x0, t, z0], [x1, t, z0], [x1, -t, z0]], [[x0, -t, z1], [x1, -t, z1], [x1, t, z1], [x0, t, z1]],
      [[x0, -t, z0], [x0, -t, z1], [x0, t, z1], [x0, t, z0]], [[x1, -t, z0], [x1, t, z0], [x1, t, z1], [x1, -t, z1]],
    ]);
  } else if (win) layer("Window", [[[win.x0, 0, win.z0], [win.x1, 0, win.z0], [win.x1, 0, win.z1], [win.x0, 0, win.z1]]]);
  for (const bx of spec.boxes ?? []) {
    const { x0, x1, y0, y1, z1 } = bx;
    layer(bx.name, [
      [[x0, y0, 0], [x1, y0, 0], [x1, y0, z1], [x0, y0, z1]], [[x1, y0, 0], [x1, y1, 0], [x1, y1, z1], [x1, y0, z1]],
      [[x1, y1, 0], [x0, y1, 0], [x0, y1, z1], [x1, y1, z1]], [[x0, y1, 0], [x0, y0, 0], [x0, y0, z1], [x0, y1, z1]],
      [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    ]);
  }
  return { obj: parts.join("\n") + "\n", mtl: "" };
}

export function roomModel(spec: RoomSpec = {}) {
  const { obj } = roomObj(spec);
  return importObj(obj, "room.obj");
}
