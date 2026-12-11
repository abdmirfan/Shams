import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { PET_STANDARD_PERSON, petBody, petClass, cleanPetBounds, parsePetBounds, petDetail, pet, windAtBodyHeight, type PetPerson } from "../src/climate/pet";

/** The oracle's persons (tools/validation/pet_reference.py), met given there as activity W / 58.2. */
const PERSONS: Record<string, PetPerson> = {
  std: { ...PET_STANDARD_PERSON },
  summer: { ...PET_STANDARD_PERSON, clo: 0.5 },
  female_sit: { age: 25, sex: "female", weight: 60, height: 1.62, activityW: 1.2 * 58.2, clo: 0.4, posture: "sitting", work: 0 },
  walk: { age: 50, sex: "male", weight: 90, height: 1.8, activityW: 2.0 * 58.2, clo: 0.25, posture: "standing", work: 0 },
};

interface Row { person: string; ta: number; tmrt: number; v: number; rh: number; p: number; ref: number; conv: boolean }
const rows: Row[] = readFileSync(new URL("./fixtures/pet/pet_reference.csv", import.meta.url), "utf8")
  .trim().split("\n").slice(1).map((l) => {
    const c = l.split(",");
    return { person: c[0]!, ta: +c[1]!, tmrt: +c[2]!, v: +c[3]!, rh: +c[4]!, p: +c[5]!, ref: +c[6]!, conv: c[7] === "1" };
  });

describe("PET (Walther & Goestchel 2018 MEMI)", () => {
  it("matches pythermalcomfort wherever the oracle converged", () => {
    const bodies = Object.fromEntries(Object.entries(PERSONS).map(([k, p]) => [k, petBody(p)]));
    let max = 0, at: Row | null = null, n = 0;
    for (const r of rows) {
      if (!r.conv) continue;
      const got = petDetail(r.ta, r.tmrt, r.v, r.rh, r.p, bodies[r.person]!);
      expect(got.converged, JSON.stringify(r)).toBe(true);
      const d = Math.abs(got.pet - r.ref);
      if (d > max) { max = d; at = r; }
      n++;
    }
    console.log(`PET max |diff| vs pythermalcomfort: ${max.toExponential(3)} K over ${n} points`, at);
    expect(n).toBeGreaterThan(2000);
    expect(max).toBeLessThan(0.01);
  });

  it("reports no steady state where the oracle failed (hot, humid air)", () => {
    const bodies = Object.fromEntries(Object.entries(PERSONS).map(([k, p]) => [k, petBody(p)]));
    let agree = 0, total = 0;
    for (const r of rows) {
      if (r.conv) continue;
      total++;
      if (!petDetail(r.ta, r.tmrt, r.v, r.rh, r.p, bodies[r.person]!).converged) agree++;
    }
    console.log(`oracle non-converged points: ${total}, Noor also without steady state: ${agree}`);
    expect(total).toBeGreaterThan(0);
    expect(agree).toBe(total);
  });

  it("pythermalcomfort's documented cases", () => {
    // pythermalcomfort docstring: sitting, 23 y, 1.8 m, 75 kg, male; met * 58.2 W activity.
    const b = (met: number, clo: number) => petBody({ age: 23, sex: "male", weight: 75, height: 1.8, activityW: met * 58.2, clo, posture: "sitting", work: 0 });
    expect(pet(25, 25, 0.1, 50, 1013.25, b(1.2, 0.5))).toBeCloseTo(24.67, 1);
    expect(pet(30, 30, 0.2, 60, 1013.25, b(1.4, 0.6))).toBeCloseTo(31.46, 1);
    // their test matrix (met 1.37, sitting)
    expect(pet(20, 20, 0.15, 50, 1013.25, b(1.37, 0.5))).toBeCloseTo(18.85, 1);
    expect(pet(30, 60, 1.0, 80, 1013.25, b(1.37, 0.9))).toBeCloseTo(44.63, 1);
    expect(pet(-5, -5, 5.0, 50, 1013.25, b(1.37, 0.9))).toBeCloseTo(-13.38, 1);
  });

  it("reference room returns its own temperature for the standard person in the reference room", () => {
    // T_mrt = T_a, v = 0.1, vapour 12 hPa, 0.9 clo, 80 W: PET equals T_a.
    for (const ta of [10, 20, 30]) {
      const rh = (12 / (6.1094 * Math.exp((17.625 * ta) / (ta + 243.04)))) * 100; // ~12 hPa
      expect(pet(ta, ta, 0.1, rh)).toBeCloseTo(ta, 1);
    }
  });

  it("classes and wind profile", () => {
    expect(petClass(3)).toBe(0);
    expect(petClass(20)).toBe(4);
    expect(petClass(41)).toBe(8);
    expect(petClass(NaN)).toBe(-1);
    expect(petClass(30, [8, 13, 18, 22, 26, 31, 36, 42])).toBe(5);
    expect(parsePetBounds("8, 13; 18 22،26 31 36 42")).toEqual([8, 13, 18, 22, 26, 31, 36, 42]);
    expect(parsePetBounds("8, 13, 18")).toBeNull();
    expect(parsePetBounds("8, 13, 18, 22, 26, 31, 36, abc")).toBeNull();
    expect(cleanPetBounds([4, 8, 13, 18, 23, 29, 35, 41])).toEqual([4, 8, 13, 18, 23, 29, 35, 41]);
    expect(windAtBodyHeight(10)).toBeCloseTo(6.2, 1);
  });
});
