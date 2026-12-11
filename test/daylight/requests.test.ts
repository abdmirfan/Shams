/**
 * What crosses the engine runner's IPC: no request may carry the whole scene (it is serialised on the
 * UI thread as JSON by the desktop IPC), and no answer may grow with the sensor count beyond a chunk.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runAnnual, SENSOR_CHUNK } from "../../src/daylight/annual";
import { runPointInTime } from "../../src/daylight/run";
import { fakeRadExec } from "./fakeexec";

/** A scene of `mb` pieces of about 1 MB of polygon text, as model.ts makes them. */
function bigScene(mb: number): string[] {
  const line = "m0 polygon p1 0 0 9 12.3456789 -45.678912 3.14159265 12.3456789 -44.678912 3.14159265 13.3456789 -45.678912 3.14159265\n";
  const piece = line.repeat(Math.ceil((1 << 20) / line.length));
  return Array.from({ length: mb }, () => piece);
}

describe("request and answer sizes", () => {
  it("a 120 MB scene goes in pieces: no request over about 1 MB of JSON, none takes 100 ms to serialise", async () => {
    const fake = fakeRadExec({ ipc: true, delayMs: 1 }); // a timer turn per request, so the watch sees the gaps
    const scene = bigScene(120);
    // The event loop is watched while the requests are made, as in the main-thread tests.
    let last = performance.now(), worst = 0;
    const timer = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last - 4); last = now; }, 4);
    await runPointInTime({ exec: fake, jobId: "big", modifiers: [{ kind: "plastic", reflectance: 0.5 }], scene, points: [0, 0, 1], normals: [0, 0, 1], northDeg: 0, sky: { kind: "df" } });
    clearInterval(timer);
    console.log(`REQUESTS: ${fake.calls.length} requests, largest JSON ${(fake.maxJson / 1e6).toFixed(2)} MB in ${fake.maxJsonMs.toFixed(1)} ms; longest event-loop gap ${worst.toFixed(1)} ms`);
    expect(fake.calls.filter((c) => !c.program)).toHaveLength(120);
    expect(fake.maxJson).toBeLessThan(1.2e6);
    expect(fake.maxJsonMs).toBeLessThan(100);
    expect(worst).toBeLessThan(100);
    expect(fake.folders.size).toBe(0);
  }, 60_000);

  it("annual: rcontrib runs at most SENSOR_CHUNK sensors, so the sun answer of 4 400 suns is at most 13 MB", async () => {
    const fake = fakeRadExec({ suns: 4400 });
    const epw = readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8");
    const n = 600, points = new Float64Array(3 * n), normals = new Float64Array(3 * n);
    for (let i = 0; i < n; i++) { points[3 * i] = i; normals[3 * i + 2] = 1; }
    const sizes: number[] = [];
    await runAnnual({
      exec: fake, jobId: "ann", modifiers: [{ kind: "plastic", reflectance: 0.5 }], scene: bigScene(2), points, normals, northDeg: 0, epw,
      reducer: { setup: async () => ({ sunCount: 4400, litHours: 4000 }), chunk: async (_f, _c, c) => { sizes.push(c.sun.byteLength); } },
    });
    expect(SENSOR_CHUNK).toBe(250);
    const sun = fake.calls.filter((c) => c.program === "rcontrib" && c.args!.includes("-M"));
    expect(sun.map((c) => c.stdin!.split("\n").filter(Boolean).length)).toEqual([250, 250, 100]);
    expect(Math.max(...sizes)).toBe(250 * 4400 * 3 * 4);
    expect(Math.max(...sizes)).toBeLessThan(13.3e6);
    // Sensor positions arrive as written: the third chunk starts at sensor 500.
    expect(Number(sun[2].stdin!.split(" ")[0])).toBe(500);
  }, 60_000);
});
