/**
 * Editing operations on a massing model, and undo / redo. Every operation is pure: it
 * returns a new model (blocks not touched are shared) and leaves the input as it was, so
 * history entries are just the models before and after.
 *
 * A drag is one history entry: the editor keeps the model from the start of the drag,
 * applies the operation to that start model at every pointer move (never step on step, so
 * rounding cannot creep), and records one entry when the pointer is released.
 */
import { cleanBlock, DEFAULTS, footprint, LIMITS, mm, normAngle, toLocal, axes, type Block, type MassingModel, type MassRole } from "./model";

const replace = (m: MassingModel, id: number, f: (b: Block) => Partial<Block>): MassingModel => {
  let hit = false;
  const blocks = m.blocks.map((b) => {
    if (b.id !== id) return b;
    hit = true;
    return cleanBlock({ ...b, ...f(b), id: b.id });
  });
  return hit ? { ...m, blocks } : m;
};

export const blockById = (m: MassingModel, id: number | null) => (id == null ? undefined : m.blocks.find((b) => b.id === id));

/** Adds a block (defaults for what is not given). Returns the model and the new id. */
export function addBlock(m: MassingModel, at: Partial<Block> = {}): { model: MassingModel; id: number } {
  if (m.blocks.length >= LIMITS.maxBlocks) return { model: m, id: -1 };
  const id = m.next;
  const b = cleanBlock({ w: DEFAULTS.w, d: DEFAULTS.d, floors: DEFAULTS.floors, floorHeight: DEFAULTS.floorHeight, ...at, id });
  return { model: { v: 1, blocks: [...m.blocks, b], next: id + 1 }, id };
}

export function deleteBlock(m: MassingModel, id: number): MassingModel {
  const blocks = m.blocks.filter((b) => b.id !== id);
  return blocks.length === m.blocks.length ? m : { ...m, blocks };
}

/** Copy of a block, offset so it does not sit on the original. */
export function duplicateBlock(m: MassingModel, id: number): { model: MassingModel; id: number } {
  const b = blockById(m, id);
  if (!b) return { model: m, id: -1 };
  const { name: _n, id: _i, ...rest } = b;
  const { ux } = axes(b);
  const step = b.w + 4;
  return addBlock(m, { ...rest, x: b.x + ux[0] * step, y: b.y + ux[1] * step });
}

export function moveBlock(m: MassingModel, id: number, dx: number, dy: number, snap = 0): MassingModel {
  return replace(m, id, (b) => ({ x: snapTo(b.x + dx, snap), y: snapTo(b.y + dy, snap) }));
}

export function setBlock(m: MassingModel, id: number, patch: Partial<Omit<Block, "id">>): MassingModel {
  return replace(m, id, () => patch);
}

export function setRole(m: MassingModel, id: number, role: MassRole): MassingModel {
  return replace(m, id, () => ({ role }));
}

/** Rotates about the block's centre to an absolute angle (degrees), optionally snapped. */
export function rotateBlock(m: MassingModel, id: number, rot: number, snapDeg = 0): MassingModel {
  return replace(m, id, () => ({ rot: normAngle(snapDeg > 0 ? Math.round(rot / snapDeg) * snapDeg : rot) }));
}

/** Side faces in the block's own frame: +x is the face at +w/2, and so on. */
export type SideFace = "+x" | "-x" | "+y" | "-y";
export type Face = SideFace | "top";

/**
 * Drags one side face by `delta` metres along its outward normal: the opposite face stays
 * where it is, so the centre moves by delta/2 along that normal. The size never goes below
 * LIMITS.minSize (the face stops there). With `snap`, the new size is a multiple of it.
 */
export function resizeFace(m: MassingModel, id: number, face: SideFace, delta: number, snap = 0): MassingModel {
  return replace(m, id, (b) => {
    const alongX = face === "+x" || face === "-x";
    const sign = face[0] === "+" ? 1 : -1;
    const old = alongX ? b.w : b.d;
    let size = Math.max(LIMITS.minSize, Math.min(LIMITS.maxSize, snapTo(old + delta, snap)));
    if (snap > 0 && size < LIMITS.minSize) size = LIMITS.minSize;
    const moved = size - old; // what the face really moved
    const { ux, uy } = axes(b);
    const u = alongX ? ux : uy;
    const cx = b.x + (sign * moved * u[0]) / 2, cy = b.y + (sign * moved * u[1]) / 2;
    return alongX ? { w: mm(size), x: cx, y: cy } : { d: mm(size), x: cx, y: cy };
  });
}

/**
 * Scales a block along its own x (width) or y (depth) about its centre (the gumball's scale
 * handles): the centre stays, both faces move. With `snap`, the new size is a multiple of it.
 */
export function scaleAxis(m: MassingModel, id: number, axis: "x" | "y", size: number, snap = 0): MassingModel {
  return replace(m, id, () => {
    const s = Math.max(LIMITS.minSize, Math.min(LIMITS.maxSize, snapTo(size, snap)));
    return axis === "x" ? { w: mm(s) } : { d: mm(s) };
  });
}

/** Raises or lowers a block's base (the gumball's blue arrow): never below the ground. */
export function setBase(m: MassingModel, id: number, base: number, snap = 0): MassingModel {
  return replace(m, id, () => ({ base: Math.max(0, snapTo(base, snap)) }));
}

/** Drags the roof to `height` metres above the base: floors = round(height / floorHeight), at least 1. */
export function setHeightByDrag(m: MassingModel, id: number, height: number): MassingModel {
  return replace(m, id, (b) => ({ floors: Math.max(1, Math.round(height / b.floorHeight)) }));
}

export function snapTo(v: number, step: number): number {
  return step > 0 ? mm(Math.round(v / step) * step) : mm(v);
}

/** Free spot for a new block near (x, y): steps east until its footprint clears every other block's. */
export function freeSpot(m: MassingModel, x: number, y: number, w: number = DEFAULTS.w, d: number = DEFAULTS.d): [number, number] {
  const probe = (px: number, py: number) => cleanBlock({ id: 0, x: px, y: py, w, d });
  for (let k = 0; k < 50; k++) {
    const px = snapTo(x + k * (w + 4), 1), py = snapTo(y, 1);
    const p = probe(px, py);
    if (!m.blocks.some((b) => overlapsPlan(b, p))) return [px, py];
  }
  return [snapTo(x, 1), snapTo(y, 1)];
}

/** True when two footprints overlap (separating-axis test on the two rectangles). */
export function overlapsPlan(a: Block, b: Block): boolean {
  const pa = footprint(a), pb = footprint(b);
  for (const blk of [a, b]) {
    const { ux, uy } = axes(blk);
    for (const u of [ux, uy]) {
      const pr = (p: [number, number][]) => p.map(([x, y]) => x * u[0] + y * u[1]);
      const A = pr(pa), B = pr(pb);
      if (Math.max(...A) <= Math.min(...B) + 1e-9 || Math.max(...B) <= Math.min(...A) + 1e-9) return false;
    }
  }
  return true;
}

/** The point is inside the block's footprint (plan). */
export function insidePlan(b: Block, x: number, y: number): boolean {
  const [i, j] = toLocal(b, x, y);
  return Math.abs(i) <= b.w / 2 && Math.abs(j) <= b.d / 2;
}

// ------------------------------------------------------------------ history

/**
 * Undo / redo over whole models. `push` records a change (nothing is recorded when the
 * model did not change); a new change after an undo drops the redo branch. At most
 * `limit` steps are kept.
 */
export class History {
  private undoStack: MassingModel[] = [];
  private redoStack: MassingModel[] = [];

  constructor(private current: MassingModel, private limit = 200) {}

  get model(): MassingModel { return this.current; }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  /** The model is now `next` (one undo step back to the model before). */
  push(next: MassingModel): boolean {
    if (next === this.current || sameModel(next, this.current)) return false;
    this.undoStack.push(this.current);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    this.current = next;
    return true;
  }

  undo(): MassingModel | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(this.current);
    this.current = prev;
    return prev;
  }

  redo(): MassingModel | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(this.current);
    this.current = next;
    return next;
  }

  /** Starts over from `m` (a project was opened): no undo past it. */
  reset(m: MassingModel) {
    this.current = m;
    this.undoStack = [];
    this.redoStack = [];
  }
}

export function sameModel(a: MassingModel, b: MassingModel): boolean {
  if (a.blocks.length !== b.blocks.length) return false;
  for (let i = 0; i < a.blocks.length; i++) {
    const x = a.blocks[i], y = b.blocks[i];
    if (x === y) continue;
    for (const k of Object.keys(x) as (keyof Block)[]) if (x[k] !== y[k]) return false;
  }
  return true;
}
