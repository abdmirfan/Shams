// Massing panel logic without a DOM: edits and history through the panel, drag previews,
// settings saved in the project, the debounced live radiation (one run per burst of edits),
// and putting the massing into the scene through the host's replaceModel service.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MassingPanel, normalizeSettings, COMMIT_DELAY, LIVE_DELAY, type MassingDeps, type ModelInfo, type ReplaceResult } from "../src/architect/massing/panel";
import { EN, AR } from "../src/architect/massing/strings";
import { moveBlock } from "../src/architect/massing/ops";
import { modelKey } from "../src/architect/massing/model";
import { MASSING_FILE } from "../src/architect/massing/mesh";
import { readLinkHeader } from "../src/link/format";
import type { SolarResult } from "../src/architect/massing/solar";

function setup(opts: { info?: ModelInfo; replace?: (f: File) => Promise<ReplaceResult>; confirm?: boolean } = {}) {
  let info: ModelInfo = opts.info ?? { fileName: null, isMassing: false, offset: [0, 0, 0] };
  const computes: { blocks: number; period: string }[] = [];
  const files: File[] = [];
  let dirty = 0;
  const deps: MassingDeps = {
    modelInfo: () => info,
    north: () => 0,
    climateKey: () => "bgd",
    climateText: async () => "epw",
    compute: async (req) => {
      computes.push({ blocks: req.blocks.length, period: req.period });
      return { period: req.period, cell: 2, faces: [], max: 0, ms: 1 } as SolarResult;
    },
    ...(opts.replace ? { replaceModel: async (f: File) => { files.push(f); return opts.replace!(f); } } : {}),
    hideModelLayers: () => {},
    viewCentre: () => [0, 0],
    confirm: () => opts.confirm ?? false,
    markDirty: () => { dirty++; },
  };
  const panel = new MassingPanel(deps);
  return { panel, computes, files, dirty: () => dirty, setInfo: (i: ModelInfo) => { info = i; } };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("massing panel", () => {
  it("add, duplicate, delete, undo and redo through the panel", () => {
    const { panel, dirty } = setup();
    panel.add();
    expect(panel.model().blocks.length).toBe(1);
    expect(panel.selected).toBe(1);
    panel.duplicate();
    expect(panel.model().blocks.map((b) => b.id)).toEqual([1, 2]);
    panel.set({ floors: 8 });
    expect(panel.model().blocks[1].floors).toBe(8);
    panel.remove(1);
    expect(panel.model().blocks.map((b) => b.id)).toEqual([2]);
    panel.undo();
    expect(panel.model().blocks.map((b) => b.id)).toEqual([1, 2]);
    panel.undo();
    expect(panel.model().blocks[1].floors).toBe(3);
    panel.redo();
    expect(panel.model().blocks[1].floors).toBe(8);
    expect(dirty()).toBeGreaterThanOrEqual(6);
  });

  it("a drag previews without history steps; its release is one step", () => {
    const { panel } = setup();
    panel.add();
    const start = panel.model();
    for (let k = 1; k <= 30; k++) panel.preview(moveBlock(start, 1, k * 0.5, 0));
    expect(panel.model().blocks[0].x).toBe(start.blocks[0].x + 15);
    expect(panel.getSettings().model.blocks[0].x).toBe(start.blocks[0].x); // not saved until released
    panel.change(panel.model());
    expect(panel.getSettings().model.blocks[0].x).toBe(start.blocks[0].x + 15);
    panel.undo();
    expect(panel.model().blocks[0].x).toBe(start.blocks[0].x);
  });

  it("settings round trip (what the project saves) and survive bad input", () => {
    const { panel } = setup();
    panel.add();
    panel.set({ name: "Tower", floors: 12, rot: 30 });
    panel.setPeriod("summer");
    const saved = JSON.parse(JSON.stringify(panel.getSettings()));
    const other = setup().panel;
    other.applySettings(saved);
    expect(other.getSettings()).toEqual(saved);
    expect(other.canUndo).toBe(false); // opening a project starts a new history
    expect(normalizeSettings({ period: "spring", colour: 0, model: { blocks: "x" } })).toEqual({ v: 1, model: { v: 1, blocks: [], next: 1 }, period: "year", colour: true, committed: null });
  });

  it("live radiation: a burst of 60 drag moves computes once, with the last shape", async () => {
    const { panel, computes } = setup();
    panel.add();
    await vi.advanceTimersByTimeAsync(LIVE_DELAY + 10);
    computes.length = 0;
    const start = panel.model();
    for (let k = 1; k <= 60; k++) {
      panel.preview(moveBlock(start, 1, k, 0));
      await vi.advanceTimersByTimeAsync(16);
    }
    expect(computes.length).toBe(0);
    await vi.advanceTimersByTimeAsync(LIVE_DELAY + 10);
    expect(computes.length).toBe(1);
    panel.setPeriod("winter");
    await vi.advanceTimersByTimeAsync(5);
    expect(computes.at(-1)).toEqual({ blocks: 1, period: "winter" });
  });

  it("no model yet: the massing becomes the model after the edits pause, once per change", async () => {
    let info: ModelInfo = { fileName: null, isMassing: false, offset: [0, 0, 0] };
    const t = setup({ replace: async () => { info = { fileName: MASSING_FILE, isMassing: true, offset: [1, 2, 0] }; t.setInfo(info); return { ok: true }; } });
    const { panel, files } = t;
    panel.add();
    panel.set({ floors: 5 });
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY - 100);
    expect(files.length).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(files.length).toBe(1);
    expect(files[0].name).toBe(MASSING_FILE);
    const bytes = new Uint8Array(await files[0].arrayBuffer());
    expect(readLinkHeader(bytes).header).toMatchObject({ objects: 1, triangles: 12, units: "m" });
    expect(panel.getSettings().committed).toBe(modelKey(panel.model()));
    // No edit: no new import.
    panel.onModelChange();
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY * 2);
    expect(files.length).toBe(1);
    // An edit: one more.
    panel.set({ w: 20 });
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY + 10);
    expect(files.length).toBe(2);
  });

  it("an analysis running holds the update; it is tried again later", async () => {
    let calls = 0;
    const t = setup({ replace: async () => (++calls === 1 ? { ok: false, held: true } : { ok: true }) });
    t.panel.add();
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY + 10);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY + 10);
    expect(calls).toBe(2);
    expect(t.panel.getSettings().committed).toBe(modelKey(t.panel.model()));
  });

  it("never replaces another imported model on its own, and only after the user confirms", async () => {
    const other: ModelInfo = { fileName: "House.3dm", isMassing: false, offset: [0, 0, 0] };
    const no = setup({ info: other, replace: async () => ({ ok: true }), confirm: false });
    no.panel.add();
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY * 3);
    expect(no.files.length).toBe(0);
    await no.panel.commitModel(true); // the button, user says no
    expect(no.files.length).toBe(0);
    const yes = setup({ info: other, replace: async () => ({ ok: true }), confirm: true });
    yes.panel.add();
    await yes.panel.commitModel(true);
    expect(yes.files.length).toBe(1);
  });

  it("without the host service nothing is imported and the panel still edits", async () => {
    const { panel, files } = setup();
    panel.add();
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY * 2);
    expect(files.length).toBe(0);
    expect(panel.isRunning()).toBe(false);
  });
});

describe("massing strings", () => {
  const keys = (o: object, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
  const get = (o: any, k: string) => k.split(".").reduce((x, y) => x[y], o);
  it("English and Arabic have the same keys and placeholders", () => {
    expect(keys(AR).sort()).toEqual(keys(EN).sort());
    for (const k of keys(EN)) {
      const ph = (s: string) => (String(s).match(/\{\w+\}/g) ?? []).sort();
      expect(ph(get(AR, k)), k).toEqual(ph(get(EN, k)));
      expect(String(get(AR, k)).length, k).toBeGreaterThan(0);
    }
  });
});
