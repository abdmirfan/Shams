import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  UTCI_LIMITS,
  UTCI_TERM_COUNT,
  utci,
  utciCategory,
  utciFromPoly,
  utciHourPoly,
  utciLimitFailed,
  utciValid,
  utciVapourPressureKPa,
  utciWindForPolynomial,
} from "../src/climate/utci";

interface Row { ta: number; d: number; tmrt: number; va: number; rh: number; ref: number; valid: boolean }
const rows: Row[] = readFileSync(new URL("./fixtures/utci/utci_reference.csv", import.meta.url), "utf8")
  .trim().split("\n").slice(1).map((l) => {
    const [ta, d, tmrt, va, rh, ref, valid] = l.split(",").map(Number) as [number, number, number, number, number, number, number];
    return { ta, d, tmrt, va, rh, ref, valid: valid === 1 };
  });

describe("UTCI", () => {
  it("has 210 terms", () => {
    expect(UTCI_TERM_COUNT).toBe(210);
  });

  it("matches pythermalcomfort over the grid (incl. Baghdad extremes)", () => {
    expect(rows.length).toBe(4500);
    let max = 0, at: Row | null = null;
    for (const r of rows) {
      const diff = Math.abs(utci(r.ta, r.tmrt, r.va, r.rh) - r.ref);
      if (diff > max) { max = diff; at = r; }
    }
    console.log(`UTCI max |diff| vs pythermalcomfort: ${max.toExponential(3)} °C over ${rows.length} points`, at);
    expect(max).toBeLessThan(0.01);
  });

  it("utciValid agrees with pythermalcomfort's own limits on every grid row", () => {
    for (const r of rows) {
      expect(utciValid(r.ta, r.tmrt, r.va, r.rh), JSON.stringify(r)).toBe(r.valid);
    }
    expect(rows.some((r) => !r.valid)).toBe(true);
    expect(rows.some((r) => r.valid)).toBe(true);
  });

  it("hour collapse equals direct evaluation to 1e-9", () => {
    const c = new Float64Array(7);
    let max = 0;
    for (const r of rows) {
      utciHourPoly(r.ta, r.va, r.rh, c);
      max = Math.max(max, Math.abs(utciFromPoly(c, r.d) - utci(r.ta, r.tmrt, r.va, r.rh)));
    }
    console.log(`hour collapse max |diff| vs direct: ${max.toExponential(3)}`);
    expect(max).toBeLessThan(1e-9);
  });

  it("utciHourPoly reuses and returns the output array", () => {
    const out = new Float64Array(7);
    expect(utciHourPoly(30, 2, 40, out)).toBe(out);
    expect(utciHourPoly(30, 2, 40)).toHaveLength(7);
  });

  it("Ladybug reference: Ta 45, Tmrt 75, va 1, RH 15 -> 52.19 °C", () => {
    expect(utci(45, 75, 1, 15)).toBeCloseTo(52.19, 2);
    expect(Math.abs(utci(45, 75, 1, 15) - 52.19)).toBeLessThan(0.01);
  });

  it("pythermalcomfort docstring examples (rounded to 0.1)", () => {
    expect(Math.round(utci(25, 25, 1, 50) * 10) / 10).toBe(24.6);
    expect(Math.round(utci(40, 25, 1, 50) * 10) / 10).toBe(40.4);
  });

  it("vapour pressure: official saturation formula", () => {
    // Saturation pressure of water at 20 °C is 2.339 kPa, at 100 °C 101.42 kPa (ITS-90 tables).
    expect(utciVapourPressureKPa(20, 100)).toBeCloseTo(2.339, 2);
    expect(utciVapourPressureKPa(20, 50)).toBeCloseTo(2.339 / 2, 2);
    expect(utciVapourPressureKPa(100, 100)).toBeCloseTo(101.4, 0);
    expect(utciVapourPressureKPa(20, 0)).toBe(0);
  });

  describe("validity", () => {
    const ok = [20, 30, 2, 50] as const;
    it("accepts the edges", () => {
      expect(utciValid(-50, -50, 2, 10)).toBe(true);
      expect(utciValid(50, 50, 2, 10)).toBe(true); // pa = 1.23 kPa at rh 10
      expect(utciValid(20, -10, 2, 50)).toBe(true); // D = -30
      expect(utciValid(20, 90, 2, 50)).toBe(true); // D = 70
      expect(utciValid(20, 30, 0.5, 50)).toBe(true);
      expect(utciValid(20, 30, 17, 50)).toBe(true);
      expect(utciValid(20, 30, 2, 0)).toBe(true);
      expect(utciValid(20, 30, 2, 100)).toBe(true);
      expect(utciLimitFailed(...ok)).toBeNull();
    });
    it("names the limit that failed", () => {
      expect(utciLimitFailed(50.01, 60, 2, 10)).toBe("ta");
      expect(utciLimitFailed(-50.01, -40, 2, 10)).toBe("ta");
      expect(utciLimitFailed(20, -10.01, 2, 50)).toBe("tmrt-ta");
      expect(utciLimitFailed(20, 90.01, 2, 50)).toBe("tmrt-ta");
      expect(utciLimitFailed(20, 30, 0.49, 50)).toBe("va");
      expect(utciLimitFailed(20, 30, 17.01, 50)).toBe("va");
      expect(utciLimitFailed(20, 30, 2, -0.1)).toBe("rh");
      expect(utciLimitFailed(20, 30, 2, 100.1)).toBe("rh");
      expect(utciLimitFailed(50, 60, 2, 100)).toBe("pa"); // 12.3 kPa
      expect(utciLimitFailed(NaN, 30, 2, 50)).toBe("ta");
      expect(utciLimitFailed(20, 30, NaN, 50)).toBe("va");
    });
    it("limit constants are the official ones", () => {
      expect(UTCI_LIMITS).toMatchObject({ taMin: -50, taMax: 50, dMin: -30, dMax: 70, vaMin: 0.5, vaMax: 17, rhMin: 0, rhMax: 100, paMin: 0, paMax: 5 });
    });
  });

  describe("wind below 0.5 m/s", () => {
    it("is evaluated at 0.5 and flagged invalid", () => {
      expect(utciWindForPolynomial(0.2)).toBe(0.5);
      expect(utciWindForPolynomial(0)).toBe(0.5);
      expect(utciWindForPolynomial(3)).toBe(3);
      expect(utciWindForPolynomial(20)).toBe(20);
      expect(utci(30, 40, 0.1, 40)).toBe(utci(30, 40, 0.5, 40));
      const c0 = utciHourPoly(30, 0.1, 40), c1 = utciHourPoly(30, 0.5, 40);
      expect(Array.from(c0)).toEqual(Array.from(c1));
      expect(utciValid(30, 40, 0.1, 40)).toBe(false);
      expect(utciLimitFailed(30, 40, 0.1, 40)).toBe("va");
    });
  });

  describe("stress categories (upper edge inclusive)", () => {
    const b = [-40, -27, -13, 0, 9, 26, 32, 38, 46];
    it("each bound belongs to the lower category", () => {
      b.forEach((x, i) => {
        expect(utciCategory(x)).toBe(i);
        expect(utciCategory(x + 1e-9)).toBe(i + 1);
      });
    });
    it("extremes and NaN", () => {
      expect(utciCategory(-100)).toBe(0);
      expect(utciCategory(1000)).toBe(9);
      expect(utciCategory(52.19)).toBe(9);
      expect(utciCategory(24.6)).toBe(5);
      expect(utciCategory(NaN)).toBe(-1);
    });
  });

  it("speed: 1,000,000 Horner evaluations", () => {
    const c = utciHourPoly(40, 3, 20);
    let acc = 0;
    for (let i = 0; i < 1000; i++) acc += utciFromPoly(c, i * 0.07); // warm-up
    const t0 = performance.now();
    for (let i = 0; i < 1_000_000; i++) acc += utciFromPoly(c, (i % 1000) * 0.07);
    const ms = performance.now() - t0;
    console.log(`1e6 utciFromPoly: ${ms.toFixed(1)} ms (checksum ${acc.toFixed(1)})`);
    expect(ms).toBeLessThan(100);
  });
});

describe("air at the 50 °C limit (audit ACC-1: hours above it are evaluated at 50 °C)", () => {
  it("over the whole valid range of T_mrt − Ta, wind and vapour pressure, UTCI at 50 °C air is above 40.6 °C (very strong heat stress)", () => {
    const es = utciVapourPressureKPa(50, 100);
    let min = Infinity, n = 0;
    for (let d = -30; d <= 70; d += 2.5) for (let va = 0.5; va <= 17; va += 0.25) for (let pa = 0.05; pa <= 5; pa += 0.15) {
      const rh = (100 * pa) / es;
      if (!utciValid(50, 50 + d, va, rh)) continue;
      min = Math.min(min, utci(50, 50 + d, va, rh));
      n++;
    }
    expect(n).toBeGreaterThan(50000);
    expect(min).toBeGreaterThan(40.6);
    expect(min).toBeGreaterThan(38); // so an hour above 50 °C air always counts as very strong heat stress
  });
});
