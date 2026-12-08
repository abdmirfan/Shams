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

/** Packs meta + named arrays into one buffer (copies each array once). */
export function encodeWire(meta: Record<string, unknown>, arrays: Record<string, WireArray | null | undefined>): Uint8Array {
  const entries = Object.entries(arrays).filter((e): e is [string, WireArray] => !!e[1]);
  let headerLen = 64 + entries.length * 80;
  for (;;) {
    const start = align8(8 + headerLen);
    let off = start;
    const infos: ArrayInfo[] = entries.map(([name, a]) => {
      const info = { name, type: tagOf(a), offset: off, length: a.length };
      off = align8(off + a.byteLength);
      return info;
    });
    const json = new TextEncoder().encode(JSON.stringify({ meta, arrays: infos }));
    if (json.length > headerLen) { headerLen = json.length + 16; continue; }
    const out = new Uint8Array(off);
    out.set([0x4e, 0x43, 0x42, 0x31], 0);
    new DataView(out.buffer).setUint32(4, headerLen, true);
    out.fill(0x20, 8, 8 + headerLen);
    out.set(json, 8);
    entries.forEach(([, a], i) => out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), infos[i].offset));
    return out;
  }
}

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
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + h)).replace(/[\s\0]+$/, "")) as { meta: Record<string, unknown>; arrays: ArrayInfo[] };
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
