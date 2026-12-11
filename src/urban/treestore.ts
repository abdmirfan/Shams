/**
 * The project's trees (U3), shared by every analysis that traces light: the Trees panel edits
 * them, the other panels read them and drop cached results when `version` changes.
 */
import { DEFAULT_LEAF_OFF_MONTHS, validateTree, type Tree } from "./trees";

export interface PlacedTree extends Tree {
  /** Stable id within the project. */
  id: number;
  /** Preset it came from ("custom" when edited away from it). */
  preset: string;
}

export interface TreeState {
  trees: PlacedTree[];
  /** Months 1–12 in which deciduous trees are leafless. */
  leafOffMonths: number[];
}

let state: TreeState = { trees: [], leafOffMonths: [...DEFAULT_LEAF_OFF_MONTHS] };
let version = 0;
const listeners = new Set<(v: number) => void>();

export function treeState(): Readonly<TreeState> { return state; }
export function treeVersion(): number { return version; }
export function trees(): readonly PlacedTree[] { return state.trees; }

/** Leaf-off flag per month index 0–11. */
export function leafOffMask(months = state.leafOffMonths): Uint8Array {
  const m = new Uint8Array(12);
  for (const k of months) if (k >= 1 && k <= 12) m[k - 1] = 1;
  return m;
}

/** Replaces the state (invalid trees are dropped and reported). Bumps the version. */
export function setTreeState(next: TreeState): { dropped: number } {
  const ok = next.trees.filter((t) => validateTree(t) === null);
  const months = [...new Set(next.leafOffMonths.filter((k) => Number.isInteger(k) && k >= 1 && k <= 12))].sort((a, b) => a - b);
  state = { trees: ok.map((t) => ({ ...t })), leafOffMonths: months };
  version++;
  for (const f of listeners) f(version);
  return { dropped: next.trees.length - ok.length };
}

export function onTreesChanged(f: (v: number) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** Saved form (project file). */
export function serializeTrees(): TreeState { return { trees: state.trees.map((t) => ({ ...t })), leafOffMonths: [...state.leafOffMonths] }; }
