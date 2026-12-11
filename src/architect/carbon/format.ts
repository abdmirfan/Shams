/**
 * Pure formatting of carbon results (no DOM, no i18n import, so tests run in node).
 * Numbers with units are wrapped in ⁦…⁩ so they stay one left-to-right run in Arabic text.
 */
import type { BoqResult } from "./compute";
import type { OperationalResult } from "./operational";
import { fill, type KStrings } from "./strings";
import type { CarbonFactor, DeclaredUnit, Module } from "./types";

export const iso = (s: string) => `⁦${s}⁩`;

/** Number with thousands separators and sensible decimals (Western digits in both languages). */
export function num(x: number, digits?: number): string {
  if (!Number.isFinite(x)) return "–";
  const a = Math.abs(x);
  const d = digits ?? (a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3);
  return x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export const kg = (x: number, T: KStrings) => iso(`${num(x)} ${T.unitKg}`);

export function unitText(u: DeclaredUnit, T: KStrings): string {
  const name = T.units[u.kind];
  return u.amount === 1 ? name : `${num(u.amount, u.amount % 1 ? 3 : 0)} ${name}`;
}

export const EMBODIED: Module[] = ["A1-A3", "A4", "C3", "C4"];

export interface ResultRow { name: string; area: string; cells: string[]; total: string; d: string }

/** One row per bill-of-quantities line, then the total and (with a floor area) the per-floor-m² row. */
export function resultRows(r: BoqResult, constructionName: (id: string) => string, T: KStrings): ResultRow[] {
  const sumAC = (v: Record<Module, number>) => EMBODIED.reduce((s, m) => s + v[m], 0);
  const rows = r.lines.map((l): ResultRow => ({
    name: constructionName(l.line.construction),
    area: iso(`${num(l.line.area, Number.isInteger(l.line.area) ? 0 : 2)} m²`),
    cells: EMBODIED.map((m) => iso(num(l.total[m]))),
    total: iso(num(sumAC(l.total))),
    d: iso(num(l.total.D)),
  }));
  rows.push({ name: T.total, area: "", cells: EMBODIED.map((m) => iso(num(r.total[m]))), total: iso(num(sumAC(r.total))), d: iso(num(r.total.D)) });
  if (r.perFloorM2) rows.push({ name: T.perFloor, area: "", cells: EMBODIED.map((m) => iso(num(r.perFloorM2![m]))), total: iso(num(sumAC(r.perFloorM2))), d: iso(num(r.perFloorM2.D)) });
  return rows;
}

/** One line per distinct material factor in use: value, unit, source label, version, region, attribution. */
export function sourceLines(r: BoqResult, materialName: (id: string) => string, T: KStrings): string[] {
  const seen = new Map<string, CarbonFactor>();
  for (const l of r.lines) for (const p of l.carbon.parts) if (p.factor && !seen.has(p.material)) seen.set(p.material, p.factor);
  return [...seen].map(([id, f]) => fill(T.sourceLine, {
    material: materialName(id),
    value: iso(`${num(f.values["A1-A3"] ?? NaN)} ${T.unitKg}`) + (f.scenario ? ` (${f.scenario})` : ""),
    unit: unitText(f.unit, T),
    label: f.source.label, version: f.source.version, region: f.source.region, attribution: f.source.attribution,
  }));
}

/** Materials of the bill of quantities with no usable factor (each listed once). */
export function missingMaterials(r: BoqResult): string[] {
  const out = new Set<string>();
  for (const l of r.lines) for (const p of l.carbon.parts) if (!p.factor || p.quantity == null) out.add(p.material);
  return [...out];
}

export interface OpRow { label: string; perYear: string; study: string }

export function opRows(r: OperationalResult, share: number, T: KStrings): OpRow[] {
  const pct = iso(`${num(share * 100, 0)} %`);
  return [
    { label: T.scenGrid, perYear: kg(r.perYear.grid, T), study: kg(r.overStudy.grid, T) },
    { label: T.scenGen, perYear: kg(r.perYear.generator, T), study: kg(r.overStudy.generator, T) },
    { label: fill(T.scenMix, { pct }), perYear: kg(r.perYear.mix, T), study: kg(r.overStudy.mix, T) },
  ];
}
