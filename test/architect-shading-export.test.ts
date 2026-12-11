import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { verticalWindow } from "../src/architect/shading/frame";
import { elementsFor } from "../src/architect/shading/devices";
import { devicesTo3dm, elementBox } from "../src/architect/shading/export3dm";
import { devicesToIfc, ifcGuid, stepString } from "../src/architect/shading/exportIfc";
import { buildModel } from "../src/import/importer";
import { parseModel, type ParseEnv } from "../src/import/parse";

const require = createRequire(import.meta.url);
let rhinoP: Promise<any> | null = null;
let ifcP: Promise<unknown> | null = null;
const env: ParseEnv = {
  rhino: () => (rhinoP ??= require("rhino3dm")()) as Promise<never>,
  ifc: () => (ifcP ??= (async () => { const { IfcAPI } = await import("web-ifc"); const api = new IfcAPI(); await api.Init(undefined, true); return api; })()) as Promise<never>,
};

const W = 1.5, H = 1.6;
const frame = verticalWindow(180, W, H, 0.9);
const els = elementsFor([
  { type: "overhang", depth: 0.6, tilt: 10, extLeft: 0.2, extRight: 0.2 },
  { type: "fins", sides: "both", depth: 0.3, extAbove: 0.1 },
  { type: "louvres", orientation: "horizontal", count: 3, depth: 0.15, standoff: 0.05 },
  { type: "screen", standoff: 0.4, openness: 0.3 },
  { type: "reveal", depth: 0.2 },
], W, H);

function bounds(pts: number[][]) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]); }
  return { lo, hi };
}
const devicePts = els.filter((e) => e.kind !== "reveal").flatMap((e) => elementBox(frame, e));
const expected = bounds(devicePts);

describe("shading device export", () => {
  it("IFC GUIDs and strings are well formed", () => {
    expect(ifcGuid(new Uint8Array(16))).toBe("0000000000000000000000");
    expect(ifcGuid(new Uint8Array(16).fill(255))).toBe("3$$$$$$$$$$$$$$$$$$$$$");
    expect(stepString("نافذة's")).toBe("'\\X2\\06460627064106300629\\X0\\''s'");
  });

  it("3DM: solid polysurfaces per element, metres, on per-type layers, bounds within 1 mm", async () => {
    const rhino = await env.rhino();
    const bytes = devicesTo3dm(rhino, [{ name: "W1", frame, elements: els }]);
    const doc = (rhino as any).File3dm.fromByteArray(bytes);
    try {
      expect(doc.settings().modelUnitSystem).toBe((rhino as any).UnitSystem.Meters);
      const objs = doc.objects();
      const nonReveal = els.filter((e) => e.kind !== "reveal").length;
      expect(objs.count).toBe(els.length); // reveal elements export too in 3DM (as thin solids) so the user sees them
      let solids = 0;
      const all: number[][] = [];
      for (let i = 0; i < objs.count; i++) {
        const g = objs.get(i).geometry();
        if (g.isSolid) solids++;
        const name = objs.get(i).attributes().name as string;
        if (!name.endsWith("reveal")) { const b = g.getBoundingBox(); all.push(b.min, b.max); }
      }
      expect(solids).toBe(objs.count);
      expect(all.length / 2).toBe(nonReveal);
      const got = bounds(all);
      for (let k = 0; k < 3; k++) {
        expect(Math.abs(got.lo[k] - expected.lo[k])).toBeLessThan(1e-3);
        expect(Math.abs(got.hi[k] - expected.hi[k])).toBeLessThan(1e-3);
      }
    } finally { doc.delete(); }
  });

  it("IFC4: Noor's own IFC importer reads it back: IfcShadingDevice layer, metres, Z up, same size within 1 mm", async () => {
    let n = 0;
    const text = devicesToIfc([{ name: "W1", frame, elements: els }], { timestamp: "2026-12-11T00:00:00", guid: () => ifcGuid(Uint8Array.from({ length: 16 }, (_, i) => (i === 15 ? ++n : 0))) });
    expect(text).toContain("FILE_SCHEMA(('IFC4'))");
    expect(text.match(/IFCSHADINGDEVICE\(/g)?.length).toBe(els.filter((e) => e.kind !== "reveal").length);
    expect(text).toContain(".JALOUSIE.");
    expect(text).toContain("IFCPOSITIVERATIOMEASURE(0.3)");
    const parsed = await parseModel({ name: "shading.ifc", bytes: new TextEncoder().encode(text) }, env);
    const m = buildModel(parsed);
    expect(m.report.units).toBe("m");
    expect(m.report.upAxis).toBe("z");
    expect(m.report.layers).toEqual(["Noor shading / IfcShadingDevice"]);
    const size = expected.hi.map((v, i) => v - expected.lo[i]);
    m.report.size.forEach((v, i) => expect(Math.abs(v - size[i])).toBeLessThan(1e-3));
  });
});

describe("fileAxesInMetres", () => {
  it("keeps the file's axes and position but divides the file-unit scale back out", async () => {
    const THREE = await import("three");
    const { fileAxesInMetres } = await import("../src/architect/shading/fileaxes");
    // File in millimetres, rotated 90° about z, origin shifted: world (x, y, z) m -> file (-y, x, z) mm + (1000, 0, 0).
    const toFile = (p: InstanceType<typeof THREE.Vector3>) => new THREE.Vector3(-p.y * 1000 + 1000, p.x * 1000, p.z * 1000);
    const f = fileAxesInMetres(toFile);
    const q = f([2, 3, 4]);
    expect(q[0]).toBeCloseTo(-2, 12);
    expect(q[1]).toBeCloseTo(2, 12);
    expect(q[2]).toBeCloseTo(4, 12);
  });
});
