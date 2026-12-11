import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { verticalWindow } from "../src/architect/shading/frame";
import { elementsFor } from "../src/architect/shading/devices";
import { devicesTo3dm, elementBox, boxVolume } from "../src/architect/shading/export3dm";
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
    // Beyond the BMP: \X4\ with 8 hex digits, never UTF-16 surrogates (ISO 10303-21).
    expect(stepString("a\u{1F600}b")).toBe("'a\\X4\\0001F600\\X0\\b'");
    expect(stepString("ن\u{1F600}")).toBe("'\\X2\\0646\\X0\\\\X4\\0001F600\\X0\\'");
  });

  it("3DM: solid polysurfaces per element, metres, on per-type layers, bounds within 1 mm", async () => {
    const rhino = await env.rhino();
    const bytes = devicesTo3dm(rhino, [{ name: "W1", frame, elements: els }]);
    const doc = (rhino as any).File3dm.fromByteArray(bytes);
    try {
      expect(doc.settings().modelUnitSystem).toBe((rhino as any).UnitSystem.Meters);
      const objs = doc.objects();
      const nonReveal = els.filter((e) => e.kind !== "reveal").length;
      expect(objs.count).toBe(nonReveal); // a reveal is part of the wall: exported by neither format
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
    expect(text).toContain(".AWNING.");
    expect(text).toContain("ViewDefinition [DesignTransferView_V1.0]");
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
    // Z-up source: the Z-up export map is the same map.
    const { zUpFileAxes } = await import("../src/architect/shading/fileaxes");
    const z = zUpFileAxes(toFile);
    expect(z.upTurned).toBe(false);
    z([2, 3, 4]).forEach((v, i) => expect(v).toBeCloseTo(q[i], 12));
  });
});

// ---------------------------------------------------------------- review B2, should-fix 2 and 3

import { DEVICE_KINDS, defaultSettings, elementsOf, frameOf, type ShadingSettings } from "../src/architect/shading/settings";
import { applyPlacement } from "../src/import/importer";
import { fileAxesInMetres } from "../src/architect/shading/fileaxes";
import type { Vec3 } from "../src/architect/shading/frame";
import type { DeviceSet } from "../src/architect/shading/export3dm";

/** Signed volume of every IfcClosedShell in a STEP text, read back from the file itself (independent of BOX_QUADS). */
function ifcShellVolumes(text: string): number[] {
  const ent = new Map<string, string>();
  for (const m of text.matchAll(/^#(\d+)=([A-Z0-9]+\(.*\));$/gm)) ent.set(`#${m[1]}`, m[2]);
  const point = (id: string) => ent.get(id)!.match(/\(\(([^)]*)\)\)/)![1].split(",").map(Number) as Vec3;
  const refs = (body: string) => [...body.matchAll(/#\d+/g)].map((m) => m[0]);
  const out: number[] = [];
  for (const body of ent.values()) {
    if (!body.startsWith("IFCCLOSEDSHELL(")) continue;
    let v = 0;
    for (const face of refs(body)) {
      const bound = refs(ent.get(face)!)[0];
      const b = ent.get(bound)!;
      const loop = refs(b)[0];
      const pts = refs(ent.get(loop)!).map(point);
      if (!b.endsWith(".T.)")) pts.reverse();
      for (let i = 1; i + 1 < pts.length; i++) {
        const [A, B, C] = [pts[0], pts[i], pts[i + 1]];
        v += (A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0])) / 6;
      }
    }
    out.push(v);
  }
  return out;
}

/** Every device type (with a reveal), on a typed south and east window and on a flipped model window. */
function allSets(): { label: string; set: DeviceSet }[] {
  const out: { label: string; set: DeviceSet }[] = [];
  for (const k of DEVICE_KINDS) {
    for (const variant of ["south", "east", "model-flipped"] as const) {
      const s: ShadingSettings = defaultSettings();
      s.devices.kind = k;
      s.devices.depth = 0.4;
      s.devices.reveal = 0.15;
      s.devices.thickness = 0.05;
      if (variant === "east") s.window.facing = 90;
      if (variant === "model-flipped") {
        s.window.mode = "model";
        s.window.flip = true;
        s.window.model = { name: "g", origin: [3, -2, 1], u: [0, 1, 0], v: [0, 0, 1], n: [1, 0, 0], width: 1.2, height: 1.5, fill: 1 };
      }
      out.push({ label: `${k} ${variant}`, set: { name: k, frame: frameOf(s), elements: elementsOf(s) } });
    }
  }
  return out;
}

describe("solids are oriented outward (review B2)", () => {
  // A mirroring file mapping (swaps y and z, as a naive Y-up conversion would) must not turn the shells inside out.
  const mirror = (p: Vec3): Vec3 => [p[0], p[2], p[1]];
  it("every element box has positive volume in world axes, and after a mirroring mapping", () => {
    for (const { label, set } of allSets()) {
      for (const e of set.elements) {
        const c = elementBox(set.frame, e);
        expect(boxVolume(c), `${label} ${e.kind}`).toBeGreaterThan(0);
      }
    }
  });
  it("IFC: every IfcClosedShell has positive volume (identity and mirroring toFile)", () => {
    for (const toFile of [undefined, mirror]) {
      for (const { label, set } of allSets()) {
        const vols = ifcShellVolumes(devicesToIfc([set], { toFile }));
        expect(vols.length, label).toBe(set.elements.filter((e) => e.kind !== "reveal").length);
        for (const v of vols) expect(v, label).toBeGreaterThan(0);
      }
    }
  });
  it("3DM: every face of every Brep points away from its solid's centre (identity and mirroring toFile)", async () => {
    const rhino = (await env.rhino()) as any;
    for (const toFile of [undefined, mirror]) {
      for (const { label, set } of allSets()) {
        const doc = rhino.File3dm.fromByteArray(devicesTo3dm(rhino, [set], toFile));
        try {
          const objs = doc.objects();
          expect(objs.count, label).toBe(set.elements.filter((e) => e.kind !== "reveal").length);
          for (let i = 0; i < objs.count; i++) {
            const brep = objs.get(i).geometry();
            expect(brep.isSolid, label).toBe(true);
            const bb = brep.getBoundingBox();
            const c = [0, 1, 2].map((k) => (bb.min[k] + bb.max[k]) / 2);
            const faces = brep.faces();
            for (let f = 0; f < faces.count; f++) {
              const face = faces.get(f);
              const du = face.domain(0), dv = face.domain(1);
              const u = (du[0] + du[1]) / 2, v = (dv[0] + dv[1]) / 2;
              const p = face.pointAt(u, v);
              let n = face.normalAt(u, v);
              if (face.orientationIsReversed) n = n.map((x: number) => -x);
              const out = (p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1] + (p[2] - c[2]) * n[2];
              expect(out, `${label} object ${i} face ${f}`).toBeGreaterThan(0);
              face.delete?.();
            }
          }
        } finally { doc.delete(); }
      }
    }
  });
});

describe("thickness away from the glass, one side per kind (review should-fix 3)", () => {
  it("horizontal blades all thicken up, vertical blades all towards +x, fins outward from their jamb", () => {
    const W = 1.5, H = 1.6, f = verticalWindow(180, W, H);
    const local = (p: Vec3): Vec3 => [p[0] * f.u[0] + p[1] * f.u[1], p[0] * f.n[0] + p[1] * f.n[1], p[2] - f.origin[2]]; // south frame: world -> local (x, y, z)
    const dir = (e: ReturnType<typeof elementsFor>[number]) => {
      const c = elementBox(f, e);
      const a = local([c[0][0] - f.origin[0], c[0][1] - f.origin[1], c[0][2]]);
      const b = local([c[4][0] - f.origin[0], c[4][1] - f.origin[1], c[4][2]]);
      const both = [a, b];
      // Thickness direction = from the element's own face (the shading face) to the far face.
      const own = e.pts[0];
      const far = both.find((q) => Math.hypot(q[0] - own[0], q[1] - own[1], q[2] - own[2]) > 1e-9)!;
      return [far[0] - own[0], far[1] - own[1], far[2] - own[2]];
    };
    const hb = elementsFor([{ type: "louvres", orientation: "horizontal", count: 4, depth: 0.2, thickness: 0.03 }], W, H).filter((e) => e.family);
    for (const e of hb) expect(dir(e)[2]).toBeGreaterThan(0.029);
    const vb = elementsFor([{ type: "louvres", orientation: "vertical", count: 5, depth: 0.2, thickness: 0.03 }], W, H).filter((e) => e.family);
    for (const e of vb) expect(dir(e)[0]).toBeGreaterThan(0.029);
    const fins = elementsFor([{ type: "fins", sides: "both", depth: 0.3 }], W, H);
    expect(dir(fins[0])[0]).toBeLessThan(-0.09);
    expect(dir(fins[1])[0]).toBeGreaterThan(0.09);
  });
});

describe("model-window export in the source file's axes (review should-fix 2)", () => {
  it("shifted, millimetre, Y-up source, raw file axes: devices land where the glass is in the file, in metres; no wrong TrueNorth", async () => {
    const THREE = await import("three");
    // A Y-up millimetre file with its geometry far from the origin.
    const root = new THREE.Group(), holder = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(4000, 3000, 6000));
    box.position.set(25_000, 1_500, -8_000);
    holder.add(box);
    root.add(holder);
    root.userData.holder = holder;
    const report = { units: "mm", upAxis: "y" } as any;
    applyPlacement(root, report);
    expect(report.shift.some((v: number) => Math.abs(v) > 1)).toBe(true);
    holder.updateWorldMatrix(true, true);
    const inv = holder.matrixWorld.clone().invert();
    const toFile = fileAxesInMetres((p) => p.clone().applyMatrix4(inv)); // what the host's services.toFile does
    // A known file point (mm) -> Noor world -> back: metres in the file's axes.
    const fileMm = new THREE.Vector3(26_000, 2_000, -5_000);
    const world = fileMm.clone().applyMatrix4(holder.matrixWorld);
    const back = toFile([world.x, world.y, world.z]);
    expect(back[0]).toBeCloseTo(26, 9);
    expect(back[1]).toBeCloseTo(2, 9);
    expect(back[2]).toBeCloseTo(-5, 9);
    // An overhang on a model window: every exported IFC point is the file-axes image of the world corner.
    const s = defaultSettings();
    s.window.mode = "model";
    s.window.model = { name: "g", origin: [world.x, world.y, world.z], u: [1, 0, 0], v: [0, 0, 1], n: [0, -1, 0], width: 1.2, height: 1.4, fill: 1 };
    const set = { name: "W", frame: frameOf(s), elements: elementsOf(s) };
    const text = devicesToIfc([set], { toFile, geo: { northDeg: 30, lat: 33.3152, lon: 44.3661 } });
    const pts = [...text.matchAll(/IFCCARTESIANPOINT\(\(([^)]*)\)\)/g)].map((m) => m[1].split(",").map(Number)).filter((p) => p.length === 3 && p.some((v) => v !== 0));
    const want = elementBox(set.frame, set.elements[0]).map(toFile);
    for (const w of want) expect(pts.some((p) => Math.hypot(p[0] - w[0], p[1] - w[1], p[2] - w[2]) < 1e-9)).toBe(true);
    // The glass corner sits 1.4 m below the head: in the Y-up file that is along file -/+Y, near (26, 2, -5) m.
    expect(Math.hypot(want[0][0] - 26, want[0][2] + 5)).toBeLessThan(2);
    // In raw Y-up file axes north is not in the XY plane, so TrueNorth (a 2D direction of a Z-up
    // context) is left unset rather than written wrong; the panel uses zUpFileAxes (next test).
    expect(text).toMatch(/IFCGEOMETRICREPRESENTATIONCONTEXT\(\$,'Model',3,1\.E-05,#\d+,\$\)/);
    expect(text).toMatch(/IFCSITE\('[^']+',\$,'Site',\$,\$,#\d+,\$,\$,\.ELEMENT\.,\(33,18,54,720000\),\(44,21,57,960000\),/);
  });
  it("Y-up millimetre source: IFC and 3DM stay Z-up, turned only about the vertical; TrueNorth and the earth anchor are right (review A4)", async () => {
    const THREE = await import("three");
    const { zUpFileAxes } = await import("../src/architect/shading/fileaxes");
    const root = new THREE.Group(), holder = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(4000, 3000, 6000));
    box.position.set(25_000, 1_500, -8_000);
    holder.add(box);
    root.add(holder);
    root.userData.holder = holder;
    const report = { units: "mm", upAxis: "y" } as any;
    applyPlacement(root, report);
    holder.updateWorldMatrix(true, true);
    const inv = holder.matrixWorld.clone().invert();
    const toFile = zUpFileAxes((p) => p.clone().applyMatrix4(inv));
    expect(toFile.upTurned).toBe(true);
    // Z-up source: nothing turned.
    expect(zUpFileAxes((p) => p.clone().multiplyScalar(1000)).upTurned).toBe(false);
    // The world maps rigidly with world up on file +Z: vertical offsets kept, horizontal distances kept.
    const P: Vec3[] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [3, -2, 5]];
    const Q = P.map(toFile);
    for (let i = 0; i < P.length; i++) for (let j = 0; j < P.length; j++) {
      expect(Q[i][2] - Q[j][2]).toBeCloseTo(P[i][2] - P[j][2], 9);
      expect(Math.hypot(Q[i][0] - Q[j][0], Q[i][1] - Q[j][1])).toBeCloseTo(Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]), 9);
    }
    // The Y-up file point (26000, 2000, -5000) mm is (26, 5, 2) m in Rhino's Z-up reading of that file.
    const world = new THREE.Vector3(26_000, 2_000, -5_000).applyMatrix4(holder.matrixWorld);
    const q = toFile([world.x, world.y, world.z]);
    expect(q[0]).toBeCloseTo(26, 9);
    expect(q[1]).toBeCloseTo(5, 9);
    expect(q[2]).toBeCloseTo(2, 9);
    // An overhang on a model window: its thickness runs along file +Z (it lies flat, above the head).
    const s = defaultSettings();
    s.window.mode = "model";
    s.window.model = { name: "g", origin: [world.x, world.y, world.z], u: [1, 0, 0], v: [0, 0, 1], n: [0, -1, 0], width: 1.2, height: 1.4, fill: 1 };
    const set = { name: "W", frame: frameOf(s), elements: elementsOf(s) };
    const oh = set.elements.find((e) => e.kind === "overhang")!;
    const c = elementBox(set.frame, oh).map(toFile);
    const zs = c.map((p) => p[2]);
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(Math.max(oh.thickness, 0.001), 6);
    expect(Math.min(...zs)).toBeCloseTo(q[2] + 1.4, 6); // at the glass head
    // IFC: positive shells, TrueNorth = the site north in the plan, unchanged by the Y-up turning.
    const geo = { northDeg: 20, lat: 33.3152, lon: 44.3661 };
    const text = devicesToIfc([set], { toFile, geo });
    for (const v of ifcShellVolumes(text)) expect(v).toBeGreaterThan(0);
    const tn = text.match(/IFCGEOMETRICREPRESENTATIONCONTEXT\(\$,'Model',3,1\.E-05,#\d+,(#\d+)\)/)![1];
    const dir = text.match(new RegExp(`^${tn}=IFCDIRECTION\\(\\(([^)]*)\\)\\);`, "m"))![1].split(",").map(Number);
    expect(dir[0]).toBeCloseTo(-Math.sin((20 * Math.PI) / 180), 9);
    expect(dir[1]).toBeCloseTo(Math.cos((20 * Math.PI) / 180), 9);
    // 3DM: earth anchor north and east unit, horizontal, east = north turned clockwise.
    const rhino = await env.rhino!();
    const doc = (rhino as any).File3dm.fromByteArray(devicesTo3dm(rhino, [set], toFile, geo));
    const ea = doc.settings().earthAnchorPoint;
    const n = Array.from(ea.modelNorth as number[]), e = Array.from(ea.modelEast as number[]);
    expect(n[0]).toBeCloseTo(-0.342020143, 6); expect(n[1]).toBeCloseTo(0.939692621, 6); expect(n[2]).toBeCloseTo(0, 9);
    expect(e[0]).toBeCloseTo(0.939692621, 6); expect(e[1]).toBeCloseTo(0.342020143, 6); expect(e[2]).toBeCloseTo(0, 9);
    doc.delete();
  });
  it("a typed-in window's IFC keeps true north on +Y", () => {
    const text = devicesToIfc([{ name: "W", frame, elements: els }], { geo: { northDeg: 0 } });
    expect(text).toMatch(/=IFCDIRECTION\(\(0\.,1\.\)\);/);
  });
});
