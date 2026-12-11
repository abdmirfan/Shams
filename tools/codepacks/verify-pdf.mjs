#!/usr/bin/env node
/**
 * Checks code-pack rows against the official PDF itself (DESIGN.md §2), on a machine that has the PDF.
 *
 *   npm i --no-save pdfjs-dist@4.10.38          # once; brings @napi-rs/canvas for the PNG
 *   node tools/codepacks/verify-pdf.mjs <file.pdf> --page 24 [--match <url or title part>] [--out dir]
 *        [--stacked] [--promote id1,id2 --by "Name" [--set id=value,...]]
 *
 * It prints the PDF's SHA-256, dumps the page's text with its layout (pdf.js; `pdftotext -layout`
 * when pdf.js is not installed), renders the page to <out>/<file>-p<page>.png (150 dpi; pdf.js +
 * @napi-rs/canvas, else `pdftoppm`), and shows, beside the text, every pack row that cites this
 * document (same file name as the row's source URL, or --match), with the lines where its value
 * appears. Read the PNG: tables drawn as images have no text.
 *
 * --promote marks the named rows "verified" in data/codepacks/*.json, with verifiedBy naming you,
 * the date, the file's checksum and the page. --set id=value first gives a limit to a row that had
 * none (e.g. an Iraqi row read from the printed table). Then run the tests (they validate the packs).
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describeRow, layoutText, promote, rowsCiting, sideBySide } from "./verify-lib.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DATA = join(ROOT, "data", "codepacks");

function args(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--stacked") o.stacked = true;
    else if (a.startsWith("--")) o[a.slice(2)] = argv[++i];
    else o._.push(a);
  }
  return o;
}

function loadPacks() {
  const out = [];
  for (const d of readdirSync(DATA)) {
    const dir = join(DATA, d);
    for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith(".json")) : []) {
      out.push({ file: join(dir, f), pack: JSON.parse(readFileSync(join(dir, f), "utf8")) });
    }
  }
  return out;
}

async function pdfjs() {
  try {
    const req = createRequire(join(ROOT, "package.json"));
    return await import(pathToFileURL(req.resolve("pdfjs-dist/legacy/build/pdf.mjs")).href);
  } catch { return null; }
}

const has = (cmd) => { try { execFileSync(cmd, ["-v"], { stdio: "ignore" }); return true; } catch (e) { return e.code !== "ENOENT"; } };

async function pageText(pdf, bytes, page, lib) {
  if (lib) {
    // Without the standard font data, text in non-embedded fonts (e.g. Times in the Iraqi codes)
    // is left out of the PNG: table cells then look blank. Always give pdf.js its font folder.
    const fonts = join(dirname(createRequire(join(ROOT, "package.json")).resolve("pdfjs-dist/package.json")), "standard_fonts").replace(/\\/g, "/") + "/";
    const doc = await lib.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true, standardFontDataUrl: fonts }).promise;
    if (page < 1 || page > doc.numPages) throw new Error(`page ${page} is outside 1-${doc.numPages}`);
    const p = await doc.getPage(page);
    return { text: layoutText((await p.getTextContent()).items), doc, via: "pdf.js" };
  }
  if (has("pdftotext")) return { text: execFileSync("pdftotext", ["-layout", "-f", String(page), "-l", String(page), pdf, "-"], { encoding: "utf8" }).replace(/\f/g, "").trimEnd(), doc: null, via: "pdftotext -layout" };
  throw new Error("neither pdf.js (npm i --no-save pdfjs-dist@4.10.38) nor pdftotext is available");
}

async function renderPng(pdf, page, doc, outDir) {
  mkdirSync(outDir, { recursive: true });
  const target = join(outDir, `${basename(pdf).replace(/\.pdf$/i, "")}-p${page}.png`);
  if (doc) {
    try {
      const p = await doc.getPage(page);
      const vp = p.getViewport({ scale: 150 / 72 });
      const cf = doc.canvasFactory;
      const { canvas, context } = cf.create(Math.ceil(vp.width), Math.ceil(vp.height));
      await p.render({ canvasContext: context, viewport: vp }).promise;
      writeFileSync(target, canvas.toBuffer("image/png"));
      return `${target} (pdf.js)`;
    } catch (e) { if (!has("pdftoppm")) return `no PNG: pdf.js could not render (${e.message}); install @napi-rs/canvas or poppler`; }
  }
  if (has("pdftoppm")) {
    execFileSync("pdftoppm", ["-png", "-r", "150", "-f", String(page), "-l", String(page), "-singlefile", pdf, target.replace(/\.png$/, "")]);
    return `${target} (pdftoppm)`;
  }
  return "no PNG: install pdfjs-dist with @napi-rs/canvas, or poppler (pdftoppm)";
}

async function main() {
  const o = args(process.argv.slice(2));
  const pdf = o._[0];
  const page = Number(o.page);
  if (!pdf || !Number.isInteger(page)) {
    console.error("usage: verify-pdf.mjs <file.pdf> --page <n> [--match <text>] [--out <dir>] [--stacked] [--promote id,id --by \"Name\" [--set id=v,...]]");
    process.exit(2);
  }
  const bytes = readFileSync(pdf);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const lib = await pdfjs();
  const { text, doc, via } = await pageText(pdf, bytes, page, lib);
  const png = await renderPng(pdf, page, doc, resolve(o.out ?? "verify-out"));
  const packs = loadPacks();
  const rows = rowsCiting(packs, pdf, o.match);
  console.log(`# ${basename(pdf)}  sha256 ${sha256}  page ${page}  text via ${via}`);
  console.log(`# PNG: ${png}`);
  console.log(`# ${rows.length} pack row(s) cite this document${o.match ? ` (match "${o.match}")` : ""}${text.trim() ? "" : "  — the page has NO text layer: read the PNG"}\n`);
  const rowLines = rows.flatMap((x) => [...describeRow(x, text), ""]);
  console.log(o.stacked ? `${text}\n\n${rowLines.join("\n")}` : sideBySide(text, rowLines));
  if (o.promote) {
    const ids = o.promote.split(",").map((s) => s.trim()).filter(Boolean);
    const set = Object.fromEntries((o.set ?? "").split(",").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); if (!Number.isFinite(Number(v))) throw new Error(`--set ${kv}: not a number`); return [k.trim(), Number(v)]; }));
    const changed = promote(packs, ids, { by: o.by, date: new Date().toISOString().slice(0, 10), file: basename(pdf), sha256, page, set });
    for (const p of changed) writeFileSync(p.file, `${JSON.stringify(p.pack, null, 1)}\n`);
    console.log(`\nPromoted ${ids.length} row(s) in ${changed.map((p) => basename(dirname(p.file))).join(", ")}. Now run: npx vitest run test/architect-codepacks.test.ts`);
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
