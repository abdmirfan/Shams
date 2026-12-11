// runEnergyPlus (src/energy/run.ts) with the engine runner mocked: the
// request it sends, the stamp it builds, and cleanup on failure.
import { describe, expect, it, vi, beforeEach } from "vitest";

const sent: any[] = [];
const cleaned: string[] = [];
let fail = false;
vi.mock("../src/engines/runner", () => ({
  newEngineJobId: (p: string) => `${p}-1`,
  runEngine: async (req: any) => {
    sent.push(req);
    if (fail) throw new Error("energyplus failed (exit Some(1)): ** Severe ** x");
    return { code: 0, stdout: "", stderr: "", files: [{ name: "eplusout.err", text: "   ************* EnergyPlus Completed Successfully" }], seconds: 3, cached: false, stamp: { engine: "energyplus", version: "25.2.0", sha256: "b".repeat(64) } };
  },
  readEngineFile: async () => new Uint8Array([1]),
  engineCleanup: async (id: string) => { cleaned.push(id); },
}));
const built: any[] = [];
vi.mock("../src/energy/read-results", () => ({
  decodeSeries: () => ({ environment: "RUN", hours: 8760, series: [] }),
  buildResult: (b: any) => { built.push(b); return { stamp: b.stamp } as any; },
}));

describe("runEnergyPlus", async () => {
  const { fixture, stubThermal } = await import("./energy-fixture");
  const { runEnergyPlus } = await import("../src/energy/run");
  const site = { name: "Baghdad", latitude: 33.3, longitude: 44.4, timeZone: 3, elevation: 34 };
  beforeEach(() => { sent.length = 0; cleaned.length = 0; built.length = 0; fail = false; });

  it("runs the IDF with its weather and stamps the result", async () => {
    const run = await runEnergyPlus({ model: fixture(), options: { mode: "ideal-loads" }, thermal: stubThermal, site, epwText: "LOCATION,Baghdad", climateRelease: "2026.2b", envelope: [] });
    const req = sent[0];
    expect(req).toMatchObject({ engine: "energyplus", program: "energyplus", args: ["-w", "weather.epw", "in.idf"], post: "eso", keep: true, cache: true, read: ["eplusout.err"] });
    expect(req.files.map((f: any) => f.name)).toEqual(["in.idf", "weather.epw", "sch-equip.csv"]);
    expect(req.files[0].text).toMatch(/^Version,/m);
    const stamp = built[0].stamp;
    expect(stamp).toMatchObject({ engine: "energyplus", engineVersion: "25.2.0", engineSha256: "b".repeat(64), climateRelease: "2026.2b", modelSha: "test", materialsLibrary: "test" });
    expect(stamp.inputSha).toMatch(/^[0-9a-f]{64}$/);
    expect(run.seconds).toBe(3);
    expect(cleaned).toEqual(["ep-1"]);
  });

  it("cleans the job folder when EnergyPlus fails", async () => {
    fail = true;
    await expect(runEnergyPlus({ model: fixture(), options: { mode: "free-running" }, thermal: stubThermal, site, epwText: "x", climateRelease: "2026.2b", envelope: [] })).rejects.toThrow(/Severe/);
    expect(cleaned).toEqual(["ep-1"]);
  });
});
