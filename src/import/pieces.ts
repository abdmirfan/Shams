/**
 * Connected pieces of a split layer, kept as two typed arrays (review S8).
 *
 * A layer with no object structure is split into connected pieces in the import worker
 * (split.ts) or in the native core. A 5M-triangle site has about 416k of them; one
 * `{id, name, start, count}` object each cost a structured clone of 416k objects and their
 * garbage on the UI thread. The pieces are now `{ start, count }` (index units, in index
 * order), transferred with the other buffers; piece i is named "" and has the id `part${i}`.
 * Object lists are made from them only where a caller asks for one.
 */
import type { LayerParts, ObjectRange } from "./types";

export function partId(i: number): string {
  return `part${i}`;
}

export function partRange(p: LayerParts, i: number): ObjectRange {
  return { id: partId(i), name: "", start: p.start[i], count: p.count[i] };
}

/** The pieces as an object list (tests, small layers, older callers). */
export function partsToRanges(p: LayerParts): ObjectRange[] {
  return Array.from(p.start, (_, i) => partRange(p, i));
}

/** Piece that holds index position `i` (triangle * 3), or -1. */
export function partAt(p: LayerParts, i: number): number {
  const s = p.start, c = p.count;
  let lo = 0, hi = s.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (i < s[mid]) hi = mid - 1;
    else if (i >= s[mid] + c[mid]) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/**
 * Puts the pieces on a layer mesh's userData: `parts`, and `objects` as a list made on first
 * read (not enumerable, so copies and JSON of userData never make it).
 */
export function setPartsOn(userData: Record<string, unknown>, p: LayerParts) {
  userData.parts = p;
  let list: ObjectRange[] | null = null;
  Object.defineProperty(userData, "objects", {
    configurable: true,
    enumerable: false,
    get: () => (list ??= partsToRanges(p)),
    set: (v: ObjectRange[]) => {
      delete userData.parts; // an explicit object list replaces the pieces
      Object.defineProperty(userData, "objects", { value: v, writable: true, enumerable: true, configurable: true });
    },
  });
}
