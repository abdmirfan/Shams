/**
 * Wording, table cells, the chart (SVG text) and the hourly CSV of the
 * power-cut study. Pure (no DOM, no i18n import).
 *
 * Isolation rule: a number and any symbol unit (°C, K·h) or sign (≈, <) that
 * belongs to it are wrapped together in ⁦…⁩ (LRI…PDI), so they stay one
 * left-to-right run in Arabic; a unit that is a word of the paragraph's
 * language (h / ساعة) stays outside the isolate. Room names (user text) get a
 * first-strong isolate.
 *
 * Series are window slices (scenario.ts sliceWindow): index 0 = the hour
 * before the window, index o + 1 = window offset o.
 */
import type { RoomMetrics, ThresholdMetrics } from "./metrics";
import { dateOf, type Cut, type StudyWindow } from "./scenario";
import { fill, type PStrings } from "./strings";

export const iso = (s: string) => `⁦${s}⁩`;
export const fsi = (s: string) => `⁨${s}⁩`;

/** "34.2 °C" isolated; "–" when not a number. */
export const tempText = (x: number) => (Number.isFinite(x) ? iso(`${x.toFixed(1)} °C`) : "–");

/** A whole number of hours: the number isolated, the unit word in the paragraph's language. */
export const hoursText = (n: number, T: PStrings) => `${iso(String(n))} ${T.unitH}`;

/** "15 July" / "15 تموز" (the day number isolated). */
export function dateText(doy: number, T: PStrings): string {
  const d = dateOf(doy);
  return `${iso(String(d.day))} ${T.months[d.month - 1]}`;
}

/** "15 July 12:00" for an hour of the year. */
export function hourText(hourOfYear: number, T: PStrings): string {
  return `${dateText(Math.floor(hourOfYear / 24), T)} ${iso(`${String(hourOfYear % 24).padStart(2, "0")}:00`)}`;
}

/**
 * Time to a threshold: "≈ 2.5 h" (rounded down to the half hour: the safe side), "< 0.5 h",
 * "already above", "not reached", or "no AC" for a room that is not air-conditioned.
 */
export function timeText(m: ThresholdMetrics, T: PStrings, noAc = false): string {
  if (noAc) return T.noAc;
  if (m.hoursToCross === null) return T.notReached;
  if (m.alreadyAbove) return T.alreadyAbove;
  const half = Math.floor(m.hoursToCross * 2) / 2;
  return half < 0.5 ? `${iso("< 0.5")} ${T.unitH}` : `${iso(`≈ ${half}`)} ${T.unitH}`;
}

export interface TableRow {
  roomId: string;
  name: string;
  worst: boolean;
  peak: string;
  peakBase: string | null;
  /** Per threshold: hours above, time to it, degree-hours. */
  cells: { hours: string; time: string; dh: string }[];
}

export function tableRows(rooms: RoomMetrics[], base: Map<string, RoomMetrics> | null, worst: number, T: PStrings): TableRow[] {
  return rooms.map((r, i) => ({
    roomId: r.roomId,
    name: r.noAc ? `${fsi(r.name)} (${T.noAcRoom})` : fsi(r.name),
    worst: i === worst,
    peak: tempText(r.peak),
    peakBase: base ? tempText(base.get(r.roomId)?.peak ?? NaN) : null,
    cells: r.byThreshold.map((m) => ({
      hours: hoursText(m.hoursAbove, T),
      time: timeText(m, T, r.noAc),
      dh: iso(`${m.degreeHours.toFixed(1)} ${T.unitKh}`),
    })),
  }));
}

/** Header cells for the thresholds: "Hours > 32 °C" ... */
export function thresholdHeads(thresholds: number[], T: PStrings): { hours: string; time: string; dh: string }[] {
  return thresholds.map((t) => {
    const v = iso(`${t} °C`);
    return { hours: fill(T.colHours, { t: v }), time: fill(T.colTime, { t: v }), dh: fill(T.colDh, { t: v }) };
  });
}

/** Total cut hours. */
export const cutHours = (cuts: Cut[]) => cuts.reduce((s, c) => s + c.to - c.from, 0);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export interface ChartInput {
  window: StudyWindow;
  cuts: Cut[];
  /** Window slices (sliceWindow) of the room, of the baseline (optional) and outdoors. */
  indoor: ArrayLike<number>;
  baseline: ArrayLike<number> | null;
  outdoor: ArrayLike<number>;
  thresholds: number[];
}

/** Colours: power cut (warm), baseline (blue-grey, dashed), outdoors (grey), thresholds (red tones). */
export const CHART_COLOURS = { indoor: "#c0392b", baseline: "#4a6a8a", outdoor: "#8a8a8a", cut: "#f2c48d", threshold: ["#b03a2e", "#7b241c", "#4a0f0a"] };

/**
 * The chart as SVG text, generated here from numbers and escaped strings only. x: hours of the
 * window (day ticks); y: °C. Cut periods are shaded; thresholds are dashed horizontal lines.
 */
export function chartSvg(c: ChartInput, T: PStrings): string {
  const W = 340, H = 200, L = 32, R = 8, top = 8, B = 170;
  const n = c.window.hours;
  const vals: number[] = [...c.thresholds];
  const take = (a: ArrayLike<number> | null) => {
    if (!a) return null;
    const out: number[] = [];
    for (let o = 0; o < n; o++) { const v = a[o + 1]; out.push(v); if (Number.isFinite(v)) vals.push(v); }
    return out;
  };
  const ind = take(c.indoor)!, bas = take(c.baseline), out = take(c.outdoor)!;
  const lo = Math.floor(Math.min(...vals) / 5) * 5, hi = Math.ceil(Math.max(...vals) / 5) * 5;
  const x = (o: number) => L + ((W - L - R) * o) / Math.max(1, n);
  const y = (v: number) => B - ((B - top) * (v - lo)) / (hi - lo || 1);
  const f = (v: number) => v.toFixed(1);
  const parts: string[] = [];
  for (const k of c.cuts) parts.push(`<rect x="${f(x(k.from))}" y="${top}" width="${f(x(k.to) - x(k.from))}" height="${B - top}" fill="${CHART_COLOURS.cut}" opacity="0.5"><title>${esc(T.legCut)}</title></rect>`);
  for (let v = lo; v <= hi; v += 5) parts.push(`<line x1="${L}" x2="${W - R}" y1="${f(y(v))}" y2="${f(y(v))}" stroke="#ccc" stroke-width="0.5"/><text x="${L - 4}" y="${f(y(v) + 3)}" text-anchor="end" font-size="9" fill="#555">${v}</text>`);
  for (let d = 0; d * 24 < n; d++) {
    parts.push(`<line x1="${f(x(d * 24))}" x2="${f(x(d * 24))}" y1="${top}" y2="${B}" stroke="#ddd" stroke-width="0.5"/>`);
    if (n / 24 <= 7 || d % 2 === 0) parts.push(`<text x="${f(x(d * 24 + 12))}" y="${B + 11}" text-anchor="middle" font-size="8" fill="#555">${esc(fill(T.dayTick, { n: d + 1 }))}</text>`);
  }
  c.thresholds.forEach((t, i) => parts.push(`<line x1="${L}" x2="${W - R}" y1="${f(y(t))}" y2="${f(y(t))}" stroke="${CHART_COLOURS.threshold[i % 3]}" stroke-width="1" stroke-dasharray="2 2"><title>${esc(`${T.legThreshold} ${t} °C`)}</title></line>`));
  const line = (a: number[], colour: string, width: number, dash = "") => {
    // Missing values (NaN) break the line.
    const segs: string[][] = [[]];
    a.forEach((v, o) => { if (Number.isFinite(v)) segs[segs.length - 1].push(`${f(x(o + 0.5))},${f(y(v))}`); else if (segs[segs.length - 1].length) segs.push([]); });
    return segs.filter((s) => s.length).map((s) => `<polyline fill="none" stroke="${colour}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ""} points="${s.join(" ")}"/>`).join("");
  };
  parts.push(line(out, CHART_COLOURS.outdoor, 1));
  if (bas) parts.push(line(bas, CHART_COLOURS.baseline, 1.2, "4 3"));
  parts.push(line(ind, CHART_COLOURS.indoor, 1.8));
  parts.push(`<text x="4" y="${top + 6}" font-size="8" fill="#555">°C</text>`);
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(T.chartAlt)}" xmlns="http://www.w3.org/2000/svg" direction="ltr">${parts.join("")}</svg>`;
}

/** A CSV field (quoted when it holds a comma, quote or line break). */
export const csvField = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export interface CsvInput {
  window: StudyWindow;
  cuts: Cut[];
  rooms: { id: string; name: string }[];
  /** Window slices (sliceWindow) by room id. */
  scenario: Map<string, ArrayLike<number>>;
  baseline: Map<string, ArrayLike<number>> | null;
  outdoor: ArrayLike<number>;
  /** Comment lines (each written as "# ..."). */
  comments: string[];
}

/** A header cell that a spreadsheet would read as a formula (= + - @, tab, CR) gets a leading apostrophe. */
export const noFormula = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

/**
 * The hourly series of the window as CSV (English headers, invariant numbers): one row per hour
 * with the date, the hour it covers ("12:00-13:00": each value is that hour's mean), hour of the
 * year, AC availability, outdoor dry-bulb and each room's operative temperature (and its baseline).
 * Room columns carry the room id too, so rooms with the same name stay apart. Built in slices of `slice` rows, yielding between them, so a
 * large model never blocks the UI thread for long.
 */
export async function hourlyCsv(c: CsvInput, slice = 48, yieldFn: () => Promise<void> = () => new Promise((r) => setTimeout(r, 0))): Promise<string> {
  const off = new Uint8Array(c.window.hours);
  for (const k of c.cuts) off.fill(1, k.from, k.to);
  const col = (r: { id: string; name: string }, what: string) => noFormula(`${r.name} [${r.id}] ${what}`);
  const head = ["date", "hour", "hour_of_year", "ac_available", "outdoor_drybulb_C",
    ...c.rooms.map((r) => col(r, "operative_C")), ...(c.baseline ? c.rooms.map((r) => col(r, "operative_C (AC always available)")) : [])];
  const lines: string[] = [...c.comments.map((s) => `# ${s.replace(/[\r\n]+/g, " ")}`), head.map(csvField).join(",")];
  const v = (a: ArrayLike<number> | undefined, o: number) => (a && Number.isFinite(a[o + 1]) ? (+a[o + 1]).toFixed(2) : "");
  const hh = (n: number) => `${String(n).padStart(2, "0")}:00`;
  for (let o = 0; o < c.window.hours; o++) {
    if (o && o % slice === 0) await yieldFn();
    const i = c.window.start + o;
    const d = dateOf(Math.floor(i / 24));
    const row = [`${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`, `${hh(i % 24)}-${hh((i % 24) + 1)}`, String(i), off[o] ? "0" : "1", v(c.outdoor, o),
      ...c.rooms.map((r) => v(c.scenario.get(r.id), o)), ...(c.baseline ? c.rooms.map((r) => v(c.baseline!.get(r.id), o)) : [])];
    lines.push(row.join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
