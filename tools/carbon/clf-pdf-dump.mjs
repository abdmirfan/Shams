#!/usr/bin/env node
/**
 * Dumps the text of chosen pages of the CLF North American Material Baselines report PDF
 * (CC BY-SA 4.0) with x positions, so the baseline tables can be converted to data
 * without retyping anything. Run on the machine that has the PDF:
 *
 *   npm i --no-save pdfjs-dist@4.10.38
 *   node tools/carbon/clf-pdf-dump.mjs "<report>.pdf" --pages 8-18,36,50,52,67,68,70,76,81,83,85,91,93,97,103,117,121,146,154,163,177 --out clf-pages.txt
 *
 * Output: for each page, "=== page N ===", then one line per text line (top to bottom):
 * cells joined by " | " as "x=<pt>:<text>". The file's SHA-256 and page count head the output.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

function parsePages(spec, max) {
  const out = new Set();
  for (const part of String(spec).split(",")) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!m) throw new Error(`bad --pages part: ${part}`);
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
    for (let p = a; p <= b; p++) if (p >= 1 && p <= max) out.add(p);
  }
  return [...out].sort((x, y) => x - y);
}

/** Groups pdf.js text items into lines (same baseline within tol points), cells sorted by x. */
export function toLines(items, tol = 2) {
  const cells = items
    .filter((it) => typeof it.str === "string" && it.str.trim() !== "")
    .map((it) => ({ x: it.transform[4], y: it.transform[5], s: it.str.replace(/\s+/g, " ").trim() }));
  cells.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const c of cells) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - c.y) <= tol) last.cells.push(c);
    else lines.push({ y: c.y, cells: [c] });
  }
  return lines.map((l) => ({ y: l.y, cells: l.cells.sort((a, b) => a.x - b.x) }));
}

export function formatLines(lines) {
  return lines.map((l) => l.cells.map((c) => `x=${c.x.toFixed(1)}:${c.s}`).join(" | ")).join("\n");
}

async function main(argv) {
  const file = argv[0];
  const opt = (k) => { const i = argv.indexOf(k); return i > 0 ? argv[i + 1] : undefined; };
  if (!file) { console.error("usage: clf-pdf-dump.mjs <pdf> --pages <list> [--out <file>]"); process.exit(2); }
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const bytes = readFileSync(file);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const doc = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true }).promise;
  const pages = parsePages(opt("--pages") ?? `1-${doc.numPages}`, doc.numPages);
  const parts = [`# CLF PDF dump: sha256 ${sha}, ${doc.numPages} pages, bytes ${bytes.length}`];
  for (const p of pages) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    parts.push(`=== page ${p} ===`, formatLines(toLines(tc.items)));
  }
  const text = parts.join("\n") + "\n";
  const out = opt("--out");
  if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, text); console.log(`wrote ${out}: ${pages.length} pages, sha256 ${sha}`); }
  else process.stdout.write(text);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("clf-pdf-dump.mjs")) {
  main(process.argv.slice(2)).catch((e) => { console.error(e); process.exit(1); });
}
