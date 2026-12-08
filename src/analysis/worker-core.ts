/**
 * The work a sun-hours worker does, separated from the Worker wiring
 * (worker.ts) so tests can run it in-process without real Web Workers.
 */
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import type { FromWorker, JobMessage, ToWorker, VisibilityJobMessage } from "./protocol";
import { computeVisibility } from "./radiation";
import { computeSunHours, emptyOccluder, packOccluder, type PackedOccluder } from "./sunhours";

export type Post = (msg: FromWorker, transfer?: Transferable[]) => void;

/** Returns the message handler for one worker. `post` sends a message back to the pool. */
export function createWorkerHandler(post: Post): (msg: ToWorker) => void {
  let occluder: PackedOccluder = emptyOccluder();
  let job: JobMessage | VisibilityJobMessage | null = null;

  return (msg) => {
    try {
      if (msg.type === "context") {
        if (!msg.bvh || !msg.positions) {
          occluder = emptyOccluder();
        } else {
          // Rebuild the BVH object around the transferred buffers (no tree
          // rebuild: deserialize just wraps the node buffers), then pack it
          // for the ray caster.
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute("position", new THREE.BufferAttribute(msg.positions, 3));
          const bvh = MeshBVH.deserialize(msg.bvh, geometry, { setIndex: true });
          occluder = packOccluder(bvh);
        }
      } else if (msg.type === "job" || msg.type === "visJob") {
        job = msg;
      } else if (msg.type === "chunk") {
        if (!job || job.jobId !== msg.jobId) throw new Error("chunk received before its job settings");
        let last = 0;
        const stats = { rays: 0 };
        const progress = (done: number) => {
          // Throttled: at most ~10 progress messages a second per worker.
          const now = Date.now();
          if (now - last > 100) { last = now; post({ type: "progress", jobId: msg.jobId, chunkId: msg.chunkId, done }); }
        };
        if (job.type === "visJob") {
          const bits = computeVisibility(msg.points, msg.normals, { count: job.dirCount, vectors: job.dirs }, occluder,
            { offset: job.offset, twoSided: job.twoSided, stats, onProgress: progress });
          post({ type: "visResult", jobId: msg.jobId, chunkId: msg.chunkId, bits, rays: stats.rays }, [bits.buffer]);
          return;
        }
        const j = job;
        const hours = computeSunHours(
          msg.points, msg.normals,
          { count: j.sunCount, vectors: j.sunVectors, weights: j.sunWeights },
          occluder,
          {
            offset: j.offset,
            twoSided: j.twoSided,
            stats,
            onProgress: progress,
          },
        );
        post({ type: "result", jobId: msg.jobId, chunkId: msg.chunkId, hours, rays: stats.rays }, [hours.buffer]);
      }
    } catch (e) {
      post({ type: "error", jobId: msg.type === "context" ? -1 : msg.jobId, message: e instanceof Error ? e.message : String(e) });
    }
  };
}
