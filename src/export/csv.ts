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

/**
 * A "# ..." comment line. Never quoted: it must start with "#" so a reader
 * with comment="#" (pandas, R, numpy) skips it whole. Double quotes become
 * single quotes, CR/LF become spaces.
 */
export function csvComment(text: string): string {
  return `# ${text}`.replace(/[\r\n]+/g, " ").replace(/"/g, "'");
}

/** "<project> – <what>.csv", like the Export tool's files; just "<what>.csv" for an unsaved project. */
export function csvFileName(project: string, what: string): string {
  const safe = (v: string) => v.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "");
  const p = safe(project);
  return `${p ? `${p} – ` : ""}${safe(what) || "Noor"}.csv`;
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

/**
 * The result CSV as a Blob, the same bytes as buildCsv(comments, columns, resultRows(...)), built
 * for big results without long tasks (review S11): rows are written straight to text (no Cell[]
 * array per row, so millions of short-lived objects never reach the garbage collector), each
 * batch is encoded and appended to the Blob as it is made (no final `new Blob(parts)` over
 * tens of MB of parts), and `between` is awaited after each batch (Cancel, progress, a UI turn).
 */
export async function resultCsvBlob(
  comments: string[], columns: string[], grids: SunHoursCsvGrid[], values: ArrayLike<number>[], layers: (string | undefined)[], digits: number,
  between: (rowsDone: number) => Promise<void>, batch = 5000, type = "text/csv;charset=utf-8",
): Promise<Blob> {
  const enc = new TextEncoder();
  let blob = new Blob([enc.encode(BOM + [...comments.map(csvComment), csvLine(columns)].join("\r\n") + "\r\n")], { type });
  const layerField = layers.map((l) => csvField(l ?? ""));
  let text = "";
  let inBatch = 0, done = 0;
  const num = (v: number, d: number) => { const x = Number(v.toFixed(d)); return Number.isFinite(x) ? String(x) : ""; };
  for (let g = 0; g < grids.length; g++) {
    const grid = grids[g], v = values[g], c = grid.centroids, n = grid.normals;
    const kind = csvField(grid.kind);
    for (let i = 0; i < grid.count; i++) {
      text += kind + "," + (grid.kind === "surface" ? layerField[grid.source[i]] ?? "" : "") + ","
        + num(c[3 * i], 3) + "," + num(c[3 * i + 1], 3) + "," + num(c[3 * i + 2], 3) + ","
        + num(n[3 * i], 4) + "," + num(n[3 * i + 1], 4) + "," + num(n[3 * i + 2], 4) + ","
        + num(grid.areas[i], 4) + "," + num(v[i], digits) + "\r\n";
      if (++inBatch === batch) {
        blob = new Blob([blob, enc.encode(text)], { type });
        text = "";
        inBatch = 0;
        await between((done += batch));
      }
    }
  }
  if (text) blob = new Blob([blob, enc.encode(text)], { type });
  return blob;
}
