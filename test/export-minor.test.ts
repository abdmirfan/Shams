import { describe, expect, it } from "vitest";
import { csvFileName } from "../src/export/csv";
import { fitCellText, savedLine } from "../src/export/draw2d";
import { limitRememberedSize } from "../src/export/paper";
import { isOutOfDate, runKey } from "../src/ui/runstate";
import { readShams, writeShams } from "../src/project/format";
import * as THREE from "three";
import { fitRadius } from "../src/viewport/fitradius";
import { en } from "../src/i18n/en";
import { ar } from "../src/i18n/ar";

/** A fake 2D context: a glyph is 0.5 x the font size wide. */
function fakeCtx() {
  const ctx = { font: "", measureText(s: string) { const px = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? 10); return { width: s.length * px * 0.5 }; } };
  return ctx as never;
}

describe("EXP-3: PV CSV file name", () => {
  it("starts with the project name", () => {
    expect(csvFileName("Villa 01", "Solar yield per cell")).toBe("Villa 01 – Solar yield per cell.csv");
    expect(csvFileName("a/b:c", "Solar yield per month")).toBe("a_b_c – Solar yield per month.csv");
  });
  it("is just the file word for an unsaved project", () => {
    expect(csvFileName("", "Solar yield per cell")).toBe("Solar yield per cell.csv");
  });
});

describe("EXP-4: colour set in the project", () => {
  const base = {
    name: "t", created: "", modified: "", site: { id: "baghdad", lat: 33, lon: 44, tz: 3, elevation: 34 }, north: 0,
    moment: { month: 6, day: 21, minutes: 720 }, timeOptions: { clock: "24", base: "local", step: 5, speed: 60 }, display: "shaded",
    showSunPath: true, showShadows: true, camera: { position: [1, 2, 3], target: [0, 0, 0] }, layerRoles: {},
  };
  const sun = { preset: "dec21", custom: { startMonth: 12, startDay: 1, endMonth: 2, endDay: 28, startHour: 0, endHour: 23 }, timestep: 4, cellSize: 0, ground: true };
  it("round-trips a valid colour set and drops an unknown one", () => {
    const ok = readShams(writeShams({ ...base, sunHoursSettings: { ...sun, colourSet: "viridis" } } as never, new Uint8Array([1]), null)).state;
    expect(ok.sunHoursSettings?.colourSet).toBe("viridis");
    const bad = readShams(writeShams({ ...base, sunHoursSettings: { ...sun, colourSet: "nope" } } as never, new Uint8Array([1]), null)).state;
    expect(bad.sunHoursSettings?.colourSet).toBeUndefined();
  });
});

describe("EXP-5: title block text wraps before it is cut", () => {
  const site = "Baghdad · 33.3152°, 44.3661° · UTC+3 · North angle 0° · ERA5 2026.2d";
  it("a short value stays on one line at full size", () => {
    expect(fitCellText(fakeCtx(), "Baghdad", 200, 10)).toEqual({ size: 10, lines: ["Baghdad"] });
  });
  it("the long Site line wraps to two lines, complete", () => {
    const r = fitCellText(fakeCtx(), site, 200, 10);
    expect(r.lines).toHaveLength(2);
    expect(r.size).toBeLessThan(10);
    expect(r.lines.join(" ")).toBe(site);
  });
  it("only a value too long for two lines is cut with an ellipsis", () => {
    const r = fitCellText(fakeCtx(), `${site} ${site} ${site}`, 200, 10);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[1].endsWith("…")).toBe(true);
  });
});

describe("EXP-6: Saved line isolates the file name and the timing", () => {
  it("wraps each in a first-strong isolate so Arabic does not reorder them", () => {
    const s = savedLine("تم الحفظ: {name}", "01_baghdad_detached_villa.pdf", "49.1 s, 15.4 MB");
    expect(s).toBe("تم الحفظ: \u206801_baghdad_detached_villa.pdf\u2069 \u2068(49.1 s, 15.4 MB)\u2069");
  });
});

describe("EXP-7: a huge saved size is not carried into the next session", () => {
  const defaults = { preset: "screen2", paper: "A3", dpi: 300, orientation: "landscape", customW: 3000, customH: 2000, pdfPaper: "A3", pdfDpi: 300, pdfOrientation: "landscape" } as const;
  it("A1 at 600 DPI goes back to the default", () => {
    const s = limitRememberedSize({ ...defaults, preset: "print", paper: "A1", dpi: 600 } as never, defaults as never) as typeof defaults;
    expect(s.preset).toBe("screen2");
    expect(s.paper).toBe("A3");
    expect(s.dpi).toBe(300);
  });
  it("an A1 sheet at 600 DPI goes back to A3 at 300", () => {
    const s = limitRememberedSize({ ...defaults, pdfPaper: "A1", pdfDpi: 600 } as never, defaults as never) as typeof defaults;
    expect([s.pdfPaper, s.pdfDpi]).toEqual(["A3", 300]);
  });
  it("a custom size over 100 MP resets, and a normal choice is kept", () => {
    expect((limitRememberedSize({ ...defaults, preset: "custom", customW: 20000, customH: 10000 } as never, defaults as never) as typeof defaults).preset).toBe("screen2");
    const keep = { ...defaults, preset: "print", paper: "A2", dpi: 300 } as never;
    expect(limitRememberedSize(keep, defaults as never)).toEqual(keep);
  });
});

describe("EXP-9: the sheet's date row says it is the export date", () => {
  it("is labelled Exported / تاريخ التصدير", () => {
    expect(en.export.sheet.date).toBe("Exported");
    expect(ar.export.sheet.date).toBe("تاريخ التصدير");
  });
});

describe("EXP-10: run lifecycle hints", () => {
  const a = { preset: "year", month: 1, cellSize: 0, legendRange: { mode: "auto" }, colourSet: "original" };
  it("a result matches the settings it was run with", () => {
    expect(isOutOfDate(runKey(a), a)).toBe(false);
  });
  it("a changed setting makes it out of date", () => {
    expect(isOutOfDate(runKey(a), { ...a, preset: "summer" })).toBe(true);
  });
  it("display-only settings (legend range, colour set) do not", () => {
    expect(isOutOfDate(runKey(a), { ...a, legendRange: { mode: "fixed" }, colourSet: "viridis" })).toBe(false);
  });
  it("no result: never out of date", () => {
    expect(isOutOfDate(null, a)).toBe(false);
  });
  it("the cancelled and out-of-date texts exist in both languages", () => {
    for (const k of ["sunHours", "radiation"] as const) {
      expect(en[k].cancelled).toBeTruthy(); expect(ar[k].cancelled).toBeTruthy();
      expect(en[k].outOfDate).toBeTruthy(); expect(ar[k].outOfDate).toBeTruthy();
    }
  });
});

describe("DOME-6: zoom extents keeps the domes in view", () => {
  const centre = new THREE.Vector3(0, 0, 0);
  it("is the model radius without domes", () => {
    expect(fitRadius(10, 0, centre, [])).toBe(10);
  });
  it("grows to hold a dome far from the model (a clicked point 48 m away)", () => {
    expect(fitRadius(10, 0, centre, [{ c: new THREE.Vector3(0, -48, 0), r: 12 }])).toBe(60);
    expect(fitRadius(10, 25, centre, [{ c: new THREE.Vector3(0, 1, 0), r: 3 }])).toBe(25);
  });
});

describe("DOME-7: Arabic colour-set names are not mixed with Latin", () => {
  it("the default set has an Arabic name with no Latin text", () => {
    expect(ar.radiation.colourNames.original).not.toMatch(/[A-Za-z]/);
    expect(ar.pv.colourNames.original).not.toMatch(/[A-Za-z]/);
  });
});
