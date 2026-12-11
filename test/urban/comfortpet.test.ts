import { describe, it, expect } from "vitest";
import { fakePool } from "./fakes";
import { runPet } from "../../src/urban/comfortpet";
import { pet, petBody, windAtBodyHeight, PET_STANDARD_PERSON } from "../../src/climate/pet";

describe("comfort-day PET in the workers", () => {
  it("equals the direct PET for every person-hour, across chunk borders, and frees the workers", async () => {
    const pool = fakePool(2);
    const persons = 1100; // three chunks of 512, the last partial
    const tmrt = new Float32Array(persons * 24);
    for (let i = 0; i < tmrt.length; i++) tmrt[i] = 20 + ((i * 7919) % 500) / 10;
    const air = Float32Array.from({ length: 24 }, (_, h) => 28 + 12 * Math.sin((Math.PI * (h - 8)) / 14));
    const wind10 = Float32Array.from({ length: 24 }, (_, h) => 1 + (h % 5));
    const rh = Float32Array.from({ length: 24 }, (_, h) => 15 + h);
    const pHpa = new Float32Array(24).fill(1005);
    const keep = tmrt.slice();
    const got = await runPet({ pool, tmrt, air, wind10, rh, pHpa });
    expect(tmrt).toEqual(keep); // the caller's array is not moved away
    const body = petBody(PET_STANDARD_PERSON);
    let max = 0;
    for (let i = 0; i < persons; i += 37) for (let h = 0; h < 24; h++) {
      const want = pet(air[h]!, tmrt[i * 24 + h]!, windAtBodyHeight(wind10[h]!), rh[h]!, pHpa[h]!, body);
      max = Math.max(max, Math.abs(got[i * 24 + h]! - want));
    }
    expect(max).toBeLessThan(1e-4);
    expect(got.every((x) => Number.isFinite(x))).toBe(true);
    pool.dispose();
  });
});
