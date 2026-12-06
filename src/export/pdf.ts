/**
 * Minimal PDF 1.7 writer for one page of placed images (our own code, no
 * dependency). The studio sheet is composed by the browser on canvases (so
 * Arabic is shaped and laid out right-to-left by the same text engine as the
 * UI) and embedded here as images: JPEG (DCTDecode) for rendered 3D views and
 * zlib-compressed RGB (FlateDecode) for text, frames and legends.
 *
 * Coordinates are PDF points (1/72 inch) with the origin at the top-left of
 * the page, y down, like the canvas; the writer flips them.
 */

export interface PdfImage {
  /** Placement on the page, points from the top-left corner. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Pixel size of the image data. */
  width: number;
  height: number;
  /** "jpeg": data is a baseline JPEG file. "rgb-flate": zlib stream of 8-bit RGB rows. */
  kind: "jpeg" | "rgb-flate";
  data: Uint8Array;
}

export interface PdfDoc {
  /** Page size in points. */
  width: number;
  height: number;
  images: PdfImage[];
  title?: string;
  /** BCP 47, e.g. "en" or "ar". */
  lang?: string;
  producer?: string;
  /** Fixed creation date (tests); default now. */
  date?: Date;
}

const enc = new TextEncoder();

/** Number for content streams: up to 3 decimals, no exponent, no "-0". */
export function num(v: number): string {
  const s = (Math.round(v * 1000) / 1000).toFixed(3).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
}

/** PDF text string: ASCII-only text as a literal, anything else as UTF-16BE hex with a BOM. */
export function pdfString(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/([\\()])/g, "\\$1")})`;
  let hex = "FEFF";
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}

function pdfDate(d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `D:${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

/** Builds the PDF file as a list of byte chunks (no single huge copy). */
export function buildPdfChunks(doc: PdfDoc): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const offsets: number[] = []; // by object number
  const push = (b: Uint8Array | string) => {
    const u = typeof b === "string" ? enc.encode(b) : b;
    chunks.push(u);
    offset += u.length;
  };
  const obj = (n: number, body: string) => {
    offsets[n] = offset;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };
  const stream = (n: number, dict: string, data: Uint8Array) => {
    offsets[n] = offset;
    push(`${n} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`);
    push(data);
    push(`\nendstream\nendobj\n`);
  };

  // Header; the second line marks the file as binary.
  push("%PDF-1.7\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const n = doc.images.length;
  // 1 catalog, 2 pages, 3 page, 4 content, 5 info, 6.. images
  const imgObj = (i: number) => 6 + i;
  const lang = doc.lang ? ` /Lang ${pdfString(doc.lang)}` : "";
  obj(1, `<< /Type /Catalog /Pages 2 0 R${lang} /ViewerPreferences << /DisplayDocTitle true >> >>`);
  obj(2, `<< /Type /Pages /Kids [3 0 R] /Count 1 >>`);
  const xobjects = doc.images.map((_, i) => `/Im${i} ${imgObj(i)} 0 R`).join(" ");
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(doc.width)} ${num(doc.height)}] /Resources << /XObject << ${xobjects} >> >> /Contents 4 0 R >>`);
  const ops = doc.images
    .map((im, i) => `q ${num(im.w)} 0 0 ${num(im.h)} ${num(im.x)} ${num(doc.height - im.y - im.h)} cm /Im${i} Do Q`)
    .join("\n");
  stream(4, "", enc.encode(ops));
  const info = [
    doc.title ? `/Title ${pdfString(doc.title)}` : "",
    `/Producer ${pdfString(doc.producer ?? "Noor")}`,
    `/Creator ${pdfString(doc.producer ?? "Noor")}`,
    `/CreationDate ${pdfString(pdfDate(doc.date ?? new Date()))}`,
  ].filter(Boolean).join(" ");
  obj(5, `<< ${info} >>`);
  doc.images.forEach((im, i) => {
    const common = `/Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8`;
    stream(imgObj(i), `${common} /Filter /${im.kind === "jpeg" ? "DCTDecode" : "FlateDecode"}`, im.data);
  });

  const size = 6 + n;
  const xref = offset;
  let x = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let k = 1; k < size; k++) x += `${String(offsets[k]).padStart(10, "0")} 00000 n \n`;
  push(x);
  push(`trailer\n<< /Size ${size} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return chunks;
}

export function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

export function buildPdf(doc: PdfDoc): Uint8Array {
  return concatChunks(buildPdfChunks(doc));
}
