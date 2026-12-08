/**
 * Image compression for exports, kept off the UI thread (standing rule
 * "the app never freezes", docs/ladybug-parity.md section 11): PNG rows and
 * the zlib RGB bands of PDF pages were deflated on the UI thread before
 * (1.4 s of deflate for one A3 300 dpi PNG, 0.5 s for a PDF sheet).
 *
 * This file is the work itself (used by encode-worker.ts, and by encoder.ts
 * in place where Web Workers are missing, e.g. tests).
 */
import { zlibSync } from "fflate";
import { PngStream } from "./png";

export type ToEncoder =
  | { op: "flate"; id: number; rgba: Uint8ClampedArray | Uint8Array }
  | { op: "pngStart"; id: number; width: number; height: number; alpha: boolean }
  | { op: "pngRows"; id: number; rgba: Uint8ClampedArray | Uint8Array; rows: number }
  | { op: "pngFinish"; id: number }
  | { op: "pngDrop"; id: number };

export type FromEncoder =
  | { op: "flate"; id: number; data: Uint8Array }
  | { op: "pngRows"; id: number }
  | { op: "pngFinish"; id: number; chunks: Uint8Array[] }
  | { op: "error"; id: number; message: string };

export function rgbaToRgb(d: Uint8ClampedArray | Uint8Array): Uint8Array {
  const out = new Uint8Array((d.length / 4) * 3);
  for (let i = 0, o = 0; i < d.length; i += 4) {
    out[o++] = d[i]; out[o++] = d[i + 1]; out[o++] = d[i + 2];
  }
  return out;
}

/** Handles one message; `pngs` keeps the open PNG streams. Returns the reply and its transfer list. */
export function encode(msg: ToEncoder, pngs: Map<number, PngStream>): [FromEncoder, Transferable[]] {
  try {
    switch (msg.op) {
      case "flate": {
        const data = zlibSync(rgbaToRgb(msg.rgba), { level: 6 });
        return [{ op: "flate", id: msg.id, data }, [data.buffer]];
      }
      case "pngStart":
        pngs.set(msg.id, new PngStream(msg.width, msg.height, msg.alpha));
        return [{ op: "pngRows", id: msg.id }, []];
      case "pngRows":
        pngs.get(msg.id)!.addRows(msg.rgba, msg.rows);
        return [{ op: "pngRows", id: msg.id }, []];
      case "pngDrop":
        pngs.delete(msg.id);
        return [{ op: "pngRows", id: msg.id }, []];
      case "pngFinish": {
        const chunks = pngs.get(msg.id)!.finish();
        pngs.delete(msg.id);
        return [{ op: "pngFinish", id: msg.id, chunks }, []]; // the signature chunk is shared: copied, not moved
      }
    }
  } catch (e) {
    pngs.delete(msg.id);
    return [{ op: "error", id: msg.id, message: e instanceof Error ? e.message : String(e) }, []];
  }
}
