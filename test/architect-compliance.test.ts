import { describe, expect, it } from "vitest";
import { leedDaylight, type AnnualDaylightInput, type DaylightSpace } from "../src/architect/compliance/leed";
import { dfTargets, evMed, nearestTableA3, provision, TABLE_A1 } from "../src/architect/compliance/en17037";
import { edgeCsv, edgeJson, edgeSheet, orientationOf, type EnvelopeSurface } from "../src/architect/compliance/edge";
import { provisionSpacesFromDf, spacesFromSensors } from "../src/architect/compliance/adapter";
import { allCards, leedCard, en17037Card } from "../src/architect/compliance/cards";
import { AR, EN } from "../src/architect/compliance/strings";

const sp = (id: string, area: number, sda: number, ase = 0, occ = true): DaylightSpace => ({ id, name: id, area, regularlyOccupied: occ, sda, ase });
const annual = (spaces: DaylightSpace[], o: Partial<AnnualDaylightInput> = {}): AnnualDaylightInput => ({ spaces, gridSize: 0.5, workPlaneHeight: 0.762, occupancy: { start: 8, end: 18 }, blindsRuleApplied: true, source: "test", ...o });

describe("LEED v4.1 BD+C EQ Daylight Option 1", () => {
  it("average sDA bands 40 / 55 / 75 %", () => {
    expect(leedDaylight(annual([sp("a", 10, 0.399)])).points).toBe(0);
    expect(leedDaylight(annual([sp("a", 10, 0.4), sp("b", 10, 0.4)])).points).toBe(1);
    // area-weighted: (30*0.7 + 10*0.1)/40 = 0.55 -> 2 points; not every space at 55 %
    const r = leedDaylight(annual([sp("a", 30, 0.7), sp("b", 10, 0.1)]));
    expect(r.avgSda).toBeCloseTo(0.55, 10);
    expect(r).toMatchObject({ pointsFromAverage: 2, allSpaces55: false, points: 2, exemplary: false });
    expect(leedDaylight(annual([sp("a", 10, 0.8), sp("b", 10, 0.7)]))).toMatchObject({ pointsFromAverage: 3, allSpaces55: true, points: 3, exemplary: true });
  });
  it("every space at 55 % adds a point to 2, not to 1", () => {
    expect(leedDaylight(annual([sp("a", 10, 0.6), sp("b", 10, 0.56)])).points).toBe(3);
    expect(leedDaylight(annual([sp("a", 10, 0.8), sp("b", 10, 0.3)])).points).toBe(2);
    expect(leedDaylight(annual([sp("a", 10, 0.6), sp("b", 10, 0.3)])).points).toBe(1);
  });
  it("healthcare: 2 points at most, 75 % is exemplary", () => {
    expect(leedDaylight(annual([sp("a", 10, 0.9)]), "healthcare")).toMatchObject({ points: 2, exemplary: true });
    expect(leedDaylight(annual([sp("a", 10, 0.45)]), "healthcare")).toMatchObject({ points: 1, exemplary: false });
  });
  it("only regularly occupied spaces count; ASE above 10 % listed", () => {
    const r = leedDaylight(annual([sp("a", 10, 0.8, 0.12), sp("store", 100, 0, 0.5, false), sp("b", 10, 0.8, 0.1)]));
    expect(r.area).toBe(20);
    expect(r.aseOver.map((s) => s.id)).toEqual(["a"]);
  });
  it("provisional when the LM-83 / LEED method was not followed", () => {
    const r = leedDaylight(annual([sp("a", 10, 0.8)], { blindsRuleApplied: false, gridSize: 0.75, workPlaneHeight: 0.75, occupancy: { start: 9, end: 17 } }));
    expect(r.provisional).toEqual(["blinds", "grid", "workPlane", "hours"]);
    expect(leedDaylight(annual([sp("a", 10, 0.8)], { gridSize: 0.6 })).provisional).toEqual([]);
  });
});

describe("daylight adapter", () => {
  it("per-room sDA and ASE from sensors (LM-83: DA >= 50 %, ASE > 250 h)", () => {
    const m = { da: [0.5, 0.49, 0.9, 1, 0.2], aseHours: [251, 250, 0, 300, 999] };
    const areas = [1, 1, 2, 2, 5];
    const roomId = [0, 0, 1, 1, -1];
    const s = spacesFromSensors(m, areas, roomId, [{ index: 0, id: "r0", name: "A", regularlyOccupied: true }, { index: 1, id: "r1", name: "B", regularlyOccupied: true }, { index: 2, id: "r2", name: "C", regularlyOccupied: true }]);
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ id: "r0", area: 2, sda: 0.5, ase: 0.5 });
    expect(s[1]).toMatchObject({ id: "r1", area: 4, sda: 1, ase: 0.5 });
    const p = provisionSpacesFromDf([1, 2, 3, 4, 5], areas, roomId, [{ index: 1, id: "r1", name: "B", regularlyOccupied: true, openings: "horizontal" }]);
    expect(p).toEqual([{ id: "r1", name: "B", openings: "horizontal", area: [2, 2], df: [3, 4] }]);
  });
});

describe("EN 17037 daylight provision", () => {
  it("Table A.1 values", () => {
    expect(TABLE_A1).toEqual({ minimum: { target: 300, minimum: 100 }, medium: { target: 500, minimum: 300 }, high: { target: 750, minimum: 500 } });
  });
  it("E_v,d,med: median of the 4380 highest values; irradiance x 110 lm/W fallback", () => {
    // 4380 values 1..4380 lux and 4380 zeros: the daylight hours are 1..4380, median 2190.5
    const ill = new Float32Array(8760);
    for (let i = 0; i < 4380; i++) ill[i] = i + 1;
    expect(evMed(ill, null)).toEqual({ lux: 2190.5, from: "illuminance", hours: 4380 });
    const nan = new Float32Array(8760).fill(NaN);
    const dhi = new Float32Array(8760);
    for (let i = 0; i < 4380; i++) dhi[i] = 150;
    expect(evMed(nan, dhi)).toEqual({ lux: 16500, from: "irradiance", hours: 4380 });
    expect(evMed(null, null)).toBeNull();
    // EPW missing codes (999999 lux, 9999 W/m²) are never values, even if the parser left them.
    expect(evMed(new Float32Array(8760).fill(999999), dhi)).toEqual({ lux: 16500, from: "irradiance", hours: 4380 });
    expect(evMed(null, new Float32Array(8760).fill(9999))).toBeNull();
  });
  it("targets from E_v,d,med reproduce Table A.3 (Nicosia 18 100 lx: 0.6 / 1.7 / 2.8 / 4.1 %)", () => {
    const d = dfTargets(18100);
    expect(d.minimum.minimum.toFixed(1)).toBe("0.6");
    expect(d.minimum.target.toFixed(1)).toBe("1.7");
    expect(d.medium.target.toFixed(1)).toBe("2.8");
    expect(d.high.target.toFixed(1)).toBe("4.1");
    expect(nearestTableA3(33.3).city).toBe("Nicosia");
    expect(nearestTableA3(40.0).city).toBe("Ankara");
  });
  it("level per space by the daylight-factor method", () => {
    const ev = 10000; // D_T: 3 / 5 / 7.5 %, D_TM: 1 / 3 / 5 %
    const area = new Array(20).fill(1);
    // 95 % of cells at DF 3.2 (>= 3: medium minimum), 50 % at 5.5 (>= 5: medium target)
    const df = area.map((_, i) => (i < 10 ? 5.5 : i < 19 ? 3.2 : 0.5));
    expect(provision({ id: "a", name: "A", openings: "vertical", area, df }, ev)).toMatchObject({ method: "df", level: "medium" });
    expect(provision({ id: "a", name: "A", openings: "horizontal", area, df }, ev).level).toBe("minimum"); // 95 % >= 3 %
    expect(provision({ id: "a", name: "A", openings: "vertical", area, df: area.map(() => 0.5) }, ev).level).toBeNull();
    expect(provision({ id: "a", name: "A", openings: "vertical", area, df }, null).method).toBe("none");
  });
  it("climate-based method uses fractions of daylight hours >= 50 %", () => {
    const area = [1, 1];
    const fr = { 100: [1, 1], 300: [0.9, 0.6], 500: [0.6, 0.6], 750: [0.5, 0.4] };
    const r = provision({ id: "a", name: "A", openings: "vertical", area, fraction: fr }, null);
    expect(r).toMatchObject({ method: "climate", level: "high" }); // 750 on 50 %, 500 on 100 %
  });
});

describe("EDGE input sheet", () => {
  const env: EnvelopeSurface[] = [
    { kind: "wall", boundary: "outdoors", area: 80, azimuth: 180, tilt: 90, uValue: 0.5 },
    { kind: "window", boundary: "outdoors", area: 20, azimuth: 180, tilt: 90, uValue: 2.8, shgc: 0.4 },
    { kind: "wall", boundary: "outdoors", area: 100, azimuth: 0, tilt: 90, uValue: 1.0 },
    { kind: "wall", boundary: "surface", area: 500, azimuth: 90, tilt: 90, uValue: 2 },
    { kind: "roof", boundary: "outdoors", area: 200, azimuth: NaN, tilt: 0, uValue: 0.3 },
  ];
  it("orientation quadrants", () => {
    expect([0, 44.9, 45, 135, 225, 315, -10, NaN].map(orientationOf)).toEqual(["N", "N", "E", "S", "W", "N", "N", null]);
  });
  it("fills what the model has and leaves the rest blank", () => {
    const rows = edgeSheet({ country: "Iraq", city: "Baghdad", builtUpArea: 400, envelope: env });
    const v = (f: string) => rows.find((r) => r.field === f)!;
    expect(v("Window-to-Wall Ratio (whole building)").value).toBe("10.0"); // 20 / (180 + 20)
    expect(v("Window-to-Wall Ratio, S").value).toBe("20.0");
    expect(v("Window-to-Wall Ratio, N").value).toBe("0.0");
    expect(v("Window-to-Wall Ratio, E").value).toBe(""); // no outdoor façade east
    expect(v("Exterior Wall U-value").value).toBe(((80 * 0.5 + 100 * 1) / 180).toFixed(3));
    expect(v("Roof U-value").value).toBe("0.300");
    expect(v("Roof Area").value).toBe("200.0");
    expect(v("Glass Solar Heat Gain Coefficient (SHGC)").value).toBe("0.40");
    expect(v("City")).toMatchObject({ value: "Baghdad", from: "project" });
    expect(v("Average Annual Shading Factor (AASF)").from).toBe("blank");
    expect(edgeSheet({}).every((r) => r.from === "blank")).toBe(true);
  });
  it("CSV and JSON", () => {
    const rows = edgeSheet({ city: 'Erbil, "KRI"', envelope: env });
    const csv = edgeCsv(rows, ["notice"]).split("\n");
    expect(csv[0]).toBe("# notice");
    expect(csv[1]).toBe("section,measure,field,value,unit,source,note");
    expect(csv.some((l) => l.includes('"Erbil, ""KRI"""'))).toBe(true);
    const j = JSON.parse(edgeJson(rows, ["n"]));
    expect(j.kind).toBe("noor-edge-input-sheet");
    expect(j.rows).toHaveLength(rows.length);
  });
});

describe("cards and wording", () => {
  const ctx = { projectType: "newConstruction" as const, lat: 33.31, climateLabel: "Baghdad ERA5 2026.2", ev: { lux: 16500, from: "irradiance" as const, hours: 4380 } };
  it("LEED verdict is scoped to the credit and option", () => {
    // Glare control unchecked: never plainly "compliant".
    const p = leedCard({ annual: annual([sp("Office", 30, 0.7), sp("Meeting", 10, 0.1)]) }, ctx, EN).card;
    expect(p.status).toBe("compliantPending");
    expect(p.verdict).toBe("LEED v4.1 Daylight, Option 1: sDA criterion met, 2 points; compliant pending the glare-control requirement, which Noor does not check");
    expect(p.verdict).not.toMatch(/: compliant,/);
    expect(EN.statuses.compliantPending).toBe("Compliant pending glare control (this credit only)");
    const g = { ...ctx, glareChecked: true };
    const c = leedCard({ annual: annual([sp("Office", 30, 0.7), sp("Meeting", 10, 0.1)]) }, g, EN).card;
    expect(c.status).toBe("compliant");
    expect(c.verdict).toBe("LEED v4.1 Daylight, Option 1: compliant, 2 points");
    expect(c.assumed).toContain("Glare-control requirement confirmed by the user, not checked by Noor.");
    const one = leedCard({ annual: annual([sp("Office", 10, 0.45)]) }, g, EN).card;
    expect(one.verdict).toBe("LEED v4.1 Daylight, Option 1: compliant, 1 point");
    const no = leedCard({ annual: annual([sp("Office", 10, 0.2)], { blindsRuleApplied: false }) }, ctx, EN).card;
    expect(no.status).toBe("notCompliant");
    expect(no.verdict).toMatch(/^LEED v4\.1 Daylight, Option 1: not compliant \(average sDA .*20\.0 %.*, below 40 %\) \(provisional: the LM-83 operable-blind rule was not applied/);
    expect(leedCard({ annual: annual([sp("Office", 10, 0.8), sp("Store", 10, 0.3)]) }, ctx, AR).card.verdict).toContain("نقطتان");
    expect(leedCard({}, ctx, EN).card.status).toBe("needsInput");
  });
  it("no card claims a whole-building rating", () => {
    const { cards } = allCards({ annual: annual([sp("a", 10, 0.9)]) }, ctx, EN);
    for (const c of cards) {
      const all = [c.title, c.verdict, ...c.requirement, ...c.computed, ...c.assumed, ...c.notChecked].join(" ");
      expect(all).not.toMatch(/LEED[- ](certified|compliant building|Gold|Silver|Platinum)|EDGE (certified|score)|building is (LEED|EDGE)/i);
    }
    expect(cards.map((c) => [c.id, c.status])).toEqual([["leed", "compliantPending"], ["en17037", "needsInput"], ["breeam", "notAvailable"], ["edge", "export"], ["iraq501", "notAvailable"]]);
  });
  it("EN 17037 card states E_v,d,med, the nearest Table A.3 capital and the levels", () => {
    const area = [1, 1, 1, 1];
    const c = en17037Card({ provision: { source: "DF run", spaces: [{ id: "a", name: "Studio", openings: "vertical", area, df: [6, 6, 4, 4] }, { id: "b", name: "Store", openings: "vertical", area, df: [0.1, 0.1, 0.1, 0.1] }] } }, ctx, EN).card;
    const text = c.computed.join("\n");
    expect(text).toContain("16500⁩ lx");
    expect(text).toContain("× 110 lm/W");
    expect(text).toContain("Nicosia (34.88°)");
    expect(c.verdict).toBe("EN 17037 daylight provision: High in 1 of 2 spaces; lowest: Store: below minimum (with Nicosia's Table A.3 value: lowest below minimum)");
    // S4: sensitivity with Nicosia's value beside the ERA5-derived one, and the ERA5 caveat.
    expect(text).toContain("Sensitivity check with Nicosia's E_v,d,med from Table A.3 (⁦18100⁩ lx): Minimum 1.7 % / 0.6 %, Medium 2.8 % / 1.7 %, High 4.1 % / 2.8 %.");
    expect(text).toMatch(/ERA5 diffuse irradiance, which is likely too low in dusty/);
    expect(text).toContain("With Nicosia's value, the lowest daylight-factor space would be Store: below minimum");
    expect(c.title).toBe("EN 17037:2018 (A1:2021 not checked), daylight provision (clause 5.1, Annex A)");
    expect(en17037Card({}, { ...ctx, futureInUse: true }, EN).card.computed.join(" ")).toMatch(/present-day file on purpose/);
    // A space that is Medium on Baghdad's stricter value and High on Nicosia's: the sensitivity shows it.
    const mid = en17037Card({ provision: { source: "DF run", spaces: [{ id: "a", name: "Studio", openings: "vertical", area, df: [4.3, 4.3, 3, 3] }] } }, ctx, EN).card;
    expect(mid.verdict).toBe("EN 17037 daylight provision: Medium in 1 of 1 spaces; lowest: Studio: Medium (with Nicosia's Table A.3 value: lowest High)");
    expect(c.status).toBe("belowMinimum");
    expect(c.table!.rows[0]).toEqual(["Studio", "High", "⁦100.0 %⁩ / ⁦100.0 %⁩"]);
  });
});

describe("compliance strings", () => {
  it("EN and AR have the same keys, lists and placeholders", () => {
    expect(Object.keys(AR).sort()).toEqual(Object.keys(EN).sort());
    const walk = (a: unknown, b: unknown, path: string) => {
      if (typeof a === "string") {
        expect(typeof b, path).toBe("string");
        expect((b as string).length, path).toBeGreaterThan(0);
        for (const m of a.match(/\{\w+\}/g) ?? []) expect(b as string, path).toContain(m);
      } else if (Array.isArray(a)) { expect((b as unknown[]).length, path).toBe(a.length); a.forEach((x, i) => walk(x, (b as unknown[])[i], `${path}[${i}]`)); }
      else if (a && typeof a === "object") for (const k of Object.keys(a)) walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    };
    walk(EN, AR, "");
    expect(EN.footer).toContain("Not a certification review");
  });
});
