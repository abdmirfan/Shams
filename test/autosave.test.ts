import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Autosaver, startSession } from "../src/project/autosave";
import { tidyRecent, type ProjectStorage, type RecentEntry } from "../src/project/storage";

function host() {
  let fp = "a";
  const writes: string[] = [];
  const storage = { writeAutosave: async (name: string) => void writes.push(name) } as unknown as ProjectStorage;
  return {
    writes,
    setFp: (v: string) => (fp = v),
    host: { storage, fingerprint: () => fp, snapshot: async () => ({ name: "House", bytes: new Uint8Array([1]), meta: { name: "House", city: "Baghdad", modified: "x" } }) },
  };
}

describe("Autosaver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("writes 5 s after a change and skips when nothing changed", async () => {
    const h = host();
    const a = new Autosaver(h.host);
    a.start();
    await vi.advanceTimersByTimeAsync(121_000);
    expect(h.writes).toHaveLength(0); // unchanged: the 2-minute tick skips
    h.setFp("b");
    a.notifyChange();
    await vi.advanceTimersByTimeAsync(4_900);
    expect(h.writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(h.writes).toEqual(["House"]);
    await vi.advanceTimersByTimeAsync(240_000);
    expect(h.writes).toHaveLength(1); // still unchanged since the write
    a.stop();
  });

  it("the 2-minute tick catches changes nobody announced", async () => {
    const h = host();
    const a = new Autosaver(h.host);
    a.start();
    h.setFp("camera moved");
    await vi.advanceTimersByTimeAsync(120_100);
    expect(h.writes).toHaveLength(1);
    a.stop();
  });
});

describe("Autosaver and Save/Open (re-review R4)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a cancelled autosave zip is not reported as a failure and is written later", async () => {
    let fp = "a";
    let abortNext = true;
    const errors: unknown[] = [];
    const writes: string[] = [];
    const a = new Autosaver({
      storage: { writeAutosave: async (n: string) => void writes.push(n) } as unknown as ProjectStorage,
      fingerprint: () => fp,
      snapshot: async () => {
        if (abortNext) { abortNext = false; throw Object.assign(new Error("Cancelled"), { name: "AbortError" }); }
        return { name: "House", bytes: new Uint8Array([1]), meta: { name: "House", city: "Baghdad", modified: "x" } };
      },
      onError: (e) => errors.push(e),
    });
    fp = "b";
    expect(await a.flush()).toBe(false);
    expect(errors).toEqual([]);
    expect(a.failing).toBe(false);
    await vi.advanceTimersByTimeAsync(5_100); // tried again after the debounce
    expect(writes).toEqual(["House"]);
  });

  it("waits while the host is busy (Save or Open running), then writes", async () => {
    let busy = true;
    const h = host();
    const a = new Autosaver({ ...h.host, isBusy: () => busy });
    h.setFp("b");
    expect(await a.flush()).toBe(false);
    expect(h.writes).toEqual([]);
    busy = false;
    await vi.advanceTimersByTimeAsync(5_100);
    expect(h.writes).toEqual(["House"]);
    // the host itself may still ask for a copy while busy (Open, before it replaces the project)
    busy = true;
    h.setFp("c");
    expect(await a.flush(true)).toBe(true);
  });
});

describe("crash flag", () => {
  const mk = () => {
    const m = new Map<string, string>();
    let unload = () => {};
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    const win = { addEventListener: (_: string, f: () => void) => (unload = f) } as unknown as Window;
    return { store, win, close: () => unload() };
  };
  it("is clean after a normal close and flagged after a crash", () => {
    const s = mk();
    expect(startSession(s.win, s.store)).toBe(false);
    expect(startSession(s.win, s.store)).toBe(true); // never closed
    s.close();
    expect(startSession(s.win, s.store)).toBe(false);
  });
});

describe("tidyRecent", () => {
  it("keeps 10 autosaves and 40 projects, newest first, no duplicates", () => {
    const list: RecentEntry[] = [];
    for (let i = 0; i < 15; i++) list.push({ id: `a${i}`, name: "n", city: "c", modified: `2026-01-${String(i + 10).padStart(2, "0")}`, autosave: true });
    for (let i = 0; i < 50; i++) list.push({ id: `p${i}`, name: "n", city: "c", modified: `2026-02-${String((i % 28) + 1).padStart(2, "0")}T${String(i % 24).padStart(2, "0")}`, autosave: false });
    list.push({ ...list[0] });
    const out = tidyRecent(list);
    expect(out.filter((e) => e.autosave)).toHaveLength(10);
    expect(out.filter((e) => !e.autosave)).toHaveLength(40);
    expect(new Set(out.map((e) => e.id)).size).toBe(out.length);
    for (let i = 1; i < out.length; i++) expect(out[i - 1].modified >= out[i].modified).toBe(true);
  });
});

describe("Autosaver failures are shown to the user", () => {
  it("tells the host once per run of failures, again after a success in between", async () => {
    let fail = true, n = 0;
    const errors: unknown[] = [];
    const storage = { writeAutosave: async () => { if (fail) throw new Error("model file could not be read"); } } as unknown as ProjectStorage;
    const a = new Autosaver({
      storage,
      fingerprint: () => String(n),
      snapshot: async () => ({ name: "House", bytes: new Uint8Array([1]), meta: { name: "House", city: "Baghdad", modified: "x" } }),
      onError: (e) => errors.push(e),
    });
    n++; expect(await a.flush()).toBe(false);
    n++; expect(await a.flush()).toBe(false);
    expect(errors).toHaveLength(1); // not on every tick
    expect(a.failing).toBe(true);
    fail = false;
    n++; expect(await a.flush()).toBe(true);
    expect(a.failing).toBe(false);
    fail = true;
    n++; await a.flush();
    expect(errors).toHaveLength(2);
    expect(String(errors[1])).toMatch(/could not be read/);
  });
});
