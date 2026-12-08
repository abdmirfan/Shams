/**
 * The work a sun-hours worker does, separated from the Worker wiring
 * (worker.ts) so tests can run it in-process without real Web Workers.
 */
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import type { ContextCopy, FromWorker, JobMessage, ToWorker, VisibilityJobMessage } from "./protocol";
import { computeVisibility, integrateRadiation } from "./radiation";
import { drawGrid, gridBuffers, gridDrawArrays, prepareAnalysis, type DrawArrays, type DrawGrid } from "./prepare";
import { cumulativeSky, type SkyOptions, type SkyPeriod, type SkyWeather } from "./sky";
import { computeSunHours, emptyOccluder, packOccluder, type PackedOccluder } from "./sunhours";

export type Post = (msg: FromWorker, transfer?: Transferable[]) => void;

/** Buffers of typed arrays found in a value (one level of objects/arrays deep is enough here). */
function buffersOf(v: unknown, set = new Set<ArrayBuffer>(), depth = 0): Set<ArrayBuffer> {
  if (ArrayBuffer.isView(v)) set.add(v.buffer as ArrayBuffer);
  else if (v && typeof v === "object" && depth < 4) for (const x of Object.values(v)) buffersOf(x, set, depth + 1);
  return set;
}

/** A DrawGrid whose typed arrays are this worker's own copies (the originals are transferred away). */
function copyDrawGrid(g: DrawGrid): DrawGrid {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(g)) out[k] = ArrayBuffer.isView(v) ? (v as unknown as { slice(): unknown }).slice() : v;
  return out as unknown as DrawGrid;
}

/**
 * Small pure jobs run in a worker so the UI thread stays free (pool.call).
 * Each returns a value whose typed arrays are transferred back.
 */
/** Grids of the last drawn result (one worker per pool slot, so one entry is enough). */
let drawCache: { key: number; grids: DrawGrid[] } | null = null;

export const CALLS: Record<string, (args: any) => unknown> = {
  /** Cumulative sky of a period (sky.ts): ~90-200 ms for a year. */
  sky: (a: { weather: SkyWeather; period: SkyPeriod; options: SkyOptions }) => cumulativeSky(a.weather, a.period, a.options),
  /** Result mesh arrays per grid (prepare.ts). The grids are kept for redraws: pool.draw sends them only when they change. */
  draw: (a: { key: number; grids?: DrawGrid[]; values: Float32Array[]; smooth: boolean }): DrawArrays[] => {
    if (a.grids) drawCache = { key: a.key, grids: a.grids };
    if (!drawCache || drawCache.key !== a.key) throw new Error("draw: grids not in this worker");
    const grids = drawCache.grids;
    return grids.map((g, i) => gridDrawArrays(g, a.values[i], a.smooth));
  },
  /** Radiation per cell from visibility bits (radiation.ts), times `scale`. */
  integrate: (a: { bits: Uint32Array[]; normals: Float32Array[]; twoSided: boolean[]; dirs: { count: number; vectors: Float32Array }; vals: Float64Array; scale: number }) =>
    a.bits.map((b, i) => {
      const v = integrateRadiation(b, a.normals[i], a.dirs, a.vals, a.twoSided[i]);
      if (a.scale !== 1) for (let k = 0; k < v.length; k++) v[k] *= a.scale;
      return v;
    }),
};

/** Returns the message handler for one worker. `post` sends a message back to the pool. */
export function createWorkerHandler(post: Post): (msg: ToWorker) => void {
  let occluder: PackedOccluder = emptyOccluder();
  let job: JobMessage | VisibilityJobMessage | null = null;
  /** Arrays arriving in parts for the next prepare (PartMessage). */
  const parts = new Map<number, Uint8Array>();

  return (msg) => {
    try {
      if (msg.type === "part") {
        let b = parts.get(msg.key);
        if (!b) parts.set(msg.key, (b = new Uint8Array(msg.byteLength)));
        b.set(new Uint8Array(msg.data), msg.offset);
        return;
      }
      if (msg.type === "prepare") {
        for (const r of msg.refs ?? []) {
          const b = parts.get(r.key);
          if (!b) throw new Error(`prepare: part ${r.key} missing`);
          const arr = r.kind === "f32" ? new Float32Array(b.buffer) : r.kind === "u32" ? new Uint32Array(b.buffer) : new Uint16Array(b.buffer);
          const m = msg.input.meshes[r.mesh];
          if (r.field === "position") m.position = arr as Float32Array;
          else m.index = arr as Uint32Array | Uint16Array;
        }
        parts.clear();
        const prep = prepareAnalysis(msg.input, (stage) => post({ type: "stage", jobId: msg.jobId, stage }));
        const contexts: ContextCopy[] = [];
        const transfer = new Set<ArrayBuffer>(gridBuffers(prep.grids));
        // Keep this worker's own copies of the draw fields (the grids themselves are moved to the
        // pool), so the first draw of this result does not send the grids back (review S10).
        if (msg.drawKey) drawCache = { key: msg.drawKey, grids: prep.grids.map((g) => copyDrawGrid(drawGrid(g))) };
        if (prep.bvh) {
          occluder = packOccluder(prep.bvh);
          const pos = prep.bvh.geometry.getAttribute("position").array as Float32Array;
          for (let i = 0; i < msg.copies; i++) {
            const bvh = MeshBVH.serialize(prep.bvh, { cloneBuffers: true });
            const positions = pos.slice();
            contexts.push({ bvh, positions });
            buffersOf(bvh, transfer);
            transfer.add(positions.buffer);
          }
        } else occluder = emptyOccluder();
        post({ type: "prepared", jobId: msg.jobId, grids: prep.grids, contexts, maxAbs: prep.maxAbs }, [...transfer]);
        return;
      }
      if (msg.type === "call") {
        const f = CALLS[msg.fn];
        if (!f) throw new Error(`unknown call ${msg.fn}`);
        const value = f(msg.args);
        // The sky shares its patch arrays with skyPatches' cache: copied, not moved.
        post({ type: "callResult", jobId: msg.jobId, value }, msg.fn === "sky" ? [] : [...buffersOf(value)]);
        return;
      }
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
        const stats: { rays: number; offset?: number } = { rays: 0 };
        const progress = (done: number) => {
          // Throttled: at most ~10 progress messages a second per worker.
          const now = Date.now();
          if (now - last > 100) { last = now; post({ type: "progress", jobId: msg.jobId, chunkId: msg.chunkId, done }); }
        };
        if (job.type === "visJob") {
          const bits = computeVisibility(msg.points, msg.normals, { count: job.dirCount, vectors: job.dirs }, occluder,
            { offset: job.offset, twoSided: job.twoSided, maxAbs: job.maxAbs, stats, onProgress: progress });
          post({ type: "visResult", jobId: msg.jobId, chunkId: msg.chunkId, bits, rays: stats.rays, offset: stats.offset }, [bits.buffer]);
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
            maxAbs: j.maxAbs,
            stats,
            onProgress: progress,
          },
        );
        post({ type: "result", jobId: msg.jobId, chunkId: msg.chunkId, hours, rays: stats.rays, offset: stats.offset }, [hours.buffer]);
      }
    } catch (e) {
      post({ type: "error", jobId: msg.type === "context" || msg.type === "part" ? -1 : msg.jobId, message: e instanceof Error ? e.message : String(e) });
    }
  };
}
