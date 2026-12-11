#!/usr/bin/env node
/**
 * Converts the CLF North American Material Baselines spreadsheet (CC BY-SA 4.0) into
 * data/carbon/clf-baselines/clf-baselines.json, the separately licensed data file Noor bundles.
 *
 *   node tools/carbon/clf-convert.mjs <CLF spreadsheet .xlsx or .csv> \
 *     --version "v2026" --revision 2026-07-20 [--sheet "<name>"] [--out <path>]
 *
 * Get the spreadsheet from the official page (Table of Values, 2026 dataset):
 *   https://carbonleadershipforum.org/clf-north-american-material-baselines/
 *
 * Nothing is invented: each entry is one spreadsheet row, with its sheet name and row number,
 * the GWP value and the declared unit exactly as written. The only changes (listed in the
 * file's "changes" field, as CC BY-SA requires) are: selection of rows that have a numeric
 * baseline GWP; parsing of the declared unit into a kind and amount; kg per declared unit
 * where the row gives a density or mass; and a per-kg value computed from those two.
 * Rows whose unit cannot be parsed keep unit: null (Noor will not use them without the user).
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readTable } from "./xlsx.mjs";

export const LICENCE = {
  name: "Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)",
  url: "https://creativecommons.org/licenses/by-sa/4.0/",
};
export const SOURCE_PAGE = "https://carbonleadershipforum.org/clf-north-american-material-baselines/";
export const CHANGES = "Changes by Noor: rows without a numeric baseline GWP left out; declared unit parsed into kind and amount; kg per declared unit taken from the row's density/mass where given; GWP per kg computed from those two. Values otherwise unmodified.";

const FT2 = 0.09290304; // m² per ft² (exact)
const FT3 = 0.028316846592; // m³ per ft³ (exact)

/** "1 m3", "1 metric ton", "1000 kg", "1 m2 @ RSI-1", "1,000 sq ft" → { kind, amount, raw } or null. */
export function parseDeclaredUnit(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const t = s.toLowerCase().replace(/,/g, "").replace(/²/g, "2").replace(/³/g, "3").replace(/\s+/g, " ");
  const m = /^(\d+(?:\.\d+)?)?\s*(.*)$/.exec(t);
  const n = m && m[1] ? Number(m[1]) : 1;
  const u = (m ? m[2] : t).trim();
  if (/rsi ?-? ?1|rsi=1|@ ?rsi/.test(u) && /m2|sq ?m|square met/.test(u)) return { kind: "m2RSI", amount: n, raw: s };
  if (/^(metric )?tonnes?$|^metric tons?$|^t$/.test(u)) return { kind: "kg", amount: n * 1000, raw: s };
  if (/^kg$|^kilograms?$/.test(u)) return { kind: "kg", amount: n, raw: s };
  if (/^m3$|^cubic met(er|re)s?$|^cu ?m$/.test(u)) return { kind: "m3", amount: n, raw: s };
  if (/^(ft3|cu ?ft|cubic f(oo|ee)t)$/.test(u)) return { kind: "m3", amount: n * FT3, raw: s };
  if (/^m2$|^sq ?m$|^square met(er|re)s?$/.test(u)) return { kind: "m2", amount: n, raw: s };
  if (/^(ft2|sq ?ft|square f(oo|ee)t)$/.test(u)) return { kind: "m2", amount: n * FT2, raw: s };
  return null;
}

/** "1,234.5" → 1234.5; anything else → null. */
export function num(x) {
  const s = String(x ?? "").trim().replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(s)) return null;
  return Number(s);
}

const slug = (s) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

const COLS = {
  category: [/^\s*(material )?category\s*$/i],
  productType: [/product ?type/i, /^\s*product\s*$/i],
  description: [/description/i],
  geography: [/geograph/i, /region/i],
  // The bare /gwp/ fallback must not pick a target, percentile, reduction or share column (review).
  gwp: [/baseline.*(gwp|co2)/i, /(gwp|co2).*baseline/i, /^(?!.*(target|percentile|reduction|achievable|%|\bp\d{1,2}\b|min|max)).*gwp/i],
  unit: [/^\s*declared ?unit\s*$/i, /^\s*declared ?unit/i, /^(?!.*(gwp|co2)).*declared ?unit/i],
  // Metric densities only: an imperial (lb/ft³, pcf) density column would give a wrong kg per unit.
  density: [/^(?!.*(lb|pcf|ft)).*density/i, /kg\s*(per|\/)\s*declared/i, /mass per/i],
  notes: [/version/i, /note/i],
};

/** Finds the header row (within the first 40 rows) and the column of each field. */
export function findColumns(rows) {
  for (const r of rows.slice(0, 40)) {
    const cells = r.cells.map((c) => String(c ?? ""));
    const taken = new Set();
    const pick = (res) => {
      for (const re of res) { const i = cells.findIndex((c, j) => !taken.has(j) && re.test(c)); if (i >= 0) { taken.add(i); return i; } }
      return -1;
    };
    const unit = pick(COLS.unit), gwp = pick(COLS.gwp);
    if (unit >= 0 && gwp >= 0) {
      const cols = { unit, gwp };
      for (const k of ["category", "productType", "description", "geography", "density", "notes"]) cols[k] = pick(COLS[k]);
      return { headerRow: r.row, cols, headers: cells };
    }
  }
  return null;
}

/**
 * @param sheets  output of readTable
 * @param meta    { version, revision, file, sha256, sheet? }
 */
export function convertClf(sheets, meta) {
  const sheet = meta.sheet ? sheets.find((s) => s.name === meta.sheet) : sheets.find((s) => findColumns(s.rows));
  if (!sheet) throw new Error("no sheet with a 'Declared unit' and a GWP column found");
  const found = findColumns(sheet.rows);
  if (!found) throw new Error(`sheet ${sheet.name}: header row not found`);
  const { cols, headerRow, headers } = found;
  const cell = (r, i) => (i >= 0 ? String(r.cells[i] ?? "").trim() : "");
  const entries = [];
  const ids = new Set();
  let lastCategory = "";
  for (const r of sheet.rows) {
    if (r.row <= headerRow) continue;
    const gwp = num(cell(r, cols.gwp));
    const category = cell(r, cols.category) || lastCategory; // merged category cells carry down
    if (cell(r, cols.category)) lastCategory = cell(r, cols.category);
    if (gwp == null) continue;
    const productType = cell(r, cols.productType);
    const unitRaw = cell(r, cols.unit);
    const unit = parseDeclaredUnit(unitRaw);
    const density = num(cell(r, cols.density));
    let kgPerUnit = null;
    if (unit?.kind === "kg") kgPerUnit = unit.amount;
    else if (unit?.kind === "m3" && density != null) kgPerUnit = density * unit.amount;
    const geography = cell(r, cols.geography);
    let id = slug([category, productType, geography].filter(Boolean).join(" ")) || `row-${r.row}`;
    if (ids.has(id)) id = `${id}-r${r.row}`;
    ids.add(id);
    entries.push({
      id, category, productType,
      description: cell(r, cols.description),
      geography: geography || "North America",
      gwpA1A3: gwp,
      declaredUnit: unitRaw,
      unit,
      kgPerUnit,
      gwpPerKg: kgPerUnit ? gwp / kgPerUnit : null,
      notes: cell(r, cols.notes),
      source: { table: sheet.name, row: r.row },
    });
  }
  return {
    dataset: "CLF North American Material Baselines",
    publisher: "Carbon Leadership Forum",
    version: meta.version,
    revision: meta.revision,
    status: "converted",
    sourcePage: SOURCE_PAGE,
    input: { file: meta.file, sha256: meta.sha256, sheet: sheet.name, headerRow, columns: Object.fromEntries(Object.entries(cols).map(([k, i]) => [k, i >= 0 ? headers[i] : null])) },
    scope: "A1-A3 (cradle to gate), GWP in kgCO2e per declared unit, North American industry averages",
    licence: LICENCE,
    attribution: `Data: Carbon Leadership Forum, ${meta.version} CLF North American Material Baselines (Waldman, B., Habchi, R. and Palmeri, J.), ${SOURCE_PAGE}, licensed under CC BY-SA 4.0 (${LICENCE.url}). ${CHANGES} This data file is distributed under CC BY-SA 4.0.`,
    changes: CHANGES,
    entries,
  };
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2];
  if (!file || file.startsWith("--")) {
    console.error("usage: clf-convert.mjs <spreadsheet.xlsx|.csv> --version v2026 --revision 2026-07-20 [--sheet name] [--out path]");
    process.exit(2);
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const out = arg("--out") ?? join(here, "../../data/carbon/clf-baselines/clf-baselines.json");
  const bytes = readFileSync(file);
  const doc = convertClf(readTable(file), {
    version: arg("--version") ?? "unknown", revision: arg("--revision") ?? "unknown",
    file: basename(file), sha256: createHash("sha256").update(bytes).digest("hex"), sheet: arg("--sheet"),
  });
  writeFileSync(out, JSON.stringify(doc, null, 1) + "\n");
  const noUnit = doc.entries.filter((e) => !e.unit).length;
  console.log(`${doc.entries.length} rows → ${out} (${noUnit} with a declared unit Noor cannot use without the user)`);
}
