/**
 * Messages between the analysis pool (main thread) and its workers: sun
 * hours and radiation visibility share the workers and the context BVH.
 * Kept in one place so both sides agree.
 */
import type { SerializedBVH } from "three-mesh-bvh";
import type { AnalysisGrid } from "./grid";
import type { PrepareInput, PrepareStage } from "./prepare";

/** Main -> worker: the shadow-casting geometry (sent once per context change). */
export interface ContextMessage {
  type: "context";
  version: number;
  /** null = nothing casts shade. */
  bvh: SerializedBVH | null;
  /** Position array of the geometry the BVH was built on. */
  positions: Float32Array | null;
}

/** Main -> worker: settings shared by every chunk of a run. */
export interface JobMessage {
  type: "job";
  jobId: number;
  sunVectors: Float32Array;
  sunWeights: Float32Array;
  sunCount: number;
  offset: number;
  twoSided: boolean;
  /** Largest finite |coordinate| of all cells of the run (same ray offset in every chunk). */
  maxAbs?: number;
}

/** Main -> worker: settings of a radiation visibility run (radiation.ts). */
export interface VisibilityJobMessage {
  type: "visJob";
  jobId: number;
  /** Ray directions (sky then ground patches), model axes, xyz interleaved. */
  dirs: Float32Array;
  dirCount: number;
  offset: number;
  twoSided: boolean;
  /** Largest finite |coordinate| of all cells of the run. */
  maxAbs?: number;
}

/** Main -> worker: one slice of cells to compute. */
export interface ChunkMessage {
  type: "chunk";
  jobId: number;
  chunkId: number;
  points: Float32Array;
  normals: Float32Array;
}

/**
 * Main -> worker: build the blocker BVH and the grids here (prepare.ts); the
 * worker keeps the BVH as its context (`version`) and sends back the grids
 * and `copies` serialised copies of the BVH for the other workers.
 */
export interface PrepareMessage {
  type: "prepare";
  jobId: number;
  version: number;
  copies: number;
  /**
   * Key under which the worker keeps draw copies of the grids it sends back (worker-core
   * drawCache), so the first pool.draw of this result sends only the values. 0 = do not keep.
   */
  drawKey?: number;
  input: PrepareInput;
  /** Mesh arrays sent before in parts (PartMessage); their place in `input` holds an empty array. */
  refs?: PartRef[];
}

/** A large mesh array of the next prepare, sent in pieces so no single copy blocks the UI thread. */
export interface PartMessage { type: "part"; key: number; byteLength: number; offset: number; data: ArrayBuffer }

export interface PartRef { mesh: number; field: "position" | "index"; key: number; kind: "f32" | "u32" | "u16" }

/** Main -> worker: one of the small pure jobs of worker-core.ts CALLS (sky, draw arrays, integration). */
export interface CallMessage {
  type: "call";
  jobId: number;
  fn: string;
  args: unknown;
}

/** A serialised context for one worker. */
export interface ContextCopy {
  bvh: SerializedBVH;
  positions: Float32Array;
}

export type ToWorker = ContextMessage | JobMessage | VisibilityJobMessage | ChunkMessage | PrepareMessage | PartMessage | CallMessage;

export type FromWorker =
  | { type: "progress"; jobId: number; chunkId: number; done: number }
  | { type: "result"; jobId: number; chunkId: number; hours: Float32Array; rays: number; offset?: number }
  /** Visibility bits of a chunk: wordsPerCell(dirCount) words per cell. */
  | { type: "visResult"; jobId: number; chunkId: number; bits: Uint32Array; rays: number; offset?: number }
  | { type: "error"; jobId: number; message: string }
  | { type: "stage"; jobId: number; stage: PrepareStage }
  | { type: "prepared"; jobId: number; grids: AnalysisGrid[]; contexts: ContextCopy[]; maxAbs: number }
  | { type: "callResult"; jobId: number; value: unknown };
