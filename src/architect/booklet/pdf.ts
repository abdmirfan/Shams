/**
 * Multi-page PDF 1.7 of placed images, for the booklet. src/export/pdf.ts (the app's writer,
 * owned by the export thread) writes one page; this is the same structure with a page tree of
 * several pages (our own code, reusing its number and string encoders). Pages are composed on
 * canvases by the browser, so Arabic is shaped and laid out right-to-left by the same text engine
 * as the UI, exactly as the studio sheet does (src/export/sheet.ts).
 *
 * Coordinates: points from the top-left corner of the page, y down; flipped here.
 */
import { num, pdfString, type PdfImage } from "../../export/pdf";

export interface PdfPage {
  width: number;
  height: number;
  images: PdfImage[];
}

export interface PdfBook {
  pages: PdfPage[];
  title?: string;
  lang?: string;
  producer?: string;
  date?: Date;
}

const enc = new TextEncoder();

function pdfDate(d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `D:${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

/** The file as byte chunks (image data is referenced, not copied). */
export function buildBookChunks(book: PdfBook): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const offsets: number[] = [];
  const push = (b: Uint8Array | string) => {
    const u = typeof b === "string" ? enc.encode(b) : b;
    chunks.push(u);
    offset += u.length;
  };
  const obj = (n: number, body: string) => { offsets[n] = offset; push(`${n} 0 obj\n${body}\nendobj\n`); };
  const stream = (n: number, dict: string, data: Uint8Array) => {
    offsets[n] = offset;
    push(`${n} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`);
    push(data);
    push(`\nendstream\nendobj\n`);
  };
  push("%PDF-1.7\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // 1 catalog, 2 page tree, 3 info; then per page: page, content, its images.
  let next = 4;
  const layout = book.pages.map((p) => {
    const page = next++, content = next++;
    const imgs = p.images.map(() => next++);
    return { page, content, imgs };
  });
  const lang = book.lang ? ` /Lang ${pdfString(book.lang)}` : "";
  obj(1, `<< /Type /Catalog /Pages 2 0 R${lang} /ViewerPreferences << /DisplayDocTitle true >> >>`);
  obj(2, `<< /Type /Pages /Kids [${layout.map((l) => `${l.page} 0 R`).join(" ")}] /Count ${layout.length} >>`);
  const info = [
    book.title ? `/Title ${pdfString(book.title)}` : "",
    `/Producer ${pdfString(book.producer ?? "Noor")}`,
    `/Creator ${pdfString(book.producer ?? "Noor")}`,
    `/CreationDate ${pdfString(pdfDate(book.date ?? new Date()))}`,
  ].filter(Boolean).join(" ");
  obj(3, `<< ${info} >>`);
  book.pages.forEach((p, k) => {
    const L = layout[k];
    const xo = L.imgs.map((n, i) => `/Im${i} ${n} 0 R`).join(" ");
    obj(L.page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.width)} ${num(p.height)}] /Resources << /XObject << ${xo} >> >> /Contents ${L.content} 0 R >>`);
    const ops = p.images.map((im, i) => `q ${num(im.w)} 0 0 ${num(im.h)} ${num(im.x)} ${num(p.height - im.y - im.h)} cm /Im${i} Do Q`).join("\n");
    stream(L.content, "", enc.encode(ops));
    p.images.forEach((im, i) => {
      const common = `/Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8`;
      stream(L.imgs[i], `${common} /Filter /${im.kind === "jpeg" ? "DCTDecode" : "FlateDecode"}`, im.data);
    });
  });
  const size = next;
  const xref = offset;
  let x = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let k = 1; k < size; k++) x += `${String(offsets[k]).padStart(10, "0")} 00000 n \n`;
  push(x);
  push(`trailer\n<< /Size ${size} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return chunks;
}
