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

import { hhmm12, solarOffsetMinutes } from "../src/solar/time";
describe("solar time", () => {
  it("Baghdad solar time runs ~ -2 to -3 min behind/ahead of UTC+3 clock by date", () => {
    // 44.37 E vs 45 E zone meridian: -2.5 min, plus equation of time (-14..+16 min).
    const feb = solarOffsetMinutes({ month: 2, day: 11 }, 44.3661, 3);
    const nov = solarOffsetMinutes({ month: 11, day: 3 }, 44.3661, 3);
    expect(feb).toBeCloseTo(-2.5 - 14.2, 0);
    expect(nov).toBeCloseTo(-2.5 + 16.4, 0);
  });
  it("12-hour format", () => {
    expect(hhmm12(0)).toBe("12:00 AM");
    expect(hhmm12(13.5)).toBe("1:30 PM");
    expect(hhmm12(12, true)).toBe("12:00 م");
  });
});
