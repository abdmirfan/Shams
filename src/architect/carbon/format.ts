/**
 * Pure formatting of carbon results (no DOM, no i18n import, so tests run in node).
 * Numbers are wrapped in ⁦…⁩ (LRI…PDI) so they stay one left-to-right run in Arabic text; Arabic
 * unit words stay outside the isolate. English source text and user text are isolated too.
 */
import { lifeCycleTotal, type BoqResult, type ModuleValues } from "./compute";
import type { OperationalResult } from "./operational";
import { fill, type KStrings } from "./strings";
import type { CarbonFactor, DeclaredUnit, Module } from "./types";

export const iso = (s: string) => `\u2066${s}\u2069`;
/** Text whose direction is not known (user-typed notes, dataset names): first-strong isolate. */
export const fsi = (s: string) => `\u2068${s}\u2069`;

/** Number with thousands separators and sensible decimals (Western digits in both languages); "–" when missing. */
export function num(x: number | null | undefined, digits?: number): string {
  if (x == null || !Number.isFinite(x)) return "–";
  const a = Math.abs(x);
  const d = digits ?? (a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3);
  return x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** A mass of CO2e: only the number is isolated; the unit word stays in the paragraph's direction (Arabic). */
export const kg = (x: number | null, T: KStrings) => `${iso(num(x))} ${T.unitKg}`;

export function unitText(u: DeclaredUnit, T: KStrings): string {
  const name = T.units[u.kind];
  return u.amount === 1 ? name : `${iso(num(u.amount, u.amount % 1 ? 3 : 0))} ${name}`;
}

/** Embodied modules shown as columns (D has its own column, outside the total). */
export const EMBODIED: Module[] = ["A1-A3", "A4", "C1", "C2", "C3", "C4"];

export interface ResultRow { name: string; area: string; cells: string[]; total: string; d: string }

/** "A1-A3 + C3 + C4": the modules the total column adds up. */
export const summedLabel = (r: BoqResult) => r.summed.join(" + ");

/**
 * One row per bill-of-quantities line, then the total and (with a floor area) the per-floor-m² row.
 * A module with no value is "–"; a value missing some materials is a lower bound, "≥ x".
 */
export function resultRows(r: BoqResult, constructionName: (id: string) => string, T: KStrings): ResultRow[] {
  const inc = new Set(r.incomplete);
  const cell = (v: number | null, lower: boolean) => (v == null ? "–" : iso(`${lower ? "≥ " : ""}${num(v)}`));
  const row = (name: string, area: string, v: ModuleValues, lowerOf: (m: Module) => boolean): ResultRow => {
    const t = r.summed.length ? lifeCycleTotal(v, r.summed) : null;
    return {
      name, area,
      cells: EMBODIED.map((m) => cell(v[m], lowerOf(m))),
      total: cell(t, r.summed.some((m) => lowerOf(m))),
      d: cell(v.D, lowerOf("D")),
    };
  };
  const rows = r.lines.map((l) => row(
    constructionName(l.line.construction),
    iso(`${num(l.line.area, Number.isInteger(l.line.area) ? 0 : 2)} m²`),
    l.total,
    (m) => inc.has(m) && (!!l.carbon.missing[m]?.length || l.total[m] == null),
  ));
  rows.push(row(T.total, "", r.total, (m) => inc.has(m)));
  if (r.perFloorM2) rows.push(row(T.perFloor, "", r.perFloorM2, (m) => inc.has(m)));
  return rows;
}

/** Notes under the table: which modules lack which materials, and which modules no source gives. */
export function coverageNotes(r: BoqResult, materialName: (id: string) => string, T: KStrings): { incomplete: string[]; notDeclared: Module[] } {
  const incomplete = r.incomplete.map((m) => fill(T.incompleteModule, { module: m, names: (r.missing[m] ?? []).map((id) => fsi(materialName(id))).join(T.listSep) }));
  const notDeclared = [...EMBODIED, "D" as Module].filter((m) => r.total[m] == null && !r.incomplete.includes(m));
  return { incomplete, notDeclared };
}

/** One line per distinct material factor in use: value, unit, source label, version, region, attribution. */
export function sourceLines(r: BoqResult, materialName: (id: string) => string, T: KStrings): string[] {
  const seen = new Map<string, CarbonFactor>();
  for (const l of r.lines) for (const p of l.carbon.parts) if (p.factor && !seen.has(p.material)) seen.set(p.material, p.factor);
  return [...seen].map(([id, f]) => fill(T.sourceLine, {
    material: fsi(materialName(id)),
    value: kg(f.values["A1-A3"] ?? null, T) + (f.scenario ? ` (${fsi(f.scenario)})` : ""),
    unit: unitText(f.unit, T),
    label: fsi(f.source.label), version: fsi(f.source.version), region: fsi(f.source.region), attribution: fsi(f.source.attribution),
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
