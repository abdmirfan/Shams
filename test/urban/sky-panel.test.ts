/**
 * The Sky view panel (src/ui/analyses/sky.ts): settings, a run on a small scene with in-process
 * workers, and the street canyon tool on two long parallel boxes.
 */
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { ar } from "../../src/i18n/ar";
import { en } from "../../src/i18n/en";
import { box, FakeEl, fakeHost, fakePool, installDom } from "./fakes";
import { canyonFloorSvf } from "../../src/urban/svf";
import { setTreeState } from "../../src/urban/treestore";

type SkyModule = typeof import("../../src/ui/analyses/sky");
type CanyonModule = typeof import("../../src/ui/analyses/canyon");
let sky: SkyModule;
let canyon: CanyonModule;

beforeAll(async () => {
  installDom();
  sky = await import("../../src/ui/analyses/sky");
  canyon = await import("../../src/ui/analyses/canyon");
});

type Priv = { pool: unknown; castOverride: unknown; canyon: import("../../src/ui/analyses/sky").CanyonResult | null };

describe("registry and settings", () => {
  it("is registered in the urban tab with its English and Arabic titles", async () => {
    const { ANALYSES } = await import("../../src/ui/analyses");
    const m = ANALYSES.find((a) => a.id === "sky");
    expect(m?.tab).toBe("urban");
    expect(m?.title()).toBe("Sky view");
    expect(ar.sky.title).toBe("رؤية السماء");
    expect(ANALYSES.some((a) => a.id === "pv")).toBe(true);
  });

  it("defaults: SVF, surfaces and ground, 1.1 m, 2048 rays, automatic cell", () => {
    expect(sky.defaultSkySettings()).toEqual({ measure: "svf", surfaces: true, ground: true, groundHeight: 1.1, rays: 2048, cellSize: 0, line: null, treeSeason: "leaf" });
  });

  it("round-trips through the panel and applySettings(undefined) gives the defaults", () => {
    const h = fakeHost();
    const p = new sky.SkyPanel(h.host);
    const s = { measure: "exposure" as const, surfaces: false, ground: true, groundHeight: 0, rays: 4096, cellSize: 1.5, line: [[0, -60], [5, 60]] as [number, number][], treeSeason: "bare" as const };
    p.applySettings(JSON.parse(JSON.stringify(s)));
    expect(p.getSettings()).toEqual(s);
    p.applySettings(undefined);
    expect(p.getSettings()).toEqual(sky.defaultSkySettings());
    p.dispose();
  });

  it("rejects bad values and keeps the rest; one of surfaces and ground stays on", () => {
    const c = sky.cleanSkySettings({ measure: "x", surfaces: false, ground: false, groundHeight: 9, rays: 3000, cellSize: -4 });
    expect(c).toMatchObject({ measure: "svf", surfaces: true, ground: false, groundHeight: 3, rays: 2048, cellSize: 0 });
    expect(sky.cleanSkySettings("junk")).toEqual(sky.defaultSkySettings());
    expect(sky.cleanSkySettings({ rays: 1024, groundHeight: "tall" })).toMatchObject({ rays: 1024, groundHeight: 1.1 });
    // The saved street line (review S9): two distinct finite points, else none.
    expect(sky.cleanSkySettings({ line: [[0, 0], [1, 2]] }).line).toEqual([[0, 0], [1, 2]]);
    for (const bad of [[[0, 0]], [[0, 0], [0, 0]], [[0, "a"], [1, 1]], "x", [[0, 0], [1, NaN]]]) expect(sky.cleanSkySettings({ line: bad }).line).toBeNull();
  });
});

describe("texts", () => {
  const keys = (o: unknown, p = ""): string[] => (o && typeof o === "object" && !Array.isArray(o) ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p.slice(0, -1)]);
  const get = (o: unknown, k: string) => k.split(".").reduce((x: any, p) => x?.[p], o);
  const ph = (s: unknown) => (typeof s === "string" ? (s.match(/\{\w+\}/g) ?? []).sort().join() : "");
  for (const sec of ["sky", "solarAccess"] as const) {
    it(`${sec}: same keys in English and Arabic, same placeholders, Arabic is Arabic`, () => {
      expect(keys((ar as any)[sec]).sort()).toEqual(keys((en as any)[sec]).sort());
      for (const k of keys((en as any)[sec])) {
        const e = get((en as any)[sec], k), a = get((ar as any)[sec], k);
        expect(ph(a), `${sec}.${k}`).toBe(ph(e));
        expect(typeof a, k).toBe(typeof e);
        if (typeof a === "string") expect(a.length, k).toBeGreaterThan(0);
      }
      const flat = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(flat) : []);
      const sheetless = { ...(ar as any)[sec], sheet: undefined };
      for (const s of flat(sheetless)) expect(s).toMatch(/[؀-ۿ]|^[\sA-Za-z0-9/().°%-]+$/);
    });
  }
});

describe("a run on a box", () => {
  it("trees: crowns lower the ground's sky view, a bare deciduous crown less; a tree change drops the map", async () => {
    const root = new THREE.Group();
    root.add(box(4, 4, 3, 30, 30, "analysis"));
    const h = fakeHost(root);
    const panel = new sky.SkyPanel(h.host);
    (panel as unknown as Priv).pool = fakePool(2);
    const opts = { ...sky.defaultSkySettings(), cellSize: 4, rays: 1024, surfaces: false };
    const groundMean = () => sky.setStats(panel.exportData()!.grids, panel.exportData()!.values).find((x) => x.kind === "ground")!.mean;
    try {
      setTreeState({ trees: [], leafOffMonths: [12, 1, 2] });
      panel.applySettings(opts);
      expect(panel.isRunning()).toBe(false);
      const going = panel.run();
      expect(panel.isRunning()).toBe(true);
      await going;
      expect(panel.isRunning()).toBe(false);
      const plain = groundMean();
      const tree = { id: 1, preset: "custom", x: 0, y: 0, z: 0, height: 10, crownBase: 3, crownRadius: 6, shape: "ellipsoid" as const, trunkRadius: 0.2, tauLeaf: 0.1, tauBare: 0.6, deciduous: true };
      setTreeState({ trees: [tree], leafOffMonths: [12, 1, 2] });
      expect(panel.exportData()).toBeNull();
      await panel.run();
      const leaf = groundMean();
      expect(panel.exportData()!.csv.comments.join(" ")).toContain("Trees: 1, crowns filter");
      const el = new FakeEl("div");
      panel.render(el as never);
      expect(el.text()).toContain("Includes 1 trees");
      panel.applySettings({ ...opts, treeSeason: "bare" });
      await panel.run();
      const bare = groundMean();
      expect(leaf).toBeLessThan(bare);
      expect(bare).toBeLessThan(plain);
    } finally {
      setTreeState({ trees: [], leafOffMonths: [12, 1, 2] });
      panel.dispose();
    }
  }, 120_000);

  it("makes surface and ground results, exports them as 'svf', hides and frees them", async () => {
    const root = new THREE.Group();
    root.add(box(10, 10, 6, 0, 0, "analysis"));
    const h = fakeHost(root);
    const panel = new sky.SkyPanel(h.host);
    (panel as unknown as Priv).pool = fakePool(2);
    panel.applySettings({ ...sky.defaultSkySettings(), cellSize: 2, rays: 1024 });
    await panel.run();
    expect(h.tasks).toEqual([en.sky.task]);
    const ex = panel.exportData()!;
    expect(ex.kind).toBe("svf");
    expect(ex.legend.min).toBe(0);
    expect(ex.legend.max).toBe(1);
    expect(ex.stats.min).toBeGreaterThanOrEqual(0);
    expect(ex.stats.max).toBeLessThanOrEqual(1.0001);
    expect(ex.grids.map((g) => g.kind).sort()).toEqual(["ground", "surface"]);
    const stats = sky.setStats(ex.grids, ex.values);
    const surf = stats.find((s) => s.kind === "surface")!, gr = stats.find((s) => s.kind === "ground")!;
    // A box: its roof sees everything, its walls half the sky, the ground beside it a little less than all.
    expect(surf.max).toBeGreaterThan(0.99);
    expect(surf.mean).toBeLessThan(surf.max);
    expect(gr.mean).toBeGreaterThan(0.8);
    expect(gr.mean).toBeLessThan(1);
    expect(h.scene.children).toContain(ex.root);
    expect(ex.root.children.length).toBeGreaterThan(0);

    const el = new FakeEl("div");
    panel.render(el as never);
    const text = el.text();
    expect(text).toContain(en.sky.results);
    expect(text).toContain(en.sky.setSurfaces);
    expect(el.button(en.sky.downloadCsv)).toBeTruthy();
    const legend = h.parent.find((e) => e.className === "legend")[0];
    expect(legend.hidden).toBe(false);
    expect(legend.text()).toContain(en.sky.legendSvf);

    panel.setActive(false);
    expect(ex.root.visible).toBe(false);
    expect(legend.hidden).toBe(true);
    panel.setActive(true);
    expect(ex.root.visible).toBe(true);

    // Sky exposure on the same scene: not weighted, so a wall of the box is lower than its SVF (0.5 both for an open wall).
    panel.applySettings({ ...panel.getSettings(), measure: "exposure" });
    await panel.run();
    expect(panel.exportData()!.legendTitle).toBe(en.sky.legendExposure);

    panel.onModelChange();
    expect(panel.exportData()).toBeNull();
    expect(legend.hidden).toBe(true);
    await panel.run();
    expect(panel.exportData()).not.toBeNull();
    panel.dispose();
    expect(h.scene.children).not.toContain(ex.root);
  }, 120_000);

  it("a model without analysis surfaces reports it", async () => {
    const root = new THREE.Group();
    root.add(box(10, 10, 6, 0, 0, "context"));
    const h = fakeHost(root);
    const panel = new sky.SkyPanel(h.host);
    (panel as unknown as Priv).pool = fakePool(1);
    panel.applySettings({ ...sky.defaultSkySettings(), ground: false, cellSize: 2 });
    await panel.run();
    expect(panel.exportData()).toBeNull();
    const el = new FakeEl("div");
    panel.render(el as never);
    expect(el.text()).toContain(en.sky.noAnalysis);
    panel.dispose();
  }, 60_000);
});

describe("street canyon", () => {
  const W = 20, H = 15, L = 400;
  const street = () => {
    const root = new THREE.Group();
    // Two long parallel buildings along y (north-south), inner faces 10 m either side of x = 0.
    root.add(box(2, L, H, -(W / 2 + 1), 0, "context"), box(2, L, H, W / 2 + 1, 0, "context"));
    return root;
  };

  it("axis azimuth from true north uses the project north angle", () => {
    expect(canyon.axisAzimuth(0, 1, 0)).toBe(0);
    expect(canyon.axisAzimuth(1, 0, 0)).toBe(90);
    expect(canyon.axisAzimuth(0, -1, 0)).toBe(0);
    expect(canyon.axisAzimuth(0, 1, 30)).toBeCloseTo(30, 12);
    expect(canyon.axisAzimuth(1, 0, 30)).toBeCloseTo(120, 12);
    expect(canyon.axisAzimuth(1, 1, 0)).toBeCloseTo(45, 12);
    expect(canyon.axisAzimuth(1, -1, 0)).toBeCloseTo(135, 12);
    expect(canyon.axisAzimuth(0, 1, -20)).toBeCloseTo(160, 12);
  });

  it("two parallel boxes: W, H, H/W within 2 %, orientation exact, SVF near the analytic, sun hours", async () => {
    const root = street();
    const h = fakeHost(root, 30);
    const panel = new sky.SkyPanel(h.host);
    (panel as unknown as Priv).pool = fakePool(2);
    panel.applySettings({ ...sky.defaultSkySettings(), rays: 1024 });
    panel.setLine([0, -60], [0, 60]);
    await panel.runCanyon();
    const c = (panel as unknown as Priv).canyon!;
    expect(c).toBeTruthy();
    const m = c.means;
    expect(m.valid).toBe(m.total);
    expect(m.total).toBe(60);
    expect(Math.abs(m.width - W) / W).toBeLessThan(0.02);
    expect(Math.abs(m.hLeft - H) / H).toBeLessThan(0.02);
    expect(Math.abs(m.hRight - H) / H).toBeLessThan(0.02);
    expect(Math.abs(m.height - H) / H).toBeLessThan(0.02);
    expect(Math.abs(m.hw - H / W) / (H / W)).toBeLessThan(0.02);
    expect(c.trace.orientation).toBeCloseTo(30, 12); // along +y with the project north 30° counter-clockwise from +y
    expect(c.trace.rays).toBeLessThanOrEqual(canyon.MAX_RAYS);
    expect(c.trace.maxSliceMs).toBeLessThan(100);
    // The analytic value is at the traced height, 1.1 m: cos(atan(2(H - 1.1)/W)) (review S10), above the floor value.
    const ref = Math.cos(Math.atan((2 * (H - canyon.EYE_HEIGHT)) / W));
    expect(Math.abs(m.svfAnalytic - ref)).toBeLessThan(0.01);
    expect(m.svfAnalytic).toBeGreaterThan(canyonFloorSvf(H / W));
    // Traced and analytic at the same height agree within the ray sampling (1024 rays) and the street's finite length.
    process.stderr.write(`canyon H/W ${(H / W).toFixed(2)}: traced ${m.svf.toFixed(4)}, analytic at 1.1 m ${m.svfAnalytic.toFixed(4)}, floor ${canyonFloorSvf(H / W).toFixed(4)}\n`);
    expect(Math.abs(m.svf - m.svfAnalytic)).toBeLessThan(0.015);
    // Summer: 7 sun-up hours between 10:00 and 17:00; the street is shaded part of them, not all and not none.
    expect(m.sunUpHours).toBeCloseTo(7, 6);
    expect(m.shadedHours).toBeGreaterThan(0.5);
    expect(m.shadedHours).toBeLessThan(7);
    for (const s of c.samples) expect(s.sunHours + s.shadedHours).toBeCloseTo(7, 4);

    const el = new FakeEl("div");
    panel.render(el as never);
    const text = el.text();
    expect(text).toContain("<svg");
    expect(text).toContain(en.sky.canyon.hw);
    expect(text).toContain(en.sky.canyon.svfAnalytic);
    expect(text).toContain(en.sky.canyon.shaded);
    expect(h.tasks).toContain(en.sky.canyon.task);

    // A model change (or a north-angle change) clears the result but keeps the street line, which is saved with the settings.
    panel.onModelChange();
    const el2 = new FakeEl("div");
    panel.render(el2 as never);
    expect(el2.text()).not.toContain(en.sky.canyon.svfAnalytic);
    expect(panel.getSettings().line).toEqual([[0, -60], [0, 60]]);
    // A new panel with the saved settings can run the street again.
    const saved = JSON.parse(JSON.stringify(panel.getSettings()));
    panel.dispose();
    const again = new sky.SkyPanel(h.host);
    (again as unknown as Priv).pool = fakePool(2);
    again.applySettings({ ...saved, rays: 1024 });
    await again.runCanyon();
    const c2 = (again as unknown as Priv).canyon!;
    expect(c2.means.total).toBe(60);
    expect(c2.means.svf).toBeCloseTo(m.svf, 6);
    again.dispose();
  }, 120_000);

  it("a street along x reads 90° and a side without a wall is left out of the means", async () => {
    const root = new THREE.Group();
    root.add(box(L, 2, H, 0, -(W / 2 + 1), "context")); // only the south side exists
    const cast = canyon.modelCast(root);
    const slicer = new (await import("../../src/ui/analyses/urbancommon")).Slicer();
    const tr = await canyon.traceCanyon({ a: [-50, 0], b: [50, 0], groundZ: 0, north: 0, cast, slicer });
    expect(tr.orientation).toBe(90);
    expect(tr.samples).toHaveLength(50);
    expect(tr.samples.every((s) => !(s.left.found && s.right.found))).toBe(true);
    const samples = canyon.canyonSamples(tr, new Float32Array(50), new Float32Array(50), 7);
    expect(canyon.canyonMeans(samples, 7).valid).toBe(0);
    expect(Number.isNaN(canyon.canyonMeans(samples, 7).hw)).toBe(true);
  });

  it("a long line gets a larger spacing so the samples and the rays stay capped", async () => {
    const root = street();
    const cast = canyon.modelCast(root);
    const slicer = new (await import("../../src/ui/analyses/urbancommon")).Slicer();
    const tr = await canyon.traceCanyon({ a: [0, -190], b: [0, 190], groundZ: 0, north: 0, cast, slicer, maxSamples: 40 });
    expect(tr.samples).toHaveLength(40);
    expect(tr.spacing).toBeCloseTo(9.5, 6);
    expect(tr.rays).toBeLessThanOrEqual(40 * 2 * canyon.MAX_RAYS_PER_SIDE);
  });

  it("yields between sides: a slow cast is split into short slices", async () => {
    let now = 0;
    const real = performance.now.bind(performance);
    (performance as { now: () => number }).now = () => now;
    try {
      const { Slicer } = await import("../../src/ui/analyses/urbancommon");
      let yields = 0;
      const slicer = new Slicer(25, async () => { yields++; });
      const slow: import("../../src/ui/analyses/canyon").Cast = (ox) => { now += 1; return ox === 0 ? 10 : 10; };
      const tr = await canyon.traceCanyon({ a: [0, 0], b: [0, 20], groundZ: 0, north: 0, cast: slow, slicer });
      expect(yields).toBeGreaterThan(5);
      expect(tr.maxSliceMs).toBeLessThan(100);
    } finally {
      (performance as { now: () => number }).now = real;
    }
  });

  it("sketch is an SVG with two walls and the dimensions", () => {
    const svg = canyon.canyonSketchSvg({ width: 20, hLeft: 15, hRight: 12 }, { street: "street", left: "left wall", right: "right wall", sky: "sky" });
    expect(svg.startsWith("<svg")).toBe(true);
    expect((svg.match(/class="wall"/g) ?? []).length).toBe(2);
    expect(svg).toContain("W = 20.0 m");
    expect(svg).not.toContain("NaN");
    expect(canyon.canyonSketchSvg({ width: NaN, hLeft: 1, hRight: 1 }, { street: "", left: "", right: "", sky: "" })).not.toContain("NaN");
  });
});
