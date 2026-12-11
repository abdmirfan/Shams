/**
 * Shading devices to a Rhino .3dm file (rhino3dm, MIT; writes openNURBS files).
 *
 * Each element becomes a closed planar-faced polysurface (Brep made from its
 * six-quad box mesh, so faces stay planar quads, not triangles), on a layer
 * per device type under "Noor shading". Units: metres; axes: the frame's.
 * For model windows the frame is in the model's import axes, which are the
 * original file's axes after Noor's unit/axis placement; `toFile` maps back.
 */
import type { Vec3, WindowFrame } from "./frame";
import { toWorld } from "./frame";
import type { Element } from "./devices";

/**
 * World corners (8) of an element thickened along its normal, AWAY from the glass
 * (overhangs grow upward, fins outward), so the face used by the shading maths
 * is the one nearest the window and the solid never intrudes into the opening.
 */
export function elementBox(frame: WindowFrame, e: Element): Vec3[] {
  const [a, b, , d] = e.pts;
  const eu: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ev: Vec3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  let n: Vec3 = [eu[1] * ev[2] - eu[2] * ev[1], eu[2] * ev[0] - eu[0] * ev[2], eu[0] * ev[1] - eu[1] * ev[0]];
  const l = Math.hypot(...n) || 1;
  const th = Math.max(e.thickness, 0.001);
  n = [(n[0] / l) * th, (n[1] / l) * th, (n[2] / l) * th];
  const c = e.pts.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4, s[2] + p[2] / 4], [0, 0, 0] as Vec3);
  const away: Vec3 = [c[0] - frame.width / 2, c[1], c[2] - frame.height / 2];
  if (n[0] * away[0] + n[1] * away[1] + n[2] * away[2] < 0) n = [-n[0], -n[1], -n[2]];
  const lo = e.pts.map((p) => toWorld(frame, p));
  const hi = e.pts.map((p) => toWorld(frame, [p[0] + n[0], p[1] + n[1], p[2] + n[2]]));
  return [...lo, ...hi];
}

/** Quad faces of the box above, outward-consistent ordering. */
export const BOX_QUADS: [number, number, number, number][] = [
  [0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7],
];

export interface DeviceSet {
  name: string;
  frame: WindowFrame;
  elements: Element[];
}

export type RhinoModule = any; // rhino3dm's module object (typed loosely; the library ships no TS types we rely on)

/**
 * @param toFile maps a Noor world point to the original file's coordinates (default identity, metres).
 * @param unitScale metres -> file units factor is NOT applied; files are written in metres with the unit set to metres.
 */
export function devicesTo3dm(rhino: RhinoModule, sets: DeviceSet[], toFile: (p: Vec3) => Vec3 = (p) => p): Uint8Array {
  const doc = new rhino.File3dm();
  try {
    doc.settings().modelUnitSystem = rhino.UnitSystem.Meters;
    doc.applicationName = "Noor";
    const parent = new rhino.Layer();
    parent.name = "Noor shading";
    const parentIndex = doc.layers().add(parent);
    const parentId = doc.layers().get(parentIndex).id;
    parent.delete();
    const layerOf = new Map<string, number>();
    const layerFor = (kind: string) => {
      let i = layerOf.get(kind);
      if (i == null) {
        const l = new rhino.Layer();
        l.name = kind;
        l.parentLayerId = parentId;
        i = doc.layers().add(l) as number;
        l.delete();
        layerOf.set(kind, i);
      }
      return i;
    };
    for (const set of sets) {
      for (const e of set.elements) {
        const corners = elementBox(set.frame, e).map(toFile);
        const mesh = new rhino.Mesh();
        for (const c of corners) mesh.vertices().add(c[0], c[1], c[2]);
        for (const q of BOX_QUADS) mesh.faces().addQuadFace(q[0], q[1], q[2], q[3]);
        mesh.normals().computeNormals();
        const brep = rhino.Brep.createFromMesh(mesh, false);
        const attr = new rhino.ObjectAttributes();
        attr.layerIndex = layerFor(e.kind);
        attr.name = `${set.name} ${e.kind}`;
        if (e.tau > 0) attr.setUserString("noor.openness", String(e.tau));
        doc.objects().add(brep ?? mesh, attr);
        attr.delete();
        brep?.delete();
        mesh.delete();
      }
    }
    return doc.toByteArray();
  } finally {
    doc.delete();
  }
}
