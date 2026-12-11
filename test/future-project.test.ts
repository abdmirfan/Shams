/**
 * The project's future weather file (src/project/futureclimate.ts): recipe made in the worker job,
 * rebuilt byte for byte from the saved recipe, applied to every reader of the project's climate,
 * and refused (plain file + a reason) when it cannot be rebuilt.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { DeltaFile } from "../src/architect/future/cmip6";
import { computeFuture } from "../src/architect/future/compute";
import { runProjectJob } from "../src/architect/future/run";
import { cleanSavedFutureClimate } from "../src/project/futurerecipe";
import { migrate as migrateProject } from "../src/project/format";

const ROOT = join(__dirname, "..");
const BASE = readFileSync(join(ROOT, "data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw"), "utf8");
const DELTAS = JSON.parse(readFileSync(join(ROOT, "data/future/cmip6-deltas.json"), "utf8")) as DeltaFile;
const SETTINGS = { v: 1 as const, scenario: "ssp245" as const, horizon: "2050" as const, ensemble: "screened" as const };

let B: typeof import("../src/climate/builtin");
let F: typeof import("../src/project/futureclimate");
beforeAll(async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  // builtin.ts fetches its ?url assets: serve them from the repository.
  vi.stubGlobal("fetch", async (url: string) => {
    const path = join(ROOT, String(url).split("?")[0]);
    return { ok: true, status: 200, text: async () => readFileSync(path, "utf8") };
  });
  B = await import("../src/climate/builtin");
  F = await import("../src/project/futureclimate");
});

describe("future weather file job (worker side)", () => {
  it("makes a recipe and rebuilds the same bytes from it; equals the panel's morph", async () => {
    const made = await runProjectJob({ kind: "project", baseText: BASE, site: "baghdad", baseRelease: "2026.2", settings: SETTINGS }, DELTAS);
    expect(made.recipe.site).toBe("baghdad");
    expect(made.recipe.baseRelease).toBe("2026.2");
    expect(made.sha256).toMatch(/^[0-9a-f]{64}$/);
    const again = await runProjectJob({ kind: "project", baseText: BASE, site: "baghdad", baseRelease: "2026.2", recipe: made.recipe }, DELTAS);
    expect(again.text).toBe(made.text);
    expect(again.sha256).toBe(made.sha256);
    expect(computeFuture(BASE, DELTAS, "baghdad", SETTINGS).text).toBe(made.text);
    expect(made.attribution).toContain("CC BY 4.0");
  });

  it("refuses a recipe for another release or with a changed model list", async () => {
    const made = await runProjectJob({ kind: "project", baseText: BASE, site: "baghdad", baseRelease: "2026.2", settings: SETTINGS }, DELTAS);
    await expect(runProjectJob({ kind: "project", baseText: BASE, site: "baghdad", baseRelease: "2026.2b", recipe: made.recipe }, DELTAS)).rejects.toThrow(RangeError);
    const bad = { ...made.recipe, models: made.recipe.models.slice(1) };
    await expect(runProjectJob({ kind: "project", baseText: BASE, site: "baghdad", baseRelease: "2026.2", recipe: bad }, DELTAS)).rejects.toThrow(RangeError);
    const old = { ...made.recipe, deltaVersion: `sha256:${"0".repeat(64)}` };
    await expect(runProjectJob({ kind: "project", baseText: BASE, site: "baghdad", baseRelease: "2026.2", recipe: old }, DELTAS)).rejects.toThrow(RangeError);
  });
});

describe("project file", () => {
  it("keeps a valid saved future climate and drops a malformed one", async () => {
    const made = await runProjectJob({ kind: "project", baseText: BASE, site: "baghdad", baseRelease: "2026.2", settings: SETTINGS }, DELTAS);
    const saved = { recipe: made.recipe, sha256: made.sha256! };
    expect(cleanSavedFutureClimate(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(cleanSavedFutureClimate({ recipe: { ...made.recipe, scenario: "ssp999" } })).toBeNull();
    expect(cleanSavedFutureClimate({ recipe: { ...made.recipe, models: [] } })).toBeNull();
    expect(cleanSavedFutureClimate({ recipe: made.recipe, sha256: "nothex" })).toEqual({ recipe: made.recipe });
    const minimal = {
      name: "p", created: "", modified: "", site: { id: "baghdad", lat: 33.3, lon: 44.4, tz: 3, elevation: 34 }, north: 0,
      moment: { month: 6, day: 21, minutes: 720 }, timeOptions: { clock: "24", base: "local", step: 15, speed: 1 },
      display: "shaded", showSunPath: true, showShadows: true, camera: { position: [1, 1, 1], target: [0, 0, 0], ortho: false, zoom: 1 },
    };
    expect(migrateProject({ schemaVersion: 4, ...minimal, futureClimate: saved }).futureClimate).toEqual(saved);
    expect(migrateProject({ schemaVersion: 4, ...minimal, futureClimate: { recipe: 5 } }).futureClimate).toBeUndefined();
  });
});

describe("project climate with a future weather file", () => {
  it("applies to its own city and release, is rebuilt on open, and goes back to the plain file", async () => {
    let site = "baghdad", release: string | null = "2026.2", changed = 0;
    const ctl = new F.ProjectFutureClimate({ siteId: () => site, release: () => release, changed: () => changed++ });
    const plain = await B.loadBuiltinClimate("baghdad", "2026.2");
    const info = await ctl.use(SETTINGS);
    expect(info?.status).toBe("applied");
    expect(changed).toBe(1);
    const fut = await B.loadBuiltinClimate("baghdad", "2026.2");
    expect(fut.label).toBe(`${plain.label} · SSP2-4.5 2050s`);
    expect(fut.credit).toContain("CMIP6");
    const mean = (a: Float32Array) => a.reduce((p, x) => p + x, 0) / a.length;
    expect(mean(fut.data.dryBulb)).toBeGreaterThan(mean(plain.data.dryBulb) + 0.5);
    // The base text stays the shipped file; the engines' text is the future file.
    expect(await B.builtinClimateText("baghdad", "2026.2")).toBe(BASE);
    const futText = await B.projectClimateText("baghdad", "2026.2");
    expect(futText).not.toBe(BASE);
    // Another city or release: the plain file.
    expect((await B.loadBuiltinClimate("basra", "2026.2")).label).not.toContain("SSP");
    expect((await B.loadBuiltinClimate("baghdad", "2026.2b")).label).not.toContain("SSP");
    site = "basra";
    expect(ctl.info()?.status).toBe("notApplied");
    site = "baghdad";

    // Save and open again: rebuilt in the job, same bytes, applied.
    const saved = ctl.toSaved()!;
    expect(saved.sha256).toMatch(/^[0-9a-f]{64}$/);
    ctl.open(undefined);
    expect(ctl.info()).toBeNull();
    expect((await B.loadBuiltinClimate("baghdad", "2026.2")).label).toBe(plain.label);
    ctl.open(saved);
    expect(ctl.info()?.status).toBe("building");
    expect(await B.projectClimateText("baghdad", "2026.2")).toBe(futText);
    expect(ctl.info()?.status).toBe("applied");

    // A saved hash that the rebuild does not give: refused, the plain file is used, the reason kept.
    changed = 0;
    ctl.open({ ...saved, sha256: "f".repeat(64) });
    const after = await B.loadBuiltinClimate("baghdad", "2026.2");
    expect(after.label).toBe(plain.label);
    expect(ctl.info()?.status).toBe("failed");
    expect(ctl.info()?.error).toMatch(/differs/);
    expect(changed).toBe(1);
    expect(await B.projectClimateText("baghdad", "2026.2")).toBe(BASE);
    expect(ctl.toSaved()?.sha256).toBe("f".repeat(64)); // kept for a Noor that can rebuild it

    // Back to present-day.
    ctl.open(saved);
    await B.projectClimateText("baghdad", "2026.2");
    expect(await ctl.use(null)).toBeNull();
    expect(ctl.toSaved()).toBeUndefined();
    expect((await B.loadBuiltinClimate("baghdad", "2026.2")).label).toBe(plain.label);
    ctl.dispose();
  }, 60_000);
});
