/**
 * Pure helpers of verify-pdf.mjs (tested in test/architect-codepacks-verify.test.ts): page text
 * layout from pdf.js text items, the pack rows that cite a document, where a row's number appears
 * in the page text, the side-by-side view, and promotion of rows to "verified".
 */
import { basename } from "node:path";

/**
 * pdf.js text items → layout text: items on the same baseline (within tol pt) form one line, top to
 * bottom; each item starts at the column of its x position (charWidth pt per column), so table
 * columns stay aligned as in `pdftotext -layout`.
 */
export function layoutText(items, { tol = 2, charWidth = 4.5 } = {}) {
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
  const minX = Math.min(...cells.map((c) => c.x), Infinity);
  return lines.map((l) => {
    let out = "";
    for (const c of l.cells.sort((a, b) => a.x - b.x)) {
      const col = Math.max(0, Math.round((c.x - (Number.isFinite(minX) ? minX : 0)) / charWidth));
      out += (out.length < col ? " ".repeat(col - out.length) : out.length ? " " : "") + c.s;
    }
    return out;
  }).join("\n");
}

const norm = (s) => decodeURIComponent(String(s)).toLowerCase();

/** Rows of all packs whose source is this PDF: same file name as the source URL, or `match` in its URL or title. */
export function rowsCiting(packs, pdfPath, match) {
  const file = norm(basename(pdfPath));
  const out = [];
  for (const { pack, file: packFile } of packs) {
    for (const r of pack.requirements) {
      const url = norm(r.source.url);
      const hit = match ? url.includes(norm(match)) || norm(r.source.title).includes(norm(match)) : norm(basename(url.split("?")[0])) === file;
      if (hit) out.push({ packId: pack.id, packFile, row: r });
    }
  }
  return out;
}

/** Number spellings to look for (0.3 also as 0.30 and ,3; 20 as 20 %). */
export function numberForms(v) {
  if (typeof v !== "number") return [];
  const s = String(v);
  const forms = new Set([s, s.replace(".", ",")]);
  if (/\.\d$/.test(s)) { forms.add(`${s}0`); forms.add(`${s}0`.replace(".", ",")); }
  return [...forms];
}

/** 1-based line numbers of the page text where the row's limit (or candidate) appears as a whole number token. */
export function findValue(text, v) {
  const lines = text.split("\n");
  const hits = [];
  for (const f of numberForms(v)) {
    const re = new RegExp(`(^|[^0-9.,])${f.replace(/[.,]/g, (c) => `\\${c}`)}(?![0-9])`);
    lines.forEach((l, i) => { if (re.test(l)) hits.push(i + 1); });
  }
  return [...new Set(hits)].sort((a, b) => a - b);
}

export function describeRow(x, text) {
  const r = x.row;
  const v = r.limit ?? r.candidate?.value ?? null;
  const cmp = r.comparison === "max" ? "≤" : r.comparison === "min" ? "≥" : "";
  const lines = [
    `[${x.packId}] ${r.id}`,
    `  status: ${r.status}`,
    `  ${r.label.en}`,
    `  ${r.code}, ${r.edition}, ${r.clause}`,
    `  cited page: ${r.source.page ?? "(none)"}`,
    `  value: ${r.limit != null ? `${cmp} ${r.limit} ${r.unit}`.trim() : r.candidate ? `candidate ${r.candidate.value ?? "—"}` : "(none)"}`,
  ];
  if (v != null) { const h = findValue(text, v); lines.push(`  on this page: ${h.length ? `line ${h.join(", ")}` : "NOT FOUND"}`); }
  return lines;
}

/** Two columns: page text (left, numbered) and the rows (right). */
export function sideBySide(text, rowLines, width = 96) {
  const left = text.split("\n").map((l, i) => `${String(i + 1).padStart(3)} ${l}`);
  const n = Math.max(left.length, rowLines.length);
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (left[i] ?? "").slice(0, width).padEnd(width);
    out.push(`${a} │ ${rowLines[i] ?? ""}`.trimEnd());
  }
  return out.join("\n");
}

/**
 * Marks rows verified against this PDF. `set` gives a limit for rows that had none (not transcribed:
 * the candidate is dropped). Returns the changed pack objects; throws on an unknown id or a row
 * that would have no limit.
 */
export function promote(packs, ids, { by, date, file, sha256, page, set = {} }) {
  if (!by) throw new Error("--by \"<your name>\" is required to promote rows");
  const changed = new Set();
  for (const id of ids) {
    const hit = packs.flatMap((p) => p.pack.requirements.map((r) => ({ p, r }))).find((x) => x.r.id === id);
    if (!hit) throw new Error(`no row ${id}`);
    const { p, r } = hit;
    if (id in set) { r.limit = set[id]; delete r.candidate; }
    if (r.comparison !== "info" && typeof r.limit !== "number") throw new Error(`${id} has no limit: give one with --set ${id}=<value>`);
    r.status = "verified";
    r.verifiedBy = `${by}, ${date}: checked against ${file} (sha256 ${sha256.slice(0, 16)}…), page ${page}, with tools/codepacks/verify-pdf.mjs`;
    if (!r.source.page) r.source.page = `p. ${page}`;
    changed.add(p);
  }
  return [...changed];
}
