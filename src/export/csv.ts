/**
 * CSV writer: RFC 4180 quoting, CRLF line ends, UTF-8 with a byte-order mark
 * so Excel on Windows opens Arabic names correctly. Comment lines start with
 * "#" and come before the column header.
 */

export type Cell = string | number | null | undefined;

/**
 * One CSV field. Quotes when needed (comma, quote, CR/LF, leading or trailing
 * space). Text that starts like a formula (= + - @) gets a leading apostrophe
 * so a spreadsheet never runs it; numbers are written as they are.
 */
export function csvField(v: Cell): string {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function csvLine(cells: Cell[]): string {
  return cells.map(csvField).join(",");
}

/** A "# ..." comment line, quoted as one field if it would otherwise split into columns. */
export function csvComment(text: string): string {
  const s = `# ${text}`.replace(/[\r\n]+/g, " ");
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const BOM = "﻿";

/** Whole CSV text, BOM first. */
export function buildCsv(comments: string[], columns: string[], rows: Iterable<Cell[]>): string {
  const lines = [...comments.map(csvComment), csvLine(columns)];
  for (const r of rows) lines.push(csvLine(r));
  return BOM + lines.join("\r\n") + "\r\n";
}

/**
 * The same bytes as csvBytes(buildCsv(...)), made in batches of `batch` rows
 * with `between` awaited after each one, so a 200k-cell file never blocks
 * the UI (one buildCsv call took 0.6 s at 100k cells).
 */
export async function csvParts(comments: string[], columns: string[], rows: Iterable<Cell[]>, between: (rowsDone: number) => Promise<void>, batch = 5000): Promise<Uint8Array[]> {
  const enc = new TextEncoder();
  const parts = [enc.encode(BOM + [...comments.map(csvComment), csvLine(columns)].join("\r\n") + "\r\n")];
  let lines: string[] = [];
  let n = 0;
  for (const r of rows) {
    lines.push(csvLine(r));
    if (lines.length === batch) {
      parts.push(enc.encode(lines.join("\r\n") + "\r\n"));
      lines = [];
      await between((n += batch));
    }
  }
  if (lines.length) parts.push(enc.encode(lines.join("\r\n") + "\r\n"));
  return parts;
}

/** UTF-8 bytes (TextEncoder keeps the BOM character as EF BB BF). */
export function csvBytes(text: string): Uint8Array {
  const s = text.startsWith(BOM) ? text : BOM + text;
  return new TextEncoder().encode(s);
}

// ------------------------------------------------------------------ sun hours

export interface SunHoursCsvGrid {
  kind: "surface" | "ground";
  count: number;
  centroids: ArrayLike<number>;
  normals: ArrayLike<number>;
  areas: ArrayLike<number>;
  source: ArrayLike<number>;
}

export const SUN_HOURS_COLUMNS = ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", "sun_hours"];

const r = (v: number, d: number) => Number(v.toFixed(d));

/**
 * One row per cell. `layers[i]` names input geometry i of the surface grid
 * (grid.source); ground cells have no layer.
 */
export function* sunHoursRows(grids: SunHoursCsvGrid[], values: ArrayLike<number>[], layers: (string | undefined)[] = []): Generator<Cell[]> {
  yield* resultRows(grids, values, layers, 2);
}

/** Radiation CSV columns (kWh/m2 over the period; "radiation_avg_w_m2" when the average is shown). */
export const RADIATION_COLUMNS = ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", "radiation_kwh_m2"];

/** One row per cell for any per-cell result (sun hours, radiation): the value last, rounded to `digits`. */
export function* resultRows(grids: SunHoursCsvGrid[], values: ArrayLike<number>[], layers: (string | undefined)[] = [], digits = 2): Generator<Cell[]> {
  for (let g = 0; g < grids.length; g++) {
    const grid = grids[g];
    const v = values[g];
    const c = grid.centroids, n = grid.normals;
    for (let i = 0; i < grid.count; i++) {
      yield [
        grid.kind,
        grid.kind === "surface" ? layers[grid.source[i]] ?? "" : "",
        r(c[3 * i], 3), r(c[3 * i + 1], 3), r(c[3 * i + 2], 3),
        r(n[3 * i], 4), r(n[3 * i + 1], 4), r(n[3 * i + 2], 4),
        r(grid.areas[i], 4),
        r(v[i], digits),
      ];
    }
  }
}
