/**
 * Solar access panel, envelope options (review S2, S8, S9): the sun count the engine uses, the
 * Advanced options (minimum altitude, cut-off hours, shadow fence, BRE south-facing, courtyards),
 * and the site saved with the settings.
 */
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { sunVectors } from "../../src/analysis";
import { en } from "../../src/i18n/en";
import { DEFAULT_SITE } from "../../src/site";
import { usedSunIndices } from "../../src/urban/envelope";
import { box, FakeEl, fakeHost, fakePool, installDom } from "./fakes";

type Mod = typeof import("../../src/ui/analyses/solaraccess");
type Run = import("../../src/ui/analyses/solaraccess").EnvelopeRun;
let sa: Mod;
beforeAll(async () => {
  installDom();
  sa = await import("../../src/ui/analyses/solaraccess");
});

const SITE: [number, number][] = [[-10, -10], [10, -10], [10, 10], [-10, 10]];

async function runPanel(root: THREE.Object3D, settings: Record<string, unknown>, north = 0) {
  const h = fakeHost(root, north);
  const panel = new sa.SolarAccessPanel(h.host);
  (panel as unknown as { pool: unknown }).pool = fakePool(2);
  panel.applySettings({ ...sa.defaultSolarSettings(), spacing: 2, ...settings });
  if (!("site" in settings)) panel.setSite(SITE);
  await panel.runEnvelope();
  const env = (panel as unknown as { env: Run | null; error: string | null }).env;
  const el = new FakeEl("div");
  panel.render(el as never);
  return { panel, env: env!, text: el.text(), error: (panel as unknown as { error: string | null }).error };
}

const northBlock = () => {
  const root = new THREE.Group();
  root.add(box(600, 10, 20, 0, 17, "context"));
  return root;
};

describe("sun positions: the panel shows the engine's count (review S2)", () => {
  it("custom 21 Dec 07:00-17:00: listed vs counted, the same predicate as the engine", async () => {
    const r = await runPanel(northBlock(), { period: "custom", customStart: { month: 12, day: 21 }, customEnd: { month: 12, day: 21 }, hourFrom: 7, hourTo: 17 });
    const listed = r.env.suns.count, counted = r.env.run.usedSuns!.length;
    expect(counted).toBe(usedSunIndices(r.env.suns.vectors, { minAltitude: 10 }).length);
    expect(counted).toBeLessThan(listed); // early and late suns are below 10°
    expect(sa.countedSuns(r.env)).toBe(counted);
    expect(r.text).toContain(`${counted} of ${listed}`);
    expect(r.text).toContain("below 10° do not count");
    expect(r.text).not.toContain(en.solarAccess.noSunCounts.slice(0, 20));
    r.panel.dispose();
  }, 60_000);

  it("a period with every sun below the minimum altitude warns that none counts", async () => {
    const r = await runPanel(northBlock(), { period: "custom", customStart: { month: 12, day: 21 }, customEnd: { month: 12, day: 21 }, hourFrom: 16, hourTo: 16 }); // one sun, at 9.7°
    expect(r.env.suns.count).toBeGreaterThan(0);
    expect(r.env.run.usedSuns!.length).toBe(0);
    expect(r.text).toContain("No sun position counts");
    expect(Math.min(...r.env.run.rights)).toBe(30); // the cap everywhere
    r.panel.dispose();
  }, 60_000);

  it("minimum altitude and cut-off hours reach the engine", async () => {
    const all = await runPanel(northBlock(), { minAltitude: 0 });
    const cut = await runPanel(northBlock(), { minAltitude: 0, cutoffHours: 1 });
    expect(all.env.run.usedSuns!.length).toBe(25);
    const expected = usedSunIndices(cut.env.suns.vectors, { minAltitude: 0, cutoff: { hours: 1, latitude: DEFAULT_SITE.lat, north: 0 } }).length;
    expect(cut.env.run.usedSuns!.length).toBe(expected);
    expect(expected).toBeGreaterThanOrEqual(8); // ±1 h at 15 min around solar noon
    expect(expected).toBeLessThanOrEqual(9);
    expect(cut.text).toContain("±1 h of solar noon");
    // Fewer suns can only raise the rights envelope.
    for (let i = 0; i < all.env.run.lattice.count; i++) expect(cut.env.run.rights[i]).toBeGreaterThanOrEqual(all.env.run.rights[i] - 1e-6);
    all.panel.dispose(); cut.panel.dispose();
  }, 60_000);
});

describe("Advanced envelope options (review S8)", () => {
  it("shadow fence on the site boundary: the north row is capped at the fence, heights rise southwards by tan α", async () => {
    const f = 3;
    const r = await runPanel(new THREE.Group().add(box(4, 4, 4, 0, -60, "analysis")), { protect: "fence", fenceHeight: f });
    const run = r.env.run;
    const sun = sunVectors({ lat: DEFAULT_SITE.lat, lon: DEFAULT_SITE.lon, tz: 3, northDeg: 0 }, { startMonth: 12, startDay: 21, endMonth: 12, endDay: 21, startHour: 9, endHour: 15, timestep: 4 });
    for (let i = 0; i < run.lattice.count; i++) {
      const x = run.lattice.points[2 * i], y = run.lattice.points[2 * i + 1];
      // Reference: every counted sun, the north boundary (y = 10) at height f; the east and west boundaries too.
      let best = Infinity;
      for (const k of run.usedSuns!) {
        const sx = sun.vectors[3 * k], sy = sun.vectors[3 * k + 1], sz = sun.vectors[3 * k + 2], hl = Math.hypot(sx, sy), t = sz / hl;
        // Distance along -u from the cell's far corner to each boundary line it reaches (cell side 2 m).
        const ux = sx / hl, uy = sy / hl;
        const dN = uy < 0 ? (10 - (y + 1)) / -uy : Infinity;
        const dW = ux > 1e-9 ? ((x - 1) - -10) / ux : Infinity;
        const dE = ux < -1e-9 ? (10 - (x + 1)) / -ux : Infinity;
        best = Math.min(best, f + Math.min(dN, dW, dE) * t);
      }
      expect(run.rights[i]).toBeCloseTo(Math.min(30, best), 3);
    }
    // The south boundary does not cap the south row at the fence height.
    // (Its corner cells touch the east and west boundaries, which the morning and afternoon suns do protect.)
    const southRow = Array.from(run.rights).filter((_, i) => run.lattice.points[2 * i + 1] < -8 && Math.abs(run.lattice.points[2 * i]) < 8);
    expect(Math.min(...southRow)).toBeGreaterThan(f + 0.5);
    r.panel.dispose();
  }, 60_000);

  it("BRE south-facing: a north-facing protected face no longer limits the site", async () => {
    // A vertical face at y = 20 (x from -100 to 100, z 0 to 10) wound so its normal points +y (north).
    const tris = [-100, 20, 0, 100, 20, 10, 100, 20, 0, -100, 20, 0, -100, 20, 10, 100, 20, 10];
    const scene = () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(tris), 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
      m.userData.role = "context";
      return new THREE.Group().add(m);
    };
    const nrm = (scene().children[0] as THREE.Mesh).geometry.getAttribute("normal");
    expect(nrm.getY(0)).toBeCloseTo(1, 6);
    const plain = await runPanel(scene(), {});
    const bre = await runPanel(scene(), { southFacing: true });
    expect(plain.env.summary.rightsFree).toBe(0);
    expect(bre.env.summary.rightsFree).toBe(bre.env.summary.points);
    plain.panel.dispose(); bre.panel.dispose();
  }, 60_000);

  it("courtyards: a hole inside the site removes its lattice points; one outside is refused", async () => {
    const h = fakeHost(northBlock());
    const panel = new sa.SolarAccessPanel(h.host);
    (panel as unknown as { pool: unknown }).pool = fakePool(2);
    panel.applySettings({ ...sa.defaultSolarSettings(), spacing: 2 });
    panel.setSite(SITE);
    expect(panel.addHole([[-4, -4], [4, -4], [4, 4], [-4, 4]])).toBe(true);
    expect(panel.addHole([[5, 5], [15, 5], [15, 15]])).toBe(false);
    const el = new FakeEl("div");
    panel.render(el as never);
    expect(el.text()).toContain(en.solarAccess.holeOutside);
    expect(el.text()).toContain("Courtyards: 1.");
    await panel.runEnvelope();
    const env = (panel as unknown as { env: Run }).env;
    expect(env.run.lattice.count).toBe(100 - 16);
    expect(env.holes).toHaveLength(1);
    panel.dispose();
  }, 60_000);
});

describe("the site is saved with the settings (review S9)", () => {
  it("getSettings carries the site and courtyards; a new panel restores them and can run", async () => {
    const h = fakeHost(northBlock());
    const a = new sa.SolarAccessPanel(h.host);
    a.applySettings({ ...sa.defaultSolarSettings(), spacing: 2 });
    a.setSite(SITE);
    a.addHole([[-4, -4], [4, -4], [4, 4], [-4, 4]]);
    const saved = JSON.parse(JSON.stringify(a.getSettings()));
    expect(saved.site).toEqual(SITE);
    expect(saved.holes).toHaveLength(1);
    a.dispose();
    const r = await runPanel(northBlock(), saved);
    expect(r.error).toBeNull();
    expect(r.env.run.lattice.count).toBe(84);
    expect(r.env.polygon).toEqual(SITE);
    r.panel.dispose();
  }, 60_000);
});

describe("envelope legend and mesh colours (review S3)", () => {
  it("tick labels keep the decimals the step needs", async () => {
    const { tickLabels, tickDecimals } = await import("../../src/ui/analyses/urbancommon");
    const { niceRange } = await import("../../src/analysis");
    expect(tickLabels(niceRange(0, 1.5, 6).ticks)).toEqual(["0.0", "0.5", "1.0", "1.5"]);
    expect(tickLabels([0, 0.25, 0.5])).toEqual(["0.00", "0.25", "0.50"]);
    expect(tickDecimals([0, 5, 10])).toBe(0);
    const labels = tickLabels(niceRange(0, 4.2, 6).ticks);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("the mesh is coloured on the legend's scale: the top tick, not the highest height", async () => {
    const { paletteRgb, srgbToLinear } = await import("../../src/analysis");
    const r = await runPanel(northBlock(), {});
    const nr = (r.panel as unknown as { envelopeRange(e: Run): { max: number; ticks: number[] } }).envelopeRange(r.env);
    expect(nr.max).toBeGreaterThan(r.env.summary.rightsMax); // e.g. 6.8 m drawn on a 0-8 m legend
    const ex = r.panel.exportData()!;
    expect(ex.legend.max).toBe(nr.max);
    const mesh = ex.root.children[0] as THREE.Mesh;
    const pos = mesh.geometry.getAttribute("position"), col = mesh.geometry.getAttribute("color");
    for (let i = 0; i < r.env.run.lattice.count; i++) {
      const rgb = paletteRgb(pos.getZ(i) / nr.max, (ex.legend.palette ?? "original") as never);
      expect(col.getX(i)).toBeCloseTo(srgbToLinear(rgb[0]), 5);
      expect(col.getZ(i)).toBeCloseTo(srgbToLinear(rgb[2]), 5);
    }
    r.panel.dispose();
  }, 60_000);
});
