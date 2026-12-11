/**
 * Longest main-thread block of a full annual run on 20 000 sensors. Real worker threads (the analysis
 * worker bundled for Node) do the heavy work as in the app; the Radiance runner is fake and returns
 * synthetic matrices of the real size (146 sky patches x 20 000 sensors, all suns) and serialises every
 * request to JSON and answers it in a later task, as the desktop IPC does (requests.test.ts bounds
 * their size). The block is the
 * longest gap of a 4 ms timer on the test's main thread during the run, which includes the fake
 * runner's own synthetic-data work, so it is an upper bound on the panel's share.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { build } from "rolldown";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SunHoursPool, type WorkerLike } from "../../src/analysis/pool";
import { setRadianceExec } from "../../src/daylight/exec";
import { installDom, fakeHost } from "../urban/fakes";
import { fakeRadExec } from "./fakeexec";
import { roomModel } from "./room";
import { readFileSync } from "node:fs";

const epwText = readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8");
vi.mock("../../src/climate/builtin", async () => {
  const { parseEpw: parse } = await import("../../src/climate/epw");
  return { loadBuiltinClimate: async () => ({ data: parse(epwText), label: "Baghdad ERA5 test", credit: "", text: epwText }) };
});

let bundle = "";
const threads: Worker[] = [];

class ThreadWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  private w = new Worker(bundle);
  constructor() {
    threads.push(this.w);
    this.w.on("message", (data) => this.onmessage?.({ data }));
    this.w.on("error", (e) => this.onerror?.({ message: String(e) }));
  }
  postMessage(msg: never, transfer: Transferable[]) { this.w.postMessage(msg, transfer as never); }
  terminate() { void this.w.terminate(); }
}

beforeAll(async () => {
  installDom();
  const dir = mkdtempSync(join(tmpdir(), "noor-thread-"));
  await build({ input: join(process.cwd(), "test/daylight/threadworker.ts"), output: { dir, format: "esm", entryFileNames: "worker.mjs" }, platform: "node", logLevel: "silent" });
  bundle = join(dir, "worker.mjs");
}, 120_000);
afterAll(async () => { await Promise.all(threads.map((w) => w.terminate())); setRadianceExec(null); });

describe("main-thread blocks, annual run on 20 000 sensors", () => {
  it("never blocks the UI thread for 100 ms or more", async () => {
    const dl = await import("../../src/ui/analyses/daylight");
    const room = roomModel({ w: 70, d: 70, window: { x0: 5, x1: 65, z0: 0.9, z1: 2.4 } });
    setRadianceExec(fakeRadExec({ suns: 4400, dc: 100, ipc: true }));
    const h = fakeHost(room.root);
    const panel = new dl.DaylightPanel(h.host);
    (panel as unknown as { pool: unknown }).pool = new SunHoursPool({ workers: 3, createWorker: () => new ThreadWorker() });
    panel.applySettings({ ...dl.defaultDaylightSettings(), mode: "annual" });

    let last = performance.now(), worst = 0, worstAt = 0;
    const t0 = last;
    const timer = setInterval(() => {
      const now = performance.now();
      const gap = now - last - 4;
      if (gap > worst) { worst = gap; worstAt = now - t0; }
      last = now;
    }, 4);
    const start = performance.now();
    await panel.run();
    clearInterval(timer);
    const p = panel as unknown as { error: string | null; result: { out: { metrics: { da: Float32Array } }; annual: { da: number } } };
    expect(p.error).toBeNull();
    expect(p.result.out.metrics.da.length).toBeGreaterThan(19000);
    expect(p.result.out.metrics.da.length).toBeLessThanOrEqual(20000);
    console.log(`MAIN-THREAD: sensors ${p.result.out.metrics.da.length}, run ${((performance.now() - start) / 1000).toFixed(1)} s, longest event-loop gap ${worst.toFixed(1)} ms at ${(worstAt / 1000).toFixed(1)} s`);
    expect(worst).toBeLessThan(100);
  }, 280_000);
});
