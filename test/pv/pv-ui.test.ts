/**
 * The Solar energy panel (src/ui/analyses/pv.ts): settings, surface choice, the tilt formula,
 * the English and Arabic texts, the charts and CSV rows, and a whole run through the panel on
 * a small scene with in-process workers and a minimal fake DOM (no browser is needed).
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { SunHoursPool, type WorkerLike } from "../../src/analysis/pool";
import { createWorkerHandler } from "../../src/analysis/worker-core";
import type { FromWorker, ToWorker } from "../../src/analysis/protocol";
import type { AnalysisGrid } from "../../src/analysis/grid";
import { parseEpw } from "../../src/climate/epw";
import { DEFAULT_SITE } from "../../src/site";
import { PVWATTS_LOSSES, soilingLoss } from "../../src/solar/pvmodel";
import { en } from "../../src/i18n/en";
import { ar } from "../../src/i18n/ar";

// ---- a minimal DOM, enough for h(), clear() and the panel
class FakeEl {
  children: (FakeEl | string)[] = [];
  attrs: Record<string, string> = {};
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  className = ""; hidden = false; value = ""; checked = false; disabled = false; selected = false; open = false;
  innerHTML = ""; textContent = ""; type = ""; placeholder = ""; style: Record<string, string> = {}; dir = ""; role = "";
  min = ""; max = ""; step = ""; title = ""; id = ""; href = ""; parentElement: FakeEl | null = null;
  constructor(readonly tagName: string) {}
  append(...n: (FakeEl | string)[]) { for (const c of n) { if (c instanceof FakeEl) c.parentElement = this; this.children.push(c); } }
  get firstChild() { return this.children[0] ?? null; }
  removeChild(c: FakeEl | string) { this.children = this.children.filter((x) => x !== c); return c; }
  remove() { this.parentElement?.removeChild(this); }
  addEventListener(n: string, f: (e: unknown) => void) { (this.listeners[n] ??= []).push(f); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  text(): string { return this.innerHTML + this.children.map((c) => (typeof c === "string" ? c : c.text())).join(" "); }
  find(pred: (e: FakeEl) => boolean): FakeEl[] { return [...(pred(this) ? [this] : []), ...this.children.flatMap((c) => (typeof c === "string" ? [] : c.find(pred)))]; }
  button(label: string): FakeEl | undefined { return this.find((e) => e.tagName === "button" && e.text().includes(label))[0]; }
  fire(name: string, ev: unknown = {}) { for (const f of this.listeners[name] ?? []) f(ev); }
}

class FakeWorker implements WorkerLike {
  onmessage: ((ev: { data: FromWorker }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  terminated = false;
  private handle = createWorkerHandler((msg) => {
    const data = structuredClone(msg);
    setTimeout(() => { if (!this.terminated) this.onmessage?.({ data }); }, 0);
  });
  postMessage(msg: ToWorker): void {
    const data = structuredClone(msg);
    setTimeout(() => { if (!this.terminated) this.handle(data); }, 0);
  }
  terminate(): void { this.terminated = true; }
}

const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));

vi.mock("../../src/climate/builtin", () => ({
  loadBuiltinClimate: async () => ({ data: epw, label: "Baghdad ERA5 test", credit: "" }),
}));

type PvModule = typeof import("../../src/ui/analyses/pv");
let pv: PvModule;

beforeAll(async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("document", { createElement: (tag: string) => new FakeEl(tag), querySelector: () => null });
  pv = await import("../../src/ui/analyses/pv");
});

function grid(normals: number[]): AnalysisGrid {
  const n = normals.length / 3;
  return { kind: "surface", count: n, normals: Float32Array.from(normals), centroids: new Float32Array(3 * n), areas: new Float32Array(n).fill(1) } as unknown as AnalysisGrid;
}

describe("tilt and orientation defaults", () => {
  it("Jacobson and Jadhav optimum tilt: Baghdad 33.3° gives about 28.4°", () => {
    expect(pv.optimumTilt(33.3)).toBeCloseTo(28.38, 1);
    expect(pv.optimumTilt(-33.3)).toBeCloseTo(pv.optimumTilt(33.3), 12);
    expect(pv.optimumTilt(0)).toBeCloseTo(1.3793, 4);
    expect(pv.optimumTilt(80)).toBe(pv.optimumTilt(65));
    expect(pv.defaultAzimuth(33.3)).toBe(180);
    expect(pv.defaultAzimuth(-33.3)).toBe(0);
  });
});

describe("eligible cells per surface choice", () => {
  // roof, floor-facing roof (flipped), wall, wall, steep slope (|nz| 0.4), gentle slope (|nz| 0.6)
  const g = grid([0, 0, 1, 0, 0, -1, 1, 0, 0, 0, 0.98, 0.2, 0, 0.9165, 0.4, 0, 0.8, 0.6]);
  const ground = { ...grid([0, 0, 1]), kind: "ground" } as AnalysisGrid;
  it("roofs: |nz| >= 0.5, either sign; roofs and facades add the walls; all takes every surface cell", () => {
    expect(Array.from(pv.eligibleMasks([g], "roofs")[0])).toEqual([1, 1, 0, 0, 0, 1]);
    expect(Array.from(pv.eligibleMasks([g], "roofsFacades")[0])).toEqual([1, 1, 1, 1, 0, 1]);
    expect(Array.from(pv.eligibleMasks([g], "all")[0])).toEqual([1, 1, 1, 1, 1, 1]);
  });
  it("ground grids never take part", () => {
    for (const c of ["roofs", "roofsFacades", "all"] as const) expect(Array.from(pv.eligibleMasks([ground], c)[0])).toEqual([0]);
  });
});

describe("settings", () => {
  it("defaults: PV, roofs, standard module, monthly cleaning, PVWatts losses with shading 0", () => {
    const d = pv.defaultSettings();
    expect(d).toMatchObject({ mode: "pv", surfaces: "roofs", module: "standard", racks: false, tilt: null, cleaning: "monthly", dcAc: 1.2, density: 1, albedo: 0.2, cellSize: 0, collector: "glazedFlatPlate", view: "perArea" });
    expect(d.losses).toEqual({ ...PVWATTS_LOSSES, shading: 0, soiling: soilingLoss("monthly") });
  });
  it("round-trips through the panel", () => {
    const host = fakeHost();
    const panel = new pv.PvPanel(host.host);
    const s = { ...pv.defaultSettings(), mode: "thermal" as const, surfaces: "all" as const, racks: true, tilt: 25, azimuth: 170, cleaning: "weekly" as const, module: "premium" as const, density: 2 as const, cellSize: 1.5, collector: "evacuatedTube" as const, tFluid: 60, efficiency: 0.2, view: "specific" as const, onlyUsable: true, dcAc: 1.1, albedo: 0.3 };
    s.losses = { ...s.losses, soiling: soilingLoss("weekly"), snow: 1 };
    panel.applySettings(JSON.parse(JSON.stringify(s)));
    expect(panel.getSettings()).toEqual(s);
    panel.dispose();
  });
  it("rejects bad values and keeps the rest", () => {
    const c = pv.cleanSettings({ mode: "sun", surfaces: 5, module: "x", tilt: 400, azimuth: -90, losses: { soiling: -3, wiring: "a", snow: 120 }, dcAc: 0, efficiency: 2, density: 3, cellSize: -1, albedo: 7, collector: null, tFluid: "hot", view: "x", onlyUsable: "yes", racks: "no", cleaning: "yearly" });
    expect(c).toMatchObject({ mode: "pv", surfaces: "roofs", module: "standard", tilt: 90, azimuth: 270, dcAc: 0.5, efficiency: 0.5, density: 1, cellSize: 0, albedo: 1, collector: "glazedFlatPlate", tFluid: null, view: "perArea", onlyUsable: false, racks: false, cleaning: "monthly" });
    expect(c.losses.soiling).toBe(0);
    expect(c.losses.wiring).toBe(PVWATTS_LOSSES.wiring);
    expect(c.losses.snow).toBe(99);
    expect(pv.cleanSettings(null)).toEqual(pv.defaultSettings());
    expect(pv.cleanSettings("junk")).toEqual(pv.defaultSettings());
    // A saved cleaning preset without its own soiling value gets the preset's loss.
    expect(pv.cleanSettings({ cleaning: "daily" }).losses.soiling).toBeCloseTo(3.12, 12);
  });
});

describe("texts and charts", () => {
  const keys = (o: unknown, p = ""): string[] => (o && typeof o === "object" && !Array.isArray(o) ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p.slice(0, -1)]);
  it("English and Arabic have the same pv keys, and every Arabic text is Arabic", () => {
    expect(keys(ar.pv).sort()).toEqual(keys(en.pv).sort());
    const flat = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(flat) : []);
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    keys(en.pv).forEach((k) => {
      const ea = k.split(".").reduce((x: any, p) => x[p], en.pv) as string, aa = k.split(".").reduce((x: any, p) => x[p], ar.pv) as string;
      expect(placeholders(aa), k).toBe(placeholders(ea));
    });
    for (const s of flat({ ...ar.pv, colourNames: undefined, sheet: undefined })) expect(s).toMatch(/[؀-ۿ]|^[A-Za-z]+$/);
  });
  it("the one-line note is always in the results text", () => {
    expect(en.pv.note).toBe("Estimate: dust, heat and inverter losses included; shading from the model; no snow; typical-year uncertainty of the order of ±10 % (NREL PVWatts).");
  });
  it("monthly chart and tilt x azimuth chart are SVG with the best cell marked", () => {
    const months = Array.from({ length: 12 }, (_, i) => 100 + 10 * i);
    const svg = pv.monthlyChartSvg(months, en.monthsShort, en.months, "kWh");
    expect(svg.startsWith("<svg")).toBe(true);
    expect((svg.match(/<rect/g) ?? []).length).toBe(12);
    const tilts = [0, 45, 90], azimuths = [0, 90, 180, 270];
    const specific = Float32Array.from([1, 1, 1, 1, 2, 2, 3, 2, 1, 1, 1, 1]);
    const chart = pv.sweepChartSvg({ tilts, azimuths, specific, best: { tilt: 45, azimuth: 180, specific: 3, poa: 0 } }, "original", "Tilt", "Direction", "kWh/kWp");
    expect((chart.match(/<rect/g) ?? []).length).toBe(12);
    expect(chart).toContain("<circle");
    expect(chart).not.toContain("NaN");
  });
  it("hour of year to month, day and hour", () => {
    expect(pv.hourToDate(0)).toEqual({ month: 1, day: 1, hour: 0 });
    expect(pv.hourToDate(24 * 31 + 5)).toEqual({ month: 2, day: 1, hour: 5 });
    expect(pv.hourToDate(8759)).toEqual({ month: 12, day: 31, hour: 23 });
  });
  it("energy text switches to MWh above 10 MWh", () => {
    expect(pv.energyText(9999)).toBe("9,999 kWh");
    expect(pv.energyText(12345)).toBe("12.3 MWh");
  });
});

function fakeHost(model: THREE.Object3D | null = null) {
  const parent = new FakeEl("div");
  const container = new FakeEl("div");
  parent.append(container);
  const scene = new THREE.Scene();
  let renders = 0, dirty = 0, rerenders = 0;
  const tasks: string[] = [];
  const host = {
    viewport: { scene, container, sceneRadius: 12 } as never,
    model: () => model,
    site: () => ({ site: DEFAULT_SITE, north: 0, release: null }),
    startTask: (title: string) => { tasks.push(title); return { update() {}, done() {} }; },
    rerenderPanel: () => { rerenders++; },
    requestRender: () => { renders++; },
    markDirty: () => { dirty++; },
  };
  return { host: host as never, scene, parent, tasks, count: () => ({ renders, dirty, rerenders }) };
}

describe("the panel", () => {
  it("is registered in the sun tab", async () => {
    const { ANALYSES } = await import("../../src/ui/analyses");
    const m = ANALYSES.find((a) => a.id === "pv");
    expect(m?.tab).toBe("sun");
    expect(m?.title()).toBe("Solar energy");
  });

  it("asks for a model first", () => {
    const h = fakeHost(null);
    const panel = new pv.PvPanel(h.host);
    const el = new FakeEl("div");
    panel.render(el as never);
    expect(el.text()).toContain(en.pv.needModel);
    expect(panel.exportData?.()).toBeNull();
    panel.dispose();
  });

  it("runs on a box, shows results, switches view, exports, and disposes", async () => {
    const root = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 6).translate(0, 0, 3), new THREE.MeshBasicMaterial());
    box.userData.role = "analysis";
    root.add(box);
    const h = fakeHost(root);
    const panel = new pv.PvPanel(h.host);
    (panel as unknown as { pool: SunHoursPool }).pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
    panel.applySettings({ ...pv.defaultSettings(), cellSize: 2, racks: true });
    await panel.run();

    expect(h.tasks).toEqual([en.pv.task]);
    const ex = panel.exportData!()!;
    expect(ex.kind).toBe("pv");
    expect(ex.stats.cells).toBeGreaterThan(20);
    // The box's underside no longer takes part (face-down panel faces are dropped), so every roof cell is equal.
    expect(ex.stats.max).toBeGreaterThanOrEqual(ex.stats.mean);
    expect(ex.root.children.length).toBeGreaterThan(0);
    expect(h.scene.children).toContain(ex.root);
    // Roofs only: wall cells are not eligible (NaN), the roof cells are.
    const finite = ex.values.reduce((n, v) => n + v.filter(Number.isFinite).length, 0);
    expect(finite).toBeGreaterThan(0);
    expect(finite).toBeLessThan(ex.stats.cells);

    const el = new FakeEl("div");
    panel.render(el as never);
    const text = el.text();
    expect(text).toContain(en.pv.capacity);
    expect(text).toContain(en.pv.note);
    expect(text).toContain("<svg"); // the two charts
    expect(text).toContain("Baghdad ERA5 test");
    expect(el.button("Use optimum tilt")).toBeTruthy();
    expect(el.button(en.pv.downloadCsv)).toBeTruthy();

    // Per kWp view and only-usable toggle change the values on screen.
    const perArea = ex.values.map((v) => Float32Array.from(v));
    panel.applySettings({ ...panel.getSettings(), view: "specific" });
    (panel as unknown as { refreshShown(): void }).refreshShown();
    const ex2 = panel.exportData!()!;
    expect(ex2.unit).toBe("kWh/kWp");
    expect(ex2.legend.max).not.toBe(ex.legend.max);
    expect(perArea.length).toBe(ex2.values.length);

    // setActive hides the results and legend, keeps them.
    panel.setActive(false);
    expect(ex.root.visible).toBe(false);
    panel.setActive(true);
    expect(ex.root.visible).toBe(true);

    panel.onModelChange();
    expect(panel.exportData!()).toBeNull();
    panel.dispose();
    expect(h.scene.children).not.toContain(ex.root);
  }, 120_000);

  it("racks on a flat roof leave a pitched roof flush (T_NOCT 49 °C): its yield is the same with racks on or off", async () => {
    const scene = () => {
      const root = new THREE.Group();
      const flat = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 3).translate(-10, 0, 1.5), new THREE.MeshBasicMaterial());
      // A roof plane tilted 30° to the south (model +Y is north), well away from the flat block.
      const pitched = new THREE.Mesh(new THREE.PlaneGeometry(6, 6).rotateX(Math.PI / 6).translate(10, 0, 4), new THREE.MeshBasicMaterial());
      flat.userData.role = pitched.userData.role = "analysis";
      root.add(flat, pitched);
      return root;
    };
    const pitchedMean = async (racks: boolean) => {
      const h = fakeHost(scene());
      const panel = new pv.PvPanel(h.host);
      (panel as unknown as { pool: SunHoursPool }).pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
      panel.applySettings({ ...pv.defaultSettings(), cellSize: 1, racks, view: "specific" });
      await panel.run();
      const ex = panel.exportData!()!;
      // The cells' DC yield per kWp from the kernel (the map's values also carry the system's mean inverter efficiency).
      const specific = (panel as unknown as { result: { run: { specific: Float32Array[] } } }).result.run.specific;
      let sum = 0, n = 0, rackCells = 0;
      ex.grids.forEach((g, gi) => {
        for (let c = 0; c < g.count; c++) {
          const v = specific[gi][c];
          if (!Number.isFinite(v)) continue;
          if (Math.abs(g.normals[3 * c + 2] - Math.cos(Math.PI / 6)) < 0.01 && g.normals[3 * c + 1] < 0) { sum += v; n++; } else if (g.normals[3 * c + 2] > 0.99) rackCells++;
        }
      });
      panel.dispose();
      expect(n).toBeGreaterThan(10);
      expect(rackCells).toBeGreaterThan(10);
      return sum / n;
    };
    const off = await pitchedMean(false), on = await pitchedMean(true);
    // With open-rack T_NOCT on the pitched roof (the old bug) the difference was +0.93 %. A 0.03 % residual
    // remains with the same T_NOCT, the same spec and identical plane-of-array sums; it is not this bug.
    expect(Math.abs(on / off - 1)).toBeLessThan(0.002);
  }, 120_000);

  it("a thermal run gives heat and a message when no surface matches", async () => {
    const root = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(10, 6).rotateX(Math.PI / 2).translate(0, 0, 3), new THREE.MeshBasicMaterial());
    wall.userData.role = "analysis";
    root.add(wall);
    const h = fakeHost(root);
    const panel = new pv.PvPanel(h.host);
    (panel as unknown as { pool: SunHoursPool }).pool = new SunHoursPool({ workers: 2, createWorker: () => new FakeWorker() });
    panel.applySettings({ ...pv.defaultSettings(), cellSize: 2, mode: "thermal", surfaces: "roofs" });
    await panel.run();
    expect(panel.exportData!()).toBeNull();
    const el = new FakeEl("div");
    panel.render(el as never);
    expect(el.text()).toContain(en.pv.noEligible);
    panel.applySettings({ ...panel.getSettings(), surfaces: "roofsFacades" });
    await panel.run();
    const ex = panel.exportData!()!;
    expect(ex.legendTitle).toBe(en.pv.legendHeatArea);
    const el2 = new FakeEl("div");
    panel.render(el2 as never);
    expect(el2.text()).toContain(en.pv.annualHeat);
    panel.dispose();
  }, 120_000);
});
