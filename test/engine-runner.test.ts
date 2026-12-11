// runEngine (src/engines/runner.ts) with the Tauri bridge mocked: request
// shape, binary files, progress routing and cancel handling.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { cmd: string; args: any }[] = [];
let runResolve: ((v: unknown) => void) | null = null;
let runReject: ((e: unknown) => void) | null = null;
let listener: ((e: { payload: any }) => void) | null = null;
vi.mock("../src/project/storage", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async (_: string, f: any) => { listener = f; return () => { listener = null; }; } }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args: any, options?: any) => {
    calls.push({ cmd, args, options } as any);
    if (cmd === "engine_file_size") return Promise.resolve(5);
    if (cmd === "engine_read") return Promise.resolve(new Uint8Array([1, 2, 3, 4, 5]).slice(args.offset, args.offset + args.length).buffer);
    if (cmd === "engine_run") return new Promise((res, rej) => { runResolve = res; runReject = rej; });
    return Promise.resolve(true);
  },
}));

const stamp = { engine: "energyplus", version: "25.2.0", sha256: "a".repeat(64) };
const wireResult = { code: 0, stdout: "ok", stderr: "", files: [{ name: "a.csv", text: "1,2" }, { name: "b.sql", base64: "AAEC" }], seconds: 1, cached: false, stamp };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("runEngine", () => {
  beforeEach(() => { calls.length = 0; runResolve = runReject = null; listener = null; });

  it("sends text and binary files, decodes binary outputs", async () => {
    const { runEngine } = await import("../src/engines/runner");
    const p = runEngine({ engine: "energyplus", jobId: "e1", program: "energyplus", files: [{ name: "in.idf", text: "Version,25.2;" }, { name: "w.epw", bytes: new Uint8Array([0, 1, 2, 255]) }], readBinary: ["b.sql"] });
    await tick();
    const sent = calls.find((c) => c.cmd === "engine_run")!.args.req;
    expect(sent.files).toEqual([{ name: "in.idf", text: "Version,25.2;" }, { name: "w.epw", base64: "AAEC/w==" }]);
    expect(sent.engine).toBe("energyplus");
    runResolve!(wireResult);
    const r = await p;
    expect(r.files[0]).toEqual({ name: "a.csv", text: "1,2" });
    expect(Array.from(r.files[1].bytes!)).toEqual([0, 1, 2]);
    expect(r.stamp).toEqual(stamp);
  });

  it("routes progress events of its own job only", async () => {
    const { runEngine } = await import("../src/engines/runner");
    const lines: string[] = [];
    const events: any[] = [];
    const p = runEngine({ engine: "radiance", jobId: "r1", program: "rtrace" }, { onProgress: (l) => lines.push(l), onEvent: (e) => events.push(e) });
    await tick();
    listener!({ payload: { jobId: "r1", kind: "queued", position: 2 } });
    listener!({ payload: { jobId: "other", kind: "line", line: "not mine" } });
    listener!({ payload: { jobId: "r1", kind: "started" } });
    listener!({ payload: { jobId: "r1", kind: "line", line: "50%" } });
    runResolve!(wireResult);
    await p;
    expect(lines).toEqual(["50%"]);
    expect(events).toEqual([{ kind: "queued", position: 2 }, { kind: "started" }, { kind: "line", line: "50%" }]);
    expect(listener).toBeNull(); // unlistened
  });

  it("abort before the run: never sent", async () => {
    const { runEngine } = await import("../src/engines/runner");
    const c = new AbortController();
    c.abort();
    await expect(runEngine({ engine: "radiance", jobId: "r2", program: "rtrace" }, { signal: c.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(calls.map((c) => c.cmd)).not.toContain("engine_run");
  });

  it("abort during the run sends one cancel and drops a late result", async () => {
    const { runEngine } = await import("../src/engines/runner");
    const c = new AbortController();
    const p = runEngine({ engine: "radiance", jobId: "r3", program: "rtrace" }, { signal: c.signal });
    await tick();
    c.abort();
    c.signal.dispatchEvent(new Event("abort"));
    runResolve!(wireResult);
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(calls.filter((x) => x.cmd === "engine_cancel")).toEqual([{ cmd: "engine_cancel", args: { jobId: "r3" } }]);
  });

  it("the Rust 'cancelled' error becomes an AbortError; other errors pass through", async () => {
    const { runEngine } = await import("../src/engines/runner");
    const p = runEngine({ engine: "radiance", jobId: "r4", program: "rtrace" });
    await tick();
    runReject!("cancelled");
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    const q = runEngine({ engine: "radiance", jobId: "r5", program: "rtrace" });
    await tick();
    runReject!("rtrace failed (exit Some(1)): bad option");
    await expect(q).rejects.toThrow("bad option");
  });

  it("base64 helpers round-trip large buffers", async () => {
    const { toBase64, fromBase64 } = await import("../src/engines/runner");
    const b = new Uint8Array(200_000).map((_, i) => (i * 31) & 255);
    expect(Array.from(fromBase64(toBase64(b)))).toEqual(Array.from(b));
  });
});

describe("setEngineRoot", () => {
  it("picks the folder in the app's own dialog; the page only asks for the default", async () => {
    calls.length = 0;
    const { pickEngineRoot, setEngineRoot } = await import("../src/engines/runner");
    await pickEngineRoot("Engine folder");
    await setEngineRoot(null);
    expect(calls.map((c) => [c.cmd, c.args])).toEqual([["engine_pick_root", { title: "Engine folder" }], ["engine_set_root", { path: null }]]);
  });

  it("writes and reads big files in raw parts", async () => {
    const { writeEngineFile, readEngineFile, ENGINE_PART } = await import("../src/engines/runner");
    const data = new Uint8Array(ENGINE_PART + 3).fill(7);
    await writeEngineFile("radiance", "big", "scene.rad", data);
    const writes = calls.filter((c) => c.cmd === "engine_write") as any[];
    expect(writes.map((w) => [w.options.headers["noor-offset"], w.args.byteLength])).toEqual([["0", ENGINE_PART], [String(ENGINE_PART), 3]]);
    expect(writes[0].options.headers["noor-name"]).toBe("scene.rad");
    expect(Array.from(await readEngineFile("big", "o.dmx"))).toEqual([1, 2, 3, 4, 5]);
  });
});
