/**
 * The .noorlink snapshot: what a live link received from Rhino or Revit,
 * as one file (docs/live-link.md section 4). Noor's link server writes it
 * (src-tauri/src/link/model.rs Snapshot), the import worker reads it here
 * into the same PartCollector the file formats use, and projects save it
 * as their model, so a linked model reopens without the link.
 *
 *   0   "NOORLINK"   magic
 *   8   u32 version  1
 *   12  u32 jsonLength
 *   16  JSON header (UTF-8), zero-padded to 4: source, document, units,
 *       trueNorth, layers [{i, name, role?}], materials [{i, name, color, opacity, glass?}]
 *   ..  object records back to back (src-tauri/src/link/protocol.rs):
 *       u32 length, u32 layer, id, name (u32 length + UTF-8, padded to 4),
 *       f64 origin[3], u32 vertexCount, u32 triangleCount, u32 groupCount,
 *       groups (u32 material, u32 triangles), f32 positions (relative to
 *       origin), u32 indices
 *
 * Geometry is in metres, Noor axes (x east, y north, z up), triangles
 * counter-clockwise seen from outside. Every count is checked against the
 * record length and every index against the vertex count before use: a
 * .noorlink file can also be opened from disk.
 *
 * Runs in the import worker (pure: no DOM, no THREE scene objects).
 */
import type { PartCollector } from "../import/parts";
import type { ReadResult } from "../import/scene";
import type { ImportReport, Role, SourceMaterial, Units } from "../import/types";
import { ImportError } from "../import/types";

export const SNAPSHOT_MAGIC = "NOORLINK";
export const LINK_VERSION = 1;
export const LINK_EXT = "noorlink";

export interface LinkLayer { i: number; name: string; role?: Role }
export interface LinkMaterial { i: number; name: string; color: [number, number, number]; opacity: number; glass?: boolean }
export interface LinkHeader {
  format: "noorlink";
  version: number;
  source: "rhino" | "revit" | "test" | string;
  app: string;
  document: string;
  /** Display units of the source document; the geometry is always metres. */
  units: Units;
  /** True north in model axes, or null. */
  trueNorth: [number, number] | null;
  layers: LinkLayer[];
  materials: LinkMaterial[];
  objects: number;
  triangles: number;
}

/** One object record as the writer takes it (tests, tools). */
export interface LinkRecord {
  id: string;
  name?: string;
  layer: number;
  origin: [number, number, number];
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  /** [material, triangles] runs; default: one run of material 0. */
  groups?: [number, number][];
}

const pad4 = (n: number) => (n + 3) & ~3;
const bad = (detail: string) => new ImportError("badFile", { detail: `Live-link snapshot: ${detail}` });
const UNITS: Units[] = ["mm", "cm", "m", "in", "ft"];

/**
 * Noor's north angle (degrees, counter-clockwise from the model's +Y to true north, as
 * src/solar/time.ts toModelAxes) from a true-north vector in model axes. Rounded to 0.01°.
 */
export function northAngle(v: [number, number] | null | undefined): number | null {
  if (!v || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || Math.hypot(v[0], v[1]) < 1e-9) return null;
  let a = (Math.atan2(-v[0], v[1]) * 180) / Math.PI;
  a = Math.round(a * 100) / 100;
  if (a <= -180) a += 360;
  return a === 0 ? 0 : a; // no -0
}

/** Header of a snapshot and where its records start. */
export function readLinkHeader(bytes: Uint8Array): { header: LinkHeader; recordsAt: number } {
  if (bytes.length < 16) throw bad("file too short");
  for (let k = 0; k < 8; k++) if (bytes[k] !== SNAPSHOT_MAGIC.charCodeAt(k)) throw bad("not a .noorlink file");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getUint32(8, true);
  if (version !== LINK_VERSION) throw bad(`version ${version} (this Noor reads version ${LINK_VERSION})`);
  const jl = dv.getUint32(12, true);
  if (jl === 0 || 16 + jl > bytes.length) throw bad("header runs past the end");
  let h: Record<string, unknown>;
  try {
    h = JSON.parse(new TextDecoder().decode(bytes.subarray(16, 16 + jl)));
  } catch {
    throw bad("header is not JSON");
  }
  if (!h || typeof h !== "object" || h.format !== "noorlink") throw bad("header is not a noorlink header");
  const layers: LinkLayer[] = [];
  for (const l of Array.isArray(h.layers) ? h.layers : []) {
    if (l && Number.isInteger(l.i) && typeof l.name === "string" && l.name) layers.push({ i: l.i, name: l.name.slice(0, 255), ...(l.role === "context" || l.role === "analysis" ? { role: l.role } : {}) });
  }
  const materials: LinkMaterial[] = [];
  for (const m of Array.isArray(h.materials) ? h.materials : []) {
    if (!m || !Number.isInteger(m.i) || !Array.isArray(m.color) || m.color.length !== 3) continue;
    const color = m.color.map((c: unknown) => Math.max(0, Math.min(255, Math.round(Number(c) || 0)))) as [number, number, number];
    const opacity = Number.isFinite(m.opacity) ? Math.max(0, Math.min(1, m.opacity)) : 1;
    materials.push({ i: m.i, name: typeof m.name === "string" ? m.name.slice(0, 255) : "", color, opacity, ...(typeof m.glass === "boolean" ? { glass: m.glass } : {}) });
  }
  const tn = h.trueNorth;
  const header: LinkHeader = {
    format: "noorlink",
    version,
    source: typeof h.source === "string" ? h.source : "",
    app: typeof h.app === "string" ? h.app : "",
    document: typeof h.document === "string" ? h.document : "",
    units: UNITS.includes(h.units as Units) ? (h.units as Units) : "m",
    trueNorth: Array.isArray(tn) && tn.length === 2 && tn.every(Number.isFinite) ? [tn[0], tn[1]] : null,
    layers,
    materials,
    objects: Number(h.objects) || 0,
    triangles: Number(h.triangles) || 0,
  };
  return { header, recordsAt: 16 + pad4(jl) };
}

function sourceMaterial(m: LinkMaterial | undefined): SourceMaterial {
  if (!m) return { color: 0xdcdcd8, opacity: 1 };
  const [r, g, b] = m.color;
  return { ...(m.name ? { name: m.name } : {}), color: (r << 16) | (g << 8) | b, opacity: m.opacity, ...(m.glass !== undefined ? { glass: m.glass } : {}) };
}

/**
 * Reads a snapshot into the collector: one part per object and material run (parts with the
 * same id are one object in Noor). Layer roles named by the plugin come back for finishParse.
 */
export function readLinkSnapshot(bytes: Uint8Array, collector: PartCollector, report: ImportReport): ReadResult {
  const { header, recordsAt } = readLinkHeader(bytes);
  const layers = new Map(header.layers.map((l) => [l.i, l]));
  const materials = new Map(header.materials.map((m) => [m.i, m]));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder("utf-8", { fatal: true });
  const aligned = bytes.byteOffset % 4 === 0;
  const u32 = (o: number) => dv.getUint32(o, true);
  const str = (o: number, end: number, what: string): [string, number] => {
    if (o + 4 > end) throw bad(`${what} runs past its record`);
    const n = u32(o);
    if (o + 4 + n > end) throw bad(`${what} runs past its record`);
    try {
      return [dec.decode(bytes.subarray(o + 4, o + 4 + n)), o + 4 + pad4(n)];
    } catch {
      throw bad(`${what} is not UTF-8`);
    }
  };
  const roles: Record<string, Role> = {};
  for (const l of header.layers) if (l.role) roles[l.name] = l.role;
  let o = recordsAt;
  while (o < bytes.length) {
    if (o + 4 > bytes.length) throw bad("record header runs past the end");
    const len = u32(o);
    const end = o + len;
    if (len < 52 || len % 4 !== 0 || end > bytes.length) throw bad("bad record length");
    const layer = layers.get(u32(o + 4));
    if (!layer) throw bad("record names a layer that is not in the header");
    const [id, p1] = str(o + 8, end, "id");
    const [name, p2] = str(p1, end, "name");
    if (!id) throw bad("record without an id");
    if (p2 + 36 > end) throw bad("record counts run past its end");
    const origin = [dv.getFloat64(p2, true), dv.getFloat64(p2 + 8, true), dv.getFloat64(p2 + 16, true)];
    if (!origin.every((v) => Number.isFinite(v) && Math.abs(v) <= 1e9)) throw bad("origin is not finite");
    const vc = u32(p2 + 24), tc = u32(p2 + 28), gc = u32(p2 + 32);
    const g0 = p2 + 36;
    const pos = g0 + 8 * gc;
    const idx = pos + 12 * vc;
    if (vc < 3 || tc === 0 || gc === 0 || gc > 4096 || idx + 12 * tc !== end) throw bad("record counts do not match its length");
    const groups: [number, number][] = [];
    let sum = 0;
    for (let g = 0; g < gc; g++) {
      const n = u32(g0 + 8 * g + 4);
      groups.push([u32(g0 + 8 * g), n]);
      sum += n;
    }
    if (sum !== tc) throw bad("material runs do not add up to the triangle count");
    // Views into the file when aligned (the parts are copied once, when the collector bakes them).
    const position = aligned ? new Float32Array(bytes.buffer, bytes.byteOffset + pos, 3 * vc) : new Float32Array(bytes.slice(pos, idx).buffer);
    const index = aligned ? new Uint32Array(bytes.buffer, bytes.byteOffset + idx, 3 * tc) : new Uint32Array(bytes.slice(idx, end).buffer);
    // Same bound as the server (protocol.rs MAX_LOCAL): a crafted file opened from disk must not put NaN into the BVH.
    for (let k = 0; k < position.length; k++) {
      const v = position[k];
      if (!(Math.abs(v) <= 1e7)) throw bad("vertex coordinate is not finite or too far from the object origin");
    }
    for (let k = 0; k < index.length; k++) if (index[k] >= vc) throw bad("triangle index out of range");
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, origin[0], origin[1], origin[2], 1];
    let t = 0;
    for (const [mi, n] of groups) {
      const tri = index.subarray(3 * t, 3 * (t + n));
      t += n;
      const part = gc === 1 ? { position, index: tri } : compactPart(position, tri);
      collector.add({ layer: layer.name, objectId: id, name, ...part, normal: null, matrix, material: sourceMaterial(materials.get(mi)) });
    }
    report.objects++;
    o = end;
  }
  return { preOffset: [0, 0, 0], layerRoles: roles };
}

/** The vertices one material run uses, renumbered (a run of a multi-material object would otherwise carry them all). */
function compactPart(position: Float32Array, index: Uint32Array): { position: Float32Array; index: Uint32Array } {
  const map = new Map<number, number>();
  const out = new Uint32Array(index.length);
  const pos: number[] = [];
  for (let k = 0; k < index.length; k++) {
    const v = index[k];
    let m = map.get(v);
    if (m === undefined) {
      m = map.size;
      map.set(v, m);
      pos.push(position[3 * v], position[3 * v + 1], position[3 * v + 2]);
    }
    out[k] = m;
  }
  return { position: Float32Array.from(pos), index: out };
}

// ---------------------------------------------------------------- writer (tests, tools)

/** Writes a snapshot (tests and tools; Noor's own snapshots come from the link server). */
export function writeLinkSnapshot(header: Omit<LinkHeader, "format" | "version" | "objects" | "triangles">, records: LinkRecord[]): Uint8Array {
  const enc = new TextEncoder();
  const json = enc.encode(JSON.stringify({
    format: "noorlink", version: LINK_VERSION, ...header,
    objects: records.length, triangles: records.reduce((n, r) => n + r.indices.length / 3, 0),
  }));
  const recs = records.map((r) => encodeRecord(r));
  const total = 16 + pad4(json.length) + recs.reduce((n, r) => n + r.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set(enc.encode(SNAPSHOT_MAGIC), 0);
  dv.setUint32(8, LINK_VERSION, true);
  dv.setUint32(12, json.length, true);
  out.set(json, 16);
  let o = 16 + pad4(json.length);
  for (const r of recs) {
    out.set(r, o);
    o += r.length;
  }
  return out;
}

/** One record in the wire layout (the plugins' encoders write the same bytes). */
export function encodeRecord(r: LinkRecord): Uint8Array {
  const enc = new TextEncoder();
  const id = enc.encode(r.id), name = enc.encode(r.name ?? "");
  const vc = r.positions.length / 3, tc = r.indices.length / 3;
  const groups = r.groups ?? [[0, tc]];
  const len = 4 + 4 + 4 + pad4(id.length) + 4 + pad4(name.length) + 24 + 12 + 8 * groups.length + 12 * vc + 12 * tc;
  const out = new Uint8Array(len);
  const dv = new DataView(out.buffer);
  let o = 0;
  const u = (v: number) => { dv.setUint32(o, v, true); o += 4; };
  u(len);
  u(r.layer);
  u(id.length); out.set(id, o); o += pad4(id.length);
  u(name.length); out.set(name, o); o += pad4(name.length);
  for (const v of r.origin) { dv.setFloat64(o, v, true); o += 8; }
  u(vc); u(tc); u(groups.length);
  for (const [m, n] of groups) { u(m); u(n); }
  for (let k = 0; k < r.positions.length; k++) { dv.setFloat32(o, r.positions[k], true); o += 4; }
  for (let k = 0; k < r.indices.length; k++) u(r.indices[k]);
  return out;
}
