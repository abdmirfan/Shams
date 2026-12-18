/**
 * Minor import fixes from the 2026-12-18 audit (reviews/audit-2026-12-18/import.md): the
 * "moved to the origin" note only for far-away models (IMP-12) and the closed-solid count
 * (IMP-13) and Rhino files saved without render meshes (IMP-14). IMP-5 is in import.test.ts, IMP-10 in glass.test.ts, native parity in
 * native-import.test.ts.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import * as THREE from "three";
import { importObj } from "../src/import/importer";
import { parseModel, type ParseEnv } from "../src/import/parse";
import { parseObjText } from "../src/import/pipeline";
import { prepareLayers } from "../src/import/split";
import { rangesClosed, shellCounts } from "../src/import/shells";
import { setLang } from "../src/i18n";
import { offsetFromFileOrigin, RECENTRED_NOTE_M, shellNotes } from "../src/ui/importnotes";

/** A box as OBJ lines, its 8 vertices numbered from `base` (1-based); `drop` leaves out one triangle. */
function box(x0: number, y0: number, z0: number, s: number, base: number, drop = -1): string {
  const v = [[0, 0, 0], [s, 0, 0], [s, s, 0], [0, s, 0], [0, 0, s], [s, 0, s], [s, s, s], [0, s, s]].map(([a, b, c]) => `v ${x0 + a} ${y0 + b} ${z0 + c}`);
  const f = [[1, 3, 2], [1, 4, 3], [5, 6, 7], [5, 7, 8], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 4, 8], [3, 8, 7], [4, 1, 5], [4, 5, 8]]
    .filter((_, i) => i !== drop).map((t) => `f ${t.map((i) => i + base - 1).join(" ")}`);
  return [...v, ...f].join("\n") + "\n";
}

beforeAll(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("document", { documentElement: {} });
});

/** A flat ground quad (s × s at z = 0) from `base`: floors and ground make the up axis clearly Z. */
const ground = (x0: number, y0: number, s: number, base: number) =>
  `o Ground\nv ${x0} ${y0} 0\nv ${x0 + s} ${y0} 0\nv ${x0 + s} ${y0 + s} 0\nv ${x0} ${y0 + s} 0\nf ${base} ${base + 1} ${base + 2}\nf ${base} ${base + 2} ${base + 3}\n`;

describe("IMP-12: 'moved to the origin' only for models far from their file's origin", () => {
  it("a model drawn near the origin is not noted; one in map coordinates is, with its distance", () => {
    const near = importObj("o A\n" + box(10, 20, 0, 5, 1) + ground(0, 10, 25, 9), "near.obj");
    expect(near.report.upAxis).toBe("z");
    expect(offsetFromFileOrigin(near.report)).toBeCloseTo(Math.hypot(12.5, 22.5), 3);
    expect(offsetFromFileOrigin(near.report)).toBeLessThan(RECENTRED_NOTE_M);
    // UTM-like coordinates (Baghdad, zone 38N), Z up, in metres.
    const far = importObj("o A\n" + box(444000, 3687000, 0, 10, 1) + ground(443990, 3686990, 30, 9), "far.obj");
    expect(far.report.upAxis).toBe("z");
    expect(offsetFromFileOrigin(far.report)).toBeCloseTo(Math.hypot(444005, 3687005), -1);
  });

  it("Y-up and millimetre files: the distance is in metres along the ground plane", () => {
    // Y-up, mm: the file's -Z is north, +Y is up; 2 km east and 1 km south of the file origin.
    const r = { units: "mm" as const, upAxis: "y" as const, sourceOrigin: [2_000_000, 50_000, 1_000_000] as [number, number, number], shift: [0, 0, -50] as [number, number, number] };
    expect(offsetFromFileOrigin(r)).toBeCloseTo(Math.hypot(2000, 1000), 6);
    // The height of the file's origin does not count.
    expect(offsetFromFileOrigin({ ...r, sourceOrigin: [0, 9_000_000, 0] })).toBeCloseTo(0, 6);
  });
});

describe("IMP-13: closed solids are counted and open objects reported", () => {
  it("the courtyard negative test: one wall with a missing triangle is the only open object", () => {
    const text = "g Walls\no W1\n" + box(0, 0, 0, 1, 1) + "o W2\n" + box(2, 0, 0, 1, 9, 4) + "g Slabs\no S1\n" + box(4, 0, 0, 1, 17);
    const parsed = parseObjText(text, "neg.obj");
    prepareLayers(parsed, undefined, { bvh: false });
    expect(parsed.report.shells).toEqual({ closed: 2, open: 1, openByLayer: { Walls: 1 } });
    setLang("en");
    const notes = shellNotes(parsed.report)!;
    expect(notes.row).toBe("2 of 3 objects");
    expect(notes.open).toContain("1, on layers \u2068Walls\u2069 1");
    setLang("ar");
    expect(shellNotes(parsed.report)!.open).toContain("\u2068Walls\u2069 1");
    setLang("en");
    expect(shellNotes({ shells: { closed: 3, open: 0, openByLayer: {} } })).toEqual({ row: "3 of 3 objects", open: null });
    expect(shellNotes({})).toBeNull();
  });

  it("rules: shared corners by position, edges used twice, objects of several materials, split pieces", () => {
    // An unindexed cube (every triangle has its own corners): closed through equal coordinates.
    const parsed = parseObjText("o C\n" + box(0, 0, 0, 1, 1), "c.obj");
    const l = parsed.layers[0];
    expect(rangesClosed(l.position, l.index, [{ start: 0, count: l.index.length }])).toBe(true);
    expect(rangesClosed(l.position, l.index, [{ start: 0, count: l.index.length - 3 }])).toBe(false);
    expect(rangesClosed(l.position, l.index, [{ start: 0, count: 18 }, { start: 18, count: l.index.length - 18 }])).toBe(true);
    // One object in two materials stays one closed object.
    const two = parseObjText("mtllib m.mtl\no C\nusemtl A\n" + box(0, 0, 0, 1, 1).split("\n").filter((x, i) => i < 8 + 6).join("\n") + "\nusemtl B\n"
      + box(0, 0, 0, 1, 1).split("\n").filter((x, i) => i >= 8 + 6).join("\n"), "two.obj", { "m.mtl": "newmtl A\nKd 1 0 0\nnewmtl B\nKd 0 1 0\n" });
    expect(two.layers[0].objects.length).toBe(2);
    expect(shellCounts(two.layers)).toEqual({ closed: 1, open: 0, openByLayer: {} });
    // A one-object layer is split into pieces first: a closed box and a loose ground quad.
    const soup = parseObjText("o site\n" + box(0, 0, 0, 1, 1) + "v 5 5 0\nv 6 5 0\nv 6 6 0\nf 9 10 11\n", "soup.obj");
    prepareLayers(soup, undefined, { bvh: false });
    expect(soup.report.shells).toEqual({ closed: 1, open: 1, openByLayer: { site: 1 } });
  });
});

describe("IMP-14: Rhino Breps and extrusions saved without render meshes", () => {
  const require = createRequire(import.meta.url);
  const env: ParseEnv = { rhino: () => require("rhino3dm")() as Promise<never>, ifc: () => Promise.reject(new Error("no ifc")) };

  it("planar Breps and extrusions (with a hole) are meshed from their trim loops as closed, outward solids; curved ones are reported", async () => {
    const rh = (await env.rhino()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const doc = new rh.File3dm();
    doc.settings().modelUnitSystem = rh.UnitSystem.Meters;
    const walls = new rh.Layer();
    walls.name = "Walls";
    const wl = doc.layers().add(walls);
    const onLayer = () => { const a = new rh.ObjectAttributes(); a.layerIndex = wl; return a; };
    // A 2 × 3 × 4 m box Brep far from the origin (UTM-like), as written by a script: no render meshes.
    doc.objects().addBrep(rh.Brep.createFromBoundingBox(new rh.BoundingBox([500000, 4000000, 0], [500002, 4000003, 4])), onLayer());
    // A 10 × 10 × 3 m extrusion with a 4 × 4 m hole (a courtyard block): caps with a hole.
    const poly = (pts: number[][]) => { const p = new rh.Polyline(pts.length); for (const q of pts) p.add(q[0], q[1], q[2]); return p.toPolylineCurve(); };
    const ex = rh.Extrusion.create(poly([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 0]]), 3, true);
    ex.addInnerProfile(poly([[3, 3, 0], [3, 7, 0], [7, 7, 0], [7, 3, 0], [3, 3, 0]]));
    ex.translate([500010, 4000000, 0]);
    doc.objects().addExtrusion(ex, onLayer());
    // A cylinder: curved, so still without a mesh.
    doc.objects().addExtrusion(rh.Extrusion.createCylinderExtrusion(new rh.Cylinder(new rh.Circle(2), 5), true, true), onLayer());
    const bytes = doc.toByteArray();
    doc.delete();

    const parsed = await parseModel({ name: "small.3dm", bytes }, env);
    prepareLayers(parsed, undefined, { bvh: false });
    const r = parsed.report;
    expect(r.skippedNoMesh).toBe(1); // the cylinder
    expect(r.triangles).toBe(12 + (4 + 4) * 2 + 2 * 8); // box; 8 walls; two caps with a hole (8 triangles each)
    expect(r.shells).toEqual({ closed: 2, open: 0, openByLayer: {} });
    expect(r.normalsFixed ?? 0).toBe(0); // already facing outwards
    expect(r.sourceOrigin[0]).toBeGreaterThan(400000); // the far origin was subtracted in double precision
    // Volume and area: the box is 24 m³, the block 3 × (100 − 16) = 252 m³ (outward normals give positive volumes).
    const l = parsed.layers[0];
    let vol = 0, area = 0;
    for (let t = 0; t < l.index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromArray(l.position, 3 * l.index[t + k]));
      vol += a.dot(b.clone().cross(c)) / 6;
      area += b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
    }
    expect(vol).toBeCloseTo(24 + 252, 2);
    expect(area).toBeCloseTo(2 * (6 + 8 + 12) + 2 * 84 + 3 * 40 + 3 * 16, 2);
  });
});
