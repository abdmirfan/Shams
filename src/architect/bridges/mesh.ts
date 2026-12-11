/**
 * Grid lines of the thermal-bridge solver: every region edge is a line; each interval between
 * two neighbouring lines is cut into cells that grow geometrically from both ends (fine at
 * material edges and corners, where the gradients are) up to a largest size in the middle.
 */

export interface MeshOptions {
  /** Smallest cell next to a line (m). */
  hMin: number;
  /** Largest cell (m). */
  hMax: number;
  /** Growth ratio between neighbouring cells (> 1). */
  ratio: number;
  /** Largest cell in intervals longer than LONG_INTERVAL (the ground around a floor); default hMax. */
  hFar?: number;
  /**
   * In intervals longer than LONG_INTERVAL the largest cell may also grow to this fraction of the
   * interval's length, so the ground block (2.5 B, up to 125 m for B = 50 m) keeps about the same
   * number of cells whatever B is. Default 0 (off).
   */
  farFraction?: number;
}

/** Intervals longer than this (m) may grow to hFar. */
export const LONG_INTERVAL = 2.5;

/**
 * Normal mesh: 2 mm next to edges, at most 50 mm, growth 1.25; in the ground at most 0.5 m or
 * 1/40 of the interval (the same as 0.5 m up to B = 8 m; 3.1 m in a 125 m ground block).
 */
export const MESH_NORMAL: MeshOptions = { hMin: 0.002, hMax: 0.05, ratio: 1.25, hFar: 0.5, farFraction: 1 / 40 };

/** The mesh with every cell size divided by `f` (and the growth ratio's root taken), for refinement studies. */
export function refined(m: MeshOptions, f: number): MeshOptions {
  return {
    hMin: m.hMin / f, hMax: m.hMax / f, ratio: Math.pow(m.ratio, 1 / f),
    hFar: m.hFar != null ? m.hFar / f : undefined, farFraction: m.farFraction != null ? m.farFraction / f : undefined,
  };
}

/** Cell sizes for one interval of length L. */
export function intervalCells(L: number, m: MeshOptions): number[] {
  if (!(L > 0)) return [];
  if (L <= 2 * m.hMin) return L <= m.hMin * 1.5 ? [L] : [L / 2, L / 2];
  const cap = L > LONG_INTERVAL ? Math.max(m.hMax, m.hFar ?? m.hMax, (m.farFraction ?? 0) * L) : m.hMax;
  const half: number[] = [];
  let s = m.hMin, acc = 0;
  while (acc + s < L / 2) { half.push(s); acc += s; s = Math.min(s * m.ratio, cap); }
  let rem = L - 2 * acc;
  // No sliver in the middle: give it back to the graded cells.
  while (half.length && rem < 0.5 * half[half.length - 1]) { acc -= half.pop()!; rem = L - 2 * acc; }
  const n = Math.max(1, Math.ceil(rem / s - 1e-9));
  return [...half, ...new Array(n).fill(rem / n), ...half.slice().reverse()];
}

/** Sorted, de-duplicated lines through `base`, refined between them. */
export function gradedLines(base: number[], m: MeshOptions): number[] {
  const b = [...base].sort((p, q) => p - q).filter((v, i, a) => i === 0 || v - a[i - 1] > 1e-9);
  const out = [b[0]];
  for (let k = 1; k < b.length; k++) {
    let x = b[k - 1];
    const cells = intervalCells(b[k] - b[k - 1], m);
    for (let c = 0; c < cells.length - 1; c++) { x += cells[c]; out.push(x); }
    out.push(b[k]);
  }
  return out;
}
