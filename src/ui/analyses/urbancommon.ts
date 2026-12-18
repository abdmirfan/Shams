/**
 * Helpers shared by the two urban panels (Sky view, Solar access): settings
 * validation, small DOM builders, the time slicer that keeps every main-thread
 * slice short (standing rule: a slice over 100 ms is a bug), the legend, and
 * the CSV save.
 */
import * as THREE from "three";
import { paletteCss, type ColorSetName } from "../../analysis";
import { csvParts, type Cell } from "../../export/csv";
import { pickSaveTarget } from "../../export/save";
import { t } from "../../i18n";
import { clear, h } from "../dom";

// ------------------------------------------------------------------ validation

export const num = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
export const oneOf = <V extends string>(v: unknown, list: readonly V[], fallback: V): V => (list.includes(v as V) ? (v as V) : fallback);
export const oneOfNum = <V extends number>(v: unknown, list: readonly V[], fallback: V): V => (list.includes(v as V) ? (v as V) : fallback);
export const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);
export const int = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fallback;

// ------------------------------------------------------------------ time

export const tick = () => new Promise<void>((r) => setTimeout(r, 0));
export const abortErr = () => new DOMException("Run cancelled", "AbortError");

/** Largest main-thread slice allowed between two yields (ms). The standing limit is 100 ms. */
export const SLICE_BUDGET_MS = 25;

/**
 * Keeps main-thread work in short slices: call check() between small units of work; it yields to the
 * event loop once the slice has used its budget, and remembers the longest slice (maxMs) for tests.
 */
export class Slicer {
  private start = performance.now();
  maxMs = 0;
  constructor(private budget = SLICE_BUDGET_MS, private yielder: () => Promise<void> = tick) {}
  async check(signal?: AbortSignal): Promise<void> {
    const el = performance.now() - this.start;
    if (el < this.budget) return;
    this.maxMs = Math.max(this.maxMs, el);
    await this.yielder();
    this.start = performance.now();
    if (signal?.aborted) throw abortErr();
  }
  /** Ends the slice in progress (call when the work is done). */
  finish() {
    this.maxMs = Math.max(this.maxMs, performance.now() - this.start);
    this.start = performance.now();
  }
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const pad2 = (n: number) => String(n).padStart(2, "0");

/** Hour of the year (0 = 1 Jan 00:00 local standard time, fraction = minutes) to "21 Dec 09:15" in the UI language. */
export function hoyLabel(hoy: number): string {
  const day = Math.floor(hoy / 24 + 1e-9);
  let d = day, m = 0;
  while (m < 11 && d >= MONTH_DAYS[m]) d -= MONTH_DAYS[m++];
  const hours = hoy - day * 24;
  let hh = Math.floor(hours + 1e-9), mm = Math.round((hours - hh) * 60);
  if (mm === 60) { hh++; mm = 0; }
  return `${d + 1} ${t().months[m]} ${pad2(hh)}:${pad2(mm)}`;
}

// ------------------------------------------------------------------ DOM

export const fnum = (v: number, d = 0) => (Number.isFinite(v) ? v.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }) : "–");
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function row(k: string, v: string) {
  return h("tr", {}, h("th", {}, k), h("td", {}, h("bdi", { dir: "ltr" }, v)));
}
export function toggle(label: string, value: boolean, set: (v: boolean) => void, disabled: boolean) {
  return h("label", { class: "toggle" },
    h("input", { type: "checkbox", checked: value, disabled, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }),
    label);
}

/** A select; `f` gets the new value, then `after` runs (mark dirty, rerender). */
export function selectEl<V extends string | number>(busy: boolean, value: V, choices: [V, string][], f: (v: V) => void, after: () => void): HTMLElement {
  return h("select", {
    class: "rad-select", disabled: busy,
    onchange: (e: Event) => {
      const raw = (e.target as HTMLSelectElement).value;
      f((typeof value === "number" ? Number(raw) : raw) as V);
      after();
    },
  }, ...choices.map(([v, label]) => h("option", { value: String(v), selected: v === value }, label)));
}

/** A number input; empty = null. The value is clamped to min..max. */
export function numberEl(busy: boolean, value: number | null, o: { min?: number; max?: number; step?: number | string; placeholder?: string }, f: (v: number | null) => void, after: () => void): HTMLElement {
  return h("input", {
    type: "number", class: "num", disabled: busy, value: value == null ? "" : String(value), placeholder: o.placeholder ?? "",
    min: o.min != null ? String(o.min) : undefined, max: o.max != null ? String(o.max) : undefined, step: o.step != null ? String(o.step) : "any",
    onchange: (e: Event) => {
      const raw = (e.target as HTMLInputElement).value;
      const v = raw.trim() === "" ? null : Number(raw);
      f(v != null && Number.isFinite(v) ? Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, v)) : null);
      after();
    },
  });
}

export interface LegendSpec {
  title: string;
  sub: string;
  palette: ColorSetName;
  /** Tick labels, lowest first, evenly spaced from the bottom to the top of the ramp. */
  ticks: string[];
  /** A guideline drawn across the ramp (fraction 0..1 from the bottom) with its explanation under the ramp. */
  mark?: { at: number; label: string };
  /** Swatch row for hidden or grey cells. */
  grey?: string;
  /** A line of text under the ramp (a caveat on the values shown). */
  note?: string;
}

/** Fewest decimals (0-6) that show every tick exactly, so 0, 0.5, 1, 1.5 is not shown as 0, 1, 1, 2. */
export function tickDecimals(ticks: number[]): number {
  for (let d = 0; d < 6; d++) {
    const f = 10 ** d;
    if (ticks.every((v) => Math.abs(Math.round(v * f) / f - v) <= 1e-9 * Math.max(1, Math.abs(v)))) return d;
  }
  return 6;
}

/** Tick labels with the decimals the ticks need. */
export const tickLabels = (ticks: number[]): string[] => {
  const d = tickDecimals(ticks);
  return ticks.map((v) => fnum(v, d));
};

/** Fills a legend element (same look as the other result legends). */
export function drawLegend(el: HTMLElement, s: LegendSpec) {
  clear(el);
  const body = h("div", { class: "legend-body legend-urban", dir: "ltr" },
    h("div", { class: "legend-ramp", style: `background:${paletteCss(s.palette, "to top")}` }),
    h("div", { class: "legend-ticks" }, ...[...s.ticks].reverse().map((v) => h("span", {}, v))),
  );
  if (s.mark) body.append(h("div", { class: "legend-mark", style: `bottom:${(100 * s.mark.at).toFixed(2)}%` }));
  el.append(h("div", { class: "legend-title" }, s.title), h("div", { class: "legend-sub" }, s.sub), body);
  if (s.mark) el.append(h("div", { class: "legend-zero" }, h("span", { class: "swatch legend-mark-swatch" }), s.mark.label));
  if (s.grey) el.append(h("div", { class: "legend-zero" }, h("span", { class: "swatch" }), s.grey));
  if (s.note) el.append(h("div", { class: "legend-sub legend-note" }, s.note));
}

// ------------------------------------------------------------------ files

/** Saves a CSV through the app's save dialog; returns the file label, or null if the user cancelled. */
export async function saveCsv(fileName: string, dialogTitle: string, comments: string[], columns: string[], rows: Iterable<Cell[]>): Promise<string | null> {
  const target = await pickSaveTarget(`${fileName}.csv`, { name: "CSV", ext: "csv" }, dialogTitle);
  if (!target) return null;
  // Batches by cells, not rows, so a wide file (one column per room) still yields every ~50 ms.
  const parts = await csvParts([...comments, `Exported: ${new Date().toISOString()}`], columns, rows, async () => { await tick(); }, Math.max(100, Math.min(5000, Math.floor(150_000 / Math.max(1, columns.length)))));
  await target.write(new Blob(parts as BlobPart[], { type: "text/csv;charset=utf-8" }));
  return target.label;
}

export const rnd = (v: number, d: number): number | "" => (Number.isFinite(v) ? Number(v.toFixed(d)) : "");

// ------------------------------------------------------------------ model

/**
 * The model's ground: the lowest world z of its meshes (the ground of a model drawn on the ground),
 * but never below the ground the import placed at z = 0 (root.userData.groundZ), so a basement does
 * not sink the ground (review IMP-2); 0 for an empty model. Sliced.
 */
export async function modelMinZ(root: THREE.Object3D, slicer: Slicer, signal?: AbortSignal): Promise<number> {
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry?.getAttribute("position")) meshes.push(o as THREE.Mesh); });
  let z = Infinity;
  const box = new THREE.Box3();
  for (const m of meshes) {
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    box.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld);
    if (box.min.z < z) z = box.min.z;
    await slicer.check(signal);
  }
  const g = root.userData?.groundZ;
  if (typeof g === "number" && Number.isFinite(g) && Number.isFinite(z)) return Math.max(z, g);
  return Number.isFinite(z) ? z : 0;
}
