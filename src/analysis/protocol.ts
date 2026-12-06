/**
 * Messages between the sun-hours pool (main thread) and its workers.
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

/** Main -> worker: one slice of cells to compute. */
export interface ChunkMessage {
  type: "chunk";
  jobId: number;
  chunkId: number;
  points: Float32Array;
  normals: Float32Array;
}

export type ToWorker = ContextMessage | JobMessage | ChunkMessage;

export type FromWorker =
  | { type: "progress"; jobId: number; chunkId: number; done: number }
  | { type: "result"; jobId: number; chunkId: number; hours: Float32Array; rays: number }
  | { type: "error"; jobId: number; message: string };
