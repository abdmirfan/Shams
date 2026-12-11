/**
 * Massing model: a list of boxes ("blocks") standing on the ground, in metres and Noor's
 * model axes (x east, y north, z up, before the project's north angle is applied, the same
 * axes as an imported model). Pure data and pure functions: no DOM, no THREE.
 *
 * A block is a rectangle in plan (centre, width along its own x, depth along its own y,
 * rotation counter-clockwise in degrees) extruded from its base to
 * base + floors x floorHeight. Height is never stored on its own: it is always
 * floors x floorHeight, so the floor area (GFA) and the height agree.
 */

export type MassRole = "analysis" | "context";

export interface Block {
  /** Stable id (never reused in one model): names its layer and object in the snapshot. */
  id: number;
  name: string;
  /** Plan centre, metres. */
  x: number;
  y: number;
  /** Size along the block's own x (width) and y (depth), metres. */
  w: number;
  d: number;
  /** Counter-clockwise rotation in plan, degrees, (-180, 180]. */
  rot: number;
  /** Base height above the ground, metres (0 for most blocks; > 0 for a block on a podium). */
  base: number;
  floors: number;
  /** Floor-to-floor height, metres. */
  floorHeight: number;
  role: MassRole;
}

export interface MassingModel {
  v: 1;
  blocks: Block[];
  /** Next block id. */
  next: number;
}

/** Limits that keep a block a valid closed solid and the numbers sane. */
export const LIMITS = {
  minSize: 1,
  maxSize: 1000,
  maxFloors: 200,
  minFloorHeight: 2.4,
  maxFloorHeight: 10,
  maxBase: 500,
  maxBlocks: 400,
  maxCoord: 5000,
} as const;

/**
 * Editable defaults. 3.2 m floor-to-floor is a common figure for residential and office
 * buildings with a suspended ceiling; it is Noor's default, not a code value, and each block
 * can change it.
 */
export const DEFAULTS = { w: 12, d: 12, floors: 3, floorHeight: 3.2 } as const;

export const emptyModel = (): MassingModel => ({ v: 1, blocks: [], next: 1 });

export const heightOf = (b: Pick<Block, "floors" | "floorHeight">) => b.floors * b.floorHeight;
export const topOf = (b: Block) => b.base + heightOf(b);

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const fin = (v: unknown, dflt: number) => (typeof v === "number" && Number.isFinite(v) ? v : dflt);
/** Rounds to 1 mm so saved files and comparisons stay stable. */
export const mm = (v: number) => Math.round(v * 1000) / 1000;

/** Angle in (-180, 180]. */
export function normAngle(a: number): number {
  let r = ((a % 360) + 360) % 360;
  if (r > 180) r -= 360;
  return r === 0 ? 0 : mm(r);
}

/** A block with every field inside its limits (used after every edit and on load). */
export function cleanBlock(b: Partial<Block> & { id: number }): Block {
  return {
    id: b.id,
    name: typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : `B${b.id}`,
    x: mm(clamp(fin(b.x, 0), -LIMITS.maxCoord, LIMITS.maxCoord)),
    y: mm(clamp(fin(b.y, 0), -LIMITS.maxCoord, LIMITS.maxCoord)),
    w: mm(clamp(fin(b.w, DEFAULTS.w), LIMITS.minSize, LIMITS.maxSize)),
    d: mm(clamp(fin(b.d, DEFAULTS.d), LIMITS.minSize, LIMITS.maxSize)),
    rot: normAngle(fin(b.rot, 0)),
    base: mm(clamp(fin(b.base, 0), 0, LIMITS.maxBase)),
    floors: clamp(Math.round(fin(b.floors, DEFAULTS.floors)), 1, LIMITS.maxFloors),
    floorHeight: mm(clamp(fin(b.floorHeight, DEFAULTS.floorHeight), LIMITS.minFloorHeight, LIMITS.maxFloorHeight)),
    role: b.role === "context" ? "context" : "analysis",
  };
}

/** Plan unit axes of a block: its own x (width) and y (depth) directions. */
export function axes(b: Pick<Block, "rot">): { ux: [number, number]; uy: [number, number] } {
  const a = (b.rot * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  return { ux: [c, s], uy: [-s, c] };
}

/**
 * The 8 corners, x y z interleaved: bottom ring 0-3 then top ring 4-7, each ring
 * counter-clockwise seen from above starting at the block's (-w/2, -d/2) corner.
 */
export function corners(b: Block): number[] {
  const { ux, uy } = axes(b);
  const hw = b.w / 2, hd = b.d / 2;
  const ring: [number, number][] = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
  const out: number[] = [];
  for (const z of [b.base, topOf(b)]) {
    for (const [i, j] of ring) out.push(b.x + i * ux[0] + j * uy[0], b.y + i * ux[1] + j * uy[1], z);
  }
  return out;
}

/** Plan rectangle (4 corners, counter-clockwise). */
export function footprint(b: Block): [number, number][] {
  const c = corners(b);
  return [0, 1, 2, 3].map((k) => [c[3 * k], c[3 * k + 1]]);
}

/** Point (model plan) in the block's own frame: [along width, along depth]. */
export function toLocal(b: Block, x: number, y: number): [number, number] {
  const { ux, uy } = axes(b);
  const dx = x - b.x, dy = y - b.y;
  return [dx * ux[0] + dy * ux[1], dx * uy[0] + dy * uy[1]];
}

// ------------------------------------------------------------------ serialization

/**
 * Settings saved in the project (ProjectState.analyses.massing): the blocks are the whole
 * massing model, so a project reopens with the same editable blocks. Anything malformed is
 * dropped or clamped, never thrown: an older or hand-edited file still opens.
 */
export function parseMassing(input: unknown): MassingModel {
  const o = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const raw = Array.isArray(o.blocks) ? o.blocks : [];
  const seen = new Set<number>();
  const blocks: Block[] = [];
  for (const r of raw) {
    if (blocks.length >= LIMITS.maxBlocks) break;
    if (!r || typeof r !== "object") continue;
    const id = (r as Record<string, unknown>).id;
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || seen.has(id)) continue;
    seen.add(id);
    blocks.push(cleanBlock(r as Partial<Block> & { id: number }));
  }
  const maxId = blocks.reduce((m, b) => Math.max(m, b.id), 0);
  const next = typeof o.next === "number" && Number.isInteger(o.next) ? Math.max(o.next, maxId + 1) : maxId + 1;
  return { v: 1, blocks, next };
}

/** Plain JSON of a model (what getSettings returns). */
export function serializeModel(m: MassingModel): MassingModel {
  return { v: 1, blocks: m.blocks.map((b) => ({ ...b })), next: m.next };
}

/** Short stable fingerprint of a model's geometry and roles (FNV-1a over its JSON). */
export function modelKey(m: MassingModel): string {
  const s = JSON.stringify(m.blocks);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
