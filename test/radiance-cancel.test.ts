// runRadiance cancel handling, with the Tauri bridge mocked.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let runResolve: ((v: unknown) => void) | null = null;
vi.mock("../src/project/storage", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string) => {
    calls.push(cmd);
    if (cmd === "radiance_run") return new Promise((r) => { runResolve = r; });
    return Promise.resolve(true);
  },
}));

const result = { code: 0, stdout: "x", stderr: "", files: [], seconds: 0 };
const req = { jobId: "j1", program: "gendaymtx" };

describe("runRadiance cancel", () => {
  beforeEach(() => { calls.length = 0; runResolve = null; });

  it("aborted before the run: never sent, nothing to cancel", async () => {
    const { runRadiance } = await import("../src/analysis/radiance");
    const c = new AbortController();
    c.abort();
    await expect(runRadiance(req, { signal: c.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).not.toContain("radiance_run");
    expect(calls).not.toContain("radiance_cancel");
  });

  it("abort during the run sends one cancel", async () => {
    const { runRadiance } = await import("../src/analysis/radiance");
    const c = new AbortController();
    const p = runRadiance(req, { signal: c.signal });
    await new Promise((r) => setTimeout(r, 0));
    c.abort();
    c.signal.dispatchEvent(new Event("abort"));
    runResolve?.(result);
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(calls.filter((x) => x === "radiance_cancel").length).toBe(1);
  });

  it("a result that arrives after the user aborted is dropped", async () => {
    const { runRadiance } = await import("../src/analysis/radiance");
    const c = new AbortController();
    const p = runRadiance(req, { signal: c.signal });
    await new Promise((r) => setTimeout(r, 0));
    c.abort();
    runResolve?.(result);
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });

  it("no abort: result returned", async () => {
    const { runRadiance } = await import("../src/analysis/radiance");
    const p = runRadiance(req);
    await new Promise((r) => setTimeout(r, 0));
    runResolve?.(result);
    await expect(p).resolves.toEqual(result);
  });
});
