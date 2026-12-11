// The 3D editor's pointer math without a browser: a camera above the block, pointer events
// made at the projected screen position of a block or handle, and the resulting edits.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { MassEditor, type EditorHost } from "../src/architect/massing/editor";
import { axisParam, worldPerPixel, ARROW_PX, type GPart } from "../src/architect/massing/gumball";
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
  const drag = (from: { x: number; y: number }, to: { x: number; y: number }, steps = 10, alt = false, shift = false) => {
    e.onDown(ev(from.x, from.y));
    for (let k = 1; k <= steps; k++) e.onMove(ev(from.x + ((to.x - from.x) * k) / steps, from.y + ((to.y - from.y) * k) / steps, { altKey: alt, shiftKey: shift }));
    e.onUp(ev(to.x, to.y));
  };
  /** Screen point of a gumball part (world anchor, offset already in it). */
  const at = (part: GPart) => {
    const v = ed.gumball.anchor(part, camera).project(camera);
    return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
  };
  /** Screen point of an anchor moved by d (massing coordinates). */
  const atPlus = (part: GPart, d: THREE.Vector3) => {
    const v = ed.gumball.anchor(part, camera).add(d).project(camera);
    return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
  };
  return { ed, host, log, screen, drag, ev, at, atPlus, camera, get model() { return m; }, select: (id: number) => host.select(id), handles: () => (ed.gumball.group.visible ? ed.gumball.targets : []) };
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

  const P = (kind: GPart["kind"], axis: GPart["axis"], sign: 1 | -1 = 1): GPart => ({ kind, axis, sign });

  it("gumball: a scale box scales about the centre by default (both faces move), as Rhino", () => {
    const r = rig(start);
    r.select(1);
    r.drag(r.at(P("scale", "x")), r.atPlus(P("scale", "x"), new THREE.Vector3(2.6, 0, 0)));
    let b = r.model.blocks[0];
    expect(b.w).toBe(17); // 12 + 2 x 2.6 = 17.2, in 0.5 m steps
    expect(b.x).toBe(0); // the centre stays
    expect(r.log.filter((x) => x === "commit").length).toBe(1);
    const r2 = rig(start);
    r2.select(1);
    r2.drag(r2.at(P("scale", "y", -1)), r2.atPlus(P("scale", "y", -1), new THREE.Vector3(0, 1.5, 0))); // inward
    b = r2.model.blocks[0];
    expect(b.d).toBe(5);
    expect(b.y).toBe(0);
  });

  it("gumball: Shift + a scale box moves that face only; the opposite face stays (+x and -y)", () => {
    const r = rig(start);
    r.select(1);
    r.drag(r.at(P("scale", "x")), r.atPlus(P("scale", "x"), new THREE.Vector3(5, 0, 0)), 10, false, true);
    let b = r.model.blocks[0];
    expect(b.w).toBe(17);
    expect(blockFaces(b).find((f) => f.kind === "-x")!.quad[0]).toBeCloseTo(-6, 6);
    const r2 = rig(start);
    r2.select(1);
    r2.drag(r2.at(P("scale", "y", -1)), r2.atPlus(P("scale", "y", -1), new THREE.Vector3(0, -3.2, 0)), 10, false, true);
    b = r2.model.blocks[0];
    expect(b.d).toBe(11); // 8 + 3 (0.5 m steps)
    expect(b.y + b.d / 2).toBeCloseTo(4, 6); // the +y face stays
    expect(r2.log.filter((x) => x === "commit").length).toBe(1); // one undo step
  });

  it("gumball: the blue box sets whole floors; the blue arrow raises the base in 0.5 m steps", () => {
    const r = rig(start, [0, 0, 0], new THREE.Vector3(0, -80, 20));
    r.select(1);
    r.drag(r.at(P("scale", "z")), r.atPlus(P("scale", "z"), new THREE.Vector3(0, 0, 6.6)));
    expect(r.model.blocks[0].floors).toBe(5); // 9.6 m + 6.6 m = 16.2 m = 5.06 floors of 3.2 m
    expect(r.model.blocks[0].base).toBe(0);
    const r2 = rig(start, [0, 0, 0], new THREE.Vector3(0, -80, 20));
    r2.select(1);
    r2.drag(r2.at(P("move", "z")), r2.atPlus(P("move", "z"), new THREE.Vector3(0, 0, 4.2)));
    expect(r2.model.blocks[0].base).toBe(4);
    expect(r2.model.blocks[0].floors).toBe(3);
    // Never below the ground.
    r2.drag(r2.at(P("move", "z")), r2.atPlus(P("move", "z"), new THREE.Vector3(0, 0, -30)));
    expect(r2.model.blocks[0].base).toBe(0);
  });

  it("gumball: arrows move along the block's own axes (rotated block), 0.5 m steps, Alt free", () => {
    const rot = addBlock(emptyModel(), { x: 0, y: 0, w: 12, d: 8, floors: 3, rot: 30 }).model;
    const r = rig(rot, [0, 0, 0], new THREE.Vector3(0, -1, 120));
    r.select(1);
    const ux = new THREE.Vector3(Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0);
    r.drag(r.at(P("move", "x")), r.atPlus(P("move", "x"), ux.clone().multiplyScalar(7.3)));
    const b = r.model.blocks[0];
    expect(Math.hypot(b.x, b.y)).toBeCloseTo(7.5, 3); // positions are kept to the millimetre
    expect(Math.atan2(b.y, b.x)).toBeCloseTo(Math.PI / 6, 3); // along the block's x, not the world's
    expect(b.rot).toBe(30);
    const r2 = rig(rot, [0, 0, 0], new THREE.Vector3(0, -1, 120));
    r2.select(1);
    r2.drag(r2.at(P("move", "y")), r2.atPlus(P("move", "y"), new THREE.Vector3(-Math.sin(Math.PI / 6), Math.cos(Math.PI / 6), 0).multiplyScalar(2.3)), 10, true);
    expect(Math.hypot(r2.model.blocks[0].x, r2.model.blocks[0].y)).toBeCloseTo(2.3, 1);
  });

  it("gumball: the ring turns the block in 5 degree steps; Alt turns freely; never tilts", () => {
    const r = rig(start, [0, 0, 0], new THREE.Vector3(0, -1, 120));
    r.select(1);
    const p = r.ed.gumball.anchor(P("rotate", "z"), r.camera);
    const a0 = Math.atan2(p.y, p.x), rad = Math.hypot(p.x, p.y);
    const to = new THREE.Vector3(rad * Math.cos(a0 + (32 * Math.PI) / 180), rad * Math.sin(a0 + (32 * Math.PI) / 180), p.z);
    r.drag(r.at(P("rotate", "z")), r.screen(to));
    expect(r.model.blocks[0].rot).toBe(30);
    const r2 = rig(start, [0, 0, 0], new THREE.Vector3(0, -1, 120));
    r2.select(1);
    r2.drag(r2.at(P("rotate", "z")), r2.screen(to), 10, true);
    expect(Math.abs(r2.model.blocks[0].rot - 32)).toBeLessThan(1.5);
  });

  it("gumball: aligned to the block, constant size on screen, hover highlight", () => {
    const rot = addBlock(emptyModel(), { x: 3, y: 2, w: 12, d: 8, floors: 3, rot: 40 }).model;
    for (const dist of [60, 240]) {
      const r = rig(rot, [5, 5, 0], new THREE.Vector3(0, -dist * 0.6, dist * 0.8));
      r.select(1);
      const g = r.ed.gumball;
      g.fit(r.camera);
      expect(g.group.rotation.z).toBeCloseTo((40 * Math.PI) / 180, 9);
      expect(g.group.position.toArray()).toEqual([3, 2, 0]);
      // Arrow length on screen: ARROW_PX pixels whatever the distance.
      const o = r.at(P("scale", "x")); // 0.5 along x
      const tip = r.at(P("move", "x")); // 0.85 along x
      const px = Math.hypot(tip.x - o.x, tip.y - o.y) / 0.35;
      expect(px).toBeGreaterThan(ARROW_PX * 0.6);
      expect(px).toBeLessThan(ARROW_PX * 1.2);
      expect(g.group.scale.x).toBeCloseTo(worldPerPixel(r.camera, g.group.getWorldPosition(new THREE.Vector3()), H) * ARROW_PX, 9);
      // Hover: the part under the pointer turns yellow, and back.
      const e = r.ed as any;
      const pt = r.at(P("move", "y"));
      e.onHover(r.ev(pt.x, pt.y));
      expect(g.hoveredKey).toBe("move+y");
      e.onHover(r.ev(5, 5));
      expect(g.hoveredKey).toBeNull();
    }
  });

  it("axisParam: the closest point on an axis to a ray", () => {
    const ray = new THREE.Ray(new THREE.Vector3(3, -10, 5), new THREE.Vector3(0, 1, 0));
    expect(axisParam(ray, new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0))).toBeCloseTo(3, 9);
    expect(axisParam(ray, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0))).toBeNull(); // along the axis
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
    // Delete inside a modal dialog or a field is not the editor's.
    const n = r.log.length;
    const el = (closest: string | null, tagName = "DIV") => ({ tagName, isContentEditable: false, closest: (q: string) => (closest && q.includes(closest) ? {} : null) });
    key("Delete", "Delete", { target: el("[aria-modal='true']") });
    key("Delete", "Delete", { target: el(null, "INPUT") });
    expect(r.log.length).toBe(n);
    key("Delete", "Delete", { target: el(null) });
    expect(r.log.at(-1)).toBe("remove 1");
    // A focused button (a view button just clicked) does pass Delete on (laptop round 3).
    const m = r.log.length;
    key("Delete", "Delete", { target: el(null, "BUTTON") });
    expect(r.log.length).toBe(m + 1);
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
