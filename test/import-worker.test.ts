// Import worker failure and cancel handling (importer.ts), with a fake Worker.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canFallBackToMainThread, estimateTriangles } from "../src/import/fallback";
import { parseObjText } from "../src/import/pipeline";

const OBJ = "o a\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n";

class FakeWorker {
  static all: FakeWorker[] = [];
  terminated = false;
  posted: { id: number }[] = [];
  listeners: Record<string, ((ev: any) => void)[]> = {};
  constructor() { FakeWorker.all.push(this); }
  addEventListener(t: string, f: (ev: any) => void) { (this.listeners[t] ??= []).push(f); }
  removeEventListener(t: string, f: (ev: any) => void) { this.listeners[t] = (this.listeners[t] ?? []).filter((x) => x !== f); }
  postMessage(m: { id: number }) { this.posted.push(m); }
  terminate() { this.terminated = true; }
  emit(t: string, ev: unknown) { for (const f of [...(this.listeners[t] ?? [])]) f(ev); }
  finish(id: number) { this.emit("message", { data: { id, type: "done", parsed: parseObjText(OBJ, "a.obj") } }); }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const fileOf = (name: string, size: number) => {
  const f = new File(["x"], name);
  Object.defineProperty(f, "size", { value: size });
  return f;
};

describe("fallback rule", () => {
  it("allows the main thread only for small inputs", () => {
    expect(canFallBackToMainThread("a.obj", 5 * 1024 ** 2)).toBe(true);
    expect(canFallBackToMainThread("a.obj", 60 * 1024 ** 2)).toBe(false); // over 50 MB
    expect(canFallBackToMainThread("a.dae", 40 * 1024 ** 2)).toBe(true); // 40 MB of DAE ~ 280k triangles
    expect(canFallBackToMainThread("a.stl", 40 * 1024 ** 2)).toBe(true);
    expect(estimateTriangles("a.stl", 50 * 1000 * 1000)).toBe(1_000_000);
    expect(canFallBackToMainThread("a.glb", 49 * 1024 ** 2)).toBe(false); // ~2M triangles by size
  });
});

describe("import worker", () => {
  beforeEach(() => {
    FakeWorker.all = [];
    vi.resetModules();
    vi.stubGlobal("Worker", FakeWorker);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a worker failure on a big model is a translated error, not a main-thread run", async () => {
    const { importFile } = await import("../src/import/importer");
    const p = importFile(fileOf("big.obj", 80 * 1024 ** 2));
    await tick();
    FakeWorker.all[0].emit("error", { message: "out of memory" });
    const err = await p.catch((e) => e);
    expect(err.name).toBe("ImportError");
    expect(err.code).toBe("workerFailedLarge");
    expect(err.params.mb).toBe(80);
  });

  it("cancelling one import restarts the queued one on a fresh worker", async () => {
    const { importFile } = await import("../src/import/importer");
    const abort = new AbortController();
    const first = importFile(fileOf("a.obj", 1000), { signal: abort.signal });
    const second = importFile(fileOf("b.obj", 1000));
    await tick();
    const w1 = FakeWorker.all[0];
    expect(w1.posted.length).toBe(2);
    abort.abort();
    await expect(first).rejects.toMatchObject({ code: "aborted" });
    await tick();
    expect(w1.terminated).toBe(true);
    const w2 = FakeWorker.all[1];
    expect(w2).toBeTruthy();
    expect(w2.posted.length).toBe(1); // the second import was sent again
    w2.finish(w2.posted[0].id);
    const m = await second;
    expect(m.report.layers.length).toBeGreaterThan(0);
  });

  it("after a worker failure on a small file, a big file still gets a worker, never the main thread", async () => {
    const { importFile } = await import("../src/import/importer");
    const small = importFile(new File([OBJ], "a.obj"));
    await tick();
    FakeWorker.all[0].emit("error", { message: "worker crashed" });
    const m = await small; // parsed on the main thread
    expect(m.report.layers.length).toBeGreaterThan(0);
    const big = importFile(fileOf("big.obj", 80 * 1024 ** 2));
    await tick();
    const w2 = FakeWorker.all[1];
    expect(w2).toBeTruthy();
    expect(w2.posted.length).toBe(1);
    w2.emit("error", { message: "out of memory" });
    await expect(big).rejects.toMatchObject({ code: "workerFailedLarge" });
  });
});
