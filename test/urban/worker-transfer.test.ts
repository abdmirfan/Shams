/**
 * Worker CALLS that return this worker's cached sky patches must not move (transfer) them: the
 * review found that a tree Radiation run (skySplit) detached the cache, so the next sky in that
 * worker failed and PV setups came out NaN. Run with a fake worker that honours transfer lists.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEpw } from "../../src/climate/epw";
import { fakePool } from "./fakes";

const epw = parseEpw(readFileSync("data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw", "utf8"));
const weather = { location: epw.location, dni: epw.dni, dhi: epw.dhi, ghi: epw.ghi };
const period = { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, startHour: 0, endHour: 23 };

describe("worker calls keep the sky cache", () => {
  it("skySplit, then sky twice, on one worker: every result is whole and finite", async () => {
    const pool = fakePool(1);
    try {
      type Sky = { patches: { count: number; altitude: Float64Array | Float32Array }; diffuse: Float64Array; direct: Float64Array };
      const split = await pool.call<{ on: Sky; off: Sky }>("skySplit", { weather, period, options: { density: 1 }, leafOff: Uint8Array.of(1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1) });
      expect(split.on.patches.altitude.length).toBe(145);
      for (let k = 0; k < 2; k++) {
        const sky = await pool.call<Sky>("sky", { weather, period, options: { density: 1 } });
        expect(sky.patches.altitude.length).toBe(145);
        let sum = 0;
        for (let i = 0; i < sky.diffuse.length; i++) sum += sky.diffuse[i] + sky.direct[i];
        expect(Number.isFinite(sum)).toBe(true);
        expect(sum).toBeGreaterThan(0);
        // The whole year equals the two halves.
        let parts = 0;
        for (let i = 0; i < 145; i++) parts += split.on.diffuse[i] + split.on.direct[i] + split.off.diffuse[i] + split.off.direct[i];
        expect(sum).toBeCloseTo(parts, 6);
      }
    } finally { pool.dispose(); }
  });
});
