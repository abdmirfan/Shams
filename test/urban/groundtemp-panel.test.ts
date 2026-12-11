/**
 * Ground temperature panel (src/ui/analyses/groundtemp.ts): texts, settings, the ground-material
 * lookup (src/urban/groundmaterial.ts), and a run on a small model with in-process workers and the
 * Baghdad climate file.
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { parseEpw } from "../../src/climate/epw";
import { ar } from "../../src/i18n/ar";
import { en } from "../../src/i18n/en";
import { facesUp, groundCellTriangles, lowUpwardFilter, type GroundTriangles } from "../../src/urban/groundmaterial";
import { setTreeState } from "../../src/urban/treestore";
import { FakeEl, fakeHost, fakePool, installDom } from "./fakes";

const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
vi.mock("../../src/climate/builtin", () => ({
  loadBuiltinClimate: async () => ({ data: epw, label: "Baghdad ERA5 test", credit: "" }),
}));

type Mod = typeof import("../../src/ui/analyses/groundtemp");
let gt: Mod;
let importObj: typeof import("../../src/import/importer").importObj;
let prepareAssignable: typeof import("../../src/import/importer").prepareAssignable;

beforeAll(async () => {
  installDom();
  (globalThis as unknown as { window: EventTarget }).window ??= new EventTarget();
  gt = await import("../../src/ui/analyses/groundtemp");
  ({ importObj, prepareAssignable } = await import("../../src/import/importer"));
});

describe("texts", () => {
  const keys = (o: unknown, p = ""): string[] => (o && typeof o === "object" && !Array.isArray(o) ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p.slice(0, -1)]);
  const get = (o: unknown, k: string) => k.split(".").reduce((x: any, p) => x?.[p], o);
  const ph = (s: unknown) => (typeof s === "string" ? (s.match(/\{\w+\}/g) ?? []).sort().join() : "");
  it("same keys and placeholders in English and Arabic; Arabic is Arabic", () => {
    const E = (en as any).groundTemp, A = (ar as any).groundTemp;
    expect(keys(A).sort()).toEqual(keys(E).sort());
    for (const k of keys(E)) {
      expect(ph(get(A, k)), k).toBe(ph(get(E, k)));
      const a = get(A, k);
      if (typeof a === "string") expect(a, k).toMatch(/[؀-ۿ]/);
    }
  });
});

describe("settings", () => {
  it("defaults: 21 July, daily maximum, dry soil, model surfaces on, 30 days, suburbs", () => {
    expect(gt.defaultGroundTempSettings()).toEqual({ month: 7, day: 21, show: "max", hour: 14, openGround: "ground-soil-dry", useModel: true, spinupDays: 30, terrain: "suburbs", cellSize: 0 });
  });
  it("cleans junk: day within the month, unknown materials and modes fall back", () => {
    const c = gt.cleanGroundTempSettings({ month: 2, day: 30, show: "peak", hour: 30, openGround: "lava", useModel: "yes", spinupDays: 1, terrain: "moon", cellSize: -3 });
    expect(c).toEqual({ month: 2, day: 28, show: "max", hour: 23, openGround: "ground-soil-dry", useModel: true, spinupDays: 3, terrain: "suburbs", cellSize: 0 });
    expect(gt.cleanGroundTempSettings(null)).toEqual(gt.defaultGroundTempSettings());
  });
  it("round-trips through the panel", () => {
    const h = fakeHost();
    const p = new gt.GroundTempPanel(h.host);
    const s = { month: 1, day: 15, show: "hour" as const, hour: 9, openGround: "asphalt-aged", useModel: false, spinupDays: 20, terrain: "city" as const, cellSize: 2 };
    p.applySettings(JSON.parse(JSON.stringify(s)));
    expect(p.getSettings()).toEqual(s);
    p.applySettings(undefined);
    expect(p.getSettings()).toEqual(gt.defaultGroundTempSettings());
    p.dispose();
  });
});

describe("ground material lookup", () => {
  const tri = (pts: number[][]) => pts.flat();
  // 0: grass square half 0..10 at z 0.05 (two triangles, up); 1: asphalt 0..20 at z 0 wound face-down; 2: a roof at z 5.
  const all = [
    tri([[0, 0, 0.05], [10, 0, 0.05], [10, 10, 0.05]]), tri([[0, 0, 0.05], [10, 10, 0.05], [0, 10, 0.05]]),
    tri([[0, 0, 0], [20, 10, 0], [20, 0, 0]]), tri([[0, 0, 0], [0, 10, 0], [20, 10, 0]]),
    tri([[0, 0, 5], [20, 0, 5], [20, 10, 5]]),
    tri([[30, 0, 0], [30, 0, 3], [30, 10, 3]]), // a wall
  ];
  it("keeps low, flat faces of either winding; drops roofs and walls", () => {
    const f = lowUpwardFilter(0, 0.3, 30);
    expect(all.map((c) => f(c))).toEqual([true, true, true, true, false, false]);
    // 25° slope is kept, 35° is not.
    const slope = (deg: number) => { const r = Math.tan((deg * Math.PI) / 180) * 0.5; return [0, 0, 0, 0.5, 0, r, 0, 0.5, 0]; };
    expect(f(slope(25))).toBe(true);
    expect(f(slope(35))).toBe(false);
  });
  it("finds the highest covering face within the tolerance, and -1 outside", () => {
    const kept = all.slice(0, 4);
    const tris: GroundTriangles = { positions: Float32Array.from(kept.flat()), material: Uint16Array.of(0, 0, 1, 1), palette: ["grass", "asphalt-aged"], role: new Uint8Array(4), count: 4 };
    const pts = Float32Array.of(5, 2, 0, 15, 5, 0, 25, 5, 0, 9.999, 9.999, 0, 5, 5, 1);
    const t = groundCellTriangles(pts, tris, 0.3);
    expect(Array.from(t, (k) => (k < 0 ? null : tris.palette[tris.material[k]]))).toEqual(["grass", "asphalt-aged", null, "grass", null]);
    expect(facesUp(tris, t[0])).toBe(true);
    expect(facesUp(tris, t[1])).toBe(false);
  });
  it("many triangles: the bucket grid gives the same answer as a brute-force search", () => {
    const n = 400, P: number[] = [], M: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = (i % 20) * 3, y = Math.floor(i / 20) * 3;
      P.push(x, y, 0.01 * (i % 7), x + 3, y, 0.01 * (i % 7), x, y + 3, 0.01 * (i % 7)); M.push(i % 5);
    }
    const tris: GroundTriangles = { positions: Float32Array.from(P), material: Uint16Array.from(M), palette: ["a", "b", "c", "d", "e"], role: new Uint8Array(n), count: n };
    const pts = new Float32Array(3 * 500);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 500; i++) { pts[3 * i] = rnd() * 62 - 1; pts[3 * i + 1] = rnd() * 62 - 1; }
    const got = groundCellTriangles(pts, tris, 0.3);
    for (let i = 0; i < 500; i++) {
      const x = pts[3 * i], y = pts[3 * i + 1];
      let best = -1, bz = -Infinity;
      for (let t = 0; t < n; t++) {
        const o = 9 * t, x0 = P[o], y0 = P[o + 1];
        const s = (x - x0) / 3, r = (y - y0) / 3;
        if (s >= -1e-7 && r >= -1e-7 && s + r <= 1 + 1e-7 && P[o + 2] > bz) { bz = P[o + 2]; best = t; }
      }
      expect(got[i]).toBe(best);
    }
  });
});

describe("result helpers", () => {
  it("map values, per-material stats and enclosed cells", () => {
    const surface = new Float32Array(48);
    for (let k = 0; k < 24; k++) { surface[k] = 20 + k; surface[24 + k] = 30; }
    expect(Array.from(gt.mapValues(surface, 2, "max", 0))).toEqual([43, 30]);
    expect(Array.from(gt.mapValues(surface, 2, "min", 0))).toEqual([20, 30]);
    expect(Array.from(gt.mapValues(surface, 2, "mean", 0))).toEqual([31.5, 30]);
    expect(Array.from(gt.mapValues(surface, 2, "hour", 5))).toEqual([25, 30]);
    const st = gt.materialStats(Float32Array.of(10, 20, 40), Float32Array.of(1, 3, 1), Uint8Array.of(0, 1, 1), ["a", "b"]);
    expect(st).toEqual([{ id: "b", cells: 2, area: 4, mean: 25, min: 20, max: 40 }, { id: "a", cells: 1, area: 1, mean: 10, min: 10, max: 10 }]);
  });
});

/** Y-up OBJ box (world x, y, z with z up). */
const box = (x0: number, y0: number, x1: number, y1: number, z1: number, base: number, mat: string) => {
  const v = [[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return v.map(([x, y, z]) => `v ${x} ${z} ${-y}`).join("\n") + `\nusemtl ${mat}\n` + f.map((t) => `f ${t.map((k) => k + base + 1).join(" ")}`).join("\n") + "\n";
};

function model() {
  const mtl = "newmtl Mat5\nKd 0.8 0.8 0.8\nnewmtl Green\nKd 0.2 0.6 0.2\n";
  // A 10 m tower and, beside it, a 5 cm green lawn slab (grass by its colour), on a 40 × 30 m site.
  const obj = "mtllib m.mtl\n" + "o Tower\n" + box(0, 0, 10, 10, 10, 0, "Mat5") + "o Lawn\n" + box(20, 0, 30, 10, 0.05, 8, "Green") + "o Corner\n" + box(-10, -10, -9, -9, 0.5, 16, "Mat5") + "o Corner2\n" + box(39, 19, 40, 20, 0.5, 24, "Mat5");
  const m = importObj(obj, "site.obj", mtl);
  prepareAssignable(m.root);
  return m.root;
}

describe("a run on a small site, 21 July in Baghdad", () => {
  it("lawn cells use grass, the rest dry soil; the lawn stays far cooler; display, CSV, trees and isRunning", async () => {
    const root = model();
    const h = fakeHost(root);
    const p = new gt.GroundTempPanel(h.host);
    (p as unknown as { pool: unknown }).pool = fakePool(2);
    try {
      p.applySettings({ ...gt.defaultGroundTempSettings(), cellSize: 1, spinupDays: 4 });
      expect(p.isRunning()).toBe(false);
      const going = p.run();
      expect(p.isRunning()).toBe(true);
      await going;
      expect(p.isRunning()).toBe(false);
      const ex = p.exportData();
      expect(ex, "run failed").not.toBeNull();
      expect(ex!.kind).toBe("groundTemp");
      const r = (p as unknown as { result: { ids: string[]; values: Float32Array; areas: Float32Array; profileOf: Uint8Array; grids: { kind: string; count: number }[] } }).result;
      expect(r.ids).toContain("grass");
      expect(r.ids[0]).toBe("ground-soil-dry");
      expect(r.grids.map((g) => g.kind)).toEqual(["surface", "ground"]);
      const st = gt.materialStats(r.values, r.areas, r.profileOf, r.ids);
      const grass = st.find((x) => x.id === "grass")!, soil = st.find((x) => x.id === "ground-soil-dry")!;
      // The lawn top is 10 × 10 m; the ground under it is left out (its own cells stand for it).
      expect(grass.area).toBeGreaterThan(90);
      expect(grass.area).toBeLessThan(110);
      process.stderr.write(`U4 panel: open dry soil max ${soil.max.toFixed(1)} °C, lawn max ${grass.max.toFixed(1)} °C\n`);
      expect(soil.max - grass.max).toBeGreaterThan(15);
      expect(soil.max).toBeGreaterThan(60);
      // Nothing is drawn twice: no open-ground cell lies under the lawn.
      const all = ex!.grids;
      const ground = all.find((g) => g.kind === "ground")!;
      for (let c = 0; c < ground.count; c++) {
        const x = ground.centroids[3 * c], y = ground.centroids[3 * c + 1];
        const lawn = all.find((g) => g.kind === "surface")!;
        let lx0 = Infinity, lx1 = -Infinity, ly0 = Infinity, ly1 = -Infinity;
        for (let k = 0; k < lawn.count; k++) { lx0 = Math.min(lx0, lawn.centroids[3 * k]); lx1 = Math.max(lx1, lawn.centroids[3 * k]); ly0 = Math.min(ly0, lawn.centroids[3 * k + 1]); ly1 = Math.max(ly1, lawn.centroids[3 * k + 1]); }
        expect(x > lx0 + 0.6 && x < lx1 - 0.6 && y > ly0 + 0.6 && y < ly1 - 0.6, `ground cell ${x},${y} under the lawn`).toBe(false);
      }
      // The display choice recolours without a new run.
      const before = h.tasks.length;
      const maxV = Float32Array.from(r.values);
      (p as unknown as { setShow(s: string, h: number): void }).setShow("min", 0);
      expect(h.tasks.length).toBe(before);
      const minV = (p as unknown as { result: { values: Float32Array } }).result.values;
      for (let c = 0; c < minV.length; c++) expect(minV[c]).toBeLessThan(maxV[c]);
      const el = new FakeEl("div");
      p.render(el as never);
      expect(el.text()).toContain(en.groundTemp.results);
      expect(el.text()).toContain(en.groundTemp.air);
      expect(p.exportData()!.csv.comments.join(" ")).toContain("Trees: none");
      // A tree change drops the result.
      setTreeState({ trees: [{ id: 1, preset: "custom", x: 0, y: 20, z: 0, height: 8, crownBase: 3, crownRadius: 3, shape: "ellipsoid", trunkRadius: 0.2, tauLeaf: 0.05, tauBare: 0.5, deciduous: false }], leafOffMonths: [12, 1, 2] });
      expect(p.exportData()).toBeNull();
    } finally {
      setTreeState({ trees: [], leafOffMonths: [12, 1, 2] });
      p.dispose();
    }
  }, 120_000);

  it("without model surfaces every cell is open ground", async () => {
    const root = model();
    const h = fakeHost(root);
    const p = new gt.GroundTempPanel(h.host);
    (p as unknown as { pool: unknown }).pool = fakePool(2);
    try {
      p.applySettings({ ...gt.defaultGroundTempSettings(), cellSize: 2, spinupDays: 3, useModel: false, openGround: "asphalt-aged" });
      await p.run();
      const r = (p as unknown as { result: { ids: string[]; grids: { kind: string }[] } | null }).result;
      expect(r, (p as unknown as { error: string }).error).not.toBeNull();
      expect(r!.ids).toEqual(["asphalt-aged"]);
      expect(r!.grids.map((g) => g.kind)).toEqual(["ground"]);
    } finally { p.dispose(); }
  }, 120_000);
});
