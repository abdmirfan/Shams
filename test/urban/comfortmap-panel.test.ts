/**
 * Outdoor comfort panel (src/ui/analyses/comfortmap.ts): texts, settings, value helpers, and a run
 * on a small site (a tower, a lawn) with in-process workers and the Baghdad climate file.
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { parseEpw } from "../../src/climate/epw";
import { ar } from "../../src/i18n/ar";
import { en } from "../../src/i18n/en";
import { nearestTriangles } from "../../src/urban/cellmaterial";
import { FakeEl, fakeHost, fakePool, installDom } from "./fakes";

const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
vi.mock("../../src/climate/builtin", () => ({
  loadBuiltinClimate: async () => ({ data: epw, label: "Baghdad ERA5 test", credit: "" }),
}));

type Mod = typeof import("../../src/ui/analyses/comfortmap");
let cm: Mod;
let importObj: typeof import("../../src/import/importer").importObj;
let prepareAssignable: typeof import("../../src/import/importer").prepareAssignable;

beforeAll(async () => {
  installDom();
  (globalThis as unknown as { window: EventTarget }).window ??= new EventTarget();
  cm = await import("../../src/ui/analyses/comfortmap");
  ({ importObj, prepareAssignable } = await import("../../src/import/importer"));
});

describe("texts", () => {
  const keys = (o: unknown, p = ""): string[] => (o && typeof o === "object" && !Array.isArray(o) ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p.slice(0, -1)]);
  const get = (o: unknown, k: string) => k.split(".").reduce((x: any, p) => x?.[p], o);
  const ph = (s: unknown) => (typeof s === "string" ? (s.match(/\{\w+\}/g) ?? []).sort().join() : "");
  it("same keys and placeholders in English and Arabic; Arabic is Arabic; ten categories", () => {
    const E = (en as any).outdoorComfort, A = (ar as any).outdoorComfort;
    expect(keys(A).sort()).toEqual(keys(E).sort());
    for (const k of keys(E)) {
      expect(ph(get(A, k)), k).toBe(ph(get(E, k)));
      const a = get(A, k);
      if (typeof a === "string") expect(a, k).toMatch(/[؀-ۿ]/);
    }
    expect(E.categories).toHaveLength(10);
    expect(A.categories).toHaveLength(10);
    expect(E.petClasses).toHaveLength(9);
    expect(A.petClasses).toHaveLength(9);
  });
});

describe("settings and helpers", () => {
  it("defaults and cleaning", () => {
    expect(cm.defaultComfortSettings()).toEqual({ month: 7, day: 21, show: "utci", hour: 14, openGround: "ground-soil-dry", indoorT: 25, spinupDays: 30, terrain: "suburbs", cellSize: 0, petClo: 0.9, petActivity: 80, petBounds: null, petBoundsSource: "" });
    const c = cm.cleanComfortSettings({ month: 2, day: 30, show: "pmv", hour: 30, openGround: "lava", indoorT: 99, spinupDays: 1, terrain: "moon", cellSize: -3, petClo: 5, petActivity: -1 });
    expect(c).toEqual({ month: 2, day: 28, show: "utci", hour: 23, openGround: "ground-soil-dry", indoorT: 40, spinupDays: 3, terrain: "suburbs", cellSize: 0, petClo: 2, petActivity: 0, petBounds: null, petBoundsSource: "" });
    expect(cm.cleanComfortSettings({ show: "petMax" }).show).toBe("petMax");
    // Custom PET class limits: 8 rising values in -50..70, else the published scale; the source is plain text.
    const k = cm.cleanComfortSettings({ petBounds: [8, 13, 18, 22, 26, 30, 36, 42], petBoundsSource: "  Field study\nBaghdad 2025  " });
    expect(k.petBounds).toEqual([8, 13, 18, 22, 26, 30, 36, 42]);
    expect(k.petBoundsSource).toBe("Field study Baghdad 2025");
    for (const bad of [[1, 2, 3], [8, 13, 18, 18, 26, 30, 36, 42], [8, 13, 18, 22, 26, 30, 36, 99], "4,8", null, [8, 13, NaN, 22, 26, 30, 36, 42]]) expect(cm.cleanComfortSettings({ petBounds: bad }).petBounds).toBeNull();
    expect(cm.cleanComfortSettings({ petBoundsSource: "x".repeat(500) }).petBoundsSource).toHaveLength(200);
  });
  it("map values: hour, maxima, strong-heat hours, difference from open ground; out-of-range blank", () => {
    const utci = new Float32Array(48), tmrt = new Float32Array(48), invalid = new Uint8Array(48);
    for (let k = 0; k < 24; k++) { utci[k] = 30 + k; utci[24 + k] = 20; tmrt[k] = 40 + k; tmrt[24 + k] = 25; }
    invalid[23] = 2; invalid[24 + 5] = 1;
    const open = { utci: new Float32Array(24).fill(35), tmrt: new Float32Array(24), invalid: new Uint8Array(24), surface: new Float32Array(24) };
    const r = { utci, tmrt, invalid, open };
    expect(Array.from(cm.comfortValues(r, 2, "utci", 5))).toEqual([35, 20]);
    // Hour 23 of person 0 is out of range: no daily maximum or count for that person (as PET's maximum).
    expect(Number.isNaN(cm.comfortValues(r, 2, "utciMax", 0)[0])).toBe(true);
    expect(cm.comfortValues(r, 2, "utciMax", 0)[1]).toBe(20);
    expect(Number.isNaN(cm.comfortValues(r, 2, "heatHours", 0)[0])).toBe(true);
    invalid[23] = 0;
    expect(Array.from(cm.comfortValues(r, 2, "utciMax", 0))).toEqual([53, 20]);
    expect(Array.from(cm.comfortValues(r, 2, "heatHours", 0))).toEqual([15, 0]); // above 38: 39..53 at hours 9..23 (38 itself is "strong", not "very strong")
    invalid[23] = 2;
    expect(Array.from(cm.comfortValues(r, 2, "vsOpen", 10))).toEqual([5, -15]);
    expect(Array.from(cm.comfortValues(r, 2, "mrtMax", 0))).toEqual([63, 25]);
    expect(Number.isNaN(cm.comfortValues(r, 2, "utci", 23)[0])).toBe(true);
    // PET: the hour's value; the day's maximum is blank when an hour has no steady state.
    const pet = new Float32Array(48);
    for (let k = 0; k < 24; k++) { pet[k] = 25 + k; pet[24 + k] = 20; }
    pet[24 + 3] = NaN;
    const rp = { ...r, pet };
    expect(Array.from(cm.comfortValues(rp, 2, "pet", 5))).toEqual([30, 20]);
    expect(Array.from(cm.comfortValues(rp, 2, "petMax", 0))[0]).toBe(48);
    expect(Number.isNaN(cm.comfortValues(rp, 2, "petMax", 0)[1])).toBe(true);
    expect(Number.isNaN(cm.comfortValues(r, 2, "pet", 5)[0])).toBe(true); // no PET run
    const ps = cm.petClassShares(Float32Array.of(3, 20, 30, 50, NaN), Float32Array.of(1, 1, 1, 1, 9));
    expect(ps).toEqual([0.25, 0, 0, 0, 0.25, 0, 0.25, 0, 0.25]);
    // A hot-climate scale: 30 is no longer "moderate heat stress" but within the warm neutral band.
    const hot = [8, 13, 18, 22, 26, 31, 36, 42];
    expect(cm.petClassShares(Float32Array.of(3, 20, 30, 50, NaN), Float32Array.of(1, 1, 1, 1, 9), hot)).toEqual([0.25, 0, 0, 0.25, 0, 0.25, 0, 0, 0.25]);
    const sh = cm.categoryShares(Float32Array.of(20, 30, 40, NaN), Float32Array.of(1, 1, 2, 5));
    expect(sh[5]).toBeCloseTo(0.25); expect(sh[6]).toBeCloseTo(0.25); expect(sh[8]).toBeCloseTo(0.5);
  });
  it("air above 50 °C (audit ACC-1): the hours count as heat stress and in the daily maximum, never dropped", () => {
    // Six hours at UTCI 45, three of them with air above 50 °C (evaluated at the limit): all six count.
    const utci = new Float32Array(24).fill(30), tmrt = new Float32Array(24).fill(30), invalid = new Uint8Array(24);
    for (let k = 10; k < 16; k++) utci[k] = 45;
    for (let k = 13; k < 16; k++) invalid[k] = 3;
    utci[14] = 47;
    const open = { utci: new Float32Array(24), tmrt: new Float32Array(24), invalid: invalid.slice(), surface: new Float32Array(24) };
    const r = { utci, tmrt, invalid, open };
    expect(cm.comfortValues(r, 1, "heatHours", 0)[0]).toBe(6);
    expect(cm.comfortValues(r, 1, "utciMax", 0)[0]).toBe(47);
    expect(cm.comfortValues(r, 1, "utci", 14)[0]).toBe(47);
    expect(Number.isNaN(cm.comfortValues(r, 1, "vsOpen", 14)[0])).toBe(true);
    expect(cm.hotAirHours(r)).toEqual([13, 14, 15]);
    expect(cm.hourRanges([13, 14, 15, 20])).toBe("13:00–16:00, 20:00–21:00");
  });
  it("30 July in Baghdad, shipped climate (audit ACC-1): 15 hours above 38 °C for a person in the sun, not 11", async () => {
    const { utciOf, UTCI_HOT_AIR } = await import("../../src/urban/comfortrun");
    const rel = JSON.parse(readFileSync("data/epw/releases.json", "utf8")).default as string;
    const d = parseEpw(readFileSync(`data/epw/${rel}/IRQ_Baghdad_ERA5-Shams_${rel}.epw`, "utf8"));
    const i0 = (181 + 30 - 1) * 24; // 30 July, hour ending 01:00
    expect([d.month[i0], d.day[i0]]).toEqual([7, 30]);
    const m = (a: ArrayLike<number>, i: number) => (a[i - 1] + a[i]) / 2; // hour means, as the run
    const air: number[] = [], wind: number[] = [], rh: number[] = [];
    for (let h = 0; h < 24; h++) { air.push(m(d.dryBulb, i0 + h)); wind.push(m(d.windSpeed, i0 + h)); rh.push(m(d.rh, i0 + h)); }
    const tmrt = Float32Array.from(air, (a, h) => a + (h >= 7 && h <= 17 ? 25 : -5));
    const u = utciOf(tmrt, 1, air, wind, rh);
    const hotHours = [...u.invalid].flatMap((v, h) => (v === UTCI_HOT_AIR ? [h] : []));
    expect(hotHours).toEqual([13, 14, 15, 16]);
    expect(hotHours.every((h) => air[h] > 50)).toBe(true);
    for (const h of hotHours) expect(u.utci[h]).toBeGreaterThan(46); // extreme heat stress even at the 50 °C limit
    const r = { utci: u.utci, tmrt, invalid: u.invalid, open: { ...u, tmrt, surface: new Float32Array(24) } };
    expect(cm.comfortValues(r, 1, "heatHours", 0)[0]).toBe(15);
    const max = cm.comfortValues(r, 1, "utciMax", 0)[0];
    expect(max).toBe(Math.max(...u.utci));
    expect(hotHours).toContain(u.utci.indexOf(max)); // the day's hottest hour is one of the hot-air hours
  });
  it("nearest triangle of a cell (worker side)", () => {
    // Two squares: z = 0 (triangles 0, 1) and x = 5 (triangles 2, 3).
    const pos = Float32Array.of(0, 0, 0, 4, 0, 0, 4, 4, 0, 0, 0, 0, 4, 4, 0, 0, 4, 0, 5, 0, 0, 5, 4, 0, 5, 4, 4, 5, 0, 0, 5, 4, 4, 5, 0, 4);
    const t = nearestTriangles(pos, Float32Array.of(3, 1, 0, 1, 3, 0, 5, 3, 1, 5, 1, 3, 5.02, 1, 3, 9, 9, 9), 0.05);
    expect(Array.from(t)).toEqual([0, 1, 2, 3, 3, -1]);
  });
});

/** Y-up OBJ box (world x, y, z with z up). */
const box = (x0: number, y0: number, x1: number, y1: number, z1: number, base: number, mat: string) => {
  const v = [[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return v.map(([x, y, z]) => `v ${x} ${z} ${-y}`).join("\n") + `\nusemtl ${mat}\n` + f.map((t) => `f ${t.map((k) => k + base + 1).join(" ")}`).join("\n") + "\n";
};

describe("a run on a small site, 21 July in Baghdad", () => {
  it("shade of the tower is cooler than the open, its sunlit west side hotter; display, CSV", async () => {
    const mtl = "newmtl Mat5\nKd 0.8 0.8 0.8\nnewmtl Green\nKd 0.2 0.6 0.2\n";
    const obj = "mtllib m.mtl\n" + "o Tower\n" + box(0, 0, 10, 10, 12, 0, "Mat5") + "o Lawn\n" + box(20, 0, 30, 10, 0.05, 8, "Green") + "o Corner\n" + box(-15, -15, -14, -14, 0.5, 16, "Mat5") + "o Corner2\n" + box(39, 24, 40, 25, 0.5, 24, "Mat5");
    const m = importObj(obj, "site.obj", mtl);
    prepareAssignable(m.root);
    const h = fakeHost(m.root);
    const p = new cm.ComfortMapPanel(h.host);
    (p as unknown as { pool: unknown }).pool = fakePool(2);
    try {
      p.applySettings({ ...cm.defaultComfortSettings(), cellSize: 1, spinupDays: 4, hour: 16 });
      const going = p.run();
      expect(p.isRunning()).toBe(true);
      await going;
      expect(p.isRunning()).toBe(false);
      const ex = p.exportData();
      expect(ex, `run failed: ${(p as unknown as { error: string }).error}`).not.toBeNull();
      expect(ex!.kind).toBe("outdoorComfort");
      const r = (p as unknown as { result: { run: import("../../src/urban/comfortrun").ComfortRunResult; persons: number; buildingCells: number; grids: { kind: string; count: number; centroids: Float32Array }[]; offsets: number[] } }).result;
      expect(r.buildingCells).toBeGreaterThan(400);
      expect(r.run.unmatchedShare).toBeLessThan(0.01);
      // Persons east (shade at 16:00) and west (sunlit wall) of the tower, 1.5 m from it.
      const find = (x: number, y: number) => {
        let best = -1, bd = Infinity;
        r.grids.forEach((g, gi) => { for (let j = 0; j < g.count; j++) { const d = Math.hypot(g.centroids[3 * j] - x, g.centroids[3 * j + 1] - y); if (d < bd) { bd = d; best = r.offsets[gi] + j; } } });
        return best;
      };
      // The importer may move the model: place the persons from the tower's own box.
      const tb = new THREE.Box3();
      m.root.updateMatrixWorld(true);
      m.root.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh) { const g = me.geometry.clone().applyMatrix4(me.matrixWorld); g.computeBoundingBox(); if (g.boundingBox!.max.z > 11) tb.union(g.boundingBox!); } });
      const cy = (tb.min.y + tb.max.y) / 2;
      expect(tb.max.x - tb.min.x).toBeLessThan(10.5);
      const east = find(tb.max.x + 1.5, cy), west = find(tb.min.x - 1.5, cy), H = 16;
      const u = (q: number) => r.run.utci[24 * q + H], tm = (q: number) => r.run.tmrt[24 * q + H];
      process.stderr.write(`U1 panel 16:00: UTCI west ${u(west).toFixed(1)} (Tmrt ${tm(west).toFixed(1)}), open ${r.run.open.utci[H].toFixed(1)} (${r.run.open.tmrt[H].toFixed(1)}), east ${u(east).toFixed(1)} (${tm(east).toFixed(1)}); persons ${r.persons}, wall cells ${r.buildingCells}\n`);
      expect(u(east)).toBeLessThan(r.run.open.utci[H] - 3);
      expect(tm(west)).toBeGreaterThan(r.run.open.tmrt[H]);
      // PET for every person and hour, in the workers; the open-ground reference too.
      const pt = r.run.pet!;
      expect(pt.length).toBe(24 * r.persons);
      const blank = pt.reduce((a, v) => a + (Number.isFinite(v) ? 0 : 1), 0);
      const pq = (q: number) => pt[24 * q + H];
      process.stderr.write(`U1 panel 16:00 PET: west ${pq(west).toFixed(1)}, open ${r.run.open.pet![H].toFixed(1)}, east ${pq(east).toFixed(1)}; no steady state ${blank} of ${pt.length}\n`);
      expect(Number.isFinite(r.run.open.pet![H])).toBe(true);
      expect(pq(east)).toBeLessThan(r.run.open.pet![H] - 3);
      expect(blank / pt.length).toBeLessThan(0.01);
      // Spot check against a direct PET call with the same inputs.
      const { pet: petOf, petBody, windAtBodyHeight, PET_STANDARD_PERSON } = await import("../../src/climate/pet");
      const { dayOfYear } = await import("../../src/solar/time");
      const hm = (await import("../../src/urban/comfortrun")).hourMeans;
      const pHpa = hm(epw.pressure, dayOfYear({ month: 7, day: 21 }))[H] / 100;
      expect(pq(west)).toBeCloseTo(petOf(r.run.air[H], tm(west), windAtBodyHeight(r.run.wind[H]), r.run.rh[H], pHpa, petBody(PET_STANDARD_PERSON)), 3);
      // Display choices recolour without a new run.
      const before = h.tasks.length;
      (p as unknown as { setShow(s: string, h: number): void }).setShow("heatHours", 16);
      expect(h.tasks.length).toBe(before);
      const el = new FakeEl("div");
      p.render(el as never);
      expect(el.text()).toContain(en.outdoorComfort.results);
      expect(el.text()).toContain(en.outdoorComfort.openUtci);
      expect(p.exportData()!.csv.comments.join(" ")).toContain("Standing person");
      (p as unknown as { setShow(s: string, h: number): void }).setShow("pet", 16);
      expect(h.tasks.length).toBe(before);
      const el2 = new FakeEl("div");
      p.render(el2 as never);
      expect(el2.text()).toContain(en.outdoorComfort.openPet);
      expect(el2.text()).toContain(en.outdoorComfort.petClasses[8]);
      const ex2 = p.exportData()!;
      expect(ex2.legendTitle).toBe(en.outdoorComfort.legendNames.pet);
      expect(ex2.sheet.method).toContain("Höppe");
      expect(ex2.label).toContain("16:00");
      expect(ex2.sheet.method).toContain("Matzarakis & Mayer 1996");
      // Custom class limits apply to the shown result without a new run, and are named with their source.
      p.applySettings({ ...p.getSettings(), petBounds: [8, 13, 18, 22, 26, 31, 36, 42], petBoundsSource: "Local survey" });
      expect(h.tasks.length).toBe(before);
      const el3 = new FakeEl("div");
      p.render(el3 as never);
      expect(el3.text()).toContain("custom limits 8, 13, 18, 22, 26, 31, 36, 42");
      expect(el3.text()).toContain("Local survey");
      expect(p.exportData()!.sheet.method).toContain("Local survey");
    } finally {
      p.dispose();
    }
  }, 180_000);

  it("raised ground (review S6): persons on a 1 m plaza and on steps, none on a tower's paved roof (warned)", async () => {
    const mtl = "newmtl Paving\nKd 0.6 0.6 0.6\nnewmtl Mat5\nKd 0.8 0.8 0.8\n";
    const steps = [0.15, 0.3, 0.45].map((z, k) => box(20 + k, 0, 21 + k, 4, z, 16 + 8 * k, "Mat5")).join("");
    const obj = "mtllib m.mtl\n" + "o Plaza\n" + box(0, 0, 10, 10, 1, 0, "Paving") + "o Tower\n" + box(0, 20, 8, 28, 12, 8, "Paving") + "o Steps\n" + steps.replace(/^/, "");
    const m = importObj(obj, "raised.obj", mtl);
    prepareAssignable(m.root);
    const h = fakeHost(m.root);
    const p = new cm.ComfortMapPanel(h.host);
    (p as unknown as { pool: unknown }).pool = fakePool(2);
    try {
      p.applySettings({ ...cm.defaultComfortSettings(), cellSize: 1, spinupDays: 3, hour: 12 });
      await p.run();
      const ex = p.exportData();
      expect(ex, `run failed: ${(p as unknown as { error: string }).error}`).not.toBeNull();
      const r = (p as unknown as { result: { run: import("../../src/urban/comfortrun").ComfortRunResult; raisedGround: { cells: number; area: number }; raisedRoofArea: number; grids: { count: number; centroids: Float32Array }[] } }).result;
      let minZ = Infinity;
      for (const g of r.grids) for (let j = 0; j < g.count; j++) minZ = Math.min(minZ, g.centroids[3 * j + 2]);
      const at = (dz: number) => r.grids.reduce((k, g) => { for (let j = 0; j < g.count; j++) if (Math.abs(g.centroids[3 * j + 2] - minZ - dz) < 0.02) k++; return k; }, 0);
      process.stderr.write(`raised ground: ${r.raisedGround.cells} cells (${r.raisedGround.area.toFixed(0)} m2) with persons; plaza top ${at(1)}, steps ${at(0.45)}/${at(0.3)}; tower roof ${at(12)}; paved roof left ${r.raisedRoofArea.toFixed(0)} m2\n`);
      expect(at(1)).toBe(100);
      expect(at(0.45)).toBeGreaterThan(0);
      expect(at(12)).toBe(0);
      expect(r.raisedRoofArea).toBeCloseTo(64, 0);
      const el = new FakeEl("div");
      p.render(el as never);
      expect(el.text()).toContain(en.outdoorComfort.raisedDropped.split("{a}")[1].slice(0, 30));
    } finally {
      p.dispose();
    }
  }, 180_000);

  it("glass (review S7): sun through a glass canopy at τ_sol, none through an opaque one; context glass that lets sun through is kept", async () => {
    const mtl = "newmtl Glass\nKd 0.8 0.9 1\nnewmtl Mat5\nKd 0.8 0.8 0.8\n";
    const slab = (x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, base: number, mat: string) =>
      box(x0, y0, x1, y1, z1, base, mat).replace(/^v (\S+) 0 (\S+)$/gm, `v $1 ${z0} $2`);
    const obj = "mtllib m.mtl\n" + "o GlassCanopy\n" + slab(0, 0, 12, 12, 3, 3.02, 0, "Glass") + "o Canopy\n" + slab(30, 0, 42, 12, 3, 3.02, 8, "Mat5") + "o Anchor\n" + box(60, 0, 61, 1, 0.05, 16, "Mat5");
    const m = importObj(obj, "glass.obj", mtl);
    prepareAssignable(m.root);
    let glassMeshes = 0;
    m.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.userData.glass) glassMeshes++; });
    expect(glassMeshes).toBeGreaterThan(0);
    const h = fakeHost(m.root);
    const p = new cm.ComfortMapPanel(h.host);
    (p as unknown as { pool: unknown }).pool = fakePool(2);
    try {
      p.applySettings({ ...cm.defaultComfortSettings(), cellSize: 1, spinupDays: 3, hour: 11 });
      await p.run();
      expect(p.exportData(), `run failed: ${(p as unknown as { error: string }).error}`).not.toBeNull();
      const r = (p as unknown as { result: { run: import("../../src/urban/comfortrun").ComfortRunResult; grids: { count: number; centroids: Float32Array }[]; offsets: number[]; freeCells: number } }).result;
      const tb = new THREE.Box3();
      m.root.updateMatrixWorld(true);
      m.root.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh && me.userData.glass) { const g = me.geometry.clone().applyMatrix4(me.matrixWorld); g.computeBoundingBox(); tb.union(g.boundingBox!); } });
      let minZ = Infinity, onTop = 0;
      for (const g of r.grids) for (let j = 0; j < g.count; j++) minZ = Math.min(minZ, g.centroids[3 * j + 2]);
      for (const g of r.grids) for (let j = 0; j < g.count; j++) if (g.centroids[3 * j + 2] > minZ + 1) onTop++;
      expect(onTop).toBe(0); // no one stands on the canopies
      const find = (x: number, y: number) => {
        let best = -1, bd = Infinity;
        r.grids.forEach((g, gi) => { for (let j = 0; j < g.count; j++) { const d = Math.hypot(g.centroids[3 * j] - x, g.centroids[3 * j + 1] - y); if (d < bd) { bd = d; best = r.offsets[gi] + j; } } });
        return best;
      };
      const cx = (tb.min.x + tb.max.x) / 2, cy = (tb.min.y + tb.max.y) / 2;
      const underGlass = find(cx, cy), underOpaque = find(cx + 30, cy), H = 11;
      const tm = (q: number) => r.run.tmrt[24 * q + H];
      process.stderr.write(`11:00 T_mrt: under glass canopy ${tm(underGlass).toFixed(1)}, under opaque canopy ${tm(underOpaque).toFixed(1)}, open ${r.run.open.tmrt[H].toFixed(1)}; free-standing cells ${r.freeCells}\n`);
      expect(tm(underGlass)).toBeGreaterThan(tm(underOpaque) + 5);
      expect(tm(underGlass)).toBeLessThan(r.run.open.tmrt[H]);
      expect(r.run.unmatchedShare).toBeLessThan(0.01);
    } finally {
      p.dispose();
    }
    // Context glass that lets sunlight through: left out by the shared mesh collection, kept here.
    const root = new THREE.Group();
    const g = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    Object.assign(g.userData, { glass: true, letsSunThrough: true, role: "context" });
    root.add(g, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()));
    const gi = cm.glassMeshInputs(root);
    expect(gi).toHaveLength(1);
    expect(gi[0].blocker).toBe(false);
    expect(gi[0].analysis).toBe(true);
    expect((await cm.worldTriangles(gi, async () => undefined)).length).toBe(12 * 9);
  }, 180_000);
});
