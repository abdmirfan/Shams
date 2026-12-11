/**
 * Shading devices to a Rhino .3dm file (rhino3dm, MIT; writes openNURBS files).
 *
 * Each element becomes a closed planar-faced polysurface (Brep made from its
 * six-quad box mesh, so faces stay planar quads, not triangles) with outward
 * faces (positive volume), on a layer per device type under "Noor shading"
 * (named in English: Overhang, Fins, Louvres, Screen). Units: metres; axes:
 * the frame's. For model windows the frame is in Noor's world axes (the
 * imported file after unit scaling, Y-up turning and recentring); `toFile`
 * maps back to the file's axes and position, still in metres. A reveal is
 * part of the wall, so it is not exported (as in the IFC export).
 */
import type { Vec3, WindowFrame } from "./frame";
import { toWorld } from "./frame";
import type { Element } from "./devices";

/**
 * World corners (8) of an element thickened along its normal, AWAY from the glass or the
 * opening: towards the element's `side` (overhangs and horizontal blades up, fins outward from
 * the jamb, vertical blades +x, screens outward; review should-fix 3), so the face used by the
 * shading maths is always the one the maths uses and blade spacing stays even. Elements without
 * a side fall back to "away from the window centre". Corners come ordered so BOX_QUADS faces
 * point outward (positive volume) in world axes (review B2).
 */
export function elementBox(frame: WindowFrame, e: Element): Vec3[] {
  const [a, b, , d] = e.pts;
  const eu: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ev: Vec3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  let n: Vec3 = [eu[1] * ev[2] - eu[2] * ev[1], eu[2] * ev[0] - eu[0] * ev[2], eu[0] * ev[1] - eu[1] * ev[0]];
  const l = Math.hypot(...n) || 1;
  const th = Math.max(e.thickness, 0.001);
  n = [(n[0] / l) * th, (n[1] / l) * th, (n[2] / l) * th];
  let away: Vec3;
  if (e.side) away = e.side;
  else {
    const c = e.pts.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4, s[2] + p[2] / 4], [0, 0, 0] as Vec3);
    away = [c[0] - frame.width / 2, c[1], c[2] - frame.height / 2];
  }
  if (n[0] * away[0] + n[1] * away[1] + n[2] * away[2] < 0) n = [-n[0], -n[1], -n[2]];
  const lo = e.pts.map((p) => toWorld(frame, p));
  const hi = e.pts.map((p) => toWorld(frame, [p[0] + n[0], p[1] + n[1], p[2] + n[2]]));
  return outwardBox([...lo, ...hi]);
}

/** Quad faces of the box (corners 0-3 one face, 4-7 the opposite one), outward when boxVolume(corners) > 0. */
export const BOX_QUADS: [number, number, number, number][] = [
  [0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7],
];

/** Signed volume of the closed box BOX_QUADS makes from these corners (divergence theorem): > 0 = faces point outward. */
export function boxVolume(c: Vec3[]): number {
  let v = 0;
  const tri = (A: Vec3, B: Vec3, C: Vec3) => {
    v += (A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0])) / 6;
  };
  for (const q of BOX_QUADS) { tri(c[q[0]], c[q[1]], c[q[2]]); tri(c[q[0]], c[q[2]], c[q[3]]); }
  return v;
}

/**
 * The same box with its two quad faces swapped when needed, so BOX_QUADS face outward. Call it
 * again after any mapping that may mirror (a left-handed frame, or a file's axes).
 */
export function outwardBox(c: Vec3[]): Vec3[] {
  return boxVolume(c) < 0 ? [...c.slice(4, 8), ...c.slice(0, 4)] : c;
}

export interface DeviceSet {
  name: string;
  frame: WindowFrame;
  elements: Element[];
}

const LAYER_NAMES: Record<string, string> = { overhang: "Overhang", fins: "Fins", louvres: "Louvres", screen: "Screen" };

export type RhinoModule = any; // rhino3dm's module object (typed loosely; the library ships no TS types we rely on)

export interface GeoOptions {
  /** Counter-clockwise angle from the frames' +Y axis to true north (deg); 0 for typed-in windows. */
  northDeg?: number;
  /** Site latitude / longitude (deg), written as the file's earth location. */
  lat?: number;
  lon?: number;
}

/** A world direction as a unit direction in the output axes (after toFile). */
function dirInFile(w: Vec3, toFile: (p: Vec3) => Vec3): Vec3 {
  const o = toFile([0, 0, 0]), q = toFile(w);
  const d: Vec3 = [q[0] - o[0], q[1] - o[1], q[2] - o[2]];
  const l = Math.hypot(d[0], d[1], d[2]) || 1;
  return [d[0] / l, d[1] / l, d[2] / l];
}

/** True north as a unit direction in the output axes (after toFile). */
export function northInFile(northDeg: number, toFile: (p: Vec3) => Vec3): Vec3 {
  const a = (northDeg * Math.PI) / 180;
  return dirInFile([-Math.sin(a), Math.cos(a), 0], toFile);
}

/** True east (north turned 90 degrees clockwise seen from above, in the world) in the output axes. */
export function eastInFile(northDeg: number, toFile: (p: Vec3) => Vec3): Vec3 {
  const a = (northDeg * Math.PI) / 180;
  return dirInFile([Math.cos(a), Math.sin(a), 0], toFile);
}

/**
 * @param toFile maps a Noor world point to the original file's coordinates, in metres (default identity).
 * Files are written in metres with the unit set to metres. `geo` sets the earth location and model north.
 */
export function devicesTo3dm(rhino: RhinoModule, sets: DeviceSet[], toFile: (p: Vec3) => Vec3 = (p) => p, geo: GeoOptions = {}): Uint8Array {
  const doc = new rhino.File3dm();
  try {
    doc.settings().modelUnitSystem = rhino.UnitSystem.Meters;
    doc.applicationName = "Noor";
    if (geo.lat != null && geo.lon != null) {
      try {
        const ea = doc.settings().earthAnchorPoint;
        ea.earthBasepointLatitude = geo.lat;
        ea.earthBasepointLongitude = geo.lon;
        // Both mapped from the world, so they stay unit, horizontal (toFile keeps Z up for a
        // Z-up format, see zUpFileAxes) and correct even when the file's axes are mirrored.
        ea.modelNorth = northInFile(geo.northDeg ?? 0, toFile);
        ea.modelEast = eastInFile(geo.northDeg ?? 0, toFile);
        doc.settings().earthAnchorPoint = ea;
      } catch {
        // Older rhino3dm builds without the earth anchor: the geometry is still right.
      }
    }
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
        l.name = LAYER_NAMES[kind] ?? kind;
        l.parentLayerId = parentId;
        i = doc.layers().add(l) as number;
        l.delete();
        layerOf.set(kind, i);
      }
      return i;
    };
    for (const set of sets) {
      for (const e of set.elements) {
        if (e.kind === "reveal") continue; // part of the wall, not a device (as in the IFC export)
        const corners = outwardBox(elementBox(set.frame, e).map(toFile));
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
