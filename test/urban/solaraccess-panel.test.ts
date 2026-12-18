/**
 * The Solar access panel (src/ui/analyses/solaraccess.ts): settings, the vertical sky component on a
 * small scene, and the solar envelope of a square site next to one context block, with in-process workers.
 */
import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { sunVectors } from "../../src/analysis";
import { en } from "../../src/i18n/en";
import { DEFAULT_SITE } from "../../src/site";
import { siteLattice } from "../../src/urban/envelope";
import { box, FakeEl, fakeHost, fakePool, installDom } from "./fakes";

const saved: { name: string; text: string }[] = [];
vi.mock("../../src/export/save", () => ({
  pickSaveTarget: async (name: string) => ({ label: name, write: async (b: Blob) => { saved.push({ name, text: await b.text() }); } }),
}));

type Mod = typeof import("../../src/ui/analyses/solaraccess");
type Core = typeof import("../../src/ui/analyses/envelopecore");
let sa: Mod;
let core: Core;
let common: typeof import("../../src/ui/analyses/urbancommon");

beforeAll(async () => {
  installDom();
  sa = await import("../../src/ui/analyses/solaraccess");
  core = await import("../../src/ui/analyses/envelopecore");
  common = await import("../../src/ui/analyses/urbancommon");
});

type Priv = { pool: unknown };

describe("registry and settings", () => {
  it("is registered in the urban tab, English and Arabic titles", async () => {
    const { ALL_ANALYSES: ANALYSES } = await import("../../src/ui/analyses"); // full registry: some are hidden from the app for now
    const m = ANALYSES.find((a) => a.id === "solarAccess");
    expect(m?.tab).toBe("urban");
    expect(m?.title()).toBe("Solar access");
    // This thread's panels, in order (other threads add their own panels after them).
    const mine = ["pv", "daylight", "sky", "solarAccess", "trees", "groundTemp", "outdoorComfort"];
    expect(ANALYSES.map((a) => a.id).filter((id) => mine.includes(id))).toEqual(mine);
  });

  it("defaults follow the brief", () => {
    const d = sa.defaultSolarSettings();
    expect(d).toMatchObject({ verticalOnly: false, rays: 2048, envelope: "rights", period: "winter", timestep: 4, heightCap: 30, spacing: 1, baseHeight: 0, hourFrom: 9, hourTo: 15, view: "rights" });
  });

  it("round-trips and applySettings(undefined) gives the defaults", () => {
    const h = fakeHost();
    const p = new sa.SolarAccessPanel(h.host);
    const s = {
      verticalOnly: true, rays: 4096, cellSize: 0.5, envelope: "both" as const, period: "custom" as const, customStart: { month: 6, day: 21 }, customEnd: { month: 9, day: 23 },
      hourFrom: 8, hourTo: 16, timestep: 2 as const, heightCap: 45, spacing: 2, baseHeight: 3.5, view: "collection" as const, protectGround: true,
      minAltitude: 12, cutoffHours: 2, protect: "fence" as const, fenceHeight: 2.5, southFacing: true,
      site: [[0, 0], [20, 0], [20, 20], [0, 20]] as [number, number][], holes: [[[5, 5], [8, 5], [8, 8]]] as [number, number][][],
    };
    p.applySettings(JSON.parse(JSON.stringify(s)));
    expect(p.getSettings()).toEqual(s);
    p.applySettings(undefined);
    expect(p.getSettings()).toEqual(sa.defaultSolarSettings());
    p.dispose();
  });

  it("validates", () => {
    const c = sa.cleanSolarSettings({ rays: 5, envelope: "x", period: 3, customStart: { month: 2, day: 40 }, customEnd: "a", hourFrom: 20, hourTo: 3, timestep: 3, heightCap: -1, spacing: 0, baseHeight: "a", view: "collection", verticalOnly: 1 });
    expect(c).toMatchObject({ rays: 2048, envelope: "rights", period: "winter", customStart: { month: 2, day: 28 }, customEnd: { month: 12, day: 21 }, hourFrom: 20, hourTo: 20, timestep: 4, heightCap: 1, spacing: 0.1, baseHeight: 0, view: "rights", verticalOnly: false });
    expect(sa.cleanSolarSettings(null)).toEqual(sa.defaultSolarSettings());
    // The saved site: junk gives no site; a courtyard outside the site is dropped.
    expect(sa.cleanSolarSettings({ site: [[0, 0], [1, "a"], [2, 2]] }).site).toEqual([]);
    const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const cs = sa.cleanSolarSettings({ site: sq, holes: [[[2, 2], [4, 2], [4, 4]], [[8, 8], [12, 8], [12, 12]], "x"] });
    expect(cs.site).toEqual(sq);
    expect(cs.holes).toEqual([[[2, 2], [4, 2], [4, 4]]]);
    expect(sa.cleanSolarSettings({ minAltitude: 99, cutoffHours: -1, protect: "x", fenceHeight: -3 })).toMatchObject({ minAltitude: 60, cutoffHours: 0, protect: "context", fenceHeight: 0 });
    // View follows the type unless both are computed.
    expect(sa.cleanSolarSettings({ envelope: "both", view: "collection" }).view).toBe("collection");
  });
});

describe("vertical sky component", () => {
  it("open window 39.6 %, roof 100 %, guideline share, vertical-only mask, legend mark at 27 %", async () => {
    const root = new THREE.Group();
    root.add(box(10, 10, 6, 0, 0, "analysis"));
    const h = fakeHost(root);
    const panel = new sa.SolarAccessPanel(h.host);
    (panel as unknown as Priv).pool = fakePool(2);
    panel.applySettings({ ...sa.defaultSolarSettings(), cellSize: 2, rays: 1024 });
    await panel.runVsc();
    expect(h.tasks).toEqual([en.solarAccess.taskVsc]);
    const ex = panel.exportData()!;
    expect(ex.kind).toBe("vsc");
    expect(ex.legend.min).toBe(0);
    expect(ex.legend.max).toBe(40);
    const all = ex.values.flatMap((v) => Array.from(v));
    expect(Math.max(...all)).toBeGreaterThan(99);
    const grid = ex.grids[0];
    for (let c = 0; c < grid.count; c++) {
      const nz = grid.normals[3 * c + 2], v = ex.values[0][c];
      if (Math.abs(nz) < 0.01 && grid.centroids[3 * c + 2] > 0.5) expect(Math.abs(v - 39.6)).toBeLessThan(1);
    }

    const el = new FakeEl("div");
    panel.render(el as never);
    expect(el.text()).toContain("Share of window cells (vertical faces) at or above 27 %");
    expect(el.text()).toContain("0.8 times its former value");
    // The headline share is over vertical cells whatever the map shows (review S7): roofs and floors are not window cells.
    const vr = (panel as unknown as { vsc: { share: { of: number; n: number } } }).vsc;
    let vertical = 0;
    for (let c = 0; c < grid.count; c++) if (Math.abs(grid.normals[3 * c + 2]) <= sa.VERTICAL_NZ) vertical++;
    expect(vertical).toBeLessThan(grid.count);
    expect(vr.share.of).toBe(vertical);
    const legend = h.parent.find((e) => e.className === "legend")[0];
    expect(legend.text()).toContain("27 % = BRE 209 guideline");
    expect(String(legend.find((e) => e.className === "legend-mark")[0].style)).toContain("67.50%");

    // Vertical faces only: roof and floor cells are hidden (NaN) and the share is over wall cells.
    const before = sa.shareAtOrAbove(ex.values, 27);
    expect(before.of).toBe(grid.count);
    panel.applySettings({ ...panel.getSettings(), verticalOnly: true });
    await panel.runVsc();
    const ex2 = panel.exportData()!;
    const finite = ex2.values[0].filter(Number.isFinite).length;
    expect(finite).toBeGreaterThan(0);
    expect(finite).toBeLessThan(grid.count);
    expect(ex2.zeroLabel).toBeTruthy();
    expect(sa.shareAtOrAbove(ex2.values, 27).share).toBe(1); // every open wall cell is above 27 %

    // A tall context block close to the wall puts cells under the guideline.
    root.add(box(10, 2, 30, 0, 9, "context"));
    await panel.runVsc();
    const s3 = sa.shareAtOrAbove(panel.exportData()!.values, 27);
    expect(s3.share).toBeLessThan(1);
    expect(s3.share).toBeGreaterThan(0);

    panel.setActive(false);
    expect(ex.root.visible).toBe(false);
    panel.onModelChange();
    expect(panel.exportData()).toBeNull();
    panel.dispose();
  }, 120_000);

  it("share and mask helpers", () => {
    const grid = { normals: Float32Array.from([0, 0, 1, 1, 0, 0, 0.2, 0, 0.2]) } as never;
    const shown = sa.shownVsc([grid], [Float32Array.from([1, 0.3, 0.2])], true);
    expect(Number.isNaN(shown[0][0])).toBe(true);
    expect(shown[0][1]).toBeCloseTo(30, 4);
    expect(sa.shareAtOrAbove(shown, 27)).toEqual({ share: 0.5, n: 1, of: 2 });
    // vscShare: vertical cells only (|nz| <= 0.3), whatever is shown; the roof at 100 % does not count.
    expect(sa.vscShare([grid], [Float32Array.from([1, 0.3, 0.2])])).toEqual({ share: 0.5, n: 1, of: 2 });
    expect(sa.vscShare([grid], [Float32Array.from([1, 0.2, 0.1])])).toEqual({ share: 0, n: 0, of: 2 });
  });
});

describe("solar envelope", () => {
  // Site: 20 x 20 m around the origin. One context block north of it, very wide so its ends do not matter.
  const SITE: [number, number][] = [[-10, -10], [10, -10], [10, 10], [-10, 10]];
  const scene = () => {
    const root = new THREE.Group();
    root.add(box(600, 10, 20, 0, 17, "context"), box(10, 10, 6, 0, -40, "analysis"));
    return root;
  };

  it("the winter period: 21 Dec 09:00 to 15:00 every 15 minutes, above the horizon only", async () => {
    const sl = new common.Slicer();
    const s = sa.defaultSolarSettings();
    const suns = await core.envelopeSuns({ lat: DEFAULT_SITE.lat, lon: DEFAULT_SITE.lon, tz: 3, northDeg: 0 }, sa.periodSpec(s), sl);
    expect(suns.count).toBe(25); // 09:00 ... 15:00
    expect(suns.hoys[0]).toBe(354 * 24 + 9);
    expect(suns.hoys[24]).toBe(354 * 24 + 15);
    const yr = await core.envelopeSuns({ lat: DEFAULT_SITE.lat, lon: DEFAULT_SITE.lon, tz: 3, northDeg: 0 }, sa.periodSpec({ ...s, period: "yearRound" }), sl);
    expect(yr.count).toBe(50);
    const custom = await core.envelopeSuns({ lat: DEFAULT_SITE.lat, lon: DEFAULT_SITE.lon, tz: 3, northDeg: 0 }, sa.periodSpec({ ...s, period: "custom", customStart: { month: 3, day: 20 }, customEnd: { month: 3, day: 22 }, hourFrom: 10, hourTo: 11, timestep: 1 }), sl);
    expect(custom.count).toBe(6);
    expect(common.hoyLabel(354 * 24 + 9.25)).toBe("21 Dec 09:15");
  });

  it("lattice spacing is coarsened under the engine's point cap", () => {
    const big = [0, 0, 1000, 0, 1000, 1000, 0, 1000];
    const fit = core.fitSpacing(big, 1);
    expect(fit.coarsened).toBe(true);
    expect(fit.spacing).toBeGreaterThan(1);
    expect(siteLattice(big, fit.spacing).count).toBeLessThanOrEqual(core.ENVELOPE_MAX_POINTS);
    expect(() => siteLattice(big, 1)).toThrow(/exceeds/);
    expect(core.fitSpacing([0, 0, 20, 0, 20, 20], 1)).toEqual({ spacing: 1, coarsened: false });
  });

  it("runs on a square site with one context block: heights match the half-line formula, binding times, summary, CSV", async () => {
    const root = scene();
    const h = fakeHost(root);
    const panel = new sa.SolarAccessPanel(h.host);
    (panel as unknown as Priv).pool = fakePool(2);
    panel.applySettings({ ...sa.defaultSolarSettings(), spacing: 2, heightCap: 30 });
    panel.setSite(SITE);
    await panel.runEnvelope();
    expect(h.tasks).toEqual([en.solarAccess.taskEnvelope]);
    const ex = panel.exportData()!;
    expect(ex.kind).toBe("envelope");
    expect(ex.unit).toBe("m");
    const env = (panel as unknown as { env: import("../../src/ui/analyses/solaraccess").EnvelopeRun }).env;
    const r = env.run;
    expect(r.lattice.count).toBe(100);
    expect(env.suns.count).toBe(25);
    // The block's south face is the plane y = 12. A mass at p shades its foot (z = 0) when h > (12 - y) sz / |sy|; the envelope is the minimum over the suns.
    // Heights are per cell (safe for the whole cell), so the binding point is the cell's north edge, y + s/2 (s = 2 m lattice).
    const sun = sunVectors({ lat: DEFAULT_SITE.lat, lon: DEFAULT_SITE.lon, tz: 3, northDeg: 0 }, { startMonth: 12, startDay: 21, endMonth: 12, endDay: 21, startHour: 9, endHour: 15, timestep: 4 });
    const sy = (i: number) => sun.vectors[3 * i + 1], sz = (i: number) => sun.vectors[3 * i + 2];
    let checked = 0;
    for (let i = 0; i < r.lattice.count; i++) {
      const y = r.lattice.points[2 * i + 1];
      let best = Infinity;
      for (let k = 0; k < env.suns.count; k++) if (env.suns.hoys[k] <= 354 * 24 + 15) best = Math.min(best, ((12 - (y + 1)) * sz(k)) / -sy(k));
      expect(r.rights[i]).toBeCloseTo(Math.min(30, best), 3);
      expect(r.rightsFree[i]).toBe(0);
      expect(r.rightsSun[i]).toBeGreaterThanOrEqual(0);
      expect(core.nearestPoint(r.lattice, r.lattice.points[2 * i], y)).toBe(i);
      checked++;
    }
    expect(checked).toBe(100);
    // Nothing is a collection obstacle for the rights envelope.
    expect(Math.max(...r.collection)).toBe(0);
    // Summary
    const sm = env.summary;
    expect(sm.rightsMax).toBeGreaterThan(sm.rightsMean);
    expect(sm.rightsVolume).toBeCloseTo(Array.from(r.rights).reduce((a, b) => a + b, 0) * 4, 3);
    expect(sm.rightsFree).toBe(0);
    expect(sm.conflicts).toBe(0);
    // Binding time of the highest point (the one farthest south) is a 21 Dec time between 09:00 and 15:00.
    const top = core.highestLimited(r, "rights");
    expect(r.lattice.points[2 * top + 1]).toBeLessThan(-8);
    expect(sa.bindingText(r, env.suns, top, "rights")).toMatch(/^21 Dec (09|1[0-4]):[0-5]\d$|^21 Dec 15:00$/);

    const el = new FakeEl("div");
    panel.render(el as never);
    const text = el.text();
    expect(text).toContain(en.solarAccess.volume);
    expect(text).toContain(en.solarAccess.bindHighest);
    expect(text).toContain(en.solarAccess.conservative);
    expect(h.parent.find((e) => e.className === "legend")[0].text()).toContain(en.solarAccess.legendEnvelope);

    // Selecting a point explains that point.
    panel.selectPoint(0.1, 9);
    expect(env.selected).not.toBeNull();
    const sel = env.selected!;
    expect(Math.abs(r.lattice.points[2 * sel + 1] - 9)).toBeLessThanOrEqual(1);

    // The mesh: translucent, one vertex per lattice point plus the skirt bottoms.
    expect(ex.root.children).toHaveLength(1);
    const mesh = ex.root.children[0] as THREE.Mesh;
    expect((mesh.material as THREE.Material).transparent).toBe(true);
    const pos = mesh.geometry.getAttribute("position");
    expect(pos.count).toBeGreaterThan(100);
    let minZ = Infinity;
    for (let i = 0; i < pos.count; i++) minZ = Math.min(minZ, pos.getZ(i));
    expect(minZ).toBe(0);

    // CSV
    saved.length = 0;
    (panel as unknown as { downloadEnvelopeCsv(): Promise<void> }).downloadEnvelopeCsv();
    await vi.waitFor(() => expect(saved.length).toBe(1));
    const lines = saved[0].text.replace(/^\uFEFF/, "").split("\r\n").filter((l) => !/^"?#/.test(l));
    expect(lines[0]).toBe("x_m,y_m,rights_height_m,collection_height_m,rights_binding_time,collection_binding_time");
    expect(lines).toHaveLength(1 + 100 + 1); // header, rows, final empty line
    expect(lines[1]).toMatch(/^-?[\d.]+,-?[\d.]+,[\d.]+,0,21 Dec \d\d:\d\d,$/);

    panel.setActive(false);
    expect(ex.root.visible).toBe(false);
    panel.onModelChange();
    expect(panel.exportData()).toBeNull();
    expect(ex.root.children).toHaveLength(0);
    panel.dispose();
  }, 120_000);

  it("collection and both: obstacles are the context block, conflicts are counted", async () => {
    const root = scene();
    root.add(box(60, 6, 12, 0, -22, "context")); // on the sun side of the site: an obstacle for collection
    const h = fakeHost(root);
    const panel = new sa.SolarAccessPanel(h.host);
    (panel as unknown as Priv).pool = fakePool(2);
    panel.applySettings({ ...sa.defaultSolarSettings(), envelope: "both", view: "collection", spacing: 4 });
    panel.setSite(SITE);
    await panel.runEnvelope();
    const env = (panel as unknown as { env: import("../../src/ui/analyses/solaraccess").EnvelopeRun }).env;
    expect(Math.max(...env.run.collection)).toBeGreaterThan(0);
    expect(env.summary.collectionMax).toBeGreaterThan(0);
    expect(env.summary.conflicts).toBe(env.run.conflicts);
    expect(panel.exportData()!.stats.max).toBeCloseTo(env.summary.collectionMax, 4);
    const el = new FakeEl("div");
    panel.render(el as never);
    expect(el.text()).toContain(en.solarAccess.bandVolume);
    panel.dispose();
  }, 120_000);

  it("a context ground plane and an existing building on the site are left out (review PB1)", async () => {
    const run = async (extra: THREE.Object3D[]) => {
      const root = scene();
      root.add(...extra);
      const h = fakeHost(root);
      const panel = new sa.SolarAccessPanel(h.host);
      (panel as unknown as Priv).pool = fakePool(2);
      panel.applySettings({ ...sa.defaultSolarSettings(), spacing: 2 });
      panel.setSite(SITE);
      await panel.runEnvelope();
      const env = (panel as unknown as { env: import("../../src/ui/analyses/solaraccess").EnvelopeRun }).env;
      const el = new FakeEl("div");
      panel.render(el as never);
      panel.dispose();
      return { env, text: el.text() };
    };
    const plain = await run([]);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshBasicMaterial());
    ground.userData.role = "context";
    const old = box(8, 8, 12, 0, 0, "context"); // an existing building on the site, to be replaced
    const withGround = await run([ground, old]);
    expect(plain.env.summary.rightsMax).toBeGreaterThan(5);
    expect(Array.from(withGround.env.run.rights)).toEqual(Array.from(plain.env.run.rights));
    expect(withGround.env.excluded.onSite).toBe(2 + 12); // the plane's two triangles and the whole box
    expect(withGround.text).toContain(en.solarAccess.excludedRow);
    expect(withGround.text).toContain("14 over the site");
  }, 120_000);

  it("needs a site; a site with fewer than 3 corners is not accepted", async () => {
    const h = fakeHost(scene());
    const panel = new sa.SolarAccessPanel(h.host);
    (panel as unknown as Priv).pool = fakePool(1);
    await panel.runEnvelope();
    expect(h.tasks).toEqual([]);
    panel.setSite([[0, 0], [1, 1]]);
    await panel.runEnvelope();
    expect(h.tasks).toEqual([]);
    panel.dispose();
  });

  it("refuses a run whose per-sun frames would not fit in memory", () => {
    expect(core.frameBytes(25, 1000, 4, 100, 1)).toBeLessThanOrEqual(4 * (1000 * 45 + 25 * (1000 * 8 + 4096)));
    expect(core.frameBytes(50, 5_000_000, 8)).toBeGreaterThan(core.FRAME_BUDGET_BYTES);
  });
});
