/**
 * Natural ventilation panel (src/ui/analyses/ventilation.ts): texts, settings, the room grid, and a
 * year run on the EnergyPlus fixture room through a fake room store, in-process workers and the
 * Baghdad climate file.
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { parseEpw } from "../../src/climate/epw";
import type { EnergyAperture, EnergyFace, EnergyRoom, Polygon } from "../../src/energy/model";
import { ar } from "../../src/i18n/ar";
import { en } from "../../src/i18n/en";
import { runVentilation, VENT_DEFAULTS } from "../../src/ventilation/annual";
import { cellValues, roomGrid } from "../../src/ventilation/roomgrid";
import { FakeEl, fakeHost, fakePool, installDom } from "../urban/fakes";

const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
vi.mock("../../src/climate/builtin", () => ({
  loadBuiltinClimate: async () => ({ data: epw, label: "Baghdad ERA5 test", credit: "" }),
}));

type Mod = typeof import("../../src/ui/analyses/ventilation");
let vp: Mod;

beforeAll(async () => {
  installDom();
  (globalThis as unknown as { window: EventTarget }).window ??= new EventTarget();
  vp = await import("../../src/ui/analyses/ventilation");
});

const ap = (id: string, polygon: Polygon): EnergyAperture => ({ id, name: id, polygon, glazingId: "generic-window", operable: true, openFraction: 0.5 });
const face = (id: string, type: EnergyFace["type"], polygon: Polygon, apertures: EnergyAperture[] = [], outdoors = true): EnergyFace => ({
  id, name: id, type, polygon, boundary: outdoors ? { kind: "outdoors", sun: true, wind: true } : { kind: "ground" }, constructionId: null, apertures, doors: [],
});

/** A 6 × 5 × 3 m room at x offset dx: windows south and north (cross), or none. */
function room(id: string, dx: number, windows: boolean): EnergyRoom {
  const P = (p: number[][]): Polygon => p.map(([x, y, z]) => [x + dx, y, z] as [number, number, number]);
  const faces = [
    face(`${id}S`, "wall", P([[0, 0, 3], [0, 0, 0], [6, 0, 0], [6, 0, 3]]), windows ? [ap(`${id}WinS`, P([[2, 0, 2.4], [2, 0, 0.9], [4, 0, 0.9], [4, 0, 2.4]]))] : []),
    face(`${id}E`, "wall", P([[6, 0, 3], [6, 0, 0], [6, 5, 0], [6, 5, 3]])),
    face(`${id}N`, "wall", P([[6, 5, 3], [6, 5, 0], [0, 5, 0], [0, 5, 3]]), windows ? [ap(`${id}WinN`, P([[4, 5, 2.4], [4, 5, 0.9], [2, 5, 0.9], [2, 5, 2.4]]))] : []),
    face(`${id}W`, "wall", P([[0, 5, 3], [0, 5, 0], [0, 0, 0], [0, 0, 3]])),
    face(`${id}R`, "roof", P([[0, 5, 3], [0, 0, 3], [6, 0, 3], [6, 5, 3]])),
    face(`${id}F`, "floor", P([[6, 5, 0], [6, 0, 0], [0, 0, 0], [0, 5, 0]]), [], false),
  ];
  return { id, name: id.toUpperCase(), faces, programId: "p", constructionSetId: "c", conditioned: false, regularlyOccupied: true, multiplier: 1, sourceObjectIds: [] };
}

/** A stand-in for the app's room store. */
function roomStore(rooms: EnergyRoom[]) {
  let version = 1;
  const subs = new Set<(s: { version: number } | null) => void>();
  return {
    calls: 0,
    rooms(signal?: AbortSignal) { this.calls++; if (signal?.aborted) return Promise.reject(new DOMException("aborted", "AbortError")); return Promise.resolve({ rooms, shades: [], issues: [], version }); },
    subscribe(fn: (s: { version: number } | null) => void) { subs.add(fn); return () => subs.delete(fn); },
    change() { version++; for (const f of subs) f(null); },
    listeners: () => subs.size,
  };
}

describe("texts", () => {
  const keys = (o: unknown, p = ""): string[] => (o && typeof o === "object" && !Array.isArray(o) ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p.slice(0, -1)]);
  const get = (o: unknown, k: string) => k.split(".").reduce((x: any, p) => x?.[p], o);
  const ph = (s: unknown) => (typeof s === "string" ? (s.match(/\{\w+\}/g) ?? []).sort().join() : "");
  it("same keys and placeholders in English and Arabic; Arabic is Arabic", () => {
    const E = (en as any).crossVent, A = (ar as any).crossVent;
    expect(keys(A).sort()).toEqual(keys(E).sort());
    for (const k of keys(E)) {
      expect(ph(get(A, k)), k).toBe(ph(get(E, k)));
      const a = get(A, k);
      if (typeof a === "string") expect(a, k).toMatch(/[؀-ۿ]/);
    }
  });
});

describe("settings", () => {
  it("defaults: suburbs, 2 K, 08:00–18:00, target 5 per hour, useful from 20 °C, automatic ground, mean shown", () => {
    expect(vp.defaultVentSettings()).toEqual({ terrain: "suburbs", dT: 2, from: 8, to: 18, targetAch: 5, usefulMin: 20, groundLevel: null, show: "mean" });
  });
  it("cleans junk and keeps from ≠ to", () => {
    expect(vp.cleanVentSettings({ terrain: "moon", dT: 40, from: -3, to: 99, targetAch: 0, usefulMin: "x", groundLevel: "low", show: "max" }))
      .toEqual({ terrain: "suburbs", dT: 10, from: 0, to: 24, targetAch: 0.1, usefulMin: 20, groundLevel: null, show: "mean" });
    expect(vp.cleanVentSettings({ groundLevel: -2.5 }).groundLevel).toBe(-2.5);
    const c = vp.cleanVentSettings({ from: 18, to: 18 });
    expect(c.from).not.toBe(c.to);
    expect(vp.cleanVentSettings(null)).toEqual(vp.defaultVentSettings());
  });
  it("round-trips through the panel", () => {
    const h = fakeHost();
    const p = new vp.VentilationPanel(h.host);
    const s = { terrain: "city" as const, dT: 3, from: 20, to: 6, targetAch: 10, usefulMin: 18, groundLevel: 12.5, show: "p10" as const };
    p.applySettings(JSON.parse(JSON.stringify(s)));
    expect(p.getSettings()).toEqual(s);
    p.applySettings(undefined);
    expect(p.getSettings()).toEqual(vp.defaultVentSettings());
    p.dispose();
  });
});

describe("hour pickers", () => {
  it("From 00:00 then To 24:00 keeps the whole day", async () => {
    const THREE = await import("three");
    const h = fakeHost(new THREE.Group());
    (h.host as unknown as { services: unknown }).services = { rooms: roomStore([]) };
    const p = new vp.VentilationPanel(h.host);
    p.applySettings({ from: 0, to: 18 });
    const el = new FakeEl("div");
    p.render(el as never);
    const selects = el.find((e) => e.tagName === "select" && e.children.some((c) => typeof c !== "string" && c.text().includes("24:00")));
    expect(selects.length).toBe(1);
    selects[0].fire("change", { target: { value: "24" } });
    expect(p.getSettings()).toMatchObject({ from: 0, to: 24 });
    p.dispose();
  });
});

describe("room grid", () => {
  it("one cell per room face with its area and outward normal; every face's value is its room's", () => {
    const rg = roomGrid([room("a", 0, true), room("b", 10, false)]);
    expect(rg.grid.count).toBe(12);
    expect(Array.from(rg.roomOf)).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
    let area = 0;
    for (let c = 0; c < 6; c++) area += rg.grid.areas[c];
    expect(area).toBeCloseTo(2 * (6 * 3 + 5 * 3 + 6 * 5), 4);
    // South wall faces -y, roof +z, floor -z; each cell's triangles match the stored normal.
    expect(Array.from(rg.grid.normals.subarray(0, 3)).map((x) => Math.round(x))).toEqual([0, -1, 0]);
    expect(Array.from(rg.grid.normals.subarray(12, 15)).map((x) => Math.round(x))).toEqual([0, 0, 1]);
    expect(Array.from(rg.grid.normals.subarray(15, 18)).map((x) => Math.round(x))).toEqual([0, 0, -1]);
    const g = rg.grid;
    for (let t = 0; t < g.triangleCell.length; t++) {
      const c = g.triangleCell[t], [i, j, k] = [g.faces[3 * t], g.faces[3 * t + 1], g.faces[3 * t + 2]];
      const v = (n: number) => [g.vertices[3 * n], g.vertices[3 * n + 1], g.vertices[3 * n + 2]];
      const [a, b, d] = [v(i), v(j), v(k)];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      expect(n[0] * g.normals[3 * c] + n[1] * g.normals[3 * c + 1] + n[2] * g.normals[3 * c + 2], `triangle ${t}`).toBeGreaterThan(0);
    }
    expect(Array.from(cellValues(rg, [7, 2]))).toEqual([7, 7, 7, 7, 7, 7, 2, 2, 2, 2, 2, 2]);
  });
});

describe("a year in Baghdad", () => {
  it("no room store: says so and does not run", async () => {
    const h = fakeHost(new (await import("three")).Group());
    const p = new vp.VentilationPanel(h.host);
    const el = new FakeEl("div");
    p.render(el as never);
    expect(el.text()).toContain(en.crossVent.noRooms);
    await p.run();
    expect(p.exportData()).toBeNull();
    p.dispose();
  });

  it("the workers give the same air changes as the plain year runner; table, closed room, legend, CSV columns, stale on room change", async () => {
    const THREE = await import("three");
    const rooms = [room("a", 0, true), room("b", 10, false)];
    const store = roomStore(rooms);
    const h = fakeHost(new THREE.Group());
    (h.host as unknown as { services: unknown }).services = { rooms: store };
    const p = new vp.VentilationPanel(h.host);
    expect(store.listeners()).toBe(1);
    (p as unknown as { pool: unknown }).pool = fakePool(2);
    try {
      expect(p.isRunning()).toBe(false);
      const going = p.run();
      expect(p.isRunning()).toBe(true);
      await going;
      expect(p.isRunning()).toBe(false);
      const ex = p.exportData();
      expect(ex, (p as unknown as { error: string }).error ?? "run failed").not.toBeNull();
      expect(ex!.kind).toBe("crossVent");
      const r = (p as unknown as { result: { rows: { id: string; ach: Float32Array; mean: number; cross: boolean }[]; closed: string[]; values: Float32Array; counted: number } }).result;
      expect(r.rows.map((x) => x.id)).toEqual(["a"]);
      expect(r.rows[0].cross).toBe(true);
      expect(r.closed).toEqual(["B"]);
      expect(r.counted).toBe(365 * 10);
      // Same numbers as the year runner on this thread.
      const e = epw;
      const plain = runVentilation(rooms, 0, { dryBulb: e.dryBulb, windSpeed: e.windSpeed, windDir: e.windDir, pressure: e.pressure }, VENT_DEFAULTS)!;
      expect(plain.rooms.map((x) => x.id)).toEqual(["a"]);
      expect(plain.rooms[0].mean).toBeCloseTo(r.rows[0].mean, 9);
      for (let i = 0; i < 8760; i += 97) {
        const a = plain.rooms[0].ach[i], b = r.rows[0].ach[i];
        if (Number.isNaN(a)) expect(b).toBeNaN(); else expect(b).toBeCloseTo(a, 9);
      }
      process.stderr.write(`crossVent panel: room A mean ${r.rows[0].mean.toFixed(1)} ach over the counted hours\n`);
      expect(r.rows[0].mean).toBeGreaterThan(1);
      // Only room A's six faces are coloured, all with its mean.
      expect(r.values.length).toBe(6);
      for (const v of r.values) expect(v).toBeCloseTo(r.rows[0].mean, 5);
      expect(ex!.legend.max).toBeGreaterThanOrEqual(r.rows[0].mean);
      // Panel text: results table, closed-room warning.
      const el = new FakeEl("div");
      p.render(el as never);
      expect(el.text()).toContain(en.crossVent.results);
      expect(el.text()).toContain(en.crossVent.crossYes);
      expect(el.text()).toContain("B");
      // A share: recolour without a new run.
      const tasks = h.tasks.length;
      (p as unknown as { setShow(s: string): void }).setShow("atTarget");
      expect(h.tasks.length).toBe(tasks);
      expect(p.exportData()!.unit).toBe("%");
      expect(p.exportData()!.legend.max).toBe(100);
      // The hourly CSV: one row per hour, one air-change column per room.
      const res = (p as unknown as { result: Parameters<typeof vp.ventColumns>[0] }).result;
      expect(vp.ventColumns(res)).toEqual(["month", "day", "hour", "outdoor_c", "wind_m_s", "wind_dir_deg", "outdoor_air_useful", "ach_a"]);
      const rowsOut = [...vp.ventRows(res)];
      expect(rowsOut.length).toBe(8760);
      expect(rowsOut[0].slice(0, 3)).toEqual([1, 1, 0]);
      expect(rowsOut[8759].slice(0, 3)).toEqual([12, 31, 23]);
      expect(ex!.csv.comments.join(" ")).toContain("No operable window in a wall (left out): B");
      // The rooms change: the result is kept but marked out of date.
      store.change();
      const el2 = new FakeEl("div");
      p.render(el2 as never);
      expect(el2.text()).toContain(en.crossVent.stale);
    } finally {
      p.dispose();
    }
    expect(store.listeners()).toBe(0);
  }, 60_000);
});
