import { describe, expect, it } from "vitest";
import { dayOfYear, fromDayOfYear, hhmm, toModelAxes } from "../src/solar/time";

describe("time helpers", () => {
  it("day of year round-trips", () => {
    for (let d = 0; d < 365; d++) expect(dayOfYear(fromDayOfYear(d))).toBe(d);
    expect(dayOfYear({ month: 6, day: 21 })).toBe(171);
  });
  it("formats hours", () => {
    expect(hhmm(5.5)).toBe("05:30");
    expect(hhmm(NaN)).toBe("—");
  });
  it("north angle rotates counter-clockwise", () => {
    // True north rotated 90 deg CCW from +Y points along model -X.
    const [x, y] = toModelAxes([0, 1, 0], 90);
    expect(x).toBeCloseTo(-1, 9);
    expect(y).toBeCloseTo(0, 9);
  });
});
