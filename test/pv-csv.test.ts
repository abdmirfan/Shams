import { describe, expect, it } from "vitest";
import { HOURLY_COLUMNS, MONTHLY_COLUMNS, hourlyRows, monthlyRows } from "../src/ui/analyses/pv";
import type { AnalysisGrid } from "../src/analysis/grid";
import type { PvRunResult } from "../src/solar/pvrun";

describe("PV CSV rows", () => {
  it("hourly rows keep the values and add a clear record_start clock column", () => {
    const rows = [...hourlyRows(new Float32Array([1.5, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]))];
    expect(HOURLY_COLUMNS.slice(0, 5)).toEqual(["hour_of_year", "month", "day", "hour_of_day", "output_kw"]);
    expect(HOURLY_COLUMNS[5]).toBe("record_start");
    expect(rows[0]).toEqual([1, 1, 1, 0, 1.5, "00:00"]);
    expect(rows[24]).toEqual([25, 1, 2, 0, 25, "00:00"]);
    expect(rows[23][5]).toBe("23:00");
    expect(rows.every((r) => r.length === HOURLY_COLUMNS.length)).toBe(true);
  });
  it("monthly rows list 12 months per cell and their sum; skipped cells stay empty", () => {
    const grids = [{ count: 2 }] as unknown as AnalysisGrid[];
    const m = new Float32Array(24).fill(NaN);
    for (let i = 0; i < 12; i++) m[i] = i + 1;
    const run = { monthly: [m], usable: [new Uint8Array([1, 0])] } as unknown as PvRunResult;
    const rows = [...monthlyRows(grids, run)];
    expect(rows[0]).toEqual([0, 0, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 78]);
    expect(rows[1].slice(3)).toEqual(Array(12).fill("").concat([""]));
    expect(rows[0].length).toBe(MONTHLY_COLUMNS.length);
  });
});
