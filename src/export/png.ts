/**
 * Streaming PNG encoder: rows are added strip by strip as the tiled render
 * finishes them, so a 10,000 px image never needs one giant canvas. Uses
 * fflate's streaming zlib (MIT, already a dependency). RGBA input
 * (straight alpha, as getImageData returns it); RGB output when opaque.
 */
import { Zlib } from "fflate";

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array, crc = 0xffffffff): number {
  let c = crc;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return c;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return out;
}

export const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

export class PngStream {
  readonly chunks: Uint8Array[] = [];
  private z: Zlib;
  private rowsIn = 0;
  private bpp: number;
  private line: Uint8Array;

  constructor(readonly width: number, readonly height: number, readonly alpha: boolean, level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 6) {
    this.bpp = alpha ? 4 : 3;
    this.line = new Uint8Array(1 + width * this.bpp);
    const ihdr = new Uint8Array(13);
    const dv = new DataView(ihdr.buffer);
    dv.setUint32(0, width);
    dv.setUint32(4, height);
    ihdr[8] = 8; // bit depth
    ihdr[9] = alpha ? 6 : 2; // RGBA or RGB
    ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    this.chunks.push(PNG_SIGNATURE, chunk("IHDR", ihdr));
    this.z = new Zlib({ level }, (data) => {
      if (data.length) this.chunks.push(chunk("IDAT", data));
    });
  }

  /** Adds `rows` rows of RGBA pixels (width x rows x 4 bytes). */
  addRows(rgba: Uint8Array | Uint8ClampedArray, rows: number) {
    const W = this.width, bpp = this.bpp, line = this.line;
    if (this.rowsIn + rows > this.height) throw new Error("PNG: too many rows");
    for (let y = 0; y < rows; y++) {
      const src = y * W * 4;
      line[0] = 1; // filter "Sub": each byte minus the byte one pixel to the left
      let o = 1;
      if (bpp === 4) {
        for (let x = 0; x < W * 4; x++) line[o++] = rgba[src + x] - (x >= 4 ? rgba[src + x - 4] : 0);
      } else {
        for (let x = 0; x < W; x++) {
          const s = src + 4 * x;
          const p = x > 0 ? s - 4 : -1;
          line[o++] = rgba[s] - (p >= 0 ? rgba[p] : 0);
          line[o++] = rgba[s + 1] - (p >= 0 ? rgba[p + 1] : 0);
          line[o++] = rgba[s + 2] - (p >= 0 ? rgba[p + 2] : 0);
        }
      }
      this.rowsIn++;
      this.z.push(line.slice(), false);
    }
  }

  /** Ends the stream; returns the PNG file as chunks. */
  finish(): Uint8Array[] {
    if (this.rowsIn !== this.height) throw new Error(`PNG: ${this.rowsIn} of ${this.height} rows`);
    this.z.push(new Uint8Array(0), true);
    this.chunks.push(chunk("IEND", new Uint8Array(0)));
    return this.chunks;
  }
}
