/** The Methods page's natural-ventilation equations (src/ui/methods-formulas.ts crossVent) re-done independently. */
import { describe, expect, it } from "vitest";
import { airDensity, cpAt, flowSetup, hourFlow, swamiChandra, windAt, type Opening } from "../../src/ventilation/airflow";
import { adaptiveUpper } from "../../src/ventilation/annual";
import { SECTION_IDS } from "../../src/ui/methods-content";
import { FORMULAS } from "../../src/ui/methods-formulas";

describe("as printed", () => {
  it("wind at a height: U10 (270/10)^0.14 (z/δ)^α", () => {
    for (const [t, a, d] of [["country", 0.14, 270], ["suburbs", 0.22, 370], ["city", 0.33, 460], ["ocean", 0.1, 210]] as const)
      for (const z of [0.5, 1.7, 3, 12]) expect(windAt(3.3, z, t)).toBeCloseTo(3.3 * (270 / 10) ** 0.14 * (z / d) ** a, 12);
  });

  it("Swami & Chandra as printed", () => {
    const printed = (th: number, G: number) => 0.6 * Math.log(1.248 - 0.703 * Math.sin(th / 2) - 1.175 * Math.sin(th) ** 2 + 0.131 * Math.sin(2 * G * th) ** 3 + 0.769 * Math.cos(th / 2) + 0.07 * G ** 2 * Math.sin(th / 2) ** 2 + 0.717 * Math.cos(th / 2) ** 2);
    for (const th of [0, 0.4, 1.2, 2, 3.1]) for (const G of [-1.2, 0, 0.7]) expect(swamiChandra(th, G)).toBeCloseTo(printed(th, G), 12);
  });

  it("large openings: the closed-form integral and mass balance equal a plain quadrature of the printed integrand", () => {
    const s = flowSetup({ type: "lowRise", azimuth: 0, aspect: 1 }, "suburbs");
    // A low and a high window on the windward and leeward façades, wind and a 4 K stack.
    const open: Opening[] = [{ area: 1.2, z0: 0.3, z1: 1.5, facade: 1, azimuth: 0 }, { area: 0.8, z0: 2.2, z1: 3.0, facade: 3, azimuth: 180 }];
    const h = { tOut: 24, tIn: 28, wind: 1.1, windDir: 20, pressure: 100000 };
    const f = hourFlow(s, open, h, false);
    const ro = airDensity(24, 100000), ri = airDensity(28, 100000);
    const pw = open.map((o) => 0.5 * ro * cpAt(s.tables[o.facade], h.windDir) * windAt(h.wind, (o.z0 + o.z1) / 2, "suburbs") ** 2);
    const flows = (pin: number) => open.map((o, j) => {
      const N = 20000, w = o.area / (o.z1 - o.z0), dz = (o.z1 - o.z0) / N;
      let m = 0, mIn = 0;
      for (let k = 0; k < N; k++) {
        const z = o.z0 + (k + 0.5) * dz, dp = pw[j] - pin - (ro - ri) * 9.81 * z;
        const q = 0.6 * w * Math.sign(dp) * Math.sqrt(2 * (dp > 0 ? ro : ri) * Math.abs(dp)) * dz;
        m += q; if (q > 0) mIn += q;
      }
      return [m, mIn];
    });
    let a = -50, c = 50;
    for (let i = 0; i < 80; i++) { const mid = (a + c) / 2; if (flows(mid).reduce((x, y) => x + y[0], 0) > 0) a = mid; else c = mid; }
    const pin = (a + c) / 2;
    const Q = flows(pin).reduce((x, y) => x + y[1], 0) / ro;
    expect(f.pIn).toBeCloseTo(pin, 4);
    expect(Math.abs(f.inflow / Q - 1)).toBeLessThan(1e-4);
  });

  it("EN 16798-1 category II limit 0.33 min(30, max(10, θrm)) + 18.8 + 3", () => {
    for (const rm of [5, 10, 17.3, 30, 34]) expect(adaptiveUpper(rm)).toBeCloseTo(0.33 * Math.min(30, Math.max(10, rm)) + 21.8, 12);
  });

  it("the Methods page has the section and its equations", () => {
    expect(SECTION_IDS).toContain("crossVent");
    expect(FORMULAS.crossVent?.groups.flatMap((g) => g.eqs).length).toBe(5);
  });
});
