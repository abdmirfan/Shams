/** Natural ventilation flow model (src/ventilation/airflow.ts): closed forms. */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { airDensity, cpAt, cpTable, facadeOf, flowSetup, hourFlow, swamiChandra, windAt, type Block, type Opening } from "../../src/ventilation/airflow";

const block: Block = { type: "lowRise", azimuth: 0, aspect: 1 };

describe("wind and pressure coefficients", () => {
  it("wind profile: 10 m over open country is the station's wind; city terrain slows it near the ground", () => {
    expect(windAt(4, 10, "country")).toBeCloseTo(4, 12);
    expect(windAt(4, 0, "city")).toBe(0);
    expect(windAt(4, 3, "city")).toBeCloseTo(4 * (270 / 10) ** 0.14 * (3 / 460) ** 0.33, 12);
  });
  it("Swami & Chandra: square block, wind head-on about +0.6, leeward about −0.37; tables periodic; façades by azimuth", () => {
    expect(swamiChandra(0, 0)).toBeCloseTo(0.6 * Math.log(1.248 + 0.769 + 0.717), 12);
    const t1 = cpTable(block, 1), t3 = cpTable(block, 3);
    expect(cpAt(t1, 0)).toBeCloseTo(0.603, 3);
    expect(cpAt(t3, 0)).toBeLessThan(-0.3);
    expect(t1[12]).toBe(t1[0]);
    expect(cpAt(t1, 15)).toBeCloseTo((t1[0] + t1[1]) / 2, 12);
    expect(cpAt(t1, 360)).toBeCloseTo(t1[0], 12);
    expect(facadeOf(block, 2, 90)).toBe(1);
    expect(facadeOf(block, 358, 90)).toBe(1); // wraps (EnergyPlus would not below 1°)
    expect(facadeOf(block, 180, 90)).toBe(3);
    expect(facadeOf(block, 0, 10)).toBe(5);
  });
});

describe("flow", () => {
  const s = flowSetup(block, "country");
  const win = (facade: number, area: number, z0: number, z1: number): Opening => ({ area, z0, z1, facade, azimuth: (facade - 1) * 90 });

  it("two equal openings on opposite façades, no stack: Q = Cd A U √(ΔCp / 2)", () => {
    for (const dir of [0, 20, 45]) {
      const o = [win(1, 1, 1.4, 1.4), win(3, 1, 1.4, 1.4)];
      const f = hourFlow(s, o, { tOut: 30, tIn: 30, wind: 4, windDir: dir }, false);
      const U = windAt(4, 1.4, "country");
      const dcp = cpAt(s.tables[1], dir) - cpAt(s.tables[3], dir);
      expect(f.inflow / (0.6 * U * Math.sqrt(dcp / 2))).toBeCloseTo(1, 6);
      // Tall openings: the same, wind uniform at the centre height.
      const t = hourFlow(s, [win(1, 1, 0.9, 1.9), win(3, 1, 0.9, 1.9)], { tOut: 30, tIn: 30, wind: 4, windDir: dir }, false);
      expect(t.inflow / (0.6 * windAt(4, 1.4, "country") * Math.sqrt(dcp / 2))).toBeCloseTo(1, 6);
    }
  });

  it("two openings in series of different areas: the effective area 1/A² = 1/A1² + 1/A2²", () => {
    const f = hourFlow(s, [win(1, 1, 1.4, 1.4), win(3, 2, 1.4, 1.4)], { tOut: 30, tIn: 30, wind: 4, windDir: 0 }, false);
    const U = windAt(4, 1.4, "country"), dcp = cpAt(s.tables[1], 0) - cpAt(s.tables[3], 0);
    const Aeff = 1 / Math.sqrt(1 + 1 / 4);
    expect(f.inflow / (0.6 * Aeff * U * Math.sqrt(dcp))).toBeCloseTo(1, 6);
  });

  it("stack only through one tall opening: Q = (Cd A / 3) √(g H ΔT / T) (CIBSE AM10), two-way within the opening", () => {
    const H = 1.5, A = 1.2;
    const f = hourFlow(s, [win(1, A, 1, 1 + H)], { tOut: 25, tIn: 30, wind: 0, windDir: 0 }, true);
    const T = 273.15 + 27.5;
    const ref = ((0.6 * A) / 3) * Math.sqrt((9.81 * H * 5) / T);
    expect(Math.abs(f.driven / ref - 1)).toBeLessThan(0.01);
    expect(f.turbulence).toBe(0);
    // The densities: in and out mass equal.
    expect(airDensity(25)).toBeGreaterThan(airDensity(30));
  });

  it("stack between two openings at two heights: Q = Cd A_eff √(2 g Δh ΔT / T)", () => {
    const f = hourFlow(s, [win(1, 1, 0.5, 0.5), win(1, 1, 4.5, 4.5)], { tOut: 20, tIn: 26, wind: 0, windDir: 0 }, false);
    const rhoO = airDensity(20), rhoI = airDensity(26);
    // Exact for the orifice model: Δp_total = (ρo − ρi) g Δh shared between the two openings in series (mass balance).
    const dP = (rhoO - rhoI) * 9.81 * 4;
    // m = Cd A √(2 ρo Δp1) = Cd A √(2 ρi Δp2), Δp1 + Δp2 = dP.
    const dp1 = dP * rhoI / (rhoO + rhoI);
    const m = 0.6 * Math.sqrt(2 * rhoO * dp1);
    expect(f.inflow * rhoO / m).toBeCloseTo(1, 6);
  });

  it("single-sided wind: the turbulence flow 0.025 A U when larger than the stack", () => {
    const f = hourFlow(s, [win(1, 1, 1, 2)], { tOut: 30, tIn: 30, wind: 5, windDir: 0 }, true);
    expect(f.driven).toBeLessThan(1e-3 * f.inflow);
    expect(f.inflow).toBeCloseTo(0.025 * 1 * windAt(5, 2, "country"), 9);
  });
});

/**
 * EnergyPlus 24.2 AirflowNetwork on the same room (test/fixtures/eplus-afn, README there): a 6 × 5 × 3 m
 * zone with a 2 × 1.5 m window south and north and a 1 × 1 m window east, all open all July in
 * Baghdad. hour-end.csv holds EnergyPlus's state at the end of every hour.
 */
describe("EnergyPlus AirflowNetwork comparison", () => {
  const dir = new URL("../fixtures/eplus-afn/", import.meta.url);
  const rows = readFileSync(new URL("hour-end.csv", dir), "utf8").trim().split("\n").slice(1).map((l) => l.split(",").slice(1).map(Number));
  const block: Block = { type: "lowRise", azimuth: 90, aspect: 5 / 6 };
  const s = flowSetup(block, "country");
  const at = (az: number, area: number, z0: number, z1: number): Opening => ({ area, z0, z1, azimuth: az, facade: facadeOf(block, az, 90) });
  const open = [at(180, 3, 0.9, 2.4), at(0, 3, 0.9, 2.4), at(90, 1, 1, 2)];
  const areas = [3, 3, 1];

  it("the surface-averaged Cp tables equal EnergyPlus's (eplusout.eio, aspect 0.833)", () => {
    const eio: Record<number, number[]> = {
      1: [-0.47, 0.12, 0.47, 0.6, 0.47, 0.12, -0.47, -0.76, -0.47, -0.48, -0.47, -0.76],
      2: [-0.26, -0.31, -0.6, -0.42, 0.12, 0.47, 0.6, 0.47, 0.12, -0.42, -0.6, -0.31],
      4: [0.6, 0.47, 0.12, -0.42, -0.6, -0.31, -0.26, -0.31, -0.6, -0.42, 0.12, 0.47],
    };
    for (const f of [1, 2, 4]) for (let k = 0; k < 12; k++) expect(Math.abs(s.tables[f][k] - eio[f][k])).toBeLessThanOrEqual(0.005 + 1e-9);
  });

  it("high-rise: the Akins wall tables equal EnergyPlus's (same room run as HighRise, eplusout.eio)", () => {
    const eio: Record<number, number[]> = {
      1: [-0.57, 0.02, 0.48, 0.6, 0.48, 0.02, -0.57, -0.56, -0.41, -0.36, -0.41, -0.56],
      2: [-0.4, -0.45, -0.57, -0.49, 0.0822, 0.49, 0.6, 0.49, 0.0822, -0.49, -0.57, -0.45],
      4: [0.6, 0.49, 0.0822, -0.49, -0.57, -0.45, -0.4, -0.45, -0.57, -0.49, 0.0822, 0.49],
    };
    const hr = flowSetup({ type: "highRise", azimuth: 90, aspect: 5 / 6 }, "country");
    for (const f of [1, 2, 4]) for (let k = 0; k < 12; k++) expect(Math.abs(hr.tables[f][k] - eio[f][k]), `façade ${f}, ${30 * k}°`).toBeLessThanOrEqual(0.005 + 1e-9);
  });

  it("wind pressures on the three openings match EnergyPlus's external nodes every hour", () => {
    let worst = 0;
    for (const r of rows) {
      const [tOut, , p, wind, wdir, , , pS, pN, pE] = r;
      const rho = airDensity(tOut, p);
      open.forEach((o, i) => {
        const mine = cpAt(s.tables[o.facade], wdir) * 0.5 * rho * windAt(wind, (o.z0 + o.z1) / 2, "country") ** 2;
        // EnergyPlus prints Cp to two decimals but keeps more; its air is moist (a 0.6 % lighter density).
        worst = Math.max(worst, Math.abs(mine - [pS, pN, pE][i]) / Math.max(Math.abs([pS, pN, pE][i]), 0.5));
      });
    }
    expect(worst).toBeLessThan(0.03);
  });

  it("where EnergyPlus's state solves its own network, the flows agree within 1.5 % and the room pressure within 0.12 Pa", () => {
    let kept = 0, agreeAnyway = 0, nonSolutions = 0, other = 0, se = 0, worst = 0, worstP = 0, sum = 0;
    for (const r of rows) {
      const [tOut, , p, wind, wdir, tZone, pZone, pS, pN, pE, inS, , inN, , inE] = r;
      const rho = airDensity(tOut, p);
      const eIn = inS + inN + inE;
      const m = hourFlow(s, open, { tOut, tIn: tZone, wind, windDir: wdir, pressure: p }, false);
      const mine = m.inflow * rho, rel = Math.abs(mine - eIn) / Math.max(eIn, 0.05);
      // The plain orifice flows EnergyPlus's own pressures give (no stack: |ΔT| < 1 K at these flows).
      const q = [pS, pN, pE].map((pe, i) => Math.sign(pe - pZone) * 0.6 * areas[i] * Math.sqrt(2 * rho * Math.abs(pe - pZone)));
      const qIn = q.filter((x) => x > 0).reduce((a, b) => a + b, 0), qOut = -q.filter((x) => x < 0).reduce((a, b) => a + b, 0);
      const mismatch = Math.abs(qIn - eIn) / Math.max(eIn, 0.05), balanced = Math.abs(qOut - qIn) / Math.max(qIn, 0.05) < 0.05;
      if (mismatch >= 0.05 || !balanced) {
        // Left out: the check is too plain (the stack and the node heights matter at low wind) or
        // EnergyPlus's solver stopped on a state its own opening equations contradict.
        if (rel < 0.03) agreeAnyway++;
        else if (mismatch > 0.1) nonSolutions++;
        else other++;
        continue;
      }
      kept++;
      se += (mine - eIn) ** 2; sum += eIn;
      worst = Math.max(worst, rel);
      // EnergyPlus gives the room pressure at the zone's centroid height (1.5 m); Noor's is at the floor.
      const atNode = m.pIn + (rho - airDensity(tZone, p)) * 9.81 * 1.5;
      worstP = Math.max(worstP, Math.abs(atNode - pZone));
    }
    expect(kept).toBeGreaterThan(540);
    expect(worst).toBeLessThan(0.015);
    expect(worstP).toBeLessThan(0.12); // Pa; the room pressures here reach about 8 Pa
    expect(Math.sqrt(se / kept) / (sum / kept)).toBeLessThan(0.01);
    // Of the hours left out, Noor still agrees within 3 % on most; the rest are EnergyPlus states that
    // contradict its own pressures by over 10 % (e.g. 0.01 kg/s through 3 m² at a 1.6 Pa difference)
    // and 3 states whose pressures do not balance the room's mass.
    expect(agreeAnyway).toBeGreaterThan(130);
    expect(nonSolutions).toBeLessThan(60);
    expect(other).toBeLessThanOrEqual(3);
    expect(kept + agreeAnyway + nonSolutions + other).toBe(744);
  });
});
