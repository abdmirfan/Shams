// Live link, page side: the .noorlink snapshot through the import pipeline (units, axes,
// transforms, normals, roles, glass, precision), corrupt files, north, the settings kept
// across updates, and the controller's follow / coalesce / pause rules.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { buildModel, layerMeshes } from "../src/import/importer";
import { parseModel, type ParseEnv } from "../src/import/parse";
import { applyProjectRoles, glassState, objectCount, objectIds, objectInfo, prepareAssignable, setObjectGlass, setObjectRoles } from "../src/import/objectroles";
import { prepareLayers } from "../src/import/split";
import { ImportError, type ParsedModel } from "../src/import/types";
import { northAngle, readLinkHeader, writeLinkSnapshot, type LinkRecord } from "../src/link/format";
import { applySettings, captureSettings, placementDelta } from "../src/link/carry";
import { fetchSnapshot, PIECE, type SnapshotSource } from "../src/link/client";

const env: ParseEnv = { rhino: () => Promise.reject(new Error("no rhino")), ifc: () => Promise.reject(new Error("no ifc")) };
const FIXTURE = join(__dirname, "fixtures", "link", "house.noorlink");

/** A box from (0,0,0) to (sx,sy,sz), outward counter-clockwise triangles (same order as the Rust test cube). */
function box(sx = 1, sy = 1, sz = 1) {
  const positions = [0, 0, 0, sx, 0, 0, sx, sy, 0, 0, sy, 0, 0, 0, sz, sx, 0, sz, sx, sy, sz, 0, sy, sz];
  const indices = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return { positions, indices };
}

const HEADER = {
  source: "rhino", app: "Rhino 8", document: "Villa.3dm", units: "mm" as const, trueNorth: null,
  layers: [{ i: 0, name: "Walls" }, { i: 3, name: "Glazing" }, { i: 9, name: "Topography", role: "context" as const }],
  materials: [
    { i: 0, name: "Plaster", color: [240, 238, 230] as [number, number, number], opacity: 1 },
    { i: 1, name: "Clear", color: [150, 200, 220] as [number, number, number], opacity: 0.4 },
    { i: 2, name: "Frame", color: [40, 40, 40] as [number, number, number], opacity: 1, glass: false },
    { i: 3, name: "Pane", color: [150, 200, 220] as [number, number, number], opacity: 1, glass: true },
  ],
};

async function parse(records: LinkRecord[], header = HEADER, name = "Villa (Rhino link).noorlink"): Promise<ParsedModel> {
  return parseModel({ name, bytes: writeLinkSnapshot(header, records) }, env);
}

function model(parsed: ParsedModel) {
  prepareLayers(parsed);
  const m = buildModel(parsed);
  prepareAssignable(m.root);
  return m;
}

/** World positions of every vertex of a layer mesh. */
function worldVertices(mesh: THREE.Mesh): THREE.Vector3[] {
  mesh.updateWorldMatrix(true, false);
  const p = mesh.geometry.getAttribute("position");
  return Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld));
}

describe(".noorlink snapshot through the import pipeline", () => {
  it("reads the fixture written by the Rust link server", async () => {
    const bytes = new Uint8Array(readFileSync(FIXTURE));
    const { header } = readLinkHeader(bytes);
    expect(header).toMatchObject({ source: "rhino", document: "C:\\work\\House.3dm", units: "mm", objects: 4, triangles: 48 });
    const parsed = await parseModel({ name: "House (Rhino link).noorlink", bytes }, env);
    const r = parsed.report;
    expect(r).toMatchObject({ format: "noorlink", units: "m", unitsGuessed: false, upAxis: "z", upAxisGuessed: false, triangles: 48, objects: 4 });
    expect(r.layers).toEqual(["Walls", "Site"]);
    // The plugin's role wins over the name; other layers get the usual default.
    expect(r.layerRoles).toEqual({ Walls: "analysis", Site: "context" });
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    const walls = parsed.layers.find((l) => l.name === "Walls")!;
    expect(walls.objects.map((o) => o.id)).toEqual(["A", "C#0"]);
    const site = parsed.layers.find((l) => l.name === "Site")!;
    expect(site.materials[0]).toMatchObject({ name: "Glass", color: (150 << 16) | (200 << 8) | 220, opacity: 0.3, glass: true });
    // Boxes at x 0, 5, 9 (+1) and y 0, 3 (+1), z 0..1: centred on (5, 2, 0.5) in double precision.
    expect(r.sourceOrigin).toEqual([5, 2, 0.5]);
    const a = walls.position.subarray(0, 3);
    expect(Array.from(a)).toEqual([-5, -2, -0.5]);
  });

  it("keeps metres, Z up, and puts the base on z = 0 centred in plan", async () => {
    const b = box(10, 6, 3);
    const m = model(await parse([{ id: "w", layer: 0, origin: [100, 200, 50], ...b }]));
    m.report.size.forEach((v, k) => expect(v).toBeCloseTo([10, 6, 3][k], 5));
    const holder = m.root.userData.holder as THREE.Group;
    expect(holder.rotation.x).toBe(0);
    expect(holder.scale.x).toBe(1);
    const box3 = new THREE.Box3().setFromObject(m.root);
    box3.min.toArray().forEach((v, k) => expect(v).toBeCloseTo([-5, -3, 0][k], 5));
    box3.max.toArray().forEach((v, k) => expect(v).toBeCloseTo([5, 3, 3][k], 5));
    // Model +X stays east and +Y north (no mirror): the corner at the origin's +X side is east of it.
    const v = worldVertices(layerMeshes(m.root)[0]);
    expect(v[1].x - v[0].x).toBeCloseTo(10, 9);
    expect(v[3].y - v[0].y).toBeCloseTo(6, 9);
  });

  it("normals point out of closed boxes and follow the winding of open surfaces", async () => {
    const quadUp = { positions: [0, 0, 0, 4, 0, 0, 4, 4, 0, 0, 4, 0], indices: [0, 1, 2, 0, 2, 3] };
    const quadDown = { positions: quadUp.positions, indices: [0, 2, 1, 0, 3, 2] };
    const parsed = await parse([
      { id: "cube", layer: 0, origin: [0, 0, 0], ...box(2, 2, 2) },
      { id: "roof", layer: 3, origin: [10, 0, 5], ...quadUp },
      { id: "soffit", layer: 9, origin: [20, 0, 5], ...quadDown },
    ]);
    const walls = parsed.layers.find((l) => l.name === "Walls")!;
    const c = [0, 0, 0];
    for (let i = 0; i < walls.position.length; i += 3) for (let k = 0; k < 3; k++) c[k] += walls.position[i + k] / (walls.position.length / 3);
    for (let i = 0; i < walls.position.length; i += 3) {
      const d = [0, 1, 2].map((k) => walls.position[i + k] - c[k]);
      const n = [0, 1, 2].map((k) => walls.normal[i + k]);
      expect(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]).toBeGreaterThan(0);
    }
    const up = parsed.layers.find((l) => l.name === "Glazing")!;
    for (let i = 0; i < up.normal.length; i += 3) expect(Array.from(up.normal.subarray(i, i + 3))).toEqual([0, 0, 1]);
    const down = parsed.layers.find((l) => l.name === "Topography")!;
    for (let i = 0; i < down.normal.length; i += 3) expect(Array.from(down.normal.subarray(i, i + 3)).map((v) => v + 0)).toEqual([0, 0, -1]);
  });

  it("keeps millimetres on a georeferenced model (origins in double precision)", async () => {
    const o: [number, number, number] = [445123.456, 3688765.432, 34.5];
    const tri = { positions: [0, 0, 0, 0.001, 0, 0, 0, 0.001, 0], indices: [0, 1, 2] };
    const parsed = await parse([
      { id: "a", layer: 0, origin: o, ...tri },
      { id: "b", layer: 0, origin: [o[0] + 30, o[1] + 40, o[2]], ...box() },
    ]);
    const l = parsed.layers[0];
    const a = l.objects.find((x) => x.id === "a")!;
    const i0 = l.index[a.start], i1 = l.index[a.start + 1];
    expect(l.position[3 * i1] - l.position[3 * i0]).toBeCloseTo(0.001, 6);
    // The far-away origin went into report.sourceOrigin, not into 32-bit floats.
    expect(parsed.report.sourceOrigin[0]).toBeCloseTo(o[0] + 15.5, 6);
    expect(Math.max(...Array.from(l.position).map(Math.abs))).toBeLessThan(30);
  });

  it("material runs: one object with a frame and a pane, glass flags as sent", async () => {
    const b = box(1, 0.1, 1);
    const parsed = await parse([{ id: "win-1", name: "Window 1200", layer: 3, origin: [0, 0, 0], ...b, groups: [[2, 8], [3, 4]] }]);
    const l = parsed.layers[0];
    expect(l.name).toBe("Glazing");
    expect(l.materials.map((m) => [m.name, m.glass])).toEqual([["Frame", false], ["Pane", true]]);
    expect(l.groups.map((g) => g.count / 3)).toEqual([8, 4]);
    // Each run carries only its own vertices: the frame's 8 triangles use all 8 corners, the
    // pane's 4 (two sides) use 6 of them; without compaction the layer would carry 16.
    expect(l.position.length / 3).toBe(8 + 6);
    const m = model(parsed);
    expect(objectCount(m.root, "Glazing")).toBe(1); // two runs, one object
    expect(objectInfo(m.root, "Glazing", 0)?.name).toBe("Window 1200");
    expect(glassState(m.root, "Glazing", 0).state).toBe("some");
    // A transparent material without a flag is glass by Noor's own rule (opacity < 0.9).
    const p2 = await parse([{ id: "x", layer: 0, origin: [0, 0, 0], ...box(), groups: [[1, 12]] }]);
    expect(p2.layers[0].materials[0].glass).toBe(true);
  });

  it("refuses broken snapshots with a clear error", async () => {
    const good = writeLinkSnapshot(HEADER, [{ id: "a", layer: 0, origin: [0, 0, 0], ...box() }]);
    const fail = async (bytes: Uint8Array) => {
      const e = await parseModel({ name: "x.noorlink", bytes }, env).catch((x) => x);
      expect(e).toBeInstanceOf(ImportError);
      expect(e.code).toBe("badFile");
      return String(e.params.detail);
    };
    expect(await fail(good.slice(0, 20))).toMatch(/runs past|too short|record/);
    const magic = good.slice(); magic[0] = 0x41;
    expect(await fail(magic)).toMatch(/not a .noorlink/);
    const idx = good.slice(); new DataView(idx.buffer).setUint32(idx.length - 4, 99, true);
    expect(await fail(idx)).toMatch(/index out of range/);
    expect(await fail(writeLinkSnapshot(HEADER, [{ id: "a", layer: 5, origin: [0, 0, 0], ...box() }]))).toMatch(/layer/);
    expect(await fail(writeLinkSnapshot(HEADER, [{ id: "a", layer: 0, origin: [NaN, 0, 0], ...box() }]))).toMatch(/origin/);
    const nan = box(); nan.positions[4] = NaN;
    expect(await fail(writeLinkSnapshot(HEADER, [{ id: "a", layer: 0, origin: [0, 0, 0], ...nan }]))).toMatch(/vertex coordinate/);
    const far = box(); far.positions[0] = 2e7;
    expect(await fail(writeLinkSnapshot(HEADER, [{ id: "a", layer: 0, origin: [0, 0, 0], ...far }]))).toMatch(/vertex coordinate/);
    expect(await fail(writeLinkSnapshot(HEADER, [{ id: "a", layer: 0, origin: [0, 0, 0], ...box(), groups: [[0, 5]] }]))).toMatch(/add up/);
    const len = good.slice(); const dv = new DataView(len.buffer); const at = 16 + ((dv.getUint32(12, true) + 3) & ~3);
    dv.setUint32(at, dv.getUint32(at, true) + 4, true);
    expect(await fail(len)).toMatch(/length/);
  });
});

describe("north from the source", () => {
  it("turns a true-north vector into Noor's angle (counter-clockwise from +Y)", () => {
    expect(northAngle([0, 1])).toBe(0);
    expect(northAngle([-1, 0])).toBe(90);
    expect(northAngle([1, 0])).toBe(-90);
    expect(northAngle([0, -1])).toBe(180);
    const a = (30 * Math.PI) / 180;
    expect(northAngle([-Math.sin(a), Math.cos(a)])).toBe(30);
    expect(northAngle([0, 0])).toBeNull();
    expect(northAngle(null)).toBeNull();
  });
});

describe("settings kept across updates", () => {
  const rec = (id: string, x: number, layer = 0): LinkRecord => ({ id, layer, origin: [x, 0, 0], ...box() });

  it("by object id, when objects are added and removed", async () => {
    const v1 = model(await parse([rec("A", 0), rec("B", 3), rec("C", 6), rec("T", 0, 9)]));
    expect(objectIds(v1.root, "Walls")).toEqual(["A", "B", "C"]);
    setObjectRoles(v1.root, "Walls", [[1, "context"]]); // B
    setObjectGlass(v1.root, "Walls", [[2, true]]); // C
    applyProjectRoles(v1.root, { Topography: "analysis" }, (v1.report.objectRoles ?? {}), undefined); // a layer role the user changed
    const kept = captureSettings(v1.root)!;
    // v2: A deleted, Z added before B in id order: B and C move to other indices.
    const v2 = model(await parse([rec("0", -3), rec("B", 3), rec("C", 6), rec("Z", 9), rec("T", 0, 9)]));
    const ids = objectIds(v2.root, "Walls")!;
    expect(ids).toEqual(["0", "B", "C", "Z"]);
    const res = applySettings(v2.root, kept);
    expect(res).toEqual({ kept: 2, dropped: 0 });
    expect(v2.report.objectRoles).toEqual({ Walls: { [ids.indexOf("B")]: "context" } });
    expect(v2.report.objectGlass).toEqual({ Walls: { [ids.indexOf("C")]: true } });
    expect(v2.report.layerRoles.Topography).toBe("analysis");
    // Deleting C drops its glass mark and says so.
    const v3 = model(await parse([rec("B", 3), rec("T", 0, 9)]));
    expect(applySettings(v3.root, captureSettings(v2.root)!)).toEqual({ kept: 1, dropped: 1 });
  });

  it("moves the view with the model so the source stays where it was", async () => {
    const v1 = model(await parse([rec("A", 0), rec("B", 10)]));
    const v2 = model(await parse([rec("A", 0), rec("B", 10), rec("far", 100)])); // the centre moves east
    const d = placementDelta(v1.report, v2.report)!;
    const at = (m: ReturnType<typeof model>) => {
      const mesh = layerMeshes(m.root)[0];
      const k = mesh.userData.objects.find((o: { id: string }) => o.id === "B").start;
      const v = worldVertices(mesh)[mesh.geometry.getIndex()!.getX(k)];
      return v;
    };
    const p1 = at(v1), p2 = at(v2);
    for (let k = 0; k < 3; k++) expect(p1.getComponent(k) + d[k]).toBeCloseTo(p2.getComponent(k), 9);
    expect(placementDelta({ ...v1.report, units: "mm" }, v2.report)).toBeNull();
  });
});

describe("snapshot transfer", () => {
  it("reads in pieces into one file and closes the snapshot", async () => {
    const bytes = new Uint8Array(PIECE * 2 + 123);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7) & 255;
    const calls: string[] = [];
    const src: SnapshotSource = {
      open: async () => ({ id: "s1", revision: 7, length: bytes.length, name: "House (Revit link).noorlink" }),
      read: async (_id, o, n) => { calls.push(`${o}+${n}`); return bytes.slice(o, o + n).buffer; },
      close: async (id) => { calls.push(`close ${id}`); },
    };
    const progress: number[] = [];
    const s = await fetchSnapshot({ source: src, onProgress: (f) => progress.push(f) });
    expect(s.revision).toBe(7);
    expect(s.file.name).toBe("House (Revit link).noorlink");
    expect(Buffer.from(await s.file.arrayBuffer()).equals(Buffer.from(bytes))).toBe(true);
    expect(calls).toEqual([`0+${PIECE}`, `${PIECE}+${PIECE}`, `${2 * PIECE}+123`, "close s1"]);
    expect(progress.at(-1)).toBe(1);
    // Cancelled: AbortError, and the snapshot is still closed.
    const ctl = new AbortController();
    calls.length = 0;
    const p = fetchSnapshot({ source: { ...src, read: async (i, o, n) => { ctl.abort(); return src.read(i, o, n); } }, signal: ctl.signal });
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(calls.at(-1)).toBe("close s1");
  });
});

describe("controller", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); vi.doUnmock("../src/ui/progress"); });

  async function setup() {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    vi.doMock("../src/ui/progress", () => ({ startTask: () => ({ update() {}, done() {} }) }));
    const { LinkController } = await import("../src/link/controller");
    const { STOPPED } = await import("../src/link/client");
    let revision = 0;
    let epoch = 1;
    const loads: number[] = [];
    const opts: { carry: boolean; keepView: boolean }[] = [];
    let current: { root: THREE.Object3D; report: any } | null = null;
    let release: (() => void) | null = null;
    let analysis = false;
    const host = {
      importLinked: vi.fn(async (file: File, o: { carry: unknown; keepView: boolean }): Promise<{ ok: boolean; cancelled?: boolean; held?: boolean; error?: string }> => {
        loads.push(Number(file.name.match(/r(\d+)/)![1]));
        opts.push({ carry: !!o.carry, keepView: o.keepView });
        await new Promise<void>((r) => (release = r));
        current = { root: new THREE.Group(), report: { format: "noorlink", fileName: file.name } };
        return { ok: true };
      }),
      busy: () => false, analysisRunning: () => analysis, model: () => current, north: () => 0, setNorth: vi.fn(), changed: () => {},
    };
    const source: SnapshotSource = {
      open: async () => ({ id: "s", revision, length: 4, name: `r${revision}.noorlink` }),
      read: async () => new ArrayBuffer(4), close: async () => {},
    };
    const c = new LinkController(host, source, false);
    const status = (rev: number, more: Partial<typeof STOPPED> = {}) => {
      revision = rev;
      c.onStatus({ ...STOPPED, running: true, epoch, source: "rhino", revision: rev, trueNorth: [-1, 0], ...more });
    };
    const settle = async () => { await vi.advanceTimersByTimeAsync(1000); };
    const finish = async () => { release?.(); release = null; await settle(); };
    /** "Stop live link" then "Start live link": a stopped status, then a new epoch from revision 0. */
    const restart = () => { c.onStatus({ ...STOPPED }); epoch++; status(0); };
    return {
      c, host, loads, opts, status, settle, finish, restart, STOPPED,
      setCurrent: (m: typeof current) => (current = m),
      setAnalysis: (on: boolean) => (analysis = on),
    };
  }

  it("loads the first revision, merges revisions that arrive during a load, follows after", async () => {
    vi.useFakeTimers();
    try {
      const { c, loads, status, settle, finish } = await setup();
      status(1);
      await settle();
      expect(loads).toEqual([1]);
      status(2); status(3); // while revision 1 is loading
      await finish();
      expect(loads).toEqual([1, 3]); // one more load, of the newest
      await finish();
      expect(c.following).toBe(true);
      expect(c.updateWaiting).toBe(false);
      status(4);
      await settle();
      expect(loads).toEqual([1, 3, 4]);
      await finish();
      expect(c.sourceNorth).toBe(90);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits while another model is open, and pauses after a cancel", async () => {
    vi.useFakeTimers();
    try {
      const { c, host, loads, status, settle, finish, setCurrent } = await setup();
      setCurrent({ root: new THREE.Group(), report: { format: "obj", fileName: "site.obj" } });
      status(1);
      await settle();
      expect(loads).toEqual([]);
      expect(c.updateWaiting).toBe(true);
      c.loadNow();
      await settle();
      await finish();
      expect(loads).toEqual([1]);
      // A cancelled update pauses following until "Update now".
      host.importLinked.mockImplementationOnce(async () => ({ ok: false, cancelled: true }));
      status(2);
      await settle();
      expect(c.paused).toBe(true);
      status(3);
      await settle();
      expect(host.importLinked).toHaveBeenCalledTimes(2);
      c.loadNow();
      await settle();
      await finish();
      expect(loads.at(-1)).toBe(3);
      expect(c.paused).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  it("after Stop and Start (a new epoch) it follows the new run's revisions from 1 (review B2)", async () => {
    vi.useFakeTimers();
    try {
      const { c, loads, opts, status, settle, finish, restart } = await setup();
      for (let r = 1; r <= 5; r++) { status(r); await settle(); await finish(); }
      restart();
      for (let r = 1; r <= 3; r++) { status(r); await settle(); await finish(); }
      expect(loads).toEqual([1, 2, 3, 4, 5, 1, 2, 3]);
      // Same document across the restart: settings and view kept.
      expect(opts.at(-3)).toEqual({ carry: true, keepView: true });
      expect(c.updateWaiting).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a late status of an earlier start is ignored (re-review N3)", async () => {
    vi.useFakeTimers();
    try {
      const { c, STOPPED, status, settle, finish, restart } = await setup();
      status(1, { code: "noor-47960-old" }); await settle(); await finish();
      restart();
      status(0, { code: "noor-47961-new" });
      // The old run's last status arrives after the new run's.
      c.onStatus({ ...STOPPED, running: true, epoch: 1, source: "rhino", revision: 1, code: "noor-47960-old" });
      expect(c.status.code).toBe("noor-47961-new");
      expect(c.status.epoch).toBe(2);
      // A stopped status is always taken.
      c.onStatus({ ...STOPPED });
      expect(c.status.running).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a pause from a load cancelled by Stop does not carry into the next start", async () => {
    vi.useFakeTimers();
    try {
      const { c, host, loads, status, settle, finish, restart } = await setup();
      status(1); await settle(); await finish();
      host.importLinked.mockImplementationOnce(async () => ({ ok: false, cancelled: true }));
      status(2); await settle();
      expect(c.paused).toBe(true);
      restart();
      expect(c.paused).toBe(false);
      status(1); await settle(); await finish();
      expect(loads.at(-1)).toBe(1);
      expect(c.following).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never replaces the model while an analysis runs; offers Update now when it is done (review S3)", async () => {
    vi.useFakeTimers();
    try {
      const { c, host, loads, status, settle, finish, setAnalysis } = await setup();
      status(1); await settle(); await finish();
      setAnalysis(true);
      status(2); await settle();
      expect(loads).toEqual([1]);
      expect(c.held).toBe("analysis");
      expect(c.analysisRunning).toBe(true);
      expect(c.updateWaiting).toBe(true);
      c.loadNow(); await settle(); // the button is not shown meanwhile; even if called, it waits
      expect(loads).toEqual([1]);
      setAnalysis(false);
      await settle();
      expect(loads).toEqual([1]); // not by itself when the analysis ends: the panel offers Update now
      c.loadNow(); await settle();
      expect(loads).toEqual([1, 2]);
      await finish();
      // An analysis started while the update was read: the host keeps the old model.
      host.importLinked.mockImplementationOnce(async () => ({ ok: false, held: true }));
      status(3); await settle();
      expect(c.held).toBe("analysis");
      expect(c.updateWaiting).toBe(true);
      expect(c.error).toBeNull();
      c.loadNow(); await settle(); await finish();
      expect(loads.at(-1)).toBe(3);
      expect(c.updateWaiting).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for Update now with Update automatically off, and for large models; a first load is not held (review S3, S4)", async () => {
    vi.useFakeTimers();
    try {
      const { c, loads, status, settle, finish } = await setup();
      const { AUTO_MAX_TRIANGLES } = await import("../src/link/controller");
      const big = { triangles: AUTO_MAX_TRIANGLES + 1 };
      status(1, big); await settle(); await finish(); // nothing open: loads
      expect(loads).toEqual([1]);
      status(2, big); await settle();
      expect(loads).toEqual([1]);
      expect(c.held).toBe("large");
      c.loadNow(); await settle(); await finish();
      expect(loads).toEqual([1, 2]);
      c.setAuto(false);
      status(3); await settle();
      expect(c.held).toBe("manual");
      expect(loads).toEqual([1, 2]);
      c.setAuto(true); await settle(); await finish();
      expect(loads).toEqual([1, 2, 3]);
      expect(c.held).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps settings and the view by what was loaded, not by the file name (Save As in the CAD program)", async () => {
    vi.useFakeTimers();
    try {
      const { c, opts, status, settle, finish, setCurrent } = await setup();
      status(1); await settle(); await finish();
      status(2); await settle(); await finish(); // r1.noorlink -> r2.noorlink: a different name
      expect(opts).toEqual([{ carry: false, keepView: false }, { carry: true, keepView: true }]);
      setCurrent({ root: new THREE.Group(), report: { format: "noorlink", fileName: "r2.noorlink" } }); // a file opened from disk
      status(3); await settle();
      c.loadNow(); await settle(); await finish();
      expect(opts.at(-1)).toEqual({ carry: false, keepView: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it("start errors and refused frames are shown in the UI language, not the server's English (review S7)", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    vi.doMock("@tauri-apps/api/core", () => ({ invoke: async () => { throw new Error("noFreePort: no free port for the live link (47960..47969)"); } }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { LinkController } = await import("../src/link/controller");
      const { STOPPED } = await import("../src/link/client");
      const { pluginErrorText } = await import("../src/link/ui");
      const { en } = await import("../src/i18n/en");
      const { ar } = await import("../src/i18n/ar");
      const host = { importLinked: vi.fn(), busy: () => false, model: () => null, north: () => 0, setNorth() {}, changed() {} };
      const c = new LinkController(host, undefined, false);
      await c.start();
      expect(c.error).toBe(en.link.noFreePort);
      const s = { ...STOPPED, running: true, app: "Rhino 8", lastError: "object 9f: 5000 material runs", lastErrorCode: "badFrame" };
      expect(pluginErrorText(s)).toBe(en.link.errBadFrame.replace("{app}", "Rhino 8"));
      expect(pluginErrorText({ ...s, lastErrorCode: "tooBig" })).toContain("1.5 GB");
      expect(pluginErrorText({ ...s, lastErrorCode: "internal" })).toBe("Noor could not use the last update from Rhino 8.");
      expect(pluginErrorText({ ...s, lastError: null, lastErrorCode: null })).toBeNull();
      // The Arabic table has every one of these, with the same placeholders, and none says the plugin always resends.
      for (const k of ["errBadFrame", "errVersion", "errTooBig", "errOther", "noFreePort", "startFailed", "noDiscovery", "heldAnalysis", "heldLarge", "auto"] as const) {
        expect(ar.link[k].length).toBeGreaterThan(5);
        expect(ar.link[k].match(/\{\w+\}/g)?.sort()).toEqual(en.link[k].match(/\{\w+\}/g)?.sort());
      }
      expect(ar.link.counts).toBe("العناصر: {objects} · المثلثات: {triangles}");
    } finally {
      vi.doUnmock("@tauri-apps/api/core");
      vi.restoreAllMocks();
    }
  });
});
