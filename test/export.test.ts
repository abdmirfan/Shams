import { describe, expect, it } from "vitest";
import { unzlibSync, zlibSync } from "fflate";
import { planTiles } from "../src/export/tiles";
import { estimateBytes, formatBytes, mmToPt, mmToPx, paperMm, paperPt, paperPx, resolveSize, sizeProblem } from "../src/export/paper";
import { BOM, buildCsv, csvBytes, csvComment, csvField, csvParts, SUN_HOURS_COLUMNS, sunHoursRows } from "../src/export/csv";
import { encode } from "../src/export/encode-core";
import { flateRgb, PngSink } from "../src/export/encoder";
import { buildPdf, num, pdfString } from "../src/export/pdf";
import { crc32, PngStream } from "../src/export/png";
import { sheetLayout } from "../src/export/layout";

describe("tile planner", () => {
  it("draws small images in one render with no margin", () => {
    const p = planTiles(1920, 1080, { singleMax: 4096, tileMax: 4096, margin: 64 });
    expect(p.single).toBe(true);
    expect(p.tiles).toHaveLength(1);
    expect(p.tiles[0]).toMatchObject({ x: 0, y: 0, w: 1920, h: 1080, rx: 0, ry: 0, rw: 1920, rh: 1080, cropX: 0, cropY: 0 });
    expect(p.strips).toEqual([{ y: 0, h: 1080 }]);
  });

  it("tiles a large image: cores cover every pixel exactly once", () => {
    const W = 9921, H = 7016; // A3 landscape at 600 DPI
    const p = planTiles(W, H, { singleMax: 2048, tileMax: 2048, margin: 100 });
    expect(p.single).toBe(false);
    const cover = new Uint8Array(W * H / 64 | 0); // check on an 8x8 sub-grid of pixels
    let area = 0;
    for (const t of p.tiles) {
      area += t.w * t.h;
      for (let y = t.y; y < t.y + t.h; y += 8) for (let x = t.x; x < t.x + t.w; x += 8) if (x % 8 === 0 && y % 8 === 0) cover[(y / 8) * Math.ceil(W / 8) + x / 8]++;
    }
    expect(area).toBe(W * H);
    // No two cores overlap, cores touch: sorted rows/cols share edges.
    for (const t of p.tiles) {
      const right = p.tiles.find((u) => u.row === t.row && u.col === t.col + 1);
      if (right) expect(right.x).toBe(t.x + t.w);
      const below = p.tiles.find((u) => u.col === t.col && u.row === t.row + 1);
      if (below) expect(below.y).toBe(t.y + t.h);
    }
    expect(p.tiles.at(-1)!.x + p.tiles.at(-1)!.w).toBe(W);
    expect(p.tiles.at(-1)!.y + p.tiles.at(-1)!.h).toBe(H);
  });

  it("renders every tile with the overlap margin and crops it off", () => {
    const p = planTiles(10000, 5000, { singleMax: 4096, tileMax: 2048, margin: 120 });
    expect(p.margin).toBe(120);
    for (const t of p.tiles) {
      expect(t.rx).toBe(t.x - 120);
      expect(t.ry).toBe(t.y - 120);
      expect(t.cropX).toBe(120);
      expect(t.cropY).toBe(120);
      expect(t.rw).toBe(p.bufferW);
      expect(t.rh).toBe(p.bufferH);
      // Core plus both margins fit in the render buffer.
      expect(t.cropX + t.w + 120).toBeLessThanOrEqual(t.rw);
      expect(t.cropY + t.h + 120).toBeLessThanOrEqual(t.rh);
    }
    expect(p.bufferW).toBeLessThanOrEqual(2048);
    expect(p.bufferH).toBeLessThanOrEqual(2048);
    expect(p.cols).toBe(Math.ceil(10000 / (2048 - 240)));
    expect(p.strips).toHaveLength(p.rows);
    expect(p.strips.reduce((s, x) => s + x.h, 0)).toBe(5000);
  });

  it("caps the margin at a quarter of the tile", () => {
    const p = planTiles(5000, 5000, { singleMax: 1024, tileMax: 1024, margin: 900 });
    expect(p.margin).toBe(256);
    expect(p.bufferW).toBeLessThanOrEqual(1024);
  });

  it("tiles when the GPU limit is below the image size", () => {
    const p = planTiles(5000, 3000, { singleMax: 4096, tileMax: 4096, margin: 0 });
    expect(p.single).toBe(false);
    expect(p.cols).toBe(2);
    expect(p.rows).toBe(1);
  });
});

describe("paper and DPI", () => {
  it("converts paper sizes to pixels", () => {
    expect(paperPx("A3", 300, "landscape")).toEqual({ w: 4961, h: 3508 });
    expect(paperPx("A3", 300, "portrait")).toEqual({ w: 3508, h: 4961 });
    expect(paperPx("A4", 150, "portrait")).toEqual({ w: 1240, h: 1754 });
    expect(paperPx("A3", 600, "landscape")).toEqual({ w: 9921, h: 7016 });
    expect(paperPx("A1", 300, "landscape")).toEqual({ w: 9933, h: 7016 });
    expect(paperPx("A2", 600, "portrait")).toEqual({ w: 9921, h: 14031 });
    expect(mmToPx(25.4, 300)).toBe(300);
  });

  it("converts paper sizes to PDF points", () => {
    const a3 = paperPt("A3", "landscape");
    expect(a3.w).toBeCloseTo(1190.55, 2);
    expect(a3.h).toBeCloseTo(841.89, 2);
    expect(paperPt("A4", "portrait").w).toBeCloseTo(595.28, 2);
    expect(mmToPt(25.4)).toBe(72);
    expect(paperMm("A1", "landscape")).toEqual({ w: 841, h: 594 });
  });

  it("resolves screen, print and custom presets", () => {
    const css = { w: 1200, h: 700 };
    expect(resolveSize({ kind: "screen", factor: 1 }, css, 1)).toEqual({ w: 1200, h: 700 });
    expect(resolveSize({ kind: "screen", factor: 1 }, css, 1.5)).toEqual({ w: 1800, h: 1050 });
    expect(resolveSize({ kind: "screen", factor: 1 }, css, 3)).toEqual({ w: 2400, h: 1400 }); // renderer caps DPR at 2
    expect(resolveSize({ kind: "screen", factor: 2 }, css, 1)).toEqual({ w: 2400, h: 1400 });
    expect(resolveSize({ kind: "screen", factor: 4 }, css, 1)).toEqual({ w: 4800, h: 2800 });
    expect(resolveSize({ kind: "print", paper: "A3", dpi: 300, orientation: "landscape" }, css)).toEqual({ w: 4961, h: 3508 });
    expect(resolveSize({ kind: "custom", w: 3000.4, h: 2000 }, css)).toEqual({ w: 3000, h: 2000 });
  });

  it("checks size limits per format", () => {
    expect(sizeProblem("png", 9921, 7016)).toBeNull();
    expect(sizeProblem("jpeg", 9921, 7016)).toBeNull();
    expect(sizeProblem("jpeg", 19866, 14043)).toBe("tooLarge");
    expect(sizeProblem("png", 8, 100)).toBe("tooSmall");
    expect(sizeProblem("png", 40000, 100)).toBe("tooLarge");
  });

  it("estimates file sizes", () => {
    expect(estimateBytes("png", 1000, 1000, { transparent: true })).toBeLessThan(estimateBytes("png", 1000, 1000));
    expect(estimateBytes("jpeg", 1000, 1000)).toBeLessThan(estimateBytes("png", 1000, 1000));
    expect(estimateBytes("csv", 0, 0, { cells: 1000 })).toBeGreaterThan(90_000);
    expect(formatBytes(12_345_678)).toBe("12.3 MB");
    expect(formatBytes(850_000)).toBe("850 KB");
  });
});

describe("CSV writer", () => {
  it("quotes and escapes fields", () => {
    expect(csvField("plain")).toBe("plain");
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("two\nlines")).toBe('"two\nlines"');
    expect(csvField(" padded")).toBe('" padded"');
    expect(csvField(1.5)).toBe("1.5");
    expect(csvField(-2)).toBe("-2");
    expect(csvField(NaN)).toBe("");
    expect(csvField(null)).toBe("");
    // Formula injection: text never starts a formula in Excel.
    expect(csvField("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvField("-layer")).toBe("'-layer");
    expect(csvField("@x,y")).toBe(`"'@x,y"`);
  });

  it("keeps Arabic text and writes UTF-8 with a BOM", () => {
    const text = buildCsv(["المشروع: بيت بغداد"], ["kind", "layer"], [["surface", "جدار، شمالي"]]);
    expect(text.startsWith(BOM)).toBe(true);
    const lines = text.slice(1).split("\r\n");
    expect(lines[0]).toBe("# المشروع: بيت بغداد");
    expect(lines[1]).toBe("kind,layer");
    expect(lines[2]).toBe("surface,جدار، شمالي"); // Arabic comma is not a separator
    const bytes = csvBytes(text);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes.slice(3))).toBe(text.slice(1));
    // Not doubled when the text already has one.
    expect([...csvBytes(text).slice(3, 6)]).not.toEqual([0xef, 0xbb, 0xbf]);
  });

  it("never quotes comment lines, so comment='#' readers (pandas) skip them", () => {
    expect(csvComment("Project: A, B")).toBe("# Project: A, B");
    expect(csvComment("Period: 21 Dec")).toBe("# Period: 21 Dec");
    expect(csvComment('Site "Al, Karkh"\r\nline2')).toBe("# Site 'Al, Karkh' line2");
    // Strict reader emulating pandas comment='#': drop lines starting with '#', every other line has the header's field count.
    const text = buildCsv(["Noor 0.2.0 - direct sun hours, one row per grid cell", 'Materials: "Brick", Glass'], ["a", "b"], [[1, "x,y"], [2, "z"]]);
    const lines = text.replace(BOM, "").split("\r\n").filter((l) => l !== "");
    expect(lines.filter((l) => l.startsWith("#")).length).toBe(2);
    expect(lines.filter((l) => !l.startsWith("#")).length).toBe(3);
    expect(lines.slice(2)).toEqual(["a,b", '1,"x,y"', "2,z"]);
  });

  it("writes one row per sun-hours cell", () => {
    const surface = {
      kind: "surface" as const, count: 2,
      centroids: new Float32Array([1, 2, 3, 4.12345, 5, 6]), normals: new Float32Array([0, 0, 1, 1, 0, 0]),
      areas: new Float32Array([0.5, 0.25]), source: new Uint32Array([0, 1]),
    };
    const ground = {
      kind: "ground" as const, count: 1,
      centroids: new Float32Array([7, 8, 0]), normals: new Float32Array([0, 0, 1]), areas: new Float32Array([1]), source: new Uint32Array([0]),
    };
    const rows = [...sunHoursRows([surface, ground], [new Float32Array([3.5, 0]), new Float32Array([9.25])], ["جدران", "Roof"])];
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual(["surface", "جدران", 1, 2, 3, 0, 0, 1, 0.5, 3.5]);
    expect(rows[1][1]).toBe("Roof");
    expect(rows[1][2]).toBeCloseTo(4.123, 3);
    expect(rows[2]).toEqual(["ground", "", 7, 8, 0, 0, 0, 1, 1, 9.25]);
    const csv = buildCsv(["x"], SUN_HOURS_COLUMNS, rows);
    expect(csv.split("\r\n")[1]).toBe("kind,layer,x_m,y_m,z_m,nx,ny,nz,area_m2,sun_hours");
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});

describe("PDF writer", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const rgb = zlibSync(new Uint8Array(2 * 2 * 3).fill(255));
  const pdf = buildPdf({
    width: paperPt("A3", "landscape").w, height: paperPt("A3", "landscape").h,
    images: [
      { x: 0, y: 0, w: 1190.55, h: 841.89, width: 2, height: 2, kind: "rgb-flate", data: rgb },
      { x: 28.35, y: 56.69, w: 600, h: 400, width: 1, height: 1, kind: "jpeg", data: jpeg },
    ],
    title: "بيت – Sun study", lang: "ar", producer: "Noor 0.1.0", date: new Date(Date.UTC(2026, 11, 6, 10, 0, 0)),
  });
  const text = new TextDecoder("latin1").decode(pdf);

  it("has a valid header, trailer and cross-reference table", () => {
    expect(text.startsWith("%PDF-1.7\n")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    const startxref = Number(text.match(/startxref\n(\d+)\n%%EOF/)![1]);
    expect(text.slice(startxref, startxref + 4)).toBe("xref");
    const m = text.slice(startxref).match(/^xref\n0 (\d+)\n/)!;
    const n = Number(m[1]);
    const entries = text.slice(startxref + m[0].length).split("\n").slice(0, n);
    expect(entries[0]).toBe("0000000000 65535 f ");
    for (let i = 1; i < n; i++) {
      expect(entries[i]).toMatch(/^\d{10} 00000 n $/);
      const off = Number(entries[i].slice(0, 10));
      expect(text.slice(off, off + `${i} 0 obj`.length)).toBe(`${i} 0 obj`);
    }
    expect(text).toMatch(new RegExp(`/Size ${n} /Root 1 0 R`));
  });

  it("sets the page size in points", () => {
    expect(text).toContain("/MediaBox [0 0 1190.551 841.89]");
  });

  it("places images with y measured from the top", () => {
    // 841.89 - 56.69 - 400 = 385.2
    expect(text).toContain("q 600 0 0 400 28.35 385.2 cm /Im1 Do Q");
    expect(text).toContain("/Filter /DCTDecode");
    expect(text).toContain("/Filter /FlateDecode");
    expect(text).toContain("/Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8");
  });

  it("writes stream lengths that match the data", () => {
    const re = /\/Length (\d+) >>\nstream\n/g;
    let m: RegExpExecArray | null;
    let count = 0;
    while ((m = re.exec(text))) {
      const start = m.index + m[0].length;
      expect(text.slice(start + Number(m[1]), start + Number(m[1]) + 10)).toBe("\nendstream");
      count++;
    }
    expect(count).toBe(3); // content + 2 images
  });

  it("encodes non-ASCII titles as UTF-16 and escapes literals", () => {
    expect(text).toContain("/Title <FEFF");
    expect(text).toContain("/Lang (ar)");
    expect(pdfString("a(b)\\c")).toBe("(a\\(b\\)\\\\c)");
    expect(pdfString("ب")).toBe("<FEFF0628>");
    expect(num(-0.0001)).toBe("0");
    expect(num(12.5)).toBe("12.5");
  });
});

describe("PNG stream", () => {
  it("writes a valid RGBA PNG strip by strip", () => {
    const W = 5, H = 4;
    const px = new Uint8Array(W * H * 4).map((_, i) => (i * 37) & 255);
    const png = new PngStream(W, H, true);
    png.addRows(px.subarray(0, W * 2 * 4), 2);
    png.addRows(px.subarray(W * 2 * 4), 2);
    const parts = png.finish();
    const file = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0;
    for (const p of parts) { file.set(p, o); o += p.length; }
    expect([...file.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    // Walk the chunks, check CRCs, gather IDAT.
    const dv = new DataView(file.buffer);
    let at = 8;
    const idat: Uint8Array[] = [];
    const types: string[] = [];
    while (at < file.length) {
      const len = dv.getUint32(at);
      const type = String.fromCharCode(...file.slice(at + 4, at + 8));
      types.push(type);
      const crc = (crc32(file.subarray(at + 4, at + 8 + len)) ^ 0xffffffff) >>> 0;
      expect(dv.getUint32(at + 8 + len)).toBe(crc);
      if (type === "IHDR") {
        expect(dv.getUint32(at + 8)).toBe(W);
        expect(dv.getUint32(at + 12)).toBe(H);
        expect(file[at + 17]).toBe(6);
      }
      if (type === "IDAT") idat.push(file.slice(at + 8, at + 8 + len));
      at += 12 + len;
    }
    expect(types[0]).toBe("IHDR");
    expect(types.at(-1)).toBe("IEND");
    const z = new Uint8Array(idat.reduce((s, p) => s + p.length, 0));
    o = 0;
    for (const p of idat) { z.set(p, o); o += p.length; }
    const raw = unzlibSync(z);
    expect(raw.length).toBe(H * (1 + W * 4));
    // Undo the Sub filter and compare with the input.
    for (let y = 0; y < H; y++) {
      const row = raw.subarray(y * (1 + W * 4));
      expect(row[0]).toBe(1);
      for (let x = 0; x < W * 4; x++) {
        const left = x >= 4 ? px[y * W * 4 + x - 4] : 0;
        expect((row[1 + x] + left) & 255).toBe(px[y * W * 4 + x]);
      }
    }
  });
});

describe("sheet layout", () => {
  it("fits A3 landscape inside the margins without overlaps", () => {
    const L = sheetLayout(420, 297, true);
    const inside = (r: { x: number; y: number; w: number; h: number }) => {
      expect(r.x).toBeGreaterThanOrEqual(L.margin - 1e-9);
      expect(r.y).toBeGreaterThanOrEqual(L.margin - 1e-9);
      expect(r.x + r.w).toBeLessThanOrEqual(420 - L.margin + 1e-9);
      expect(r.y + r.h).toBeLessThanOrEqual(297 - L.margin + 1e-9);
    };
    [L.view, L.map!, L.stats!, L.notes, L.titleBlock].forEach(inside);
    expect(L.view.x + L.view.w).toBeLessThan(L.map!.x);
    expect(L.map!.y + L.map!.h).toBeLessThanOrEqual(L.stats!.y);
    expect(L.notes.y + L.notes.h).toBeLessThanOrEqual(L.titleBlock.y);
  });

  it("grows the statistics box with the number of rows (PV headline results) and still fits", () => {
    const small = sheetLayout(420, 297, true, false, 4);
    const pv = sheetLayout(420, 297, true, false, 9);
    expect(pv.stats!.h).toBeGreaterThan(small.stats!.h);
    // 9 rows of 3.6 u plus the title (4.6 u) fit the box.
    expect(pv.stats!.h).toBeGreaterThanOrEqual((4.6 + 9 * 3.6) * pv.u - 1e-9);
    expect(pv.stats!.y + pv.stats!.h).toBeLessThanOrEqual(pv.notes.y);
    expect(pv.notes.y + pv.notes.h).toBeLessThanOrEqual(pv.titleBlock.y);
  });

  it("mirrors for Arabic", () => {
    const en = sheetLayout(420, 297, true, false);
    const ar = sheetLayout(420, 297, true, true);
    expect(ar.view.x).toBeCloseTo(420 - en.view.x - en.view.w);
    expect(ar.map!.x).toBeLessThan(ar.view.x);
  });

  it("lays out portrait pages", () => {
    const L = sheetLayout(297, 420, true);
    expect(L.view.w).toBeCloseTo(297 - 2 * L.margin);
    expect(L.map!.y).toBeGreaterThan(L.view.y + L.view.h);
  });
});

import * as THREE from "three";
import { lineScale, lineSegmentArrays } from "../src/export/lines";
import { expectedPath } from "../src/export/save";
import { ERA5_CREDIT } from "../src/export/credits";
import { ar } from "../src/i18n/ar";
import { en } from "../src/i18n/en";

describe("print line weights", () => {
  it("scale follows the export's pixel ratio against the screen view", () => {
    expect(lineScale(1600, 900, 800, 450)).toBe(2);
    // A3 landscape at 300 DPI from a 1200 x 800 view: the camera is widened, the smaller ratio counts.
    expect(lineScale(4961, 3508, 1200, 800)).toBeCloseTo(4961 / 1200, 6);
    expect(lineScale(400, 300, 800, 600)).toBe(1); // never thinner than on screen
    expect(lineScale(400, 300, 0, 0)).toBe(1);
  });
  it("turns Line, LineLoop and indexed LineSegments into segment pairs", () => {
    const pts = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 1, 0)];
    const strip = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial());
    expect(Array.from(lineSegmentArrays(strip).positions)).toEqual([0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0]);
    const loop = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial());
    expect(lineSegmentArrays(loop).positions.length).toBe(18);
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    g.setIndex([0, 2, 2, 1]);
    const segs = new THREE.LineSegments(g, new THREE.LineBasicMaterial());
    expect(Array.from(lineSegmentArrays(segs).positions)).toEqual([0, 0, 0, 1, 1, 0, 1, 1, 0, 1, 0, 0]);
  });
});

describe("saving", () => {
  it("adds the extension only when it is missing", () => {
    expect(expectedPath("D:\\\\boards\\\\house", "png")).toBe("D:\\\\boards\\\\house.png");
    expect(expectedPath("D:\\\\boards\\\\house.PNG", "png")).toBe("D:\\\\boards\\\\house.PNG");
    expect(expectedPath("C:\\\\x\\\\view.jpeg", "jpg")).toBe("C:\\\\x\\\\view.jpeg");
    expect(expectedPath("C:\\\\x\\\\view", "jpg")).toBe("C:\\\\x\\\\view.jpg");
  });
});

describe("credits", () => {
  it("ERA5 credit lists the changes made by Noor (true for every release), in both languages", () => {
    expect(ERA5_CREDIT).toMatch(/Typical year selected .*months joined .*direct normal irradiance derived by Noor/);
    // never a step release 2026.2 did not do (it was not adjusted for elevation or interpolated)
    expect(ERA5_CREDIT).not.toMatch(/elevation|interpolated/i);
    expect(en.export.sheet.era5Ar).toBe("");
    expect(ar.export.sheet.era5Ar).toMatch(/نور/);
  });
  it("sheet units are localised", () => {
    expect(ar.export.sheet.hUnit).toBe("ساعة");
    expect(ar.export.sheet.unitsValue).not.toMatch(/\bh\b/);
  });
});

describe("exports without UI-thread blocks", () => {
  it("batched CSV parts give exactly the bytes of buildCsv", async () => {
    const rows = Array.from({ length: 12_345 }, (_, i) => ["surface", `L${i % 7}`, i * 0.5, -i, 3, 0, 0, 1, 1.25, i % 13]);
    const ref = csvBytes(buildCsv(["# a", "b, c"], SUN_HOURS_COLUMNS, rows));
    let yields = 0;
    const parts = await csvParts(["# a", "b, c"], SUN_HOURS_COLUMNS, rows, async () => { yields++; }, 1000);
    const joined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { joined.set(p, o); o += p.length; }
    expect(Array.from(joined)).toEqual(Array.from(ref));
    expect(yields).toBe(12);
  });

  it("the result CSV Blob (rows straight to text, Blob grown per batch) has exactly the bytes of buildCsv", async () => {
    const { resultCsvBlob, resultRows } = await import("../src/export/csv");
    const mk = (kind: "surface" | "ground", n: number, seed: number) => ({
      kind, count: n,
      centroids: Float32Array.from({ length: 3 * n }, (_, i) => Math.sin(i * seed) * 123.456789),
      normals: Float32Array.from({ length: 3 * n }, (_, i) => Math.cos(i * seed)),
      areas: Float32Array.from({ length: n }, (_, i) => 0.25 + (i % 5) * 0.0123456),
      source: Uint32Array.from({ length: n }, (_, i) => i % 4),
    });
    const grids = [mk("surface", 7_001, 1.3), mk("ground", 3_210, 0.7)];
    const values = [Float32Array.from({ length: 7_001 }, (_, i) => (i * 0.37) % 11), Float32Array.from({ length: 3_210 }, (_, i) => i % 9 === 0 ? NaN : i / 7)];
    const layers = ["Walls", "=SUM(A1)", 'He said "hi", ok', undefined];
    const comments = ["Noor test", "a, b"];
    const ref = csvBytes(buildCsv(comments, SUN_HOURS_COLUMNS, resultRows(grids, values, layers, 2)));
    let yields = 0;
    const blob = await resultCsvBlob(comments, SUN_HOURS_COLUMNS, grids, values, layers, 2, async () => { yields++; }, 1000);
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual(Array.from(ref));
    expect(yields).toBe(10);
    expect(blob.type).toMatch(/text\/csv/);
  });

  it("PNG and PDF bands made by the encoder (worker code) equal the direct ones", async () => {
    const W = 37, H = 23;
    const rgba = new Uint8Array(W * H * 4).map((_, i) => (i * 31) & 255);
    const ref = new PngStream(W, H, true);
    ref.addRows(rgba, 10);
    ref.addRows(rgba.subarray(10 * W * 4), H - 10);
    const sink = new PngSink(W, H, true); // no Worker in Node: the same code runs in place
    await sink.addRows(rgba.slice(0, 10 * W * 4), 10);
    await sink.addRows(rgba.slice(10 * W * 4), H - 10);
    const a = await sink.finish(), b = ref.finish();
    expect(a.map((c) => Array.from(c))).toEqual(b.map((c) => Array.from(c)));
    const band = await flateRgb(rgba.slice());
    const rgb = unzlibSync(band);
    expect(rgb.length).toBe(W * H * 3);
    expect([rgb[0], rgb[1], rgb[2], rgb[3]]).toEqual([rgba[0], rgba[1], rgba[2], rgba[4]]);
    const [err] = encode({ op: "pngRows", id: 999, rgba, rows: 1 }, new Map());
    expect(err.op).toBe("error");
  });
});

describe("legend with two scales (sky dome + radiation dome)", () => {
  it("stacks the second scale in the same box", async () => {
    const { legendSize } = await import("../src/export/draw2d");
    const ctx = { font: "", measureText: (s: string) => ({ width: s.length * 6 }) } as unknown as CanvasRenderingContext2D;
    const mk = (title: string, max: number) => ({ legend: { min: 0, max, ticks: [0, max / 2, max], palette: "original" } as never, title });
    const one = legendSize(ctx, mk("Radiation dome: Radiation (kWh/m²)", 2500), 1);
    const two = legendSize(ctx, { ...mk("Sky dome: Radiation (kWh/m²)", 80), also: mk("Radiation dome: Radiation (kWh/m²)", 2500) }, 1);
    expect(two.h).toBeGreaterThan(one.h * 0.9); // two compact ramps
    expect(two.h).toBeLessThan(one.h * 2);
  });
});
