/**
 * Which floor cells are room floors: one vertical ray per cell, traced by Radiance in the study's own
 * job folder against the scene the study uses (so the same geometry, glass included, decides).
 *
 * The floor grid takes every upward face of the chosen layers. In a model with one layer for the whole
 * building that includes roofs, terraces, parapet tops, window sills and the tops of walls under a slab.
 * A roof sensor sees the whole sky (DF about 100 %) and a sensor squeezed under a slab sees nothing, and
 * both would enter the mean, sDA and ASE. So, by default:
 *  - open: the upward ray from the cell reaches the sky without hitting anything (roofs, terraces,
 *    courtyards). Left out unless the study keeps them (`keepOpen`, for courtyard studies);
 *  - low: the ray hits something less than the headroom above the floor (MIN_HEADROOM, or the work-plane
 *    height when that is higher): sills, wall tops, faces inside or under other geometry. Always left out.
 * A cell under glass (a skylight, a glass roof) is a covered floor and stays when the glass is high enough.
 *
 * rtrace -oL gives the distance to the first surface the ray meets, 1e10 when it meets none (no sky is in
 * this octree). The ray starts a little above the floor: 1 cm, plus a few float32 steps of the largest
 * coordinate, so a cell far from the origin does not start below its own face.
 */
import { modifierText, northUp, type RadModifier } from "./radscene";
import { step, type RadExec } from "./run";

/** Least clear height above a room floor (m). */
export const MIN_HEADROOM = 2;
/** rtrace -oL reports a ray that meets nothing as 1e10 m. */
const MISS = 1e9;

export interface FloorScreen {
  /** 1 = the cell is a sensor. */
  keep: Uint8Array;
  kept: number;
  /** Cells open to the sky, and their area (m²); left out unless kept on purpose. */
  open: number;
  openArea: number;
  /** True when the open cells were kept. */
  openKept: boolean;
  /** Cells with less than the headroom above them, and their area (m²); always left out. */
  low: number;
  lowArea: number;
  /** Headroom used (m). */
  headroom: number;
}

/** One float32 step at |x| (the cells' centroids are float32). */
const ulp32 = (x: number) => (x > 0 ? 2 ** (Math.floor(Math.log2(x)) - 23) : 0);

/** Ray start height above the floor face (m) for cells whose largest coordinate is maxAbs. */
export function rayLift(maxAbs: number): number {
  return 0.01 + 4 * ulp32(maxAbs);
}

/** Cells per slice of the ray text (about 5 ms each), so the UI thread gets a turn between slices. */
const SLICE = 5000;

/** rtrace input for cells [from, to): one upward ray per cell, from `lift` above the cell centre, in the north-up frame. */
export function screenRays(cells: ArrayLike<number>, count: number, northDeg: number, lift: number, from = 0, to = count): string {
  const { c, s } = northUp(northDeg);
  const out: string[] = new Array(Math.max(0, to - from));
  for (let i = from; i < to; i++) {
    const x = cells[3 * i], y = cells[3 * i + 1], z = cells[3 * i + 2] + lift;
    out[i - from] = `${+(c * x - s * y).toPrecision(9)} ${+(s * x + c * y).toPrecision(9)} ${+z.toPrecision(9)} 0 0 1`;
  }
  return out.join("\n") + "\n";
}

const turn = () => new Promise<void>((r) => setTimeout(r, 0));

/** Parses rtrace -oL output (one distance per line). */
export function parseDistances(text: string, expected: number): Float64Array {
  const out = new Float64Array(expected);
  let i = 0, at = 0;
  while (at < text.length) {
    let end = text.indexOf("\n", at);
    if (end < 0) end = text.length;
    const t = text.slice(at, end).trim();
    at = end + 1;
    if (!t) continue;
    const d = Number(t.split(/\s+/)[0]);
    if (!Number.isFinite(d)) throw new Error(`bad rtrace line ${i + 1}: "${t.slice(0, 60)}"`);
    if (i >= expected) throw new Error(`rtrace returned more than ${expected} distances`);
    out[i++] = d;
  }
  if (i !== expected) throw new Error(`rtrace returned ${i} of ${expected} distances`);
  return out;
}

/** Sorts the cells by the distance their upward ray travelled (measured from `lift` above the floor). */
export function classifyFloor(dist: ArrayLike<number>, areas: ArrayLike<number> | null, o: { lift: number; height: number; keepOpen: boolean }): FloorScreen {
  const n = dist.length;
  const headroom = Math.max(MIN_HEADROOM, o.height);
  const keep = new Uint8Array(n);
  let kept = 0, open = 0, low = 0, openArea = 0, lowArea = 0;
  for (let i = 0; i < n; i++) {
    const d = dist[i], a = areas ? areas[i] : 0;
    if (d >= MISS) {
      open++; openArea += a;
      if (!o.keepOpen) continue;
    } else if (d + o.lift < headroom) {
      low++; lowArea += a;
      continue;
    }
    keep[i] = 1; kept++;
  }
  return { keep, kept, open, openArea, openKept: o.keepOpen, low, lowArea, headroom };
}

export interface ScreenInput {
  exec: RadExec;
  jobId: string;
  signal?: AbortSignal;
  modifiers: RadModifier[];
  /** Scene files already in the job folder (writeScene). */
  sceneFiles: string[];
  /** Floor cell centres, model axes (grid centroids), and their areas. */
  cells: ArrayLike<number>;
  count: number;
  areas?: ArrayLike<number> | null;
  northDeg: number;
  /** Work plane above the floor (m). */
  height: number;
  keepOpen: boolean;
}

/** Traces the upward rays in the job folder (floor.oct, kept for the job) and sorts the cells. */
export async function screenFloor(i: ScreenInput, log: string[]): Promise<FloorScreen> {
  let maxAbs = 0;
  for (let k = 0; k < 3 * i.count; k++) { const v = Math.abs(i.cells[k]); if (v > maxAbs) maxAbs = v; }
  const lift = rayLift(maxAbs);
  const rays: string[] = [];
  for (let from = 0; from < i.count; from += SLICE) {
    rays.push(screenRays(i.cells, i.count, i.northDeg, lift, from, Math.min(i.count, from + SLICE)));
    await turn();
  }
  await step(i, {
    program: "oconv", args: ["materials.rad", ...i.sceneFiles],
    files: [{ name: "materials.rad", text: modifierText(i.modifiers) }], stdoutFile: "floor.oct", keep: true,
  }, log);
  const r = await step(i, {
    program: "rtrace", args: ["-h", "-oL", "-ab", "0", "floor.oct"],
    stdin: rays.join(""), stdoutFile: "floor.txt", read: ["floor.txt"], keep: true,
  }, log);
  const text = r.files.find((f) => f.name === "floor.txt")?.text ?? r.stdout;
  return classifyFloor(parseDistances(text, i.count), i.areas ?? null, { lift, height: i.height, keepOpen: i.keepOpen });
}
