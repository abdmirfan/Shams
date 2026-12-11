#!/usr/bin/env node
/**
 * Converts Tables ES.1, ES.2 and ES.3 of the 2025 CLF North American Material Baselines
 * report (CC BY-SA 4.0), as dumped by clf-pdf-dump.mjs, into
 * data/carbon/clf-baselines/clf-baselines.json. Nothing is typed by hand: every value comes
 * from the dump, with its table and printed page.
 *
 *   node tools/carbon/clf-pdf-convert.mjs [data/carbon/clf-baselines/source/clf-2025-pages.txt] [--out <path>]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LICENCE, num, parseDeclaredUnit } from "./clf-convert.mjs";

export const REPORT = {
  title: "2025 CLF North American Material Baselines Report",
  citation: "Waldman, B., Habchi, R. and Palmeri, J. (2025). 2025 CLF North American Material Baselines Report. Carbon Leadership Forum. https://doi.org/10.6084/m9.figshare.30979495.v1",
  doi: "10.6084/m9.figshare.30979495.v1",
  sourcePage: "https://carbonleadershipforum.org/2025-clf-north-american-material-baselines/",
};
export const CHANGES = "Changes by Noor: values of Tables ES.1, ES.2 and ES.3 read from the report PDF's text; rows without a numeric baseline (\"--\" or \"See …\") left out; ready-mixed concrete grid cells turned into one entry per region and strength; declared unit parsed into kind and amount; per-kg value computed where the declared unit is a mass. Values otherwise unmodified.";

export const ES1_CATEGORIES = ["Cement and concrete", "Masonry", "Steel", "Aluminum", "Wood", "Insulation", "Fire and smoke protection", "Cladding and roofing", "Openings", "Finishes", "Asphalt"];

/** "x=12.3:text | x=45.6:more" → [{x, s}] */
export function parseLine(line) {
  return line.split(" | ").map((c) => { const m = /^x=(-?\d+(?:\.\d+)?):(.*)$/.exec(c); return m ? { x: Number(m[1]), s: m[2] } : null; }).filter(Boolean);
}

export function splitPages(text) {
  const pages = new Map();
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const m = /^=== page (\d+) ===$/.exec(line);
    if (m) { cur = Number(m[1]); pages.set(cur, []); continue; }
    if (cur != null && line.trim()) pages.get(cur).push(parseLine(line));
  }
  return pages;
}

const slug = (s) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
const isFooter = (cells) => cells.some((c) => /CLF North American Material Baselines/.test(c.s)) && cells.some((c) => /Carbon Leadership Forum/.test(c.s));
const isHeader = (cells) => cells.some((c) => /^(Baseline GWP|\(kg CO|Product Type)$/.test(c.s));
const superscript = (cells) => cells.length === 1 && /^[23]$/.test(cells[0].s) && cells[0].x > 230 && cells[0].x < 275 ? cells[0].s : null;

/** Table ES.1 rows: Product type (x≈47), value (x 160–215), declared unit (x 220–275), method (x 280–320), notes (x≈323). */
export function parseEs1(pages, pdfPages) {
  const rows = [];
  let category = "", pendingSup = null, cur = null, started = false;
  for (const p of pdfPages) {
    for (const cells of pages.get(p) ?? []) {
      if (!started) { if (cells.some((c) => /^Table ES\.1\./.test(c.s))) started = true; continue; }
      if (isFooter(cells) || isHeader(cells)) continue;
      const sup = superscript(cells);
      if (sup) { pendingSup = sup; continue; }
      const first = cells[0];
      if (cells.length === 1 && Math.abs(first.x - 47.2) < 2 && ES1_CATEGORIES.includes(first.s)) { category = first.s; cur = null; continue; }
      const val = cells.filter((c) => c.x >= 160 && c.x < 216);
      if (Math.abs(first.x - 47.2) < 2 && val.length) {
        // The superscript (m2, m3, ft2) belongs to the first unit cell: "1 m" "@RSI-1" + "2" → "1 m2 @RSI-1".
        const unit = cells.filter((c) => c.x >= 216 && c.x < 278).map((c, i) => (i === 0 && pendingSup ? c.s + pendingSup : c.s)).join(" ").trim();
        const method = cells.filter((c) => c.x >= 278 && c.x < 320).map((c) => c.s).join("").trim();
        const notes = cells.filter((c) => c.x >= 320).map((c) => c.s).join(" ").trim();
        cur = { category, name: cells.filter((c) => c.x < 160).map((c) => c.s).join(" "), value: val.map((c) => c.s).join(" ").trim(), unit, method, notes, pdfPage: p };
        rows.push(cur);
        pendingSup = null;
        continue;
      }
      if (cur) {
        for (const c of cells) {
          if (c.x < 160) cur.name += " " + c.s;
          else if (c.x >= 320) cur.notes += " " + c.s;
        }
      }
    }
  }
  const tidy = (t) => t.replace(/\s+/g, " ").replace(/(\w)- (\w)/g, "$1-$2").trim();
  return rows.map((r) => ({ ...r, name: tidy(r.name), notes: tidy(r.notes) }));
}

/** Grid tables (ES.2, ES.3): column headers on one line, one row per region (and AEA sub-row). */
export function parseGrid(lines, headerRe, unitRe) {
  const hdr = lines.find((cells) => cells.length >= 8 && cells.every((c) => headerRe.test(c.s)));
  const units = lines.find((cells) => cells.length >= 8 && cells.every((c) => unitRe.test(c.s)));
  if (!hdr || !units) throw new Error("grid header not found");
  const cols = hdr.map((c, i) => ({ x: c.x, label: `${c.s} ${units[i]?.s ?? ""}`.trim() }));
  const startY = lines.indexOf(units) + 1;
  const out = [];
  let region = "";
  for (const cells of lines.slice(startY)) {
    if (!cells.some((c) => /^(\d+|-)$/.test(c.s) && c.x > 110)) { if (out.length) break; else continue; }
    const labels = cells.filter((c) => c.x < 170 && !/^(\d+|-)$/.test(c.s));
    if (labels.length && labels[0].x < 60) region = labels[0].s;
    const sub = labels.find((c) => c.x >= 100)?.s ?? "";
    const byCol = new Map();
    for (const c of cells) {
      if (!/^(\d+|-)$/.test(c.s) || c.x < 110) continue;
      let best = 0;
      for (let i = 1; i < cols.length; i++) if (Math.abs(cols[i].x - c.x) < Math.abs(cols[best].x - c.x)) best = i;
      if (Math.abs(cols[best].x - c.x) > 12) throw new Error(`cell ${c.s} at x=${c.x} is far from every column`);
      byCol.set(best, [...(byCol.get(best) ?? []), c.s]);
    }
    for (const [i, vals] of byCol) {
      const nums = vals.filter((v) => v !== "-");
      if (nums.length > 1) throw new Error(`two values in one cell: ${region} ${cols[i].label}`);
      if (nums.length === 1) out.push({ region, sub, column: cols[i].label, value: nums[0] });
    }
  }
  return out;
}

export function convertPdfDump(text) {
  const shaLine = /^# CLF PDF dump: sha256 ([0-9a-f]{64}), (\d+) pages, bytes (\d+)/m.exec(text);
  const pages = splitPages(text);
  const entries = [], ids = new Set();
  const add = (e) => { let id = e.id; for (let k = 2; ids.has(id); k++) id = `${e.id}-${k}`; ids.add(id); entries.push({ ...e, id }); };

  for (const r of parseEs1(pages, [8, 9, 10, 11, 12, 13, 14, 15, 16])) {
    const gwp = num(r.value);
    if (gwp == null) continue; // "- -" (no baseline) or "See …"
    const declaredUnit = r.unit;
    const unit = parseDeclaredUnit(declaredUnit);
    const kgPerUnit = unit?.kind === "kg" ? unit.amount : null;
    add({
      id: slug(`${r.category} ${r.name}`), category: r.category, productType: r.name, description: r.method ? `Baseline method: ${r.method}` : "",
      geography: "North America", gwpA1A3: gwp, declaredUnit, unit, kgPerUnit, gwpPerKg: kgPerUnit ? gwp / kgPerUnit : null,
      notes: r.notes, source: { table: "Table ES.1", page: r.pdfPage - 1 },
    });
  }
  const m3 = parseDeclaredUnit("1 m3");
  for (const g of parseGrid(pages.get(17), /^\d{4,5}$/, /^psi( LW)?$/)) {
    const lw = /LW/.test(g.column);
    add({
      id: slug(`ready-mixed concrete usa ${g.region} ${g.column}`), category: "Ready-mixed concrete (USA)", productType: `Ready-mixed concrete, ${g.column.replace(/ LW$/, "")}${lw ? ", lightweight" : ""}, ${g.region}`,
      description: "", geography: g.region === "National" ? "USA" : `USA, ${g.region}`, gwpA1A3: num(g.value), declaredUnit: "1 m3", unit: m3, kgPerUnit: null, gwpPerKg: null,
      notes: "", source: { table: "Table ES.2", page: 16 },
    });
  }
  for (const g of parseGrid(pages.get(18), /^\d{2}$/, /^MPa$/)) {
    add({
      id: slug(`ready-mixed concrete canada ${g.region} ${g.sub} ${g.column}`), category: "Ready-mixed concrete (Canada)", productType: `Ready-mixed concrete, ${g.column}, ${g.sub}, ${g.region}`,
      description: "", geography: `Canada, ${g.region}`, gwpA1A3: num(g.value), declaredUnit: "1 m3", unit: m3, kgPerUnit: null, gwpPerKg: null,
      notes: "", source: { table: "Table ES.3", page: 17 },
    });
  }
  return {
    dataset: "CLF North American Material Baselines",
    publisher: "Carbon Leadership Forum",
    version: "2025",
    revision: "2025 report, v1",
    status: "converted",
    sourcePage: REPORT.sourcePage,
    input: { file: "2025 CLF North American Material Baselines Report (PDF)", doi: REPORT.doi, sha256: shaLine?.[1] ?? null, pdfPages: shaLine ? Number(shaLine[2]) : null, bytes: shaLine ? Number(shaLine[3]) : null, tables: ["ES.1", "ES.2", "ES.3"] },
    scope: "A1-A3 (cradle to gate), GWP in kgCO2e per declared unit, North American industry and product averages",
    licence: LICENCE,
    attribution: `Data: ${REPORT.citation}, licensed under CC BY-SA 4.0 (${LICENCE.url}). ${CHANGES} This data file is distributed under CC BY-SA 4.0.`,
    changes: CHANGES,
    entries,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const here = dirname(fileURLToPath(import.meta.url));
  const args = process.argv.slice(2);
  const file = args[0] && !args[0].startsWith("--") ? args[0] : join(here, "../../data/carbon/clf-baselines/source/clf-2025-pages.txt");
  const oi = args.indexOf("--out");
  const out = oi >= 0 ? args[oi + 1] : join(here, "../../data/carbon/clf-baselines/clf-baselines.json");
  const doc = convertPdfDump(readFileSync(file, "utf8"));
  writeFileSync(out, JSON.stringify(doc, null, 1) + "\n");
  console.log(`${doc.entries.length} entries → ${out} (${doc.entries.filter((e) => !e.unit).length} with a declared unit Noor cannot use without the user)`);
}
