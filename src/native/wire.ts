/**
 * NCB1 container (src-tauri/noor-core/src/wire.rs): typed arrays plus a
 * JSON header in one ArrayBuffer. Requests to the native core are sent as
 * raw IPC bodies in this format and results come back in it, so arrays
 * cross the bridge as bytes (no JSON number lists) and are read here as
 * views on the received buffer (no copies).
 *
 * Layout (little-endian): "NCB1", u32 header length H, H bytes of JSON
 * {meta, arrays: [{name, type, offset, length}]}, then each array at an
 * 8-byte aligned absolute offset.
 */

export type WireArray = Float32Array | Float64Array | Uint32Array | Int32Array | Uint16Array | Uint8Array;
type TypeTag = "f32" | "f64" | "u32" | "i32" | "u16" | "u8";

interface ArrayInfo { name: string; type: TypeTag; offset: number; length: number }

const CTORS = {
  f32: Float32Array, f64: Float64Array, u32: Uint32Array, i32: Int32Array, u16: Uint16Array, u8: Uint8Array,
} as const;

function tagOf(a: WireArray): TypeTag {
  if (a instanceof Float32Array) return "f32";
  if (a instanceof Float64Array) return "f64";
  if (a instanceof Uint32Array) return "u32";
  if (a instanceof Int32Array) return "i32";
  if (a instanceof Uint16Array) return "u16";
  return "u8";
}

const align8 = (n: number) => (n + 7) & ~7;

/** What the header needs to know of an array: its type and element count. */
export interface WireShape { type: TypeTag; length: number }

export function shapeOf(a: WireArray): WireShape {
  return { type: tagOf(a), length: a.length };
}

/**
 * The header of a container without its arrays: `head` holds bytes
 * 0..start (magic, length, JSON, zero padding), `offsets` where each array
 * goes, `total` the container's size. Lets a caller send a body in pieces
 * without ever building it (src/native/core.ts, review B2).
 */
export function wireHeader(meta: Record<string, unknown>, shapes: [string, WireShape][]): { head: Uint8Array; offsets: number[]; total: number } {
  let headerLen = 64 + shapes.length * 80;
  for (;;) {
    const start = align8(8 + headerLen);
    let off = start;
    const infos: ArrayInfo[] = shapes.map(([name, a]) => {
      const info = { name, type: a.type, offset: off, length: a.length };
      off = align8(off + a.length * CTORS[a.type].BYTES_PER_ELEMENT);
      return info;
    });
    const json = new TextEncoder().encode(JSON.stringify({ meta, arrays: infos }));
    if (json.length > headerLen) { headerLen = json.length + 16; continue; }
    const head = new Uint8Array(start);
    head.set([0x4e, 0x43, 0x42, 0x31], 0);
    new DataView(head.buffer).setUint32(4, headerLen, true);
    head.fill(0x20, 8, 8 + headerLen);
    head.set(json, 8);
    return { head, offsets: infos.map((i) => i.offset), total: off };
  }
}

/** Packs meta + named arrays into one buffer (copies each array once). */
export function encodeWire(meta: Record<string, unknown>, arrays: Record<string, WireArray | null | undefined>): Uint8Array {
  const entries = Object.entries(arrays).filter((e): e is [string, WireArray] => !!e[1]);
  const { head, offsets, total } = wireHeader(meta, entries.map(([n, a]) => [n, shapeOf(a)]));
  const out = new Uint8Array(total);
  out.set(head, 0);
  entries.forEach(([, a], i) => out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), offsets[i]));
  return out;
}

/** Element type and count of every array of a header (to read a kept result array by array). */
export function readHeader(bytes: Uint8Array): { meta: Record<string, unknown>; arrays: ArrayInfo[] } {
  return JSON.parse(new TextDecoder().decode(bytes).replace(/[\s\0]+$/, "")) as { meta: Record<string, unknown>; arrays: ArrayInfo[] };
}

/** A typed array of `type` on its own buffer of `length` elements. */
export function allocArray(type: TypeTag, length: number): WireArray {
  const C = CTORS[type];
  if (!C) throw new Error(`NCB1: unknown type ${type}`);
  return new C(length);
}

export type { ArrayInfo, TypeTag };

export interface Decoded {
  meta: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  arrays: Record<string, WireArray>;
}

/** Reads a buffer: arrays are views on it (no copies; the buffer is 8-byte aligned by construction). */
export function decodeWire(buf: ArrayBuffer | Uint8Array): Decoded {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (bytes.length < 8 || bytes[0] !== 0x4e || bytes[1] !== 0x43 || bytes[2] !== 0x42 || bytes[3] !== 0x31) throw new Error("not an NCB1 buffer");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const h = view.getUint32(4, true);
  const header = readHeader(bytes.subarray(8, 8 + h));
  // Views need the element alignment relative to the underlying buffer: copy once if the bytes start unaligned.
  const base = bytes.byteOffset % 8 === 0 ? bytes : bytes.slice();
  const arrays: Record<string, WireArray> = {};
  for (const a of header.arrays) {
    const C = CTORS[a.type];
    if (!C) throw new Error(`NCB1: unknown type ${a.type}`);
    if (a.offset + a.length * C.BYTES_PER_ELEMENT > base.byteLength) throw new Error(`NCB1: array ${a.name} runs past the end`);
    arrays[a.name] = new C(base.buffer as ArrayBuffer, base.byteOffset + a.offset, a.length);
  }
  return { meta: header.meta, arrays };
}
