/**
 * Messages between the analysis pool (main thread) and its workers: sun
 * hours and radiation visibility share the workers and the context BVH.
 * Kept in one place so both sides agree.
 */
import type { SerializedBVH } from "three-mesh-bvh";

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
}

/** Main -> worker: one slice of cells to compute. */
export interface ChunkMessage {
  type: "chunk";
  jobId: number;
  chunkId: number;
  points: Float32Array;
  normals: Float32Array;
}

export type ToWorker = ContextMessage | JobMessage | VisibilityJobMessage | ChunkMessage;

export type FromWorker =
  | { type: "progress"; jobId: number; chunkId: number; done: number }
  | { type: "result"; jobId: number; chunkId: number; hours: Float32Array; rays: number }
  /** Visibility bits of a chunk: wordsPerCell(dirCount) words per cell. */
  | { type: "visResult"; jobId: number; chunkId: number; bits: Uint32Array; rays: number }
  | { type: "error"; jobId: number; message: string };
