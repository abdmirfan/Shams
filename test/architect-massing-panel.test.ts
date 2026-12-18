// Massing panel logic without a DOM: edits and history through the panel, drag previews,
// settings saved in the project, the debounced live radiation (one run per burst of edits),
// and putting the massing into the scene through the host's replaceModel service.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analysisOverlap, blockLabel, qty, MassingPanel, normalizeSettings, COMMIT_DELAY, LIVE_DELAY, type EditorLike, type MassingDeps, type ModelInfo, type ReplaceResult } from "../src/architect/massing/panel";
import { EN, AR } from "../src/architect/massing/strings";
import { addBlock, moveBlock } from "../src/architect/massing/ops";
import { cleanBlock, emptyModel, heightOf, modelKey } from "../src/architect/massing/model";
import { MASSING_FILE } from "../src/architect/massing/mesh";
import { readLinkHeader } from "../src/link/format";
import type { SolarResult } from "../src/architect/massing/solar";
import { keyForEditor } from "../src/architect/massing/editor";

function setup(opts: { info?: ModelInfo; replace?: (f: File) => Promise<ReplaceResult>; confirm?: boolean; clear?: () => boolean; editor?: EditorLike } = {}) {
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
    ...(opts.clear ? { clearModel: opts.clear } : {}),
    ...(opts.editor ? { makeEditor: () => opts.editor! } : {}),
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

  it("Delete selects the next block (else the previous); Delete all is one undo step; copies start on the ground", () => {
    const { panel } = setup();
    panel.add(); panel.add(); panel.add();
    panel.remove(2);
    expect(panel.selected).toBe(3); // the next one
    panel.remove(3);
    expect(panel.selected).toBe(1); // none after it: the previous one
    panel.remove(1);
    expect(panel.selected).toBeNull();
    panel.undo(); panel.undo(); panel.undo();
    expect(panel.model().blocks.length).toBe(3);
    panel.removeAll();
    expect(panel.model().blocks.length).toBe(0);
    panel.undo();
    expect(panel.model().blocks.length).toBe(3); // one step back
    panel.set({}); // no selection: nothing
    (panel as any).sel = 1;
    panel.set({ base: 20, floors: 6 });
    panel.duplicate();
    const copy = panel.model().blocks.at(-1)!;
    expect(copy.base).toBe(0);
    expect(copy.floors).toBe(6);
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

  it("deleting every block takes the massing model out of the scene (clearModel), retried while busy", async () => {
    let info: ModelInfo = { fileName: null, isMassing: false, offset: [0, 0, 0] };
    let clears = 0, busy = true;
    const t = setup({
      replace: async () => { info = { fileName: MASSING_FILE, isMassing: true, offset: [0, 0, 0] }; t.setInfo(info); return { ok: true }; },
      clear: () => { clears++; if (busy) return false; info = { fileName: null, isMassing: false, offset: [0, 0, 0] }; t.setInfo(info); return true; },
    });
    t.panel.add();
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY + 10);
    expect(t.files.length).toBe(1);
    t.panel.remove(1);
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY + 10);
    expect(clears).toBe(1); // busy: refused
    busy = false;
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY + 10);
    expect(clears).toBe(2);
    expect(t.panel.getSettings().committed).toBeNull();
    t.panel.onModelChange(); // the host's modelChanged after clearModel
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY * 2);
    expect(clears).toBe(2);
    expect(t.files.length).toBe(1);
  });

  it("old colours are dropped at once when settings or the period change (N11)", () => {
    const calls: (string | null)[] = [];
    const editor: EditorLike = {
      setActive() {}, setPassive() {}, sync() {}, dispose() {}, dragging: false, max: 1,
      setResult: (r) => calls.push(r ? "result" : null),
    };
    const t = setup({ editor });
    t.panel.setActive(true); // creates the editor
    calls.length = 0;
    t.panel.setPeriod("summer");
    expect(calls[0]).toBeNull();
    calls.length = 0;
    t.panel.applySettings({});
    expect(calls[0]).toBeNull();
  });

  it("overlapping analysis blocks are reported; stacked or apart ones are not (S6)", () => {
    const a = cleanBlock({ id: 1, w: 10, d: 10, floors: 2 });
    expect(analysisOverlap([a, cleanBlock({ id: 2, x: 5, w: 10, d: 10, floors: 2 })])).toBe(true);
    expect(analysisOverlap([a, cleanBlock({ id: 2, x: 10, w: 10, d: 10, floors: 2 })])).toBe(false); // abutting
    expect(analysisOverlap([a, cleanBlock({ id: 2, w: 6, d: 6, floors: 4, base: heightOf(a) })])).toBe(false); // tower on podium
    expect(analysisOverlap([a, cleanBlock({ id: 2, x: 5, w: 10, d: 10, floors: 2, role: "context" })])).toBe(false);
  });

  it("without the host service nothing is imported and the panel still edits", async () => {
    const { panel, files } = setup();
    panel.add();
    await vi.advanceTimersByTimeAsync(COMMIT_DELAY * 2);
    expect(files.length).toBe(0);
    expect(panel.isRunning()).toBe(false);
  });
});

describe("massing panel in the shared side panel (UI-1)", () => {
  it("after leavePanel, edits, model changes and results no longer draw into the side panel", () => {
    const { panel } = setup();
    const touched: string[] = [];
    const fake = new Proxy({}, { get: (_t, k) => { touched.push(String(k)); return () => false; } }) as unknown as HTMLElement;
    (panel as unknown as { root: HTMLElement | null }).root = fake;
    panel.leavePanel();
    panel.add();
    panel.onModelChange();
    panel.setActive(false);
    expect(touched).toEqual([]);
  });
});

describe("massing nits from laptop round 3", () => {
  it("after Delete all, new blocks are numbered from 1 again; undo brings the old ones back", () => {
    const { panel } = setup();
    panel.add(); panel.add(); panel.add();
    panel.removeAll();
    panel.add();
    expect(panel.model().blocks.map((b) => [b.id, b.name])).toEqual([[1, "B1"]]);
    panel.undo(); panel.undo();
    expect(panel.model().blocks.map((b) => b.id)).toEqual([1, 2, 3]);
  });

  it("Delete reaches the editor from a focused button (view or list), not from a field or a dialog", () => {
    const el = (tagName: string, inDialog = false) => ({ tagName, isContentEditable: false, closest: (q: string) => (inDialog && q.includes("dialog") ? {} : null) });
    expect(keyForEditor({ target: el("BUTTON") as unknown as EventTarget })).toBe(true);
    expect(keyForEditor({ target: el("CANVAS") as unknown as EventTarget })).toBe(true);
    expect(keyForEditor({ target: el("INPUT") as unknown as EventTarget })).toBe(false);
    expect(keyForEditor({ target: el("SELECT") as unknown as EventTarget })).toBe(false);
    expect(keyForEditor({ target: el("BUTTON", true) as unknown as EventTarget })).toBe(false);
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
  it("Arabic: every Western digit, Latin key name and block name is in an isolate (S5)", () => {
    for (const k of keys(AR)) {
      const outside = String(get(AR, k)).replace(/[⁦⁧⁨][^⁩]*⁩/g, "");
      expect(outside, k).not.toMatch(/\d/);
      if (k !== "liveLink") expect(outside, k).not.toMatch(/Ctrl|Delete|Alt/); // product names in liveLink are words
    }
    const b = addBlock(emptyModel(), { name: "B1", floors: 3, floorHeight: 3.2 }).model.blocks[0];
    const label = blockLabel(b, AR, true);
    expect(label).toBe("⁨B1⁩ · ⁦3 × 3.2⁩\u00a0م");
    expect(label.replace(/[⁦⁧⁨][^⁩]*⁩/g, "")).not.toMatch(/\d/);
    expect(blockLabel(b, EN, false)).toBe("B1 · 3 × 3.2\u00a0m");
    expect(qty(true, 1234.4, 0, AR.units.m2)).toBe("⁦1234⁩\u00a0م²");
    expect(qty(false, 0.12345, 3, EN.units.perM)).toBe("0.123\u00a01/m");
  });
});
