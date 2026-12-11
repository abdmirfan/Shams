/**
 * Placing and saving trees (urban track U3): the pure part of the Trees panel.
 *
 * Trees are made from a preset's parameters at a ground point, laid out along a street edge at a
 * fixed spacing, and read back from saved settings with every field checked (old files and junk
 * give defaults; an invalid tree is dropped and counted).
 */
import { DEFAULT_LEAF_OFF_MONTHS, TREE_PRESETS, validateTree, type CrownShape, type Tree, type TreePreset } from "./trees";
import type { PlacedTree, TreeState } from "./treestore";

export type XY = [number, number];
/** A tree without its position: what a preset or the panel's "new trees" settings hold. */
export type TreeParams = Omit<Tree, "x" | "y" | "z">;

/** Default street-tree spacing along an edge, m: municipal spacing in Lachapelle et al. (2023). */
export const DEFAULT_SPACING = 8;
export const MIN_SPACING = 1;
export const MAX_SPACING = 100;
/** Most trees one street line may place (a typo in the spacing must not freeze the view). */
export const MAX_LINE_TREES = 5000;
/** Most trees a project keeps; beyond it saved trees are dropped. */
export const MAX_TREES = 50000;
export const DEFAULT_PRESET = "broad-dense";
export const CUSTOM = "custom";

export const presetById = (id: string): TreePreset | undefined => TREE_PRESETS.find((p) => p.id === id);
export const presetParams = (id: string): TreeParams => ({ ...(presetById(id) ?? TREE_PRESETS[0]).tree });

export function newTree(params: TreeParams, preset: string, x: number, y: number, z: number, id: number): PlacedTree {
  return { ...params, x, y, z, id, preset };
}

/**
 * Positions along a polyline every `spacing` metres, the first half a spacing in (so trees at both ends of
 * an edge sit half a spacing from the corners, as street trees do). A line shorter than half a spacing gets
 * none. At most `max` positions.
 */
export function lineTreePositions(pts: readonly XY[], spacing: number, max = MAX_LINE_TREES): XY[] {
  const out: XY[] = [];
  if (pts.length < 2 || !(spacing > 0)) return out;
  let next = spacing / 2; // distance along the line of the next tree
  let walked = 0; // length of the segments before this one
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const len = Math.hypot(bx - ax, by - ay);
    if (len === 0) continue;
    while (next <= walked + len + 1e-9) {
      if (out.length >= max) return out;
      const f = Math.min(1, Math.max(0, (next - walked) / len));
      out.push([ax + (bx - ax) * f, ay + (by - ay) * f]);
      next += spacing;
    }
    walked += len;
  }
  return out;
}

export const polylineLength = (pts: readonly XY[]): number => {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
};

// ------------------------------------------------------------------ reading saved data

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** One saved tree, or null when it is not a usable tree. `id` is taken when it is a positive integer. */
export function cleanTree(raw: unknown): (PlacedTree & { idOk: boolean }) | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const shape: CrownShape | null = o.shape === "ellipsoid" || o.shape === "cone" ? o.shape : null;
  if (!shape || typeof o.deciduous !== "boolean") return null;
  const n = [o.x, o.y, o.z, o.height, o.crownBase, o.crownRadius, o.trunkRadius, o.tauLeaf, o.tauBare];
  if (!n.every(fin)) return null;
  const idOk = Number.isInteger(o.id) && (o.id as number) > 0;
  const t: PlacedTree = {
    id: idOk ? (o.id as number) : 0,
    preset: typeof o.preset === "string" && (o.preset === CUSTOM || presetById(o.preset)) ? o.preset : CUSTOM,
    x: o.x as number, y: o.y as number, z: o.z as number, height: o.height as number, crownBase: o.crownBase as number,
    crownRadius: o.crownRadius as number, shape, trunkRadius: o.trunkRadius as number, tauLeaf: o.tauLeaf as number, tauBare: o.tauBare as number,
    deciduous: o.deciduous,
  };
  return validateTree(t) === null ? { ...t, idOk } : null;
}

export function cleanParams(raw: unknown, fallback: TreeParams): TreeParams {
  const c = cleanTree(raw && typeof raw === "object" ? { ...(raw as object), x: 0, y: 0, z: 0 } : null);
  if (!c) return { ...fallback };
  const { height, crownBase, crownRadius, shape, trunkRadius, tauLeaf, tauBare, deciduous } = c;
  return { height, crownBase, crownRadius, shape, trunkRadius, tauLeaf, tauBare, deciduous };
}

export function cleanMonths(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [...DEFAULT_LEAF_OFF_MONTHS];
  return [...new Set(raw.filter((k): k is number => Number.isInteger(k) && k >= 1 && k <= 12))].sort((a, b) => a - b);
}

export interface CleanedTrees extends TreeState {
  /** Saved trees that were not usable (invalid values, wrong type, over the limit). */
  dropped: number;
}

/** Saved trees (any version, any junk) to a valid state: unique positive ids, valid trees only. */
export function cleanTreeState(raw: unknown): CleanedTrees {
  if (!raw || typeof raw !== "object") return { trees: [], leafOffMonths: [...DEFAULT_LEAF_OFF_MONTHS], dropped: 0 };
  const o = raw as Record<string, unknown>;
  const list = Array.isArray(o.trees) ? o.trees : [];
  const ok: (PlacedTree & { idOk: boolean })[] = [];
  let dropped = 0;
  for (const r of list) {
    const t = ok.length < MAX_TREES ? cleanTree(r) : null;
    if (t) ok.push(t); else dropped++;
  }
  const used = new Set<number>();
  let next = 1;
  for (const t of ok) if (t.idOk) next = Math.max(next, t.id + 1);
  const trees: PlacedTree[] = ok.map(({ idOk, ...t }) => {
    if (!idOk || used.has(t.id)) t.id = next++;
    used.add(t.id);
    return t;
  });
  return { trees, leafOffMonths: cleanMonths(o.leafOffMonths), dropped };
}
