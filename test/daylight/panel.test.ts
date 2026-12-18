/**
 * The Daylight panel (src/ui/analyses/daylight.ts) with a fake DOM, in-process workers and a fake
 * Radiance runner: settings, texts in both languages, the floor sensors, the scene sent to Radiance,
 * the three modes, annual metrics through the worker reducer, cancel, stale results, CSV and disposal.
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { parseEpw } from "../../src/climate/epw";
import { setRadianceExec, getRadianceExec, radianceAvailable, engineRadExec, type EngineHostFns } from "../../src/daylight/exec";
import { ar } from "../../src/i18n/ar";
import { en } from "../../src/i18n/en";
import { createWorkerHandler } from "../../src/analysis/worker-core";
import { FakeEl, fakeHost, fakePool, installDom } from "../urban/fakes";
import { fakeRadExec } from "./fakeexec";
import { roomModel } from "./room";

const epwText = readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8");
vi.mock("../../src/climate/builtin", async () => {
  const { parseEpw: parse } = await import("../../src/climate/epw");
  return { loadBuiltinClimate: async () => ({ data: parse(epwText), label: "Baghdad ERA5 test", credit: "", text: epwText }) };
});
const saved: { name: string; text: string }[] = [];
vi.mock("../../src/export/save", () => ({
  pickSaveTarget: async (name: string) => ({ label: name, write: async (blob: Blob) => { saved.push({ name, text: await blob.text() }); } }),
}));

type Mod = typeof import("../../src/ui/analyses/daylight");
let dl: Mod;
type Priv = { pool: unknown; result: any; running: AbortController | null; error: string | null };

beforeAll(async () => {
  installDom();
  dl = await import("../../src/ui/analyses/daylight");
});
afterEach(() => setRadianceExec(null));

function panelFor(root: THREE.Object3D, o: { north?: number } = {}) {
  const h = fakeHost(root, o.north ?? 0);
  const panel = new dl.DaylightPanel(h.host);
  (panel as unknown as Priv).pool = fakePool(2);
  return { h, panel, p: panel as unknown as Priv };
}
const render = (panel: { render(el: never): void }) => { const el = new FakeEl("div"); panel.render(el as never); return el; };

describe("registry and settings", () => {
  it("is the daylight module of the daylight tab", async () => {
    const { ALL_ANALYSES: ANALYSES } = await import("../../src/ui/analyses"); // daylight is hidden from the app for now, still registered
    const { TAB_ICONS } = await import("../../src/ui/analyses/panels");
    const m = ANALYSES.find((a) => a.id === "daylight");
    expect(m?.tab).toBe("daylight");
    expect(m?.title()).toBe("Daylight");
    expect(TAB_ICONS.daylight).toBeTruthy();
    expect(ar.daylight.title).toBe("ضوء النهار");
  });

  it("defaults: daylight factor, 0.75 m, 0.5 m, standard, ground 0.2, LM-83 hours", () => {
    expect(dl.defaultDaylightSettings()).toEqual({
      mode: "df", layers: null, keepOpen: false, height: 0.75, cellSize: 0.5, quality: "standard", ground: 0.2, sky: "clear", month: 3, day: 21, hour: 12, occStart: 8, occEnd: 18, metric: "da",
      blinds: true, shade: "unknown", shadeT: 0.1,
    });
  });

  it("round-trips through the panel; undefined gives the defaults; junk is cleaned", () => {
    const h = fakeHost();
    const p = new dl.DaylightPanel(h.host);
    const s = { mode: "annual" as const, layers: ["Floor"], keepOpen: true, height: 0.85, cellSize: 1, quality: "high" as const, ground: 0.3, sky: "epw" as const, month: 6, day: 30, hour: 9.5, occStart: 9, occEnd: 17, metric: "udiUseful" as const, blinds: false, shade: "custom" as const, shadeT: 0.15 };
    p.applySettings(JSON.parse(JSON.stringify(s)));
    expect(p.getSettings()).toEqual(s);
    p.applySettings(undefined);
    expect(p.getSettings()).toEqual(dl.defaultDaylightSettings());
    const c = dl.cleanDaylightSettings({ mode: "x", layers: [1, "A", ""], keepOpen: "yes", height: -3, cellSize: 0, quality: "ultra", ground: 7, sky: "foggy", month: 2, day: 31, hour: 30, occStart: -1, occEnd: 99, metric: "nope", blinds: "yes", shade: "venetian", shadeT: 3 });
    expect(c).toEqual({ ...dl.defaultDaylightSettings(), layers: ["A"], height: 0, cellSize: 0.1, ground: 1, month: 2, day: 28, hour: 23.99, occStart: 0, occEnd: 24, shadeT: 0.6 });
    expect(dl.cleanDaylightSettings("junk")).toEqual(dl.defaultDaylightSettings());
    p.dispose();
  });

  it("the Methods page has a Daylight section in both languages with known sources", async () => {
    const { methodsContent, SECTION_IDS, SOURCES } = await import("../../src/ui/methods-content");
    expect(SECTION_IDS).toContain("daylight");
    for (const lang of ["en", "ar"] as const) {
      const sec = methodsContent[lang].sections.find((x) => x.id === "daylight")!;
      expect(sec.method.length).toBeGreaterThan(1000);
      for (const k of sec.sources) expect(SOURCES[k], k).toBeTruthy();
      expect(sec.validation!.rows.length).toBeGreaterThanOrEqual(5);
    }
    expect(methodsContent.en.sections.find((x) => x.id === "daylight")!.method).toMatch(/179 Σc wc \[ DCtot·Stot − DCdir·Sdir \+ SUN \]/);
    for (const k of ["lm83", "nabil05", "reinhart01"]) expect(SOURCES[k]).toBeTruthy();
    expect(methodsContent.en.sections.find((x) => x.id === "daylight")!.limits.join(" ")).toMatch(/LM-83-23\) could not be checked/);
    expect(methodsContent.en.sections.find((x) => x.id === "daylight")!.method).toMatch(/Tn × τ_blind/);
  });
});

describe("texts", () => {
  const keys = (o: unknown, p = ""): string[] => (o && typeof o === "object" && !Array.isArray(o) ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p.slice(0, -1)]);
  const get = (o: unknown, k: string) => k.split(".").reduce((x: any, p) => x?.[p], o);
  const ph = (s: unknown) => (typeof s === "string" ? (s.match(/\{\w+\}/g) ?? []).sort().join() : "");
  it("daylight: same keys in English and Arabic, same placeholders, Arabic is Arabic", () => {
    expect(keys(ar.daylight).sort()).toEqual(keys(en.daylight).sort());
    for (const k of keys(en.daylight)) {
      const e = get(en.daylight, k), a = get(ar.daylight, k);
      expect(ph(a), k).toBe(ph(e));
      expect(typeof a, k).toBe(typeof e);
      if (typeof a === "string") expect(a.length, k).toBeGreaterThan(0);
    }
    const flat = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(flat) : []);
    for (const s of flat(ar.daylight)) expect(s).toMatch(/[؀-ۿ]|^[\sA-Za-z0-9/().°%-]+$/);
    expect(en.daylight.noEngine).toBe("Radiance engine not available in this build");
  });
});

describe("the engine adapter", () => {
  it("an injected runner wins; outside the desktop app there is none", () => {
    expect(getRadianceExec()).toBeNull();
    expect(radianceAvailable()).toBe(false);
    const fake = fakeRadExec();
    setRadianceExec(fake);
    expect(getRadianceExec()).toBe(fake);
    setRadianceExec(null);
    expect(radianceAvailable()).toBe(false);
  });

  it("maps requests onto the engine runner: write-only files, text reads in the result, binary reads from the folder, cleanup", async () => {
    const calls: string[] = [];
    const folders = new Map<string, Map<string, Uint8Array>>();
    const folder = (job: string) => folders.get(job) ?? folders.set(job, new Map()).get(job)!;
    const host: EngineHostFns = {
      writeEngineFile: async (engine, job, name, data) => { calls.push(`write ${engine} ${job} ${name}`); folder(job).set(name, data as Uint8Array); },
      runEngine: async (req) => {
        calls.push(`run ${req.program} keep=${req.keep} threads=${req.demand?.threads} read=${(req.read ?? []).join(",")} files=${(req.files ?? []).length}`);
        if (req.stdoutFile) folder(req.jobId).set(req.stdoutFile, new Uint8Array([1, 2, 3]));
        return { code: 0, stdout: "", stderr: "", seconds: 0, cached: false, stamp: { engine: "radiance", version: "t", sha256: "unpinned" }, files: (req.read ?? []).map((n) => ({ name: n, text: "txt" })) };
      },
      readEngineFile: async (job, name) => { calls.push(`read ${job} ${name}`); return folder(job).get(name)!; },
      engineCleanup: async (job) => { calls.push(`cleanup ${job}`); folders.delete(job); },
    };
    const exec = engineRadExec(host);
    expect((await exec({ jobId: "j", files: [{ name: "scene0.rad", text: "void plastic m 0 0 5 .5 .5 .5 0 0" }], keep: true }, {})).code).toBe(0);
    expect(new TextDecoder().decode(folders.get("j")!.get("scene0.rad"))).toContain("plastic");
    const t = await exec({ jobId: "j", program: "rtrace", args: ["-h"], stdoutFile: "illum.txt", read: ["illum.txt"], keep: true }, {});
    expect(t.files).toEqual([{ name: "illum.txt", text: "txt" }]);
    // Last step, not kept, with a binary output: run kept, read raw, then the folder goes.
    const b = await exec({ jobId: "j", program: "rcontrib", args: [], stdoutFile: "sun.dmx", readBinary: ["sun.dmx"], keep: false }, {});
    expect(Array.from(b.files.find((f) => f.name === "sun.dmx")!.bytes!)).toEqual([1, 2, 3]);
    await exec.cleanup("j");
    expect(calls).toEqual([
      "write radiance j scene0.rad",
      "run rtrace keep=true threads=1 read=illum.txt files=0",
      "run rcontrib keep=true threads=1 read= files=0",
      "read j sun.dmx",
      "cleanup j",
      "cleanup j",
    ]);
  });
});

describe("without an engine", () => {
  it("says so, disables Run, and run() reports it", async () => {
    const { panel, p } = panelFor(roomModel().root);
    const el = render(panel);
    expect(el.text()).toContain("Radiance engine not available in this build");
    expect(el.button(en.daylight.run)!.disabled).toBe(true);
    await panel.run();
    expect(p.error).toBe(en.daylight.noEngine);
    expect(panel.exportData()).toBeNull();
    panel.dispose();
  });
});

describe("daylight factor", () => {
  it("floor sensors 0.75 m up facing up, a Radiance scene of every triangle, CIE overcast sky, summary and export", async () => {
    const fake = fakeRadExec({ rtrace: (x) => 2.79 + 0.01 * x });
    setRadianceExec(fake);
    const model = roomModel();
    const { h, panel, p } = panelFor(model.root);
    await panel.run();
    expect(p.error).toBeNull();
    expect(h.tasks).toEqual([en.daylight.task]);
    // Sky and scene.
    const sky = fake.calls.find((c) => c.program === "gensky")!;
    expect(sky.args!.slice(0, 7)).toEqual(["-ang", "45", "0", "-c", "-B", "55.8659", "-g"]);
    const oconv = fake.calls.find((c) => c.program === "oconv" && c.stdoutFile === "scene.oct")!;
    expect(oconv.args![0]).toBe("sky.rad");
    // The scene goes in first, once, one piece per request; the floor screen and the study read the pieces by name.
    const writes = fake.calls.slice(0, fake.calls.findIndex((c) => !!c.program)).filter((c) => !c.program);
    expect(fake.calls.filter((c) => !c.program)).toHaveLength(writes.length);
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.every((c) => c.files!.length === 1 && /^scene\d+\.rad$/.test(c.files![0].name) && c.keep)).toBe(true);
    expect(oconv.args).toEqual(["sky.rad", "materials.rad", ...writes.map((c) => c.files![0].name)]);
    expect(oconv.files!.map((f) => f.name)).toEqual(["sky.rad", "materials.rad"]);
    const sceneText = writes.map((c) => c.files![0].text).join("");
    expect(sceneText.split("\n").filter(Boolean)).toHaveLength(20);
    const mats = oconv.files!.find((f) => f.name === "materials.rad")!.text;
    expect(mats).toMatch(/void glass m\d+ 0 0 3/);
    expect(mats.match(/void plastic/g)!.length).toBeGreaterThanOrEqual(2);
    // Sensors: a 6 x 5 m floor at 0.5 m is 12 x 10 cells, 0.75 m above the floor, normal up.
    // The floor screen: one ray straight up from 1 cm above each cell (all have a ceiling here).
    const up = fake.calls.find((c) => c.program === "rtrace" && c.args!.includes("-oL"))!;
    expect(up.args).toEqual(["-h", "-oL", "-ab", "0", "floor.oct"]);
    const ups = up.stdin!.split("\n").filter(Boolean).map((l) => l.split(" ").map(Number));
    expect(ups).toHaveLength(120);
    expect(ups.every((l) => Math.abs(l[2] - 0.01) < 1e-6 && l[3] === 0 && l[4] === 0 && l[5] === 1)).toBe(true);
    const rt = fake.calls.find((c) => c.program === "rtrace" && !c.args!.includes("-oL"))!;
    const lines = rt.stdin!.split("\n").filter(Boolean).map((l) => l.split(" ").map(Number));
    expect(lines).toHaveLength(120);
    expect(lines.every((l) => Math.abs(l[2] - 0.75) < 1e-6 && l[3] === 0 && l[4] === 0 && l[5] === 1)).toBe(true);
    // Result.
    const ex = panel.exportData()!;
    expect(ex.kind).toBe("daylight");
    expect(ex.grids[0].count).toBe(120);
    expect(ex.legendTitle).toBe(en.daylight.legendDf);
    const r = p.result;
    expect(r.stats.mean).toBeGreaterThan(4.9);
    expect(r.stats.mean).toBeLessThan(5.3);
    expect(r.stats.share).toBe(1);
    expect(ex.csv.comments.join("\n")).toMatch(/Quality: standard; ground reflectance 0\.20; sensors 120 at 0\.75 m/);
    expect(h.scene.children).toContain(ex.root);
    expect(ex.root.children.length).toBe(1);
    const el = render(panel);
    expect(el.text()).toContain(en.daylight.meanDf);
    expect(el.text()).toContain("DF of 2 % or more");
    const legend = h.parent.find((e) => e.className === "legend")[0];
    expect(legend.hidden).toBe(false);
    expect(legend.text()).toContain(en.daylight.legendDf);
    panel.setActive(false);
    expect(ex.root.visible).toBe(false);
    expect(legend.hidden).toBe(true);
    panel.dispose();
  }, 60_000);

  it("a window drawn as a 24 mm glass solid goes to Radiance as one pane, and the results and CSV say so", async () => {
    const fake = fakeRadExec();
    setRadianceExec(fake);
    const { h, panel, p } = panelFor(roomModel({ glassThickness: 0.024 }).root);
    await panel.run();
    expect(p.error).toBeNull();
    const oconv = fake.calls.find((c) => c.program === "oconv" && c.stdoutFile === "scene.oct")!;
    const sceneText = fake.calls.filter((c) => !c.program).map((c) => c.files![0].text).join("");
    const glassMod = /void glass (m\d+)/.exec(oconv.files!.find((f) => f.name === "materials.rad")!.text)![1];
    expect(sceneText.split("\n").filter((l) => l.startsWith(`${glassMod} polygon`))).toHaveLength(2);
    expect(p.result.glass).toMatchObject({ solids: 1, dropped: 10, ambiguousArea: 0 });
    expect(render(panel).text()).toContain(en.daylight.glassSolids.replace("{n}", "1"));
    expect(panel.exportData()!.csv.comments.join("\n")).toMatch(/Glass: 1 glass solids written as one pane each \(10 triangles/);
    void h;
    panel.dispose();
  }, 60_000);

  it("the north angle turns the scene and the sensors (north-up frame)", async () => {
    const fake = fakeRadExec();
    setRadianceExec(fake);
    const { panel } = panelFor(roomModel().root, { north: 90 });
    await panel.run();
    // The floor screen's rays and the sensors alike.
    const rts = fake.calls.filter((c) => c.program === "rtrace");
    expect(rts).toHaveLength(2);
    for (const rt of rts) {
      const sx = rt.stdin!.split("\n").filter(Boolean).map((l) => l.split(" ").map(Number));
      // Model x spans -3..3 and y -2.5..2.5; rotated by -90 degrees about Z the extents swap.
      const xs = sx.map((l) => l[0]), ys = sx.map((l) => l[1]);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(4);
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(5);
    }
    panel.dispose();
  }, 60_000);

  it("only the ticked layers give floor; a downward-facing floor and a missing floor are reported", async () => {
    setRadianceExec(fakeRadExec());
    const a = panelFor(roomModel().root);
    a.panel.applySettings({ ...dl.defaultDaylightSettings(), layers: ["Walls"] });
    await a.panel.run();
    expect(a.p.error).toBe(en.daylight.noFloor);
    a.panel.dispose();
    const b = panelFor(roomModel({ floorUp: false }).root);
    await b.panel.run();
    expect(b.p.error).toBe(en.daylight.noFloor);
    b.panel.dispose();
    // The layer list in the panel: every analysis layer is a checkbox.
    const c = panelFor(roomModel().root);
    const el = render(c.panel);
    for (const name of ["Floor", "Ceiling", "Walls", "Window"]) expect(el.text()).toContain(name);
    expect(dl.analysisLayerNames(roomModel({ boxes: [{ name: "Site neighbour", x0: 8, x1: 10, y0: 0, y1: 4, z1: 6 }] }).root)).not.toContain("Site neighbour");
    c.panel.dispose();
  }, 60_000);

  it("floor cells open to the sky or with little headroom get no sensor; the results and the CSV say how many; open cells can be kept", async () => {
    // The room is recentred: x -3..3. West half open to the sky, a 1 m strip with 0.5 m clear, the rest under a ceiling.
    const ceiling = (x: number) => (x < 0 ? Infinity : x < 1 ? 0.49 : 2.99);
    const fake = fakeRadExec({ ceiling, rtrace: () => 0.3 });
    setRadianceExec(fake);
    const { panel, p } = panelFor(roomModel().root);
    await panel.run();
    expect(p.error).toBeNull();
    const r = p.result;
    expect(r.screen).toMatchObject({ open: 60, openArea: 15, low: 20, lowArea: 5, kept: 40, headroom: 2, openKept: false });
    // Only the kept cells are sensors, on the map, in the summary and in the CSV.
    const rt = fake.calls.find((c) => c.program === "rtrace" && !c.args!.includes("-oL"))!;
    const sensors = rt.stdin!.split("\n").filter(Boolean).map((l) => l.split(" ").map(Number));
    expect(sensors).toHaveLength(40);
    expect(sensors.every((l) => l[0] > 1)).toBe(true);
    expect(r.out.df).toHaveLength(40);
    expect(r.points).toHaveLength(120);
    expect(r.areas).toHaveLength(40);
    const ex = panel.exportData()!;
    expect(ex.grids[0].count).toBe(40);
    expect(ex.values[0]).toHaveLength(40);
    expect(ex.stats.cells).toBe(40);
    const el = render(panel);
    expect(el.text()).toContain("60 floor cells (15.0 m²) open to the sky");
    expect(el.text()).toContain("20 floor cells (5.0 m²) with less than 2.0 m clear above them");
    expect(el.text()).not.toContain("are under a ceiling");
    expect(ex.csv.comments.join("\n")).toContain("Floor cells screened (one upward ray each): 60 open to the sky (15.0 m2) left out; 20 with less than 2.0 m clear above them (5.0 m2) left out");
    expect(ex.csv.comments.join("\n")).toMatch(/sensors 40 at 0\.75 m/);
    el.button(en.daylight.downloadCsv)!.fire("click");
    await vi.waitFor(() => expect(saved.length).toBe(1));
    const lines = saved[0].text.split(/\r?\n/);
    const head = lines.findIndex((l) => l.startsWith("x_m"));
    expect(lines.slice(head + 1).filter(Boolean)).toHaveLength(40);
    saved.length = 0;
    panel.dispose();

    // Kept on request (a courtyard study): the open cells are sensors too, and the text says they are in the summary.
    const f2 = fakeRadExec({ ceiling });
    setRadianceExec(f2);
    const b = panelFor(roomModel().root);
    b.panel.applySettings({ ...dl.defaultDaylightSettings(), keepOpen: true });
    await b.panel.run();
    expect(b.p.error).toBeNull();
    expect(b.p.result.screen).toMatchObject({ open: 60, low: 20, kept: 100, openKept: true });
    expect(b.p.result.out.df).toHaveLength(100);
    expect(render(b.panel).text()).toContain("are open to the sky (roofs, terraces, courtyards) and were kept");
    b.panel.dispose();

    // Few cells under a ceiling (a massing model, as the examples): the results say what that usually means.
    setRadianceExec(fakeRadExec({ ceiling: (x) => (x < 2 ? Infinity : 3) }));
    const c = panelFor(roomModel().root);
    await c.panel.run();
    expect(c.p.result.screen).toMatchObject({ kept: 20, open: 100 });
    expect(render(c.panel).text()).toContain("Only 20 of 120 floor cells are under a ceiling");
    c.panel.dispose();
  }, 60_000);

  it("annual: the reducer is made for the kept sensors only", async () => {
    const fake = fakeRadExec({ suns: 120, dc: 100, ceiling: (x) => (x < 0 ? Infinity : 3) });
    setRadianceExec(fake);
    const { panel, p } = panelFor(roomModel().root);
    panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "annual" });
    await panel.run();
    expect(p.error).toBeNull();
    expect(p.result.out.metrics.da).toHaveLength(60);
    expect(p.result.annual.da).toBeCloseTo(1, 6);
    expect(fake.calls.filter((c) => c.program === "rcontrib").every((c) => c.stdin!.split("\n").filter(Boolean).length === 60)).toBe(true);
    expect(fake.cleaned).toHaveLength(1);
    expect(fake.folders.size).toBe(0);
    panel.dispose();
  }, 60_000);

  it("no floor cell left (a massing model: roofs only): a message that says why, and the job folder is removed", async () => {
    const fake = fakeRadExec({ ceiling: (x) => (x < 0 ? Infinity : 0.2) });
    setRadianceExec(fake);
    const { panel, p } = panelFor(roomModel().root);
    await panel.run();
    expect(p.error).toBe(en.daylight.noRoomFloor.replace("{o}", "60").replace("{l}", "60").replace("{h}", "2.0"));
    expect(p.result).toBeNull();
    expect(fake.calls.some((c) => c.program === "gensky")).toBe(false);
    expect(fake.cleaned).toHaveLength(1);
    expect(fake.folders.size).toBe(0);
    panel.dispose();
  }, 60_000);

  it("export stamps: sun formula, weather file, Radiance parameters of every phase, occupied hours, materials and glass lines", async () => {
    const { csvReproComments } = await import("../../src/ui/repro");
    // A CIE clear sky at a moment: NOAA sun, no weather file, rtrace parameters.
    setRadianceExec(fakeRadExec());
    const a = panelFor(roomModel().root);
    a.panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "point", sky: "clear" });
    await a.panel.run();
    let ex = a.panel.exportData()!;
    expect(ex).toMatchObject({ sunFormula: "noaa", climateUsed: false, materialsUsed: true, decimals: 0 });
    expect(ex.csv.comments).toContain("Weather file: not used (a CIE sky needs none)");
    expect(ex.csv.comments.some((l) => l.startsWith("Radiance parameters (rtrace): -ab 6"))).toBe(true);
    // A daylight factor run with a weather-hour sky left in the settings uses no weather file.
    a.panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "df", sky: "epw" });
    await a.panel.run();
    ex = a.panel.exportData()!;
    expect(ex).toMatchObject({ sunFormula: "noaa", climateUsed: false, decimals: 2 });
    expect(ex.csv.comments).toContain("Weather file: not used (the CIE standard overcast sky needs none)");
    a.panel.dispose();
    // Annual: gendaymtx's sun, the weather file, the parameters of DCtot, DCdir and SUN; the note follows the occupied hours.
    setRadianceExec(fakeRadExec({ suns: 120 }));
    const b = panelFor(roomModel().root);
    b.panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "annual", occStart: 9, occEnd: 17 });
    expect(render(b.panel).text()).toContain("for the occupied hours 9:00 to 17:00");
    await b.panel.run();
    ex = b.panel.exportData()!;
    expect(ex).toMatchObject({ sunFormula: "radiance", climateUsed: true });
    const c = ex.csv.comments.join("\n");
    expect(c).toMatch(/DCtot \(rcontrib\): -ab 6 -ad 32768/);
    expect(c).toMatch(/DCdir \(rcontrib, black scene\): -ab 1 -ad 262144/);
    expect(c).toMatch(/SUN \(rcontrib, black scene\): -ab 0 /);
    b.panel.dispose();
    // The common CSV lines: daylight uses the materials and the glass's own transmittance.
    const used = csvReproComments({ sunFormula: "radiance", colourSet: "x", glassTransmits: true, materialsUsed: true, materials: ["Material library 1", "m1"] });
    expect(used).toContain("Glass: each glazing passes its own visible transmittance (the model's 'Glass lets sunlight through' setting does not apply)");
    expect(used).toContain("Materials in the model (used by this calculation):");
    const other = csvReproComments({ sunFormula: "noaa", colourSet: "x", glassTransmits: false, materials: ["Material library 1", "m1"] });
    expect(other).toContain("Glass lets sunlight through: off (glass blocks like any other surface)");
    expect(other).toContain("Materials in the model (recorded for reference; this calculation does not use them):");
  }, 60_000);

  it("more floor cells than the screen takes: a clear message before any ray", async () => {
    const fake = fakeRadExec();
    setRadianceExec(fake);
    const { panel, p } = panelFor(roomModel({ w: 200, d: 100 }).root);
    await panel.run();
    expect(p.error).toContain("80,000 floor cells is more than the 60,000 the Standard quality can screen");
    expect(fake.calls).toHaveLength(0);
    panel.dispose();
  }, 60_000);

  it("more sensors than the cap: a clear message with the spacing that fits", async () => {
    setRadianceExec(fakeRadExec());
    const { panel, p } = panelFor(roomModel({ w: 100, d: 100 }).root);
    await panel.run();
    expect(p.error).toContain("40,000 sensors is more than the 20,000 the Standard quality allows");
    expect(p.error).toMatch(/spacing of 0\.71 m or more/);
    expect(p.result).toBeNull();
    panel.dispose();
  }, 60_000);

  it("a failing Radiance program shows its message, and its job folder is removed", async () => {
    const fake = fakeRadExec({ failOn: "rtrace" });
    setRadianceExec(fake);
    const { panel, p } = panelFor(roomModel().root);
    await panel.run();
    expect(p.error).toMatch(/rtrace failed \(1\): rtrace: fake failure/);
    expect(fake.cleaned).toEqual([fake.calls[0].jobId]);
    expect(fake.folders.size).toBe(0);
    for (const prog of ["gendaymtx", "rcontrib"]) {
      const f = fakeRadExec({ failOn: prog });
      setRadianceExec(f);
      panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "annual" });
      await panel.run();
      expect(p.error).toMatch(new RegExp(`${prog} failed`));
      expect(f.cleaned).toHaveLength(1);
      expect(f.folders.size).toBe(0);
    }
    panel.dispose();
  }, 60_000);

  it("a model change clears the result; dispose frees the GPU objects", async () => {
    setRadianceExec(fakeRadExec());
    const { h, panel, p } = panelFor(roomModel().root);
    await panel.run();
    const ex = panel.exportData()!;
    const geoms: THREE.BufferGeometry[] = [];
    ex.root.traverse((o) => { const g = (o as THREE.Mesh).geometry; if (g) { geoms.push(g); g.addEventListener("dispose", () => geoms.splice(geoms.indexOf(g), 1)); } });
    expect(geoms.length).toBe(1);
    panel.onModelChange();
    expect(panel.exportData()).toBeNull();
    expect(geoms.length).toBe(0);
    await panel.run();
    expect(p.result).not.toBeNull();
    const ex2 = panel.exportData()!;
    panel.dispose();
    expect(h.scene.children).not.toContain(ex2.root);
    expect(ex2.root.children).toHaveLength(0);
  }, 60_000);
});

describe("illuminance at a moment", () => {
  it("CIE skies place the sun by NOAA; the sun below the horizon is refused", async () => {
    const fake = fakeRadExec({ rtrace: () => 1 });
    setRadianceExec(fake);
    const { panel, p } = panelFor(roomModel().root);
    panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "point", sky: "intermediate", month: 3, day: 21, hour: 12 });
    await panel.run();
    expect(p.error).toBeNull();
    const sky = fake.calls.find((c) => c.program === "gensky")!;
    expect(sky.args![0]).toBe("-ang");
    expect(+sky.args![1]).toBeGreaterThan(50);
    expect(+sky.args![1]).toBeLessThan(65);
    expect(sky.args).toContain("+i");
    expect(p.result.stats.mean).toBeCloseTo(179, 6); // rtrace returned RGB 1 1 1 everywhere
    expect(panel.exportData()!.legendTitle).toBe(en.daylight.legendLux);
    expect(p.result.skyLabel).toContain("21 Mar 12:00");
    panel.applySettings({ ...panel.getSettings(), hour: 2 });
    await panel.run();
    expect(p.error).toBe(en.daylight.sunDown);
    panel.dispose();
  }, 60_000);

  it("a weather file hour uses gendaylit with the hour's DNI and DHI and the short-formula sun", async () => {
    const fake = fakeRadExec({ rtrace: () => 0.5 });
    setRadianceExec(fake);
    const { panel, p } = panelFor(roomModel().root);
    panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "point", sky: "epw", month: 6, day: 21, hour: 11 });
    await panel.run();
    expect(p.error).toBeNull();
    const epw = parseEpw(epwText);
    const hoy = (31 + 28 + 31 + 30 + 31 + 20) * 24 + 11;
    const sky = fake.calls.find((c) => c.program === "gendaylit")!;
    expect(sky.args![sky.args!.indexOf("-W") + 1]).toBe(String(epw.dni[hoy]));
    expect(sky.args![sky.args!.indexOf("-W") + 2]).toBe(String(epw.dhi[hoy]));
    // By date (the day's extraterrestrial irradiance) at the middle of the hour, at the weather file's site.
    const L = epw.location;
    expect(sky.args!.slice(0, 9)).toEqual(["6", "21", "11.5", "-a", String(L.lat), "-o", String(-L.lon), "-m", String(-15 * L.tz)]);
    expect(p.result.skyLabel).toContain("11:00–12:00");
    expect(p.result.climateLabel).toBe("Baghdad ERA5 test");
    panel.applySettings({ ...panel.getSettings(), hour: 1 });
    await panel.run();
    expect(p.error).toBe(en.daylight.sunDown);
    panel.dispose();
  }, 60_000);
});

describe("annual metrics", () => {
  it("run through the worker reducer: per-sensor metrics, summary, switchable map, CSV with a stamp", async () => {
    const fake = fakeRadExec({ suns: 120, dc: 100 });
    setRadianceExec(fake);
    const { h, panel, p } = panelFor(roomModel().root);
    panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "annual" });
    await panel.run();
    expect(p.error).toBeNull();
    const r = p.result;
    expect(r.out.metrics.da).toHaveLength(120);
    // Uniform 1 960 lx in every daylight hour: DA, cDA and UDI-useful are 1, no sun exposure.
    expect(r.annual.da).toBeCloseTo(1, 6);
    expect(r.annual.cda).toBeCloseTo(1, 6);
    expect(r.annual.udiUseful).toBeCloseTo(1, 6);
    expect(r.annual.sda).toBe(1);
    expect(r.annual.ase).toBe(0);
    expect(r.annual.occupiedHours).toBe(3650);
    // The calls: skies, three octrees, three rcontrib per chunk.
    expect(fake.calls.filter((c) => c.program === "gendaymtx")).toHaveLength(3);
    expect(fake.calls.filter((c) => c.program === "rcontrib")).toHaveLength(3);
    // One job, its folder removed at the end.
    expect(new Set(fake.calls.map((c) => c.jobId)).size).toBe(1);
    expect(fake.cleaned).toEqual([fake.calls[0].jobId]);
    expect(fake.folders.size).toBe(0);
    // The map switches metric; the legend follows.
    const el = render(panel);
    expect(el.text()).toContain(en.daylight.metricNames.da);
    expect(el.text()).toContain("Spatial DA");
    expect(el.text()).toContain(en.daylight.blindsNone);
    expect(panel.exportData()!.legendTitle).toBe(en.daylight.legendMetric.da);
    expect(panel.exportData()!.legend.max).toBe(100);
    panel.applySettings({ ...panel.getSettings(), metric: "aseHours" });
    const sel = el.find((e) => e.tagName === "select" && e.text().includes(en.daylight.metricNames.aseHours))[0];
    sel.value = "aseHours";
    sel.fire("change", { target: sel });
    expect(panel.exportData()!.legendTitle).toBe(en.daylight.legendMetric.aseHours);
    expect(panel.exportData()!.legend.max).toBe(250);
    // CSV.
    const csv = el.button(en.daylight.downloadCsv)!;
    csv.fire("click");
    await vi.waitFor(() => expect(saved.length).toBe(1));
    const text = saved[0].text.replace(/^﻿/, "");
    const lines = text.split(/\r?\n/);
    expect(lines.some((l) => /^# Noor .* - daylight \(Radiance\); material library/.test(l))).toBe(true);
    expect(text).toContain("Weather file: Baghdad ERA5 test");
    expect(text).toContain("Quality: standard");
    expect(text).toContain("Operable blinds: asked for, but no exterior glass was found");
    expect(text).toContain("Occupied hours: 8:00 to 18:00");
    const head = lines.find((l) => l.startsWith("x_m"))!;
    expect(head).toBe("x_m,y_m,z_m,area_m2,da_300lx_percent,cda_300lx_percent,udi_below_100lx_percent,udi_100_3000lx_percent,udi_above_3000lx_percent,ase_hours_over_1000lx_direct");
    const rows = lines.slice(lines.indexOf(head) + 1).filter(Boolean);
    expect(rows).toHaveLength(120);
    expect(rows[0].split(",").slice(4)).toEqual(["100", "100", "0", "100", "0", "0"]);
    expect(+rows[0].split(",")[2]).toBeCloseTo(0.75, 2);
    saved.length = 0;
    panel.dispose();
    void h;
  }, 120_000);

  it("operable blinds (default on): the south window is found, its blinds close in sunny hours, results, sheet and CSV say so", async () => {
    // Window-side rays (rtrace -oL) escape to the sky only towards the south (−y); the floor screen's rays hit the ceiling.
    const fake = fakeRadExec({ suns: 120, dc: 100, sun: 1, ceiling: (_x, _y, _z, _dx, dy) => (dy < -0.2 ? Infinity : 3) });
    setRadianceExec(fake);
    const { panel, p } = panelFor(roomModel().root);
    panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "annual" });
    await panel.run();
    expect(p.error).toBeNull();
    const b = p.result.out.blinds;
    expect(b.applied).toBe(true);
    expect(b.shade).toBeCloseTo(0.05, 9);
    expect(b.groups.groups).toEqual([5]);
    expect(b.summary).toHaveLength(1);
    expect(b.summary[0].closedHours).toBeGreaterThan(0);
    // One chunk: the base (3 rcontrib), the south group open (3) and closed (1), and the trigger pass (1).
    expect(fake.calls.filter((c) => c.program === "rcontrib")).toHaveLength(8);
    expect(fake.folders.size).toBe(0);
    const el = render(panel);
    expect(el.text()).toContain(en.daylight.groupNames.S);
    expect(el.text()).toMatch(new RegExp(`closed ${(100 * b.summary[0].closedShare).toFixed(1).replace(".", "\\.")} % of occupied hours \\(${b.summary[0].closedHours} h\\)`));
    expect(panel.exportData()!.sheet!.method).toContain("Operable blinds as IES LM-83 asks");
    const csv = el.button(en.daylight.downloadCsv)!;
    csv.fire("click");
    await vi.waitFor(() => expect(saved.length).toBe(1));
    const text = saved[0].text;
    expect(text).toContain("Operable blinds (IES LM-83): per window group");
    expect(text).toContain("closed blind 5 % diffuse transmittance");
    expect(text).toMatch(/Blinds S: closed [\d.]+ % of occupied hours/);
    saved.length = 0;
    // Blinds off: the plain run, and the panel says the blinds stay open.
    panel.applySettings({ ...panel.getSettings(), blinds: false });
    fake.calls.length = 0;
    await panel.run();
    expect(p.result.out.blinds).toBeNull();
    expect(fake.calls.filter((c) => c.program === "rcontrib")).toHaveLength(3);
    expect(render(panel).text()).toContain(en.daylight.blindsOff);
    panel.dispose();
  }, 120_000);

  it("survives the shared pool recreating its workers mid-run (another study cancelled): the tables are sent again", async () => {
    let p: Priv | null = null, rcontrib = 0;
    const fake = fakeRadExec({
      suns: 120, dc: 100,
      // Before the second chunk's coefficients come back, another study's cancel terminates every worker.
      // In-process workers share worker-core's module state, so a fresh worker's empty tables are made by a release.
      onCall: (req) => {
        if (req.program !== "rcontrib" || ++rcontrib !== 4) return;
        (p!.pool as { dispose(): void }).dispose();
        createWorkerHandler(() => {})({ type: "call", jobId: 0, fn: "dayReduceRelease", args: {} } as never);
      },
    });
    setRadianceExec(fake);
    const made = panelFor(roomModel().root);
    p = made.p;
    made.panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "annual", cellSize: 0.25 });
    await made.panel.run();
    expect(p.error).toBeNull();
    expect(fake.calls.filter((c) => c.program === "rcontrib").length).toBe(6); // 480 sensors: two chunks
    expect(p.result.out.metrics.da).toHaveLength(480);
    expect(p.result.annual.da).toBeCloseTo(1, 6);
    expect(Array.from(p.result.out.metrics.da).every((v: number) => Math.abs(v - 1) < 1e-6)).toBe(true);
    made.panel.dispose();
  }, 60_000);

  it("a cancel stops the run quietly, leaves no result and no job folder", async () => {
    const fake = fakeRadExec({ delayMs: 30 });
    setRadianceExec(fake);
    const { h, panel, p } = panelFor(roomModel().root);
    panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "annual" });
    const run = panel.run();
    await vi.waitFor(() => expect(p.running).not.toBeNull());
    await new Promise((r) => setTimeout(r, 120));
    p.running!.abort();
    await run;
    expect(p.error).toBeNull();
    expect(p.result).toBeNull();
    expect(p.running).toBeNull();
    expect(h.tasks).toEqual([en.daylight.task]);
    expect(fake.calls.length).toBeGreaterThan(1);
    expect(fake.calls.at(-1)!.keep).toBe(true); // cancelled before the last step, which would have removed the folder
    expect(fake.cleaned).toEqual([fake.calls[0].jobId]);
    expect(fake.folders.size).toBe(0);
    panel.dispose();
  }, 60_000);
});
