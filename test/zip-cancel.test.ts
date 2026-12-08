// Review S7 + N4: Cancel on project save / open ends the zip worker; open errors are reported as what they are.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeZipWorker {
  static all: FakeZipWorker[] = [];
  terminated = false;
  posted: any[] = [];
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  constructor() { FakeZipWorker.all.push(this); }
  postMessage(m: any) { this.posted.push(m); }
  terminate() { this.terminated = true; }
}

const state = () => ({
  name: "House", created: "2026-12-08T00:00:00Z", modified: "2026-12-08T00:00:00Z", modelName: "a.obj",
  site: { id: "baghdad", lat: 33.3, lon: 44.4, tz: 3, elevation: 34 }, north: 0,
  moment: { month: 6, day: 21, hour: 12 }, timeOptions: {}, display: "shaded", showSunPath: true, showShadows: true,
  camera: { position: [0, 0, 0], target: [0, 0, 0] },
} as any);

describe("zip worker cancel and errors", () => {
  beforeEach(() => {
    FakeZipWorker.all = [];
    vi.resetModules();
    vi.stubGlobal("Worker", FakeZipWorker);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("Cancel during save ends the worker and rejects with AbortError; the next save gets a new worker", async () => {
    const { writeShamsAsync } = await import("../src/project/format");
    const ctrl = new AbortController();
    const p = writeShamsAsync(state(), new Blob(["v 0 0 0\n"]), null, [], ctrl.signal);
    const w = FakeZipWorker.all[0];
    expect(w.posted[0].op).toBe("zip");
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(w.terminated).toBe(true);
    const q = writeShamsAsync(state(), new Blob(["v 0 0 0\n"]), null);
    const w2 = FakeZipWorker.all[1];
    expect(w2).toBeTruthy();
    w2.onmessage!({ data: { id: w2.posted[0].id, ok: true, value: new Uint8Array([1, 2]) } });
    expect(Array.from(await q)).toEqual([1, 2]);
  });

  it("Cancel during open ends the worker; an unzip error is 'damaged', a crashed worker is not", async () => {
    const { readShamsAsync, ShamsFileError } = await import("../src/project/format");
    const ctrl = new AbortController();
    const p = readShamsAsync(new Uint8Array([1, 2, 3]), ctrl.signal);
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(FakeZipWorker.all[0].terminated).toBe(true);

    const bad = readShamsAsync(new Uint8Array([1, 2, 3]));
    const w = FakeZipWorker.all[1];
    w.onmessage!({ data: { id: w.posted[0].id, ok: false, message: "invalid zip data" } });
    await expect(bad).rejects.toBeInstanceOf(ShamsFileError);

    const crash = readShamsAsync(new Uint8Array([1, 2, 3]));
    FakeZipWorker.all[1].onerror!({ message: "Out of memory" });
    const err = await crash.catch((e) => e);
    expect(err).not.toBeInstanceOf(ShamsFileError);
    expect(String(err.message)).toMatch(/Out of memory/);
  });

  it("Cancel on a Save does not end an autosave zip running at the same time (re-review R4)", async () => {
    const { writeShamsAsync } = await import("../src/project/format");
    const auto = writeShamsAsync(state(), new Blob(["v 0 0 0\n"]), null, [], undefined, "autosave");
    const ctrl = new AbortController();
    const save = writeShamsAsync(state(), new Blob(["v 0 0 0\n"]), null, [], ctrl.signal);
    expect(FakeZipWorker.all).toHaveLength(2); // one worker per lane
    const [wAuto, wUser] = FakeZipWorker.all;
    ctrl.abort();
    await expect(save).rejects.toMatchObject({ name: "AbortError" });
    expect(wUser.terminated).toBe(true);
    expect(wAuto.terminated).toBe(false);
    wAuto.onmessage!({ data: { id: wAuto.posted[0].id, ok: true, value: new Uint8Array([7]) } });
    expect(Array.from(await auto)).toEqual([7]);
  });
});
