/**
 * Minimal .xlsx / .csv reader for the carbon data converters (no new dependency:
 * fflate unzips, @xmldom/xmldom parses). Returns every sheet as rows of strings,
 * with the 1-based spreadsheet row number kept so each value stays traceable.
 */
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { DOMParser } from "@xmldom/xmldom";

const xml = (s) => new DOMParser().parseFromString(s, "text/xml");
const els = (node, name) => Array.from(node.getElementsByTagName(name));
const text = (node) => els(node, "t").map((t) => t.textContent ?? "").join("");

/** Column letters ("AB") to a 0-based index. */
export function colIndex(ref) {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** @returns {{ name: string, rows: { row: number, cells: string[] }[] }[]} */
export function readXlsx(bytes) {
  const files = unzipSync(bytes);
  const get = (p) => (files[p] ? strFromU8(files[p]) : null);
  const shared = get("xl/sharedStrings.xml");
  const strings = shared ? els(xml(shared), "si").map(text) : [];
  const wb = xml(get("xl/workbook.xml"));
  const rels = xml(get("xl/_rels/workbook.xml.rels"));
  const target = new Map(els(rels, "Relationship").map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
  return els(wb, "sheet").map((s) => {
    const rid = s.getAttribute("r:id") ?? s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    let path = target.get(rid) ?? "";
    path = path.startsWith("/") ? path.slice(1) : `xl/${path}`;
    const doc = xml(get(path) ?? "<worksheet/>");
    const rows = els(doc, "row").map((r) => {
      const cells = [];
      for (const c of els(r, "c")) {
        const t = c.getAttribute("t");
        const v = els(c, "v")[0]?.textContent ?? "";
        const val = t === "s" ? strings[Number(v)] ?? "" : t === "inlineStr" ? text(c) : v;
        cells[colIndex(c.getAttribute("r") ?? "A")] = val;
      }
      return { row: Number(r.getAttribute("r")), cells: Array.from(cells, (x) => x ?? "") };
    });
    return { name: s.getAttribute("name") ?? "", rows };
  });
}

/** RFC 4180 CSV (quoted fields, doubled quotes, CRLF or LF). */
export function readCsv(textIn) {
  const rows = [];
  let row = [], field = "", q = false, line = 1, start = 1;
  const s = textIn.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === "\"" && s[i + 1] === "\"") { field += "\""; i++; }
      else if (ch === "\"") q = false;
      else { if (ch === "\n") line++; field += ch; }
    } else if (ch === "\"") q = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(field); rows.push({ row: start, cells: row }); row = []; field = ""; line++; start = line;
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push({ row: start, cells: row }); }
  return [{ name: "csv", rows }];
}

export function readTable(path) {
  const bytes = readFileSync(path);
  return /\.csv$/i.test(path) ? readCsv(bytes.toString("utf8")) : readXlsx(new Uint8Array(bytes));
}
