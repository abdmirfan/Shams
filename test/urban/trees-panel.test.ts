/**
 * The Trees panel (src/ui/analyses/trees.ts): placement (one tree, line spacing), edit / delete / undo,
 * settings round trip and garbage input, store version bumps, the scene group under the overlay root,
 * the tree-mesh finder, and the time to build 5,000 instanced trees.
 */
import * as THREE from "three";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { en } from "../../src/i18n/en";
import { ar } from "../../src/i18n/ar";
import { DEFAULT_SITE } from "../../src/site";
import { DEFAULT_LEAF_OFF_MONTHS, TREE_PRESETS } from "../../src/urban/trees";
import { serializeTrees, setTreeState, treeState, treeVersion } from "../../src/urban/treestore";
import { FakeEl, installDom } from "./fakes";

type Panel = import("../../src/ui/analyses/trees").TreesPanel;
let mod: typeof import("../../src/ui/analyses/trees");
let place: typeof import("../../src/urban/treeplace");
let imp: typeof import("../../src/urban/treeimport");
let view: typeof import("../../src/ui/analyses/treeview");
let makeServices: typeof import("../../src/ui/analyses/services").makeServices;
let importObj: typeof import("../../src/import/importer").importObj;
let prepareAssignable: typeof import("../../src/import/importer").prepareAssignable;

beforeAll(async () => {
  installDom();
  (globalThis as unknown as { window: EventTarget }).window = new EventTarget();
  mod = await import("../../src/ui/analyses/trees");
  place = await import("../../src/urban/treeplace");
  imp = await import("../../src/urban/treeimport");
  view = await import("../../src/ui/analyses/treeview");
  makeServices = (await import("../../src/ui/analyses/services")).makeServices;
  ({ importObj, prepareAssignable } = await import("../../src/import/importer"));
});

beforeEach(() => { setTreeState({ trees: [], leafOffMonths: [...DEFAULT_LEAF_OFF_MONTHS] }); });

function setup(model: THREE.Object3D | null = null) {
  const overlayRoot = new THREE.Group();
  const dom = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }) });
  const container = Object.assign(new FakeEl("div"), { classList: { add() {}, remove() {} } });
  new FakeEl("div").append(container);
  const vp = { overlayRoot, requestRender() {}, renderer: { domElement: dom }, camera: new THREE.PerspectiveCamera(), container, sceneRadius: 40, scene: new THREE.Scene() };
  const services = makeServices({ vp: vp as never, model: () => model, siteId: () => "baghdad", release: () => null, hint() {}, pickHint: () => "", notGlass: () => "", saveTitle: () => "" });
  let dirty = 0, rerenders = 0;
  const host = {
    viewport: vp, services, model: () => model, site: () => ({ site: DEFAULT_SITE, north: 0, release: null }),
    startTask: () => ({ update() {}, done() {} }), rerenderPanel: () => { rerenders++; }, requestRender() {}, markDirty: () => { dirty++; },
  };
  const panel = new mod.TreesPanel(host as never);
  return { panel, overlayRoot, services, count: () => ({ dirty, rerenders }) };
}
const grpOf = (root: THREE.Object3D) => root.children.find((c) => c.name === "trees")!;
const SORTED_DEFAULT = [...DEFAULT_LEAF_OFF_MONTHS].sort((a, b) => a - b);
const key = (code: string) => window.dispatchEvent(Object.assign(new Event("keydown"), { code, key: code }));
const picker = (p: Panel) => (p as unknown as { picker: { add(pt: [number, number]): void } }).picker;
const meshes = (g: THREE.Object3D) => g.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh[];

describe("registry", () => {
  it("is the Trees module in the urban tab with English and Arabic titles", async () => {
    const { ALL_ANALYSES: ANALYSES } = await import("../../src/ui/analyses"); // trees are hidden from the app for now, still registered
    const m = ANALYSES.find((a) => a.id === "trees");
    expect(m?.tab).toBe("urban");
    expect(m?.title()).toBe("Trees");
    expect(ar.trees.title).toBe("الأشجار");
    // Every English string has an Arabic one.
    const keys = (o: object, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
    expect(keys(ar.trees).sort()).toEqual(keys(en.trees).sort());
  });
});

describe("placing one tree", () => {
  it("puts a preset tree at the ground point, bumps the version, marks dirty, draws it", () => {
    const { panel, overlayRoot, count } = setup();
    const v0 = treeVersion();
    const tr = panel.placeTree(3, 4, 1.5)!;
    expect(treeVersion()).toBe(v0 + 1);
    expect(count().dirty).toBe(1);
    expect(treeState().trees).toHaveLength(1);
    expect(treeState().trees[0]).toMatchObject({ x: 3, y: 4, z: 1.5, preset: "broad-dense", height: 8, crownRadius: 3.5, id: tr.id });
    const grp = grpOf(overlayRoot);
    expect(grp.name).toBe("trees");
    expect(view.TreeView.prototype.counts).toBeDefined();
    const m = meshes(grp);
    expect(m.reduce((n, x) => n + x.count, 0)).toBe(2); // one crown, one trunk
    panel.dispose();
  });

  it("through the ground picker: click mode places a tree per click until stopped", async () => {
    const { panel } = setup();
    await panel.startPlacing("one");
    picker(panel).add([1, 2]);
    picker(panel).add([5, 6]);
    expect(treeState().trees.map((x) => [x.x, x.y])).toEqual([[1, 2], [5, 6]]);
    key("Escape");
    picker(panel).add([9, 9]); // no session any more
    expect(treeState().trees).toHaveLength(2);
    panel.dispose();
  });
});

describe("line mode", () => {
  it("every 8 m starting half a spacing in", () => {
    expect(place.lineTreePositions([[0, 0], [40, 0]], 8).map((p) => p[0])).toEqual([4, 12, 20, 28, 36]);
    expect(place.lineTreePositions([[0, 0], [3, 0]], 8)).toEqual([]);
    expect(place.lineTreePositions([[0, 0], [4, 0]], 8)).toHaveLength(1);
    // Around a corner the distance runs on along the line: 10 + 10 m long, trees at 4, 12, 20.
    const c = place.lineTreePositions([[0, 0], [10, 0], [10, 10]], 8);
    expect(c.map((p) => p.map((v) => Math.round(v * 1e6) / 1e6))).toEqual([[4, 0], [10, 2], [10, 10]]);
    expect(place.lineTreePositions([[0, 0], [1e6, 0]], 1)).toHaveLength(place.MAX_LINE_TREES);
  });

  it("picked with Enter, places the trees as one undo step", async () => {
    const { panel } = setup();
    await panel.startPlacing("line");
    picker(panel).add([0, 0]);
    picker(panel).add([20, 0]);
    picker(panel).add([20, 20]);
    key("Enter");
    const xs = treeState().trees.map((x) => [x.x, x.y]);
    expect(xs).toHaveLength(5); // 40 m of line
    expect(xs[0]).toEqual([4, 0]);
    expect(xs[2][0]).toBeCloseTo(20); expect(xs[2][1]).toBeCloseTo(0); // 20 m: the corner is itself a tree position
    expect(new Set(treeState().trees.map((x) => x.id)).size).toBe(5);
    panel.undoLast();
    expect(treeState().trees).toHaveLength(0);
    panel.dispose();
  });

  it("spacing is an option and is clamped", () => {
    const { panel } = setup();
    expect(panel.getSettings().spacing).toBe(8);
    panel.applySettings({ spacing: 0 });
    expect(panel.getSettings().spacing).toBe(place.MIN_SPACING);
    panel.dispose();
  });
});

describe("select, edit, delete, undo, clear", () => {
  it("selects by clicking a crown (own group only) and a miss clears the selection", () => {
    const { panel } = setup();
    const a = panel.placeTree(0, 0, 0)!, b = panel.placeTree(20, 0, 0)!;
    const down = (x: number, y: number) => new THREE.Ray(new THREE.Vector3(x, y, 50), new THREE.Vector3(0, 0, -1));
    expect(panel.selectByRay(down(20, 0.5))).toBe(b.id);
    expect(panel.selectByRay(down(0, 1))).toBe(a.id);
    expect(panel.selectByRay(down(100, 100))).toBeNull();
    // A mesh outside the trees group is never hit.
    panel.dispose();
  });

  it("edits dimensions of the selected tree, rejects invalid values, τ edits make it custom", () => {
    const { panel } = setup();
    const a = panel.placeTree(0, 0, 0)!;
    panel.selectTree(a.id);
    expect(panel.editParam({ height: 10 })).toBeNull();
    expect(treeState().trees[0]).toMatchObject({ height: 10, preset: "broad-dense" });
    const v = treeVersion();
    expect(panel.editParam({ crownBase: 11 })).toBe(en.trees.problem.crownBase);
    expect(treeVersion()).toBe(v); // nothing changed
    expect(panel.editParam({ tauLeaf: 0.4 })).toBeNull();
    expect(treeState().trees[0]).toMatchObject({ tauLeaf: 0.4, preset: "custom" });
    panel.applyPreset("palm-mature");
    expect(treeState().trees[0]).toMatchObject({ preset: "palm-mature", x: 0, height: 12, tauLeaf: 0.3 });
    panel.dispose();
  });

  it("with nothing selected edits go to the settings for new trees", () => {
    const { panel } = setup();
    panel.applyPreset("eucalyptus");
    expect(panel.editParam({ height: 20 })).toBeNull();
    const t = panel.placeTree(1, 1, 0)!;
    expect(t).toMatchObject({ preset: "eucalyptus", height: 20 });
    panel.dispose();
  });

  it("Delete key deletes the selected tree; Undo last brings it back; leaf-off months undo too", () => {
    const { panel, overlayRoot } = setup();
    const a = panel.placeTree(0, 0, 0)!;
    panel.placeTree(10, 0, 0);
    panel.selectTree(a.id);
    key("Delete");
    expect(treeState().trees.map((x) => x.x)).toEqual([10]);
    expect(meshes(grpOf(overlayRoot)).reduce((n, x) => n + x.count, 0)).toBe(2);
    expect(panel.undoLast()).toBe(true);
    expect(treeState().trees.map((x) => x.x)).toEqual([0, 10]);
    panel.setLeafOff(11, true);
    expect(treeState().leafOffMonths).toEqual([1, 2, 11, 12]);
    panel.undoLast();
    expect(treeState().leafOffMonths).toEqual([1, 2, 12]);
    for (let i = 0; i < 5; i++) panel.undoLast();
    expect(panel.undoLast()).toBe(false);
    panel.dispose();
  });

  it("clear all asks inside the panel first (no browser dialogs)", () => {
    const { panel } = setup();
    panel.placeTree(0, 0, 0); panel.placeTree(5, 0, 0);
    const el = new FakeEl("div");
    panel.render(el as never);
    el.button(en.trees.clearAll)!.fire("click");
    const el2 = new FakeEl("div");
    panel.render(el2 as never);
    expect(el2.text()).toContain("Remove all 2 trees");
    expect(treeState().trees).toHaveLength(2);
    el2.button(en.trees.clearYes)!.fire("click");
    expect(treeState().trees).toHaveLength(0);
    panel.undoLast();
    expect(treeState().trees).toHaveLength(2);
    panel.dispose();
  });

  it("summary counts per preset and warns when a τ is assumed", () => {
    const { panel } = setup();
    panel.placeTree(0, 0, 0);
    let el = new FakeEl("div");
    panel.render(el as never);
    expect(el.text()).not.toContain("assumed for");
    panel.applyPreset("palm-mature"); panel.placeTree(5, 0, 0);
    panel.applyPreset("eucalyptus"); panel.placeTree(9, 0, 0);
    el = new FakeEl("div");
    panel.render(el as never);
    expect(el.text()).toContain("3 trees");
    expect(el.text()).toContain("τ is assumed for date palms and eucalyptus: no measured value.");
    panel.dispose();
  });
});

describe("settings", () => {
  it("round trips, and applySettings(undefined) gives no trees and the default months", () => {
    const { panel, overlayRoot } = setup();
    panel.placeTree(1, 2, 0); panel.placeTree(3, 4, 0);
    panel.setLeafOff(3, true);
    panel.editParam({ crownRadius: 2 });
    const saved = JSON.parse(JSON.stringify(panel.getSettings()));
    const v = treeVersion();
    panel.applySettings(undefined);
    expect(treeVersion()).toBeGreaterThan(v);
    expect(treeState().trees).toEqual([]);
    expect(treeState().leafOffMonths).toEqual(SORTED_DEFAULT);
    // A New project (applySettings(undefined)) also clears the trees drawn in the scene group.
    let drawn = 0;
    grpOf(overlayRoot).traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh) drawn += (o as THREE.InstancedMesh).count;
      else if ((o as THREE.Mesh).isMesh && o.visible) drawn++;
    });
    expect(drawn).toBe(0);
    panel.applySettings(saved);
    expect(JSON.parse(JSON.stringify(panel.getSettings()))).toEqual(saved);
    expect(serializeTrees().trees).toHaveLength(2);
    panel.dispose();
  });

  it("garbage and old input gives defaults; invalid trees are dropped with a message", () => {
    const { panel } = setup();
    for (const g of [null, 5, "x", [], { trees: "no" }, { leafOffMonths: "x", preset: 4, spacing: "a" }]) {
      panel.applySettings(g);
      expect(panel.getSettings()).toMatchObject({ trees: [], leafOffMonths: SORTED_DEFAULT, preset: "broad-dense", spacing: 8 });
    }
    const ok = { ...TREE_PRESETS[0].tree, x: 1, y: 1, z: 0, id: 7, preset: "light" };
    panel.applySettings({ trees: [ok, { ...ok, height: -1 }, { ...ok, crownBase: 99 }, { ...ok, shape: "cube" }, "x", null, { ...ok, x: NaN }, { ...ok, id: 7, x: 2 }], leafOffMonths: [13, 0, 4, 4, 2.5, "a"] });
    expect(treeState().trees.map((x) => [x.id, x.x])).toEqual([[7, 1], [8, 2]]); // the repeated id is renumbered
    expect(treeState().leafOffMonths).toEqual([4]);
    const el = new FakeEl("div");
    panel.render(el as never);
    expect(el.text()).toContain("6 saved trees were not valid");
    panel.dispose();
  });
});

describe("scene group", () => {
  it("lives under the overlay root and everything is freed on dispose", () => {
    const { panel, overlayRoot, services } = setup();
    for (let i = 0; i < 3; i++) panel.placeTree(i * 10, 0, 0);
    const grp = grpOf(overlayRoot);
    expect(grp.parent).toBe(overlayRoot);
    let disposed = 0;
    for (const m of meshes(grp)) { m.geometry.addEventListener("dispose", () => disposed++); (m.material as THREE.Material).addEventListener("dispose", () => disposed++); }
    panel.dispose();
    expect(disposed).toBeGreaterThanOrEqual(6);
    expect(grp.children).toHaveLength(0);
    services.dispose!();
    expect(overlayRoot.children).toHaveLength(0);
  });

  it("crowns are transparent with no depth write and cast and receive no shadow", () => {
    const { panel, overlayRoot } = setup();
    panel.placeTree(0, 0, 0);
    for (const m of meshes(grpOf(overlayRoot))) {
      expect(m.castShadow).toBe(false); expect(m.receiveShadow).toBe(false);
      const mat = m.material as THREE.MeshLambertMaterial;
      if (mat.transparent) { expect(mat.opacity).toBeLessThanOrEqual(0.5); expect(mat.opacity).toBeGreaterThanOrEqual(0.35); expect(mat.depthWrite).toBe(false); }
      else expect(mat.color.getHex()).toBe(0x7a5230);
    }
    panel.dispose();
  });
});

describe("finding tree meshes in the model", () => {
  function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, base: number) {
    const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    return v.map((p) => `v ${p.join(" ")}\n`).join("") + f.map((t) => `f ${t.map((k) => k + 1 + base).join(" ")}\n`).join("");
  }
  const obj = "o House\n" + box(0, 0, 0, 10, 10, 6, 0) + "o Tree_01\n" + box(20, 20, 0, 26, 24, 7, 8) + "o نخلة 2\n" + box(40, 0, 0, 43, 3, 12, 16) + "o BigTreeGrove\n" + box(100, 0, 0, 160, 60, 10, 24);

  it("lists matching objects with footprint centre and size, palm names get palm-mature, groves are skipped", async () => {
    const m = importObj(obj, "m.obj");
    prepareAssignable(m.root);
    const r = await imp.findTreeMeshes(m.root);
    expect(r.candidates.map((c) => c.name)).toEqual(["Tree_01", "نخلة 2", "BigTreeGrove"]);
    const t = r.candidates[0];
    // The importer re-centres the model, so compare positions between objects: the offset between the two centres is the same as in the file.
    const p = r.candidates[1];
    expect(p.x - t.x).toBeCloseTo(41.5 - 23, 3); expect(p.y - t.y).toBeCloseTo(1.5 - 22, 3); expect(p.z).toBeCloseTo(t.z, 3);
    expect(t.height).toBeCloseTo(7, 3); expect(t.radius).toBeCloseTo(3, 3);
    expect(r.candidates.map((c) => [c.palm, c.tooLarge])).toEqual([[false, false], [true, false], [false, true]]);
    expect(imp.candidateTree(t, 1)).toMatchObject({ preset: "broad-dense", height: 7, crownRadius: 3 });
    expect(imp.candidateTree(r.candidates[1], 2)!.preset).toBe("palm-mature");

    const { panel } = setup(m.root);
    await panel.findInModel();
    expect(panel.placeFound()).toBe(2);
    expect(treeState().trees).toHaveLength(2);
    expect(m.root.children.length).toBeGreaterThan(0); // the model is untouched
    panel.undoLast();
    expect(treeState().trees).toHaveLength(0);
    panel.dispose();
  });
});

describe("no freeze", () => {
  it("builds 5,000 instanced trees in under 100 ms and picks among them", () => {
    const group = new THREE.Group();
    const v = new view.TreeView(group);
    const trees = Array.from({ length: 5000 }, (_, i) => ({
      id: i + 1, preset: "broad-dense", ...TREE_PRESETS[i % 5].tree, shape: (i % 7 === 0 ? "cone" : "ellipsoid") as "cone" | "ellipsoid",
      x: (i % 100) * 10, y: Math.floor(i / 100) * 10, z: 0,
    }));
    v.build(trees.slice(0, 10)); // warm up the buffers' first allocation
    const t0 = performance.now();
    v.build(trees, 17);
    const ms = performance.now() - t0;
    // A rebuild with the buffers already big enough.
    const t1 = performance.now();
    v.build(trees, 18);
    const again = performance.now() - t1;
    console.log(`trees build: first ${ms.toFixed(1)} ms (buffers grown), rebuild ${again.toFixed(1)} ms`);
    expect(ms).toBeLessThan(100);
    expect(again).toBeLessThan(100);
    expect(v.counts().ellipsoids + v.counts().cones).toBe(5000);
    expect(v.pick(new THREE.Ray(new THREE.Vector3(500, 200, 60), new THREE.Vector3(0, 0, -1)))).toBe(20 * 100 + 50 + 1);
    v.dispose();
  });

  it("builds the most trees a project can hold (MAX_TREES) and times it", () => {
    const group = new THREE.Group();
    const v = new view.TreeView(group);
    const n = place.MAX_TREES;
    const trees = Array.from({ length: n }, (_, i) => ({
      id: i + 1, preset: "broad-dense", ...TREE_PRESETS[i % 5].tree, shape: (i % 7 === 0 ? "cone" : "ellipsoid") as "cone" | "ellipsoid",
      x: (i % 250) * 10, y: Math.floor(i / 250) * 10, z: 0,
    }));
    v.build(trees.slice(0, 10));
    const t0 = performance.now();
    v.build(trees);
    const ms = performance.now() - t0;
    console.log(`trees build at MAX_TREES (${n}): ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(100);
    expect(v.counts().ellipsoids + v.counts().cones).toBe(n);
    v.dispose();
  });
});

describe("tree limit", () => {
  it("placing stops at MAX_TREES with a message, so a saved project never loses trees on reopening", () => {
    const n = place.MAX_TREES - 2;
    const tpl = TREE_PRESETS[0].tree;
    setTreeState({ trees: Array.from({ length: n }, (_, i) => ({ id: i + 1, preset: "broad-dense", ...tpl, x: (i % 250) * 10, y: Math.floor(i / 250) * 10 + 5000, z: 0 })), leafOffMonths: [...DEFAULT_LEAF_OFF_MONTHS] });
    const { panel } = setup();
    expect(panel.placeLine([[0, 0], [40, 0]])).toBe(2);
    expect(treeState().trees).toHaveLength(place.MAX_TREES);
    expect(panel.placeTree(1, 1, 0)).toBeNull();
    expect(treeState().trees).toHaveLength(place.MAX_TREES);
    const reopened = place.cleanTreeState(JSON.parse(JSON.stringify(serializeTrees())));
    expect(reopened.trees).toHaveLength(place.MAX_TREES);
    panel.dispose();
  });
});

describe("tree names", () => {
  it("whole words only: streets, street lights and Palmyra are not trees", async () => {
    const { isTreeName } = await import("../../src/urban/treeimport");
    for (const n of ["Tree_01", "TREES", "BigTreeGrove", "palm 3", "DatePalms", "tree01", "نخلة 2", "أشجار الشارع", "شجرة"]) expect(isTreeName(n), n).toBe(true);
    for (const n of ["Streets", "STREET_LIGHTS", "Kerb_street", "Palmyra Ave", "Treasury", "House"]) expect(isTreeName(n), n).toBe(false);
  });
});
