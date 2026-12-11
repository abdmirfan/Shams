// The 3D editor's pointer math without a browser: a camera above the block, pointer events
// made at the projected screen position of a block or handle, and the resulting edits.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { MassEditor, type EditorHost } from "../src/architect/massing/editor";
import { addBlock } from "../src/architect/massing/ops";
import { emptyModel, heightOf, type MassingModel } from "../src/architect/massing/model";
import { blockFaces } from "../src/architect/massing/mesh";

const W = 1000, H = 800;
let saved: unknown;
beforeAll(() => {
  saved = (globalThis as any).window;
  (globalThis as any).window = new EventTarget();
});
afterAll(() => { (globalThis as any).window = saved; });

function rig(model: MassingModel, offset: [number, number, number] = [0, 0, 0], from = new THREE.Vector3(0, -60, 80)) {
  const dom = { getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }), style: {} as Record<string, string> };
  const camera = new THREE.PerspectiveCamera(45, W / H, 0.1, 2000);
  camera.up.set(0, 0, 1);
  camera.position.copy(from).add(new THREE.Vector3(...offset));
  camera.lookAt(new THREE.Vector3(...offset));
  camera.updateMatrixWorld(true);
  const vp = { overlayRoot: new THREE.Group(), renderer: { domElement: dom }, camera, invalidateShadows() {}, requestRender() {} };
  let m = model;
  let sel: number | null = null;
  const log: string[] = [];
  const host: EditorHost = {
    model: () => m,
    selected: () => sel,
    select: (id) => { sel = id; ed.sync(); log.push(`select ${id}`); },
    preview: (x) => { m = x; ed.sync(); },
    commit: (x) => { m = x; log.push("commit"); },
    remove: (id) => log.push(`remove ${id}`),
    undo: () => log.push("undo"),
    redo: () => log.push("redo"),
    offset: () => offset,
  };
  const ed = new MassEditor(vp as never, host);
  ed.setActive(true);
  const screen = (p: THREE.Vector3) => {
    const v = p.clone().add(new THREE.Vector3(...offset)).project(camera);
    return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
  };
  const ev = (x: number, y: number, extra: Record<string, unknown> = {}) =>
    ({ button: 0, clientX: x, clientY: y, target: dom, altKey: false, stopPropagation() {}, preventDefault() {}, ...extra }) as unknown as PointerEvent;
  const e = ed as any;
  const drag = (from: { x: number; y: number }, to: { x: number; y: number }, steps = 10, alt = false) => {
    e.onDown(ev(from.x, from.y));
    for (let k = 1; k <= steps; k++) e.onMove(ev(from.x + ((to.x - from.x) * k) / steps, from.y + ((to.y - from.y) * k) / steps, { altKey: alt }));
    e.onUp(ev(to.x, to.y));
  };
  // Gumball pick volumes (they carry userData.handle), and a point of one in massing coordinates.
  const handles = () => {
    const out: THREE.Mesh[] = [];
    ((ed as any).handles as THREE.Group).traverse((o) => { if (o.userData.handle) out.push(o as THREE.Mesh); });
    return out;
  };
  const find = (kind: string, axis?: string) => handles().find((x) => x.userData.handle.kind === kind && (axis == null || x.userData.handle.axis === axis))!;
  const at = (o: THREE.Object3D, local = new THREE.Vector3()) => o.localToWorld(local.clone()).sub(new THREE.Vector3(...offset));
  return { ed, host, log, screen, drag, ev, get model() { return m; }, select: (id: number) => host.select(id), handles, find, at };
}

describe("massing editor pointer math", () => {
  const start = addBlock(emptyModel(), { x: 0, y: 0, w: 12, d: 8, floors: 3 }).model;

  for (const offset of [[0, 0, 0], [37.5, -12, 0]] as [number, number, number][]) {
    it(`dragging a block moves it on the ground with 0.5 m steps (offset ${offset})`, () => {
      const r = rig(start, offset);
      const roof = new THREE.Vector3(0, 0, heightOf(start.blocks[0]));
      const a = r.screen(roof);
      const b = r.screen(roof.clone().add(new THREE.Vector3(7.3, 4.1, 0)));
      r.drag(a, b);
      expect(r.log).toEqual(["select 1", "commit"]);
      const blk = r.model.blocks[0];
      expect(blk.x).toBe(7.5);
      expect(blk.y).toBe(4);
      expect(blk.w).toBe(12);
    });
  }

  it("gumball: red arrow moves along the block's own x only, in 0.5 m steps", () => {
    const turned = addBlock(emptyModel(), { x: 0, y: 0, w: 12, d: 8, floors: 3, rot: 30 }).model;
    const r = rig(turned, [0, 0, 0], new THREE.Vector3(0, -1, 120));
    r.select(1);
    const p = r.at(r.find("move", "x"));
    const u = new THREE.Vector3(Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0);
    const side = new THREE.Vector3(-u.y, u.x, 0);
    r.drag(r.screen(p), r.screen(p.clone().addScaledVector(u, 5.2).addScaledVector(side, 3)));
    const b = r.model.blocks[0];
    expect(b.x).toBeCloseTo(5 * u.x, 2);
    expect(b.y).toBeCloseTo(5 * u.y, 2);
    expect(b.w).toBe(12);
    expect(b.rot).toBe(30);
  });

  it("gumball: green cube scales the depth about the centre; Shift moves only the +y face", () => {
    const r = rig(start, [0, 0, 0], new THREE.Vector3(0, -1, 120));
    r.select(1);
    const p = r.at(r.find("scale", "y"));
    r.drag(r.screen(p), r.screen(p.clone().add(new THREE.Vector3(0, 3, 0))));
    expect(r.model.blocks[0].d).toBe(14);
    expect(r.model.blocks[0].y).toBe(0);
    const r2 = rig(start, [0, 0, 0], new THREE.Vector3(0, -1, 120));
    r2.select(1);
    const e = r2.ed as any;
    const a = r2.screen(r2.at(r2.find("scale", "y"))), b = r2.screen(r2.at(r2.find("scale", "y")).add(new THREE.Vector3(0, 3, 0)));
    e.onDown(r2.ev(a.x, a.y));
    e.onMove(r2.ev(b.x, b.y, { shiftKey: true }));
    e.onUp(r2.ev(b.x, b.y));
    expect(r2.model.blocks[0].d).toBe(11);
    expect(r2.model.blocks[0].y).toBe(1.5);
  });

  it("gumball: blue cube changes whole floors; blue arrow raises the base, never below the ground", () => {
    const r = rig(start, [0, 0, 0], new THREE.Vector3(0, -80, 20));
    r.select(1);
    const p = r.at(r.find("scale", "z"));
    r.drag(r.screen(p), r.screen(p.clone().add(new THREE.Vector3(0, 0, 6.6))));
    expect(r.model.blocks[0].floors).toBe(5); // 9.6 m + 6.6 m = 16.2 m = 5.06 floors of 3.2 m
    expect(r.model.blocks[0].base).toBe(0);
    const r2 = rig(start, [0, 0, 0], new THREE.Vector3(0, -80, 20));
    r2.select(1);
    const q = r2.at(r2.find("move", "z"));
    r2.drag(r2.screen(q), r2.screen(q.clone().add(new THREE.Vector3(0, 0, 4.2))));
    expect(r2.model.blocks[0].base).toBe(4);
    expect(r2.model.blocks[0].floors).toBe(3);
    const q2 = r2.at(r2.find("move", "z"));
    r2.drag(r2.screen(q2), r2.screen(q2.clone().add(new THREE.Vector3(0, 0, -9))));
    expect(r2.model.blocks[0].base).toBe(0);
  });

  it("gumball: the blue arc turns the block in 5 degree steps; Alt turns freely", () => {
    const onArc = (r: ReturnType<typeof rig>) => {
      const arc = r.find("rotate");
      const R = ((arc as THREE.Mesh).geometry as THREE.TorusGeometry).parameters.radius;
      return r.at(arc, new THREE.Vector3(R * Math.cos(Math.PI / 6), R * Math.sin(Math.PI / 6), 0)); // 30 deg + the arc's 15 deg turn
    };
    const r = rig(start, [0, 0, 0], new THREE.Vector3(0, -1, 120));
    r.select(1);
    const p = onArc(r);
    const a0 = Math.atan2(p.y, p.x);
    const rad = Math.hypot(p.x, p.y);
    const to = new THREE.Vector3(rad * Math.cos(a0 + (32 * Math.PI) / 180), rad * Math.sin(a0 + (32 * Math.PI) / 180), p.z);
    r.drag(r.screen(p), r.screen(to));
    expect(r.model.blocks[0].rot).toBe(30);
    const r2 = rig(start, [0, 0, 0], new THREE.Vector3(0, -1, 120));
    r2.select(1);
    r2.drag(r2.screen(onArc(r2)), r2.screen(to), 10, true);
    expect(Math.abs(r2.model.blocks[0].rot - 32)).toBeLessThan(1.5);
  });

  it("gumball: red, green and blue parts; the part under the pointer lights yellow", () => {
    const r = rig(start, [37.5, -12, 0], new THREE.Vector3(0, -1, 120));
    r.select(1);
    expect(r.handles().map((h) => `${h.userData.handle.kind}-${h.userData.handle.axis ?? ""}`).sort()).toEqual(["move-x", "move-y", "move-z", "rotate-", "scale-x", "scale-y", "scale-z"]);
    const parts = (r.ed as any).parts as Map<string, { mat: THREE.MeshBasicMaterial; meshes: THREE.Mesh[] }>;
    const hex = (k: string) => (parts.get(k)!.meshes[0].material as THREE.MeshBasicMaterial).color.getHex();
    expect([hex("move-x"), hex("move-y"), hex("move-z")]).toEqual([0xe0352b, 0x2fae3a, 0x2f6fe1]);
    const s = r.screen(r.at(r.find("move", "x")));
    (r.ed as any).onHover(r.ev(s.x, s.y));
    expect(hex("move-x")).toBe(0xffd21f);
    expect(hex("move-y")).toBe(0x2fae3a);
    (r.ed as any).onHover(r.ev(5, 5));
    expect(hex("move-x")).toBe(0xe0352b);
  });

  it("a click on empty ground deselects; keys reach the host", () => {
    const r = rig(start);
    r.select(1);
    const e = r.ed as any;
    e.onDown(r.ev(5, 5));
    e.onUp(r.ev(6, 5));
    expect(r.log.at(-1)).toBe("select null");
    r.select(1);
    const key = (k: string, code: string, mods: Record<string, unknown> = {}) => e.onKey({ key: k, code, target: null, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault() {}, ...mods });
    key("Delete", "Delete");
    key("z", "KeyZ", { ctrlKey: true });
    key("y", "KeyY", { ctrlKey: true });
    key("Z", "KeyZ", { ctrlKey: true, shiftKey: true });
    expect(r.log.slice(-4)).toEqual(["remove 1", "undo", "redo", "redo"]);
    // Arabic layout: e.key is the Arabic letter on that key, e.code is still KeyZ / KeyY (review S7).
    key("ئ", "KeyZ", { ctrlKey: true });
    key("غ", "KeyY", { ctrlKey: true });
    expect(r.log.slice(-2)).toEqual(["undo", "redo"]);
    // Delete on a focused button or inside a modal dialog is not the editor's.
    const n = r.log.length;
    const el = (closest: string | null, tagName = "DIV") => ({ tagName, isContentEditable: false, closest: (q: string) => (closest && q.includes(closest) ? {} : null) });
    key("Delete", "Delete", { target: el("button", "BUTTON") });
    key("Delete", "Delete", { target: el("[aria-modal='true']") });
    key("Delete", "Delete", { target: el(null, "INPUT") });
    expect(r.log.length).toBe(n);
    key("Delete", "Delete", { target: el(null) });
    expect(r.log.at(-1)).toBe("remove 1");
  });

  it("sync rebuilds only the blocks that changed; a drag rebuilds the dragged block (400 blocks)", () => {
    let m = start;
    for (let i = 1; i < 400; i++) m = addBlock(m, { x: (i % 20) * 20, y: Math.floor(i / 20) * 20, w: 10, d: 10, floors: 2 }).model;
    expect(m.blocks.length).toBe(400);
    const r = rig(m);
    expect(r.ed.lastBuilt).toBe(400);
    r.ed.sync();
    expect(r.ed.lastBuilt).toBe(0);
    r.select(1); // selection changes block 1 only
    expect(r.ed.lastBuilt).toBe(1);
    const t0 = performance.now();
    const a = r.screen(new THREE.Vector3(4, 2, heightOf(start.blocks[0]))); // on the roof, off the top handle
    r.drag(a, { x: a.x + 40, y: a.y }, 20);
    const ms = (performance.now() - t0) / 20;
    expect(r.ed.lastBuilt).toBeLessThanOrEqual(1);
    expect(r.model.blocks[0].x).not.toBe(0);
    // Generous bound for CI; measured well under 1 ms per move on a laptop.
    expect(ms).toBeLessThan(50);
  });

  it("passive: drawn without handles while another tool is open", () => {
    const r = rig(start);
    r.select(1);
    expect(r.handles().length).toBeGreaterThan(0);
    r.ed.setActive(false);
    const g = (r.ed as any).blocksGroup as THREE.Group;
    expect(g.children.length).toBe(0);
    r.ed.setPassive(true);
    expect(g.children.length).toBe(2);
    expect(r.handles().length).toBe(0);
    expect(r.ed.group.visible).toBe(true);
    r.ed.setPassive(false);
    expect(r.ed.group.visible).toBe(false);
  });

  it("draws one mesh and one edge set per block, closed and casting shadows", () => {
    const two = addBlock(start, { x: 30, role: "context" }).model;
    const r = rig(two);
    const g = (r.ed as any).blocksGroup as THREE.Group;
    const meshes = g.children.filter((c) => (c as THREE.Mesh).isMesh && !(c as THREE.LineSegments).isLineSegments) as THREE.Mesh[];
    expect(meshes.length).toBe(2);
    expect(meshes.every((m) => m.castShadow && m.receiveShadow)).toBe(true);
    r.ed.dispose();
    expect(g.children.length).toBe(0);
  });
});
