/**
 * The panel's scene and sensor building against real Radiance: the daylight factor of an imported
 * room (floor sensors, material modifiers, glass from the library) equals the engine-level result of
 * an independently written scene of the same room with the same sensors. Skipped unless
 * NOOR_RADIANCE_BIN and NOOR_RADIANCE_LIB are set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setRadianceExec } from "../../src/daylight/exec";
import { sceneChunks, type RadModifier } from "../../src/daylight/radscene";
import { runPointInTime } from "../../src/daylight/run";
import { effectiveValue } from "../../src/materials/scene";
import { installDom, fakeHost, fakePool } from "../urban/fakes";
import { haveRadiance, nodeRadExec } from "./radexec";
import { roomModel } from "./room";

type V = [number, number, number];
const W = 6, D = 5, H = 3;
const win = { x0: 1, x1: 5, z0: 0.9, z1: 2.4 };
const tri = (out: number[], a: V, b: V, c: V) => out.push(...a, ...b, ...c);
const quad = (out: number[], mod: number[], m: number, a: V, b: V, c: V, d: V) => { tri(out, a, b, c); tri(out, a, c, d); mod.push(m, m); };

describe.skipIf(!haveRadiance)("panel against the engine, real Radiance", () => {
  let panelScene = "";
  beforeAll(() => {
    installDom();
    setRadianceExec(Object.assign(async (req: Parameters<typeof nodeRadExec>[0], o: Parameters<typeof nodeRadExec>[1]) => {
      const f = req.files?.find((x) => x.name === "materials.rad");
      if (f) { panelScene = req.files!.filter((x) => /^scene\d+\.rad$/.test(x.name)).map((x) => x.text).join(""); }
      return nodeRadExec(req, o);
    }, { cleanup: nodeRadExec.cleanup }));
  });
  afterAll(() => setRadianceExec(null));

  it("daylight factor of a room with a window equals the engine-level run within sampling noise", async () => {
    const dl = await import("../../src/ui/analyses/daylight");
    const h = fakeHost(roomModel({ w: W, d: D, h: H, window: win }).root);
    const panel = new dl.DaylightPanel(h.host);
    (panel as unknown as { pool: unknown }).pool = fakePool(2);
    panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "df" });
    await panel.run();
    const p = panel as unknown as { error: string | null; result: { out: { df: Float32Array }; points: Float64Array; stats: { mean: number } } };
    expect(p.error).toBeNull();
    const df = p.result.out.df;
    expect(df.length).toBe(120);

    // The same room written directly: library values of the materials the importer assigns.
    const rho = (id: string) => effectiveValue(id, "visRefl")!.value;
    const vt = effectiveValue("generic-window", "vt")!.value;
    const mods: RadModifier[] = [
      { kind: "plastic", reflectance: rho("generic-ground") }, { kind: "plastic", reflectance: rho("generic-soffit") },
      { kind: "plastic", reflectance: rho("generic-wall") }, { kind: "glass", transmittance: vt },
    ];
    const pos: number[] = [], mod: number[] = [];
    // The importer recentres the model on the origin in plan; sensors are matched by position below, so build in the same frame.
    const ox = -W / 2, oy = -D / 2;
    const P = (x: number, y: number, z: number): V => [x + ox, y + oy, z];
    quad(pos, mod, 0, P(0, 0, 0), P(W, 0, 0), P(W, D, 0), P(0, D, 0));
    quad(pos, mod, 1, P(0, 0, H), P(0, D, H), P(W, D, H), P(W, 0, H));
    const wall = (m: number, ...q: V[]) => quad(pos, mod, m, q[0], q[1], q[2], q[3]);
    wall(2, P(0, D, 0), P(W, D, 0), P(W, D, H), P(0, D, H));
    wall(2, P(0, 0, 0), P(0, D, 0), P(0, D, H), P(0, 0, H));
    wall(2, P(W, 0, 0), P(W, D, 0), P(W, D, H), P(W, 0, H));
    wall(2, P(0, 0, 0), P(W, 0, 0), P(W, 0, win.z0), P(0, 0, win.z0));
    wall(2, P(0, 0, win.z1), P(W, 0, win.z1), P(W, 0, H), P(0, 0, H));
    wall(2, P(0, 0, win.z0), P(win.x0, 0, win.z0), P(win.x0, 0, win.z1), P(0, 0, win.z1));
    wall(2, P(win.x1, 0, win.z0), P(W, 0, win.z0), P(W, 0, win.z1), P(win.x1, 0, win.z1));
    wall(3, P(win.x0, 0, win.z0), P(win.x1, 0, win.z0), P(win.x1, 0, win.z1), P(win.x0, 0, win.z1));
    const pts = Array.from(p.result.points);
    const normals = new Array<number>(pts.length).fill(0);
    for (let i = 2; i < normals.length; i += 3) normals[i] = 1;
    const ref = await runPointInTime({
      exec: nodeRadExec, jobId: `e2e${Date.now().toString(36)}`, modifiers: mods,
      scene: [...sceneChunks({ positions: Float32Array.from(pos), modifier: Uint16Array.from(mod), count: mod.length }, 0)],
      points: pts, normals, northDeg: 0, sky: { kind: "df", groundReflectance: 0.2 }, quality: "standard",
    });
    // The panel's own scene text and modifiers through the engine: the sky, sensors and parameters are the panel's to get right.
    const same = await runPointInTime({
      exec: nodeRadExec, jobId: `e2s${Date.now().toString(36)}`, modifiers: mods, scene: [panelScene],
      points: pts, normals, northDeg: 0, sky: { kind: "df", groundReflectance: 0.2 }, quality: "standard",
    });
    const mean = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / a.length; };
    const worstOf = (a: ArrayLike<number>, b: ArrayLike<number>) => { let w = 0; for (let i = 0; i < a.length; i++) w = Math.max(w, Math.abs(a[i] - b[i]) / Math.max(b[i], 0.05)); return w; };
    const mp = mean(df), mr = mean(ref.df!), ms = mean(same.df!);
    console.log(`PANEL-E2E: sensors ${df.length}, panel mean DF ${mp.toFixed(3)} %, engine on the panel's scene ${ms.toFixed(3)} %, engine on an independently written scene ${mr.toFixed(3)} %; worst single-sensor difference ${(100 * worstOf(df, same.df!)).toFixed(1)} % / ${(100 * worstOf(df, ref.df!)).toFixed(1)} %`);
    expect(mr).toBeGreaterThan(1);
    // Ambient sampling is not seeded identically between runs: the mean of 120 sensors repeats to about 0.2 %, single sensors to a few percent.
    expect(Math.abs(mp - ms) / ms).toBeLessThan(0.01);
    expect(Math.abs(mp - mr) / mr).toBeLessThan(0.01);
    expect(Math.abs(p.result.stats.mean - mp)).toBeLessThan(0.05);
  }, 120_000);
});
